import { and, asc, eq, inArray, isNotNull, isNull, max, min, ne } from 'drizzle-orm'
import { isValidIsoDate, parseIsoDate, todayIso } from '../../shared/domain/dates'
import {
  closureOnlyIn, isValidContractDays, switchClosureOnly, type ClosureOnlyContract, type ClosureOnlyContractSetting,
  type ClosureOnlyYears,
} from '../../shared/domain/closureOnlyLeave'
import { pinLockState } from '../../shared/domain/pin'
import { isValidMonthDay } from '../../shared/domain/reminders'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import { birthYearError, disabilityDegreeError, emailError, postalCodeError } from '../../shared/domain/personnel'
import { QUALIFICATIONS, type Qualification } from '../../shared/domain/staffing/types'
import { followedNameParts, genderError, namePartsOf } from '../../shared/domain/staffLists'
import type { BreakMode, StampChannel } from '../../shared/domain/stamping'
import { MONDAY_TO_FRIDAY, weeklyMinutesOn, workdaysOn } from '../../shared/domain/targets'
import { isAllowedPayGroup, isPlausibleTrainingUntil, type JobKey, type StoredPayGroup } from '../../shared/domain/tvoed'
import { isPlausibleProbationUntil } from '../../shared/domain/probation'
import type { IsoDate } from '../../shared/domain/types'
import type {
  EmployeeContractDto, EmployeeContractInput, EmployeeDetailDto, EmployeeListItemDto, EmployeePersonalDto, EmployeePersonalInput,
  EmployeeMoveResultDto, EmployeeSensitiveDto, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { restrictionOf } from '../../shared/domain/restriction'
import { mayChangeRestricted } from '../lib/restriction'
import {
  applicantVisits, balanceAdjustments, children, employeeHours, employees, entries, facilities, helpOuts, leaveEntitlements, users,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { dropEventLinksOnMove } from './calendar'
import { bookClosuresBetween, bookClosuresFor, rebookClosureDaysOf, unbookClosuresFrom } from './closures'
import { employeesWithPaidOvertimeData } from './employeeDeletion'
import { leaveExtraDaysOf } from './entitlements'
import { assertGroup } from './groups'
import { yearEntitlement } from './leave'
import { moveOnboarding, startOnboarding } from './onboarding'
import { loadEmployees, type EmployeeRecord } from './queries'
import { moveRequirementRecords } from './requirements'
import { moveInspectionRecords } from './requiredDocuments'
import { moveEmployeeAccidents } from './accidents'
import { moveStaffTalks } from './staffTalks'

export interface EmployeeInput {
  name: string
  shortName: string
  weeklyMinutes: number
  validFrom: IsoDate
  /** Working days bitmask (bit 0 = Monday); default Monday–Friday. */
  workdays?: number
  /**
   * The yearly leave entitlement. Alone (older clients) it is recorded for the year of validFrom; with
   * entryYearVacationDays it is recorded for the year after.
   */
  vacationDays?: number | null
  /**
   * The entitlement of the year of validFrom when someone joins during it (the create form offers the pro rata share,
   * shared/domain/entryYearLeave.ts; any value of the days field is taken, also one above the yearly value). Needs
   * vacationDays (else 400 entry_year_days_without_yearly; with closureOnlyLeave both are ignored, nothing is checked or
   * recorded); the same value as vacationDays records one row only.
   */
  entryYearVacationDays?: number | null
  /** Remaining leave carried over into that year. */
  carriedOverDays?: number | null
  /** Where to clock in and out and how breaks count (default: both, breaks clocked). */
  stampVia?: StampChannel
  breakMode?: BreakMode
  /** Existing overtime (or minus hours) when the employee is added, booked on validFrom. */
  openingBalanceMinutes?: number | null
  /** Home group, one of the facility's (default null: Springer). */
  groupId?: number | null
  /** Birthday as `MM-DD` without a year (null/left out = none), else 400 employee_birthday_invalid. */
  birthday?: string | null
  /**
   * „Urlaub nur an Schließtagen“ from the year of validFrom on (default false); then no entitlement is recorded
   * (vacationDays/carriedOverDays ignored).
   */
  closureOnlyLeave?: boolean
  /**
   * Its „Vertraglicher Urlaubsanspruch“ (default 'tvoed'; only stored with closureOnlyLeave), with the own value for 'own'
   * (400 closure_only_contract_days without a valid one, as setClosureOnlyContract).
   */
  closureOnlyContract?: ClosureOnlyContract
  closureOnlyContractDays?: number | null
  /** Creating only: the Vorlage of the „Einarbeitungs-Checkliste“ to start (needs the key of its folder). */
  onboardingTemplateId?: number | null
  /** Its Ansprechperson / Pat*in and the day of the Abschlussgespräch. */
  onboardingMentorId?: number | null
  onboardingClosingTalkOn?: IsoDate | null
}

/** Reason of the balance booking created together with a new employee. */
export const OPENING_BALANCE_REASON = 'Übertrag bei Anlage'

function requireWorkdays(workdays: number): number {
  if (workdays <= 0 || workdays > 127) throw new ServiceError(400, 'workdays_required')
  return workdays
}

export interface EmployeeUpdate {
  name: string
  shortName: string
  leftOn: IsoDate | null
  /** Home group, one of the facility's (null = Springer); left out = unchanged. */
  groupId?: number | null
  /** Birthday as `MM-DD` without a year (null = none); left out = unchanged. */
  birthday?: string | null
  /** Qualification for the staffing ratio, one of QUALIFICATIONS (null = not entered); left out = unchanged. */
  qualification?: string | null
  /** Counting share in percent, a whole number 0–100 (null = the state's default); left out = unchanged. */
  staffingShare?: number | null
  /** Anschrift, Kontakt, Geburtsjahr, all at once; needs employees.personal (403 forbidden); left out = unchanged. */
  personal?: EmployeePersonalInput
  /** Staatsangehörigkeit, Schwerbehinderung, all at once; needs employees.sensitive (403 forbidden); left out = unchanged. */
  sensitive?: EmployeeSensitiveDto
}

/** Who looks at an employee: the permission set of the person acting (role settings and exceptions). */
export type EmployeeViewer = ReadonlySet<PermissionKey>

const isQualification = (value: string): value is Qualification => (QUALIFICATIONS as readonly string[]).includes(value)

/**
 * Contract data for this viewer (employees.contractView): always for the Träger, for anyone else with the bundle
 * „Vertragsangaben ansehen“ (the Leitung's role setting or an exception).
 */
function mayViewContract(viewer: EmployeeViewer): boolean {
  return can(viewer, 'employees.contractView')
}

function contractOf(employee: EmployeeRecord): EmployeeContractDto {
  return {
    personnelNumber: employee.personnelNumber,
    employedSince: employee.employedSince, jobKey: employee.jobKey as JobKey | null, jobOther: employee.jobOther,
    payGroup: employee.payGroup as StoredPayGroup | null, payLevel: employee.payLevel, fixedTermUntil: employee.fixedTermUntil,
    probationUntil: employee.probationUntil,
    trainingUntil: employee.trainingUntil, recognitionYearCounts: employee.recognitionYearCounts,
    levelOneSince: employee.levelOneSince,
  }
}

type EmployeeRow = typeof employees.$inferSelect

/** The full birth date, when year and birthday are both set and form a real date. */
function birthDateOf(row: EmployeeRow): IsoDate | null {
  if (row.birthYear === null || row.birthday === null) return null
  const date = `${row.birthYear}-${row.birthday}`
  return isValidIsoDate(date) ? date : null
}

function personalOf(row: EmployeeRow): EmployeePersonalDto {
  return {
    birthYear: row.birthYear, birthDate: birthDateOf(row), street: row.street, postalCode: row.postalCode, city: row.city,
    phone: row.phone, email: row.email, firstName: row.firstName, lastName: row.lastName, gender: row.gender,
  }
}

function sensitiveOf(row: EmployeeRow): EmployeeSensitiveDto {
  return {
    nationality: row.nationality, disability: row.disability, disabilityDegree: row.disabilityDegree,
    disabilityEqual: row.disabilityEqual, disabilityUntil: row.disabilityUntil,
  }
}

/**
 * The facility's employees who left (or only `employeeId`, if they left) and still have data of the 10-year category
 * (paid-out balance adjustments, contract and salary documents; employeeDeletion.ts employeesWithPaidOvertimeData), for
 * the archive's deletion line. A fixed number of queries, however many have left.
 */
function paidOutIds(db: Db, facilityId: number, employeeId?: number): Set<number> {
  const left = db.select({ id: employees.id }).from(employees)
    .where(and(
      eq(employees.facilityId, facilityId), isNotNull(employees.leftOn),
      employeeId === undefined ? undefined : eq(employees.id, employeeId),
    )).all().map(row => row.id)
  return employeesWithPaidOvertimeData(db, left)
}

function toListItem(
  employee: EmployeeRecord, today: IsoDate, withContract: boolean, pin: { hasPin: boolean; pinLocked: boolean }, paidOut: Set<number>,
): EmployeeListItemDto {
  return {
    id: employee.id, name: employee.name, shortName: employee.shortName,
    sortOrder: employee.sortOrder, leftOn: employee.leftOn,
    currentWeeklyMinutes: weeklyMinutesOn(employee.info, today) ?? employee.info.hours[0]?.weeklyMinutes ?? null,
    currentWorkdays: weeklyMinutesOn(employee.info, today) !== null
      ? workdaysOn(employee.info, today)
      : employee.info.hours[0]?.workdays ?? MONDAY_TO_FRIDAY,
    stampVia: employee.stampVia, breakMode: employee.breakMode, flexibleHours: employee.flexibleHours,
    groupId: employee.groupId, birthday: employee.birthday,
    qualification: employee.qualification, staffingShare: employee.staffingShare, ...pin,
    ...(withContract ? { contract: contractOf(employee) } : {}),
    ...(employee.leftOn !== null ? { hasPaidOut: paidOut.has(employee.id) } : {}),
  }
}

function requireName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new ServiceError(400, 'name_required')
  return trimmed
}

/** The employee must belong to the facility; otherwise 404 employee_not_found (other facilities' ids stay unconfirmed). */
export function assertEmployee(db: Db, facilityId: number, id: number): void {
  const row = db.select({ id: employees.id }).from(employees)
    .where(and(eq(employees.id, id), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'employee_not_found')
}

type PinFlags = { hasPin: boolean; pinLocked: boolean }

/** Whether a stamp PIN is set (without one the list shows „PIN fehlt“) and whether it is locked at `now` („PIN gesperrt“). */
function pinFlags(row: { pinHash: string | null; pinLockedUntil: string | null; pinLockLevel: number }, now: Date): PinFlags {
  if (row.pinHash === null) return { hasPin: false, pinLocked: false }
  const lock = pinLockState(row, now)
  return { hasPin: true, pinLocked: lock.pinLockedPermanently || lock.pinLockedUntil !== null }
}

/** The PIN flags of the facility's employees by id. */
function pinFlagsById(db: Db, facilityId: number, now: Date): Map<number, PinFlags> {
  return new Map(db.select({
    id: employees.id, pinHash: employees.pinHash, pinLockedUntil: employees.pinLockedUntil, pinLockLevel: employees.pinLockLevel,
  }).from(employees).where(eq(employees.facilityId, facilityId)).all().map(row => [row.id, pinFlags(row, now)]))
}

export function listEmployees(
  db: Db, facilityId: number, today: IsoDate, viewer: EmployeeViewer, now: Date = new Date(),
): EmployeeListItemDto[] {
  const withContract = mayViewContract(viewer)
  const pins = pinFlagsById(db, facilityId, now)
  const paidOut = paidOutIds(db, facilityId)
  return loadEmployees(db, facilityId)
    .map(employee => toListItem(employee, today, withContract, pins.get(employee.id) ?? { hasPin: false, pinLocked: false }, paidOut))
}

/**
 * One employee with hours, adjustments and leave, and the state of the stamp PIN at `now` (set, locked until, lasting
 * lock). The personnel file's master data only for viewers with the key: `personal` with employees.personal,
 * `sensitive` with employees.sensitive; without it the key is absent from the answer (contract data likewise).
 */
export function getEmployee(
  db: Db, facilityId: number, id: number, today: IsoDate, viewer: EmployeeViewer, now: Date = new Date(),
): EmployeeDetailDto {
  const employee = loadEmployees(db, facilityId).find(candidate => candidate.id === id)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const pin = db.select().from(employees).where(eq(employees.id, id)).get()!
  const permissions = viewer
  return {
    ...toListItem(employee, today, mayViewContract(permissions), pinFlags(pin, now), paidOutIds(db, facilityId, id)),
    hours: db.select().from(employeeHours).where(eq(employeeHours.employeeId, id)).orderBy(asc(employeeHours.validFrom)).all()
      .map(({ id: hoursId, weeklyMinutes, validFrom, workdays }) => ({ id: hoursId, weeklyMinutes, validFrom, workdays })),
    adjustments: db.select().from(balanceAdjustments).where(eq(balanceAdjustments.employeeId, id)).orderBy(asc(balanceAdjustments.date)).all()
      .map(({ id: adjustmentId, date, minutes, reason, paidOut }) => ({ id: adjustmentId, date, minutes, reason, paidOut })),
    // The carry-over shown is the one that counts: after the first year, what was left of the year before. (With
    // „Urlaub nur an Schließtagen“ in a year it is computed from the closures: see leave.ts leaveChain.)
    entitlements: db.select().from(leaveEntitlements).where(eq(leaveEntitlements.employeeId, id)).orderBy(asc(leaveEntitlements.year)).all()
      .map(({ id: entitlementId, year, days }) => {
        const counted = yearEntitlement(db, employee, year)
        return {
          id: entitlementId, year, days, carriedOverDays: counted?.carriedOverDays ?? 0, carriedAutomatically: counted?.carriedAutomatically ?? false,
        }
      }),
    leaveExtraDays: leaveExtraDaysOf(db, id),
    closureOnlyFromYear: pin.closureOnlyFromYear, closureOnlyUntilYear: pin.closureOnlyUntilYear,
    closureOnlyContract: pin.closureOnlyContract, closureOnlyContractDays: pin.closureOnlyContractDays,
    balanceFrom: pin.balanceFrom,
    closuresFrom: closureBookingStart(db, id),
    ...pinLockState(pin, now), pinLockLevel: pin.pinLockLevel,
    restriction: restrictionOf(pin), canRestrict: mayChangeRestricted(permissions),
    ...(can(permissions, 'employees.personal') ? { personal: personalOf(pin) } : {}),
    ...(can(permissions, 'employees.sensitive') ? { sensitive: sensitiveOf(pin) } : {}),
  }
}

/**
 * Creates an employee in the facility; its existing closures are booked for them right away (closures apply to everyone).
 * With „Einarbeitungs-Checkliste“ that checklist is started too (its refusals refuse the whole creation).
 */
export function createEmployee(db: Db, actor: SessionUser, facilityId: number, input: EmployeeInput, now: Date = new Date()): number {
  const name = requireName(input.name)
  const workdays = requireWorkdays(input.workdays ?? MONDAY_TO_FRIDAY)
  const groupId = input.groupId ?? null
  assertGroup(db, facilityId, groupId)
  const birthday = input.birthday ?? null
  if (birthday !== null && !isValidMonthDay(birthday)) throw new ServiceError(400, 'employee_birthday_invalid')
  // The stored „Vertraglicher Urlaubsanspruch“ is never written while „Urlaub nur an Schließtagen“ is on (it counts nowhere).
  if (input.closureOnlyLeave && (input.closureOnlyContract !== undefined || input.closureOnlyContractDays != null)) {
    throw new ServiceError(400, 'closure_only_contract_locked')
  }
  const contract = { closureOnlyContract: 'tvoed' as const, closureOnlyContractDays: null }
  const entryYearDays = input.entryYearVacationDays ?? null
  if (!input.closureOnlyLeave && entryYearDays !== null && input.vacationDays == null) throw new ServiceError(400, 'entry_year_days_without_yearly')
  const entryYear = parseIsoDate(input.validFrom).year
  return db.transaction((tx) => {
    const sortOrder = Math.max(0, ...tx.select({ sortOrder: employees.sortOrder }).from(employees)
      .where(eq(employees.facilityId, facilityId)).all().map(e => e.sortOrder)) + 1
    const employee = tx.insert(employees).values({
      facilityId, name, shortName: input.shortName.trim(), sortOrder, stampVia: input.stampVia ?? 'both', breakMode: input.breakMode ?? 'stamp',
      groupId, birthday, closureOnlyFromYear: input.closureOnlyLeave ? entryYear : null, ...contract, ...namePartsOf(name),
    }).returning().get()
    tx.insert(employeeHours).values({ employeeId: employee.id, weeklyMinutes: input.weeklyMinutes, validFrom: input.validFrom, workdays }).run()
    // „Urlaub nur an Schließtagen“ counts the entitlement from the closures: nothing to record. A partial entry year gets
    // its own value and the yearly value starts the year after (the Übertrag stays with the entry year); the years after
    // that inherit it as always.
    if (!input.closureOnlyLeave && (input.vacationDays != null || input.carriedOverDays != null)) {
      const split = entryYearDays !== null && entryYearDays !== input.vacationDays
      tx.insert(leaveEntitlements).values({
        employeeId: employee.id, year: entryYear,
        days: split ? entryYearDays : input.vacationDays ?? 0, carriedOverDays: input.carriedOverDays ?? 0,
      }).run()
      if (split) tx.insert(leaveEntitlements).values({ employeeId: employee.id, year: entryYear + 1, days: input.vacationDays!, carriedOverDays: 0 }).run()
    }
    if (input.openingBalanceMinutes) {
      tx.insert(balanceAdjustments).values({
        employeeId: employee.id, date: input.validFrom, minutes: input.openingBalanceMinutes, reason: OPENING_BALANCE_REASON,
      }).run()
    }
    bookClosuresFor(tx, actor, employee.id, now)
    if (input.onboardingTemplateId != null) {
      startOnboarding(tx, actor, facilityId, employee.id, {
        templateId: input.onboardingTemplateId, mentorId: input.onboardingMentorId, closingTalkOn: input.onboardingClosingTalkOn,
      }, now)
    }
    return employee.id
  })
}

/**
 * Updates the master data; a birthday must be a valid `MM-DD` (29 February allowed), else 400 employee_birthday_invalid,
 * a qualification one of QUALIFICATIONS (400 qualification_invalid), a share a whole number 0–100 (400
 * staffing_share_invalid); on any error nothing changes.
 *
 * The personnel file's master data come as whole blocks: `personal` needs employees.personal, `sensitive`
 * employees.sensitive in `permissions` (the editor's), else 403 forbidden — whatever the values, even unchanged ones,
 * so a refusal never tells what is stored. Checked like the forms (400 email_invalid, postal_code_invalid,
 * birth_year_invalid — the year with the birthday must form a real date —, disability_degree_invalid, invalid_date);
 * texts are trimmed, empty ones stored as null.
 */
export function updateEmployee(
  db: Db, facilityId: number, id: number, update: EmployeeUpdate, permissions: ReadonlySet<PermissionKey> = new Set(),
  today: IsoDate = todayIso(), actorEmployeeId: number | null = null,
): void {
  assertEmployee(db, facilityId, id)
  const name = requireName(update.name)
  if (update.groupId !== undefined) assertGroup(db, facilityId, update.groupId)
  // The own home group decides what „nur eigene Gruppe“ reaches: only the Träger moves the own record to another group.
  if (update.groupId !== undefined && id === actorEmployeeId && !can(permissions, 'users.providerAccounts')
    && update.groupId !== db.select({ groupId: employees.groupId }).from(employees).where(eq(employees.id, id)).get()!.groupId) {
    throw new ServiceError(403, 'own_account')
  }
  if (update.birthday != null && !isValidMonthDay(update.birthday)) throw new ServiceError(400, 'employee_birthday_invalid')
  const { qualification, staffingShare } = update
  if (qualification != null && !isQualification(qualification)) throw new ServiceError(400, 'qualification_invalid')
  if (staffingShare != null && !(Number.isInteger(staffingShare) && staffingShare >= 0 && staffingShare <= 100)) {
    throw new ServiceError(400, 'staffing_share_invalid')
  }
  if (update.personal !== undefined && !can(permissions, 'employees.personal')) throw new ServiceError(403, 'forbidden')
  if (update.sensitive !== undefined && !can(permissions, 'employees.sensitive')) throw new ServiceError(403, 'forbidden')
  const personal = update.personal === undefined ? undefined : checkedPersonal(db, id, update.personal, update.birthday, today)
  const sensitive = update.sensitive === undefined ? undefined : checkedSensitive(update.sensitive)
  // A new name takes Vorname and Nachname along while they are still the ones split from the old name (never changed
  // by hand, and not deleted with the personal data); the parts it writes come from the name the editor typed.
  const before = db.select({ name: employees.name, firstName: employees.firstName, lastName: employees.lastName })
    .from(employees).where(eq(employees.id, id)).get()!
  const followed = followedNameParts(before, name, personal ?? {})
  db.update(employees)
    .set({
      name, shortName: update.shortName.trim(), leftOn: update.leftOn,
      ...(update.groupId !== undefined ? { groupId: update.groupId } : {}),
      ...(update.birthday !== undefined ? { birthday: update.birthday } : {}),
      ...(qualification !== undefined ? { qualification: qualification as Qualification | null } : {}),
      ...(staffingShare !== undefined ? { staffingShare } : {}),
      ...personal, ...sensitive, ...followed,
    })
    .where(eq(employees.id, id)).run()
}

/** Trimmed text, null when empty. */
const textOrNull = (value: string | null): string | null => value?.trim() || null

function fail(code: string | null): void {
  if (code !== null) throw new ServiceError(400, code)
}

/**
 * The personal block checked and trimmed. The birth year must form a real date with the birthday this update sets
 * (`birthday`, left out = the stored one). Vorname, Nachname and Geschlecht left out stay as they are; a Geschlecht
 * other than GENDERS (or null = keine Angabe) is 400 gender_invalid.
 */
function checkedPersonal(
  db: Db, id: number, input: EmployeePersonalInput, birthday: string | null | undefined, today: IsoDate,
): EmployeePersonalInput {
  const checked: EmployeePersonalInput = {
    birthYear: input.birthYear, street: textOrNull(input.street), postalCode: textOrNull(input.postalCode),
    city: textOrNull(input.city), phone: textOrNull(input.phone), email: textOrNull(input.email),
    ...(input.firstName !== undefined ? { firstName: textOrNull(input.firstName) } : {}),
    ...(input.lastName !== undefined ? { lastName: textOrNull(input.lastName) } : {}),
    ...(input.gender !== undefined ? { gender: input.gender } : {}),
  }
  const day = birthday !== undefined
    ? birthday
    : db.select({ birthday: employees.birthday }).from(employees).where(eq(employees.id, id)).get()!.birthday
  fail(birthYearError(checked.birthYear, day, parseIsoDate(today).year))
  fail(postalCodeError(checked.postalCode))
  fail(emailError(checked.email))
  fail(genderError(checked.gender))
  return checked
}

/**
 * The sensitive block checked and trimmed. Without „Schwerbehinderung“ its details go (degree, „gleichgestellt“,
 * valid until): no special-category data is kept for a „nein“.
 */
function checkedSensitive(input: EmployeeSensitiveDto): EmployeeSensitiveDto {
  const nationality = textOrNull(input.nationality)
  if (!input.disability) {
    return { nationality, disability: false, disabilityDegree: null, disabilityEqual: false, disabilityUntil: null }
  }
  fail(disabilityDegreeError(input.disabilityDegree))
  if (input.disabilityUntil !== null && !isValidIsoDate(input.disabilityUntil)) throw new ServiceError(400, 'invalid_date')
  return {
    nationality, disability: true, disabilityDegree: input.disabilityDegree, disabilityEqual: input.disabilityEqual,
    disabilityUntil: input.disabilityUntil,
  }
}

/**
 * Moves the employee one place up or down within the facility's order. People who already left (`leftOn` before
 * today) are skipped: the staff page shows them apart, so the move swaps with the next person of the active list and
 * the leavers in between keep their places.
 */
export function moveEmployee(db: Db, facilityId: number, id: number, direction: 'up' | 'down', today: IsoDate = todayIso()): void {
  const ordered = loadEmployees(db, facilityId)
  const index = ordered.findIndex(employee => employee.id === id)
  if (index === -1) throw new ServiceError(404, 'employee_not_found')
  const hasLeft = (leftOn: IsoDate | null) => leftOn !== null && leftOn < today
  const step = direction === 'up' ? -1 : 1
  let target = index + step
  if (!hasLeft(ordered[index]!.leftOn)) while (target >= 0 && target < ordered.length && hasLeft(ordered[target]!.leftOn)) target += step
  if (target < 0 || target >= ordered.length) return
  ;[ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!]
  db.transaction((tx) => {
    ordered.forEach((employee, position) => {
      tx.update(employees).set({ sortOrder: position + 1 }).where(eq(employees.id, employee.id)).run()
    })
  })
}

/** Who changes a figure of an employee's balance: role and linked employee (see `assertNotOwnBalance`). */
export type BalanceActor = Pick<SessionUser, 'role' | 'employeeId'>

/**
 * The own weekly hours, balance adjustments and leave entitlement feed the own balance: a Mitarbeiter who was given
 * employee or time rights changes them only for others (403 own_account). The Leitung and the Träger as before.
 */
export function assertNotOwnBalance(actor: BalanceActor | undefined, employeeId: number): void {
  if (!actor || actor.role === 'admin' || actor.role === 'provider') return
  if (actor.employeeId !== null && actor.employeeId === employeeId) throw new ServiceError(403, 'own_account')
}

/** The earliest validFrom of the employee's weekly hours (null without any). */
function firstHoursStart(db: Db, employeeId: number): IsoDate | null {
  return db.select({ validFrom: min(employeeHours.validFrom) }).from(employeeHours)
    .where(eq(employeeHours.employeeId, employeeId)).get()?.validFrom ?? null
}

/**
 * Adds weekly hours from validFrom on (or changes the period starting that day). When this moves the first weekly hours
 * earlier, the facility's closures are booked for the newly covered days (new start up to the old one), as for a new
 * employee: closures apply to everyone, and before there were no working days to book them on. Only empty cells, in the
 * same transaction (bookClosuresBetween); the acting session user is logged as their author.
 */
export function addHours(
  db: Db, facilityId: number, employeeId: number, period: { weeklyMinutes: number; validFrom: IsoDate; workdays?: number },
  actor: SessionUser, now: Date = new Date(),
): void {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const workdays = requireWorkdays(period.workdays ?? MONDAY_TO_FRIDAY)
  db.transaction((tx) => {
    const before = firstHoursStart(tx, employeeId)
    tx.insert(employeeHours).values({ employeeId, weeklyMinutes: period.weeklyMinutes, validFrom: period.validFrom, workdays })
      .onConflictDoUpdate({ target: [employeeHours.employeeId, employeeHours.validFrom], set: { weeklyMinutes: period.weeklyMinutes, workdays } })
      .run()
    if (before !== null && period.validFrom < before) {
      bookClosuresBetween(tx, actor, employeeId, period.validFrom, before, now)
    }
  })
}

/**
 * „Schließzeiten nachtragen“: books all closures of the facility for the employee from the first weekly hours on, in
 * empty cells only (bookClosuresBetween: days with entries stay as they are, someone who moved in only from that day).
 * For records whose hours were moved earlier before closures followed such a change. Same rights as the weekly hours
 * (the route checks time.manage; nobody changes the own account, 403 own_account). Returns the number of days booked.
 */
export function bookMissingClosures(db: Db, actor: SessionUser, facilityId: number, employeeId: number, now: Date = new Date()): number {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  return db.transaction((tx) => {
    const start = closureBookingStart(tx, employeeId)
    return start === null ? 0 : bookClosuresBetween(tx, actor, employeeId, start, null, now)
  })
}

/**
 * The first day „Schließzeiten nachtragen“ books (shown in its confirm text): the first weekly hours, or the day the
 * person moved into the facility when later (bookClosuresBetween); null without weekly hours.
 */
function closureBookingStart(db: Db, employeeId: number): IsoDate | null {
  const start = firstHoursStart(db, employeeId)
  if (start === null) return null
  const since = db.select({ since: employees.facilitySince }).from(employees).where(eq(employees.id, employeeId)).get()?.since
  return since != null && since > start ? since : start
}

/** Earliest „Stundenkonto ab“ accepted. */
const BALANCE_FROM_MIN = '1970-01-01'

/**
 * „Stundenkonto ab“: the hours account counts target and worked time only from the later of this day and the first
 * weekly hours (null = from the first weekly hours; see balanceStart). A real date from 1970 up to a year after today
 * (400 balance_from_invalid / balance_from_out_of_range). Same rights as balance adjustments: nobody changes the own
 * account (403 own_account).
 */
export function setBalanceFrom(
  db: Db, facilityId: number, employeeId: number, balanceFrom: string | null, actor?: BalanceActor, today: IsoDate = todayIso(),
): void {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  if (balanceFrom !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(balanceFrom) || !isValidIsoDate(balanceFrom)) throw new ServiceError(400, 'balance_from_invalid')
    // A year ahead by the calendar; for 29 February the string compare still ends on 28 February of the next year.
    const latest = `${parseIsoDate(today).year + 1}${today.slice(4)}`
    if (balanceFrom < BALANCE_FROM_MIN || balanceFrom > latest) throw new ServiceError(400, 'balance_from_out_of_range')
  }
  db.update(employees).set({ balanceFrom }).where(eq(employees.id, employeeId)).run()
}

export function deleteHours(db: Db, facilityId: number, id: number, actor?: BalanceActor): void {
  const period = db.select({ employeeId: employeeHours.employeeId }).from(employeeHours)
    .innerJoin(employees, eq(employeeHours.employeeId, employees.id))
    .where(and(eq(employeeHours.id, id), eq(employees.facilityId, facilityId))).get()
  if (!period) throw new ServiceError(404, 'hours_not_found')
  assertNotOwnBalance(actor, period.employeeId)
  const count = db.select().from(employeeHours).where(eq(employeeHours.employeeId, period.employeeId)).all().length
  if (count <= 1) throw new ServiceError(409, 'last_hours')
  db.delete(employeeHours).where(eq(employeeHours.id, id)).run()
}

/** Books a balance adjustment; `paidOut` („ausgezahlt“, default no) keeps it for the longer retention period after leaving. */
export function addAdjustment(
  db: Db, facilityId: number, employeeId: number,
  adjustment: { date: IsoDate; minutes: number; reason: string; paidOut?: boolean }, actor?: BalanceActor,
): void {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const reason = adjustment.reason.trim()
  if (!reason) throw new ServiceError(400, 'reason_required')
  db.insert(balanceAdjustments).values({
    employeeId, date: adjustment.date, minutes: adjustment.minutes, reason, paidOut: adjustment.paidOut ?? false,
  }).run()
}

/**
 * Marks a booked balance adjustment „ausgezahlt“ or takes the mark back (spec Löschfristen §2: settable when booking
 * or changing); nothing else of it changes. Only Träger and Leitung (403 forbidden), for an employee of the facility
 * (404 employee_not_found) and one of that employee's adjustments (404 adjustment_not_found).
 */
export function setAdjustmentPaidOut(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, adjustmentId: number, paidOut: boolean,
): void {
  if (!can(actor.permissions, 'time.manage')) throw new ServiceError(403, 'forbidden')
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const changed = db.update(balanceAdjustments).set({ paidOut })
    .where(and(eq(balanceAdjustments.id, adjustmentId), eq(balanceAdjustments.employeeId, employeeId))).run().changes
  if (changed === 0) throw new ServiceError(404, 'adjustment_not_found')
}

/** Deletes a balance booking of one of the facility's employees; other ids are ignored. */
export function deleteAdjustment(db: Db, facilityId: number, id: number, actor?: BalanceActor): void {
  const booking = db.select({ employeeId: balanceAdjustments.employeeId }).from(balanceAdjustments)
    .where(eq(balanceAdjustments.id, id)).get()
  if (booking) assertNotOwnBalance(actor, booking.employeeId)
  db.delete(balanceAdjustments).where(and(
    eq(balanceAdjustments.id, id),
    inArray(balanceAdjustments.employeeId, db.select({ id: employees.id }).from(employees).where(eq(employees.facilityId, facilityId))),
  )).run()
}

export function setEntitlement(
  db: Db, facilityId: number, employeeId: number, year: number, value: { days: number; carriedOverDays: number },
  actor?: BalanceActor,
): void {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  if (closureOnlyIn(closureOnlyYearsOf(db, employeeId), year)) throw new ServiceError(400, 'closure_only_entitlement', { year })
  const existing = db.select().from(leaveEntitlements)
    .where(and(eq(leaveEntitlements.employeeId, employeeId), eq(leaveEntitlements.year, year))).get()
  if (existing) {
    db.update(leaveEntitlements).set(value).where(eq(leaveEntitlements.id, existing.id)).run()
  }
  else {
    db.insert(leaveEntitlements).values({ employeeId, year, ...value }).run()
  }
}

function closureOnlyYearsOf(db: Db, employeeId: number): ClosureOnlyYears {
  return db.select({ closureOnlyFromYear: employees.closureOnlyFromYear, closureOnlyUntilYear: employees.closureOnlyUntilYear })
    .from(employees).where(eq(employees.id, employeeId)).get() ?? { closureOnlyFromYear: null, closureOnlyUntilYear: null }
}

/**
 * „Urlaub nur an Schließtagen“ on or off from `year` on (404 employee_not_found): from that year on the entitlement is
 * counted from the closures (shared/domain/closureOnlyLeave.ts), or again read from the recorded entitlements, which stay
 * stored meanwhile; the years before stay as they are (switchClosureOnly). Switching on again after a gap of a year or
 * more after an earlier period is refused (400 closure_only_gap with the last year of that period: only one period is
 * stored). Closures in „Urlaub“ mode stay booked as they are; those in „Schließtag“ mode follow the new years from today
 * on (from 1 January of `year` when later; rebookClosureDaysOf): in a year of the setting such a day is an ordinary
 * working day, so its „Schließtag“ entries are removed; switched off, it is booked again into the empty cells. Past days
 * keep what they hold. Same rules as setEntitlement (the route checks employees.edit; a Mitarbeiter with that right not
 * for the own record, 403 own_account).
 */
export function setClosureOnlyLeave(
  db: Db, facilityId: number, employeeId: number, enabled: boolean, year: number, actor: SessionUser, now: Date = new Date(),
): ClosureOnlyYears {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const current = closureOnlyYearsOf(db, employeeId)
  const next = switchClosureOnly(current, enabled, year)
  if (!next) throw new ServiceError(400, 'closure_only_gap', { year: current.closureOnlyUntilYear })
  const today = todayIso(now)
  const from = `${year}-01-01` > today ? `${year}-01-01` : today
  db.transaction((tx) => {
    tx.update(employees).set(next).where(eq(employees.id, employeeId)).run()
    rebookClosureDaysOf(tx, actor, employeeId, from, now)
  })
  return next
}

/**
 * Deprecated: the stored „Vertraglicher Urlaubsanspruch“ (shared/domain/closureOnlyLeave.ts ClosureOnlyContract): „nach
 * TVöD“, an own value of days per year (400 closure_only_contract_days without a valid one: 0–60, whole or half days) or
 * only the statutory minimum. It counts nowhere any more (the entitlement of „Urlaub nur an Schließtagen“ is the closure
 * days, at least the statutory minimum); the value is only kept, and it is read-only while the setting is on in the
 * current year or a later one (400 closure_only_contract_locked, the stored value stays). Do not build on it; the columns
 * can go with a later migration. Same rules as setClosureOnlyLeave (404 employee_not_found, own_account).
 */
export function setClosureOnlyContract(
  db: Db, facilityId: number, employeeId: number, value: ClosureOnlyContractSetting, actor?: BalanceActor, now: Date = new Date(),
): ClosureOnlyContractSetting {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const years = closureOnlyYearsOf(db, employeeId)
  if (years.closureOnlyFromYear !== null && (years.closureOnlyUntilYear === null || years.closureOnlyUntilYear >= parseIsoDate(todayIso(now)).year)) {
    throw new ServiceError(400, 'closure_only_contract_locked')
  }
  const next = closureOnlyContractOf({ closureOnlyContract: value.closureOnlyContract, closureOnlyContractDays: value.closureOnlyContractDays })
  db.update(employees).set(next).where(eq(employees.id, employeeId)).run()
  return next
}

/** The checked setting: the own value only with 'own' (400 closure_only_contract_days without a valid one: 0–60, half days). */
export function closureOnlyContractOf(value: { closureOnlyContract?: ClosureOnlyContract; closureOnlyContractDays?: number | null }): ClosureOnlyContractSetting {
  const closureOnlyContract = value.closureOnlyContract ?? 'tvoed'
  const days = closureOnlyContract === 'own' ? value.closureOnlyContractDays ?? null : null
  if (closureOnlyContract === 'own' && (days === null || !isValidContractDays(days))) {
    throw new ServiceError(400, 'closure_only_contract_days')
  }
  return { closureOnlyContract, closureOnlyContractDays: days }
}

/**
 * Deletes the entitlement record of one year (404 employee_not_found / entitlement_not_found). Afterwards the year
 * inherits the last earlier record, or has none; entered leave days stay in the plan. Same rules as setEntitlement.
 */
export function deleteEntitlement(db: Db, facilityId: number, employeeId: number, year: number, actor?: BalanceActor): void {
  assertEmployee(db, facilityId, employeeId)
  assertNotOwnBalance(actor, employeeId)
  const removed = db.delete(leaveEntitlements)
    .where(and(eq(leaveEntitlements.employeeId, employeeId), eq(leaveEntitlements.year, year))).run().changes
  if (removed === 0) throw new ServiceError(404, 'entitlement_not_found')
}

/**
 * Contract data of an employee; only the Träger may change it (checked by the route). „befristet bis“ left out stays,
 * a given one must be a real date (400 invalid_date). „Ausbildung/Studium hier bis“ and „Anerkennungsjahr zählt als
 * Stufe 1“ left out stay; the training end is a real date from 1970 up to a year after today (400
 * training_until_invalid, see isPlausibleTrainingUntil), and without one the recognition year is stored as not counting.
 * „Stufe 1 beginnt am“ left out stays; a given one is checked like the training end (400 level_one_since_invalid).
 * „Probezeit bis“ left out stays; a given one is a real date from 1970 to 2100 (400 probation_until_invalid; the hints
 * of shared/domain/probation.ts never block). The pay group is one of PAY_GROUPS, or an old one (S 10) only while it is
 * the one stored, so saving other fields never changes it silently (400 invalid_pay_group).
 */
export function setContract(db: Db, facilityId: number, id: number, contract: EmployeeContractInput, today: IsoDate = todayIso()): void {
  assertEmployee(db, facilityId, id)
  if (contract.trainingUntil != null && !isPlausibleTrainingUntil(contract.trainingUntil, today)) {
    throw new ServiceError(400, 'training_until_invalid')
  }
  if (contract.levelOneSince != null && !isPlausibleTrainingUntil(contract.levelOneSince, today)) {
    throw new ServiceError(400, 'level_one_since_invalid')
  }
  if (contract.probationUntil != null && !isPlausibleProbationUntil(contract.probationUntil)) {
    throw new ServiceError(400, 'probation_until_invalid')
  }
  const storedPayGroup = db.select({ payGroup: employees.payGroup }).from(employees).where(eq(employees.id, id)).get()!.payGroup
  if (!isAllowedPayGroup(contract.payGroup, storedPayGroup)) throw new ServiceError(400, 'invalid_pay_group')
  const jobOther = contract.jobKey === 'other' ? contract.jobOther?.trim() || null : null
  if (contract.payLevel !== null && (contract.payLevel < 1 || contract.payLevel > 6)) throw new ServiceError(400, 'invalid_pay_level')
  if (contract.fixedTermUntil != null && !isValidIsoDate(contract.fixedTermUntil)) throw new ServiceError(400, 'invalid_date')
  const personnelNumber = contract.personnelNumber?.trim() || null
  if (personnelNumber !== null && db.select().from(employees)
    .where(and(eq(employees.personnelNumber, personnelNumber), ne(employees.id, id))).get()) {
    throw new ServiceError(409, 'personnel_number_taken')
  }
  const current = db.select({ trainingUntil: employees.trainingUntil, recognitionYearCounts: employees.recognitionYearCounts })
    .from(employees).where(eq(employees.id, id)).get()!
  const trainingUntil = contract.trainingUntil === undefined ? current.trainingUntil : contract.trainingUntil
  const recognitionYearCounts = trainingUntil !== null && (contract.recognitionYearCounts ?? current.recognitionYearCounts)
  db.update(employees).set({ ...contract, personnelNumber, jobOther, trainingUntil, recognitionYearCounts }).where(eq(employees.id, id)).run()
}

/**
 * Time tracking options of an employee, set by the Leitung: where to clock in and out, how breaks count and „Flexible
 * Arbeitszeit“ (left out: unchanged). Returns whether „Flexible Arbeitszeit“ changed (the route logs it).
 */
export function setStampingOptions(
  db: Db, facilityId: number, id: number, options: { stampVia: StampChannel; breakMode: BreakMode; flexibleHours?: boolean },
  permissions: ReadonlySet<PermissionKey> = new Set(), actorEmployeeId: number | null = null,
): { flexibleChanged: boolean } {
  assertEmployee(db, facilityId, id)
  // Stamping channel, break mode and „Flexible Arbeitszeit“ feed the credited time: only the Träger changes them on the
  // own record.
  if (id === actorEmployeeId && !can(permissions, 'users.providerAccounts')) throw new ServiceError(403, 'own_account')
  const before = db.select({ flexibleHours: employees.flexibleHours }).from(employees).where(eq(employees.id, id)).get()!.flexibleHours
  db.update(employees).set(options).where(eq(employees.id, id)).run()
  return { flexibleChanged: options.flexibleHours !== undefined && options.flexibleHours !== before }
}

/**
 * The Träger moves an employee to another facility (their home facility changes) as of today. Hours, leave, balances
 * and entries stay attached to the employee and from now on show in the new facility; the earlier days count as planned
 * by the old one (facilitySince), so the new facility never treats them as its own unreleased changes. Closures change
 * from today on: the old facility's are removed, the new facility's are booked (same rules as for a new employee).
 * The employee's Mitarbeiter account follows automatically; a linked Leitung or tablet account is moved along.
 * Records of mandatory appointments are re-pointed to the new facility's kinds; trainings stay with the employee. Staff
 * talks and their forms move to the new facility, and so do the accident reports about the employee. The person leaves
 * the lists of the old facility's appointments (dropEventLinksOnMove). Phone and e-mail
 * still on the hired application record (Bewerbungen & Hospitationen, kept there when the hiring user could not write
 * the personal data) leave the old facility: see settleApplicationContact. Recorded inspections (Pflichtdokumente „nur
 * Einsicht vermerken“) go to the new facility's matching type or are removed (moveInspectionRecords); the removed ones
 * whose folder the mover may use are returned for the notice.
 */
export function moveEmployeeToFacility(
  db: Db, actor: SessionUser, employeeId: number, facilityId: number, now: Date = new Date(),
): EmployeeMoveResultDto {
  const employee = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  if (!db.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, facilityId)).get()) {
    throw new ServiceError(404, 'facility_not_found')
  }
  if (employee.facilityId === facilityId) return { ok: true, inspectionsRemoved: [] }
  const today = todayIso(now)
  return db.transaction((tx) => {
    unbookClosuresFrom(tx, actor, employeeId, employee.facilityId, today, now)
    const sortOrder = (tx.select({ value: max(employees.sortOrder) }).from(employees)
      .where(eq(employees.facilityId, facilityId)).get()?.value ?? 0) + 1
    // Groups belong to a facility: the home group goes (and the stale entry groups below).
    tx.update(employees).set({ facilityId, sortOrder, facilitySince: today, groupId: null }).where(eq(employees.id, employeeId)).run()
    tx.update(users).set({ facilityId })
      .where(and(eq(users.employeeId, employeeId), inArray(users.role, ['admin', 'terminal']))).run()
    // Home entries hold the old facility's group ids, which mean nothing in the new plan: all of them go, earlier days
    // included (those cells now show in the new facility's plan). Help-outs elsewhere keep their plan's group.
    tx.update(entries).set({ groupId: null }).where(and(eq(entries.employeeId, employeeId), isNull(entries.helpFacilityId))).run()
    // Helping out in the new home is no help-out any more: those entries become home entries and keep their group, which
    // belongs to the new facility (help-outs elsewhere stay).
    tx.delete(helpOuts).where(and(eq(helpOuts.employeeId, employeeId), eq(helpOuts.facilityId, facilityId))).run()
    tx.update(entries).set({ helpFacilityId: null })
      .where(and(eq(entries.employeeId, employeeId), eq(entries.helpFacilityId, facilityId))).run()
    moveRequirementRecords(tx, employeeId, facilityId)
    const inspectionsRemoved = moveInspectionRecords(tx, actor, employeeId, facilityId, now)
    moveOnboarding(tx, actor, employeeId, facilityId, now)
    moveStaffTalks(tx, employeeId, facilityId)
    moveEmployeeAccidents(tx, employeeId, facilityId)
    // Bezugserzieher must belong to the child's facility: the children of the old facility lose this one.
    tx.update(children).set({ keyEducatorId: null }).where(eq(children.keyEducatorId, employeeId)).run()
    // Named for appointments of the old facility („Bestimmte Personen“): those links go.
    dropEventLinksOnMove(tx, employeeId, employee.facilityId)
    settleApplicationContact(tx, actor, employeeId)
    bookClosuresFor(tx, actor, employeeId, now, today)
    return { ok: true as const, inspectionsRemoved }
  })
}

/**
 * A hired applicant's record stays in the old facility with its kind, days and link only; phone and e-mail left on it
 * (the hiring user could not write „Anschrift und Kontakt“) go. A mover with employees.personal first copies them into
 * the employee's personal data where that is still empty; without that right they are only cleared (the old facility
 * must not keep them, and the mover may not write them).
 */
function settleApplicationContact(tx: Db, actor: SessionUser, employeeId: number): void {
  const stubs = tx.select({ id: applicantVisits.id, phone: applicantVisits.phone, email: applicantVisits.email }).from(applicantVisits)
    .where(and(eq(applicantVisits.employeeId, employeeId), eq(applicantVisits.status, 'hired'))).all()
    .filter(stub => stub.phone !== '' || stub.email !== '')
  if (stubs.length === 0) return
  if (can(actor.permissions, 'employees.personal')) {
    const person = tx.select({ phone: employees.phone, email: employees.email }).from(employees).where(eq(employees.id, employeeId)).get()!
    const phone = person.phone ?? stubs.find(stub => stub.phone !== '')?.phone ?? null
    const email = person.email ?? stubs.find(stub => stub.email !== '')?.email ?? null
    tx.update(employees).set({ phone, email }).where(eq(employees.id, employeeId)).run()
  }
  tx.update(applicantVisits).set({ phone: '', email: '' }).where(inArray(applicantVisits.id, stubs.map(stub => stub.id))).run()
}
