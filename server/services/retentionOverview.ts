import { and, eq, inArray, isNotNull, lt, ne } from 'drizzle-orm'
import { CHILD_ACCIDENT_RETENTION_YEARS, childPurgeDate, childStatus, purgeDate } from '../../shared/domain/children'
import { can } from '../../shared/domain/permissions'
import { inspectionDeadline, inspectionOverdue } from '../../shared/domain/requiredDocuments'
import {
  oldMonthDueFrom, oldRowsBefore, retentionDueDates, waitlistDeletableFrom, waitlistStart, type RetentionSettings,
} from '../../shared/domain/retention'
import type { IsoDate } from '../../shared/domain/types'
import {
  addMonths, applicantDeletableFrom, applicantLastActivity, infoVisitDeletableFrom,
} from '../../shared/domain/visits'
import type {
  PlannedMoveTargetDto, RetentionDeleteResult, RetentionItemCategory, RetentionItemDeleteResult, RetentionItemDto, RetentionItemKind, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  applicantVisitDays, applicantVisits, cashBoxes, childAttendanceDays, children, employeeHours, employees, facilities, infoVisits,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { EMPLOYEE_HEALTH_AREA } from '../../shared/domain/accessLog'
import { logAccess } from './accessLog'
import { getChildRetentionYears } from './appSettings'
import { bemDeletableDates, deleteDueBemProcesses, employeesWithBem } from './bem'
import { deleteDueMaternityCases, employeesWithMaternity, maternityDeletableDates } from './maternity'
import { boxDeletableFrom } from './cashBoxes'
import { lastChildAccidents } from './childAccidentRetention'
import { removeArchivedBox } from './cashPurge'
import { deleteChild } from './children'
import { lostMoveDetail, plannedMoveTargets } from './plannedMoveRows'
import {
  categoryHasData, deleteCategories, deleteEmployeeRow, foreignKeyViolations, isForeignKeyError, referencingTables, RETENTION_CATEGORIES,
  type RetentionCategory,
} from './employeeDeletion'
import { deleteOldMonth, OLD_ROW_KINDS, OLD_ROW_YEARS, oldRowsOf, oldRowTables, type OldRowKind } from './retentionOldRows'
import { getRetentionSettings } from './retentionSettings'
import { finishedSignRequests, removeSignRequest, type SignRequestRetentionRow } from './signRequestRecords'

const ITEM_CATEGORIES: readonly RetentionItemCategory[] = [...RETENTION_CATEGORIES, 'record']
const KIND_ORDER: Record<RetentionItemKind, number> = {
  employee: 0, child: 1, waitlist: 2, cash: 3, signRequest: 4, infoVisit: 5, applicant: 6, attendance: 7, staffTime: 8, teamMeetings: 9, groupBook: 10, hygiene: 11,
}

type PlainKind = Exclude<RetentionItemKind, 'employee'>
type ItemKey =
  | { kind: 'employee'; id: number; category: RetentionItemCategory }
  | { kind: PlainKind; id: number }

const KEY_PATTERN = /^(?:employee:([1-9]\d{0,15}):([A-Za-z]+)|(child|cash|signRequest|infoVisit|applicant|waitlist|attendance|staffTime|teamMeetings|groupBook|hygiene):([1-9]\d{0,15}))$/

const isOldRowKind = (kind: RetentionItemKind): kind is OldRowKind => (OLD_ROW_KINDS as readonly string[]).includes(kind)

/**
 * `employee:<id>:<category>`, `child:<id>`, `cash:<id>`, `signRequest:<id>`, `infoVisit:<id>`, `applicant:<id>`,
 * `waitlist:<childId>` or the old rows of a facility (`attendance:<facilityId>`, `staffTime:`, `teamMeetings:`,
 * `groupBook:`, `hygiene:`); anything else is 400 retention_key_invalid.
 */
function parseKey(key: string): ItemKey {
  const match = KEY_PATTERN.exec(key)
  const id = Number(match?.[1] ?? match?.[4])
  if (!match || !Number.isSafeInteger(id)) throw new ServiceError(400, 'retention_key_invalid')
  if (match[3]) return { kind: match[3] as PlainKind, id }
  const category = match[2] as RetentionItemCategory
  if (!ITEM_CATEGORIES.includes(category)) throw new ServiceError(400, 'retention_key_invalid')
  return { kind: 'employee', id, category }
}

/** Facility names, the retention settings per facility and the child retention, each read once per request. */
interface Context {
  today: IsoDate
  facilityName: (id: number) => string
  settings: (facilityId: number) => RetentionSettings
  childYears: () => number
}

function context(db: Db, today: IsoDate): Context {
  const names = new Map(db.select({ id: facilities.id, name: facilities.name }).from(facilities).all().map(row => [row.id, row.name]))
  const settings = new Map<number, RetentionSettings>()
  let childYears: number | null = null
  return {
    today,
    facilityName: id => names.get(id) ?? '',
    settings: (facilityId) => {
      if (!settings.has(facilityId)) settings.set(facilityId, getRetentionSettings(db, facilityId))
      return settings.get(facilityId)!
    },
    childYears: () => childYears ??= getChildRetentionYears(db),
  }
}

type EmployeeRow = { id: number; name: string; facilityId: number; leftOn: IsoDate; restrictedOn: string | null }
type EmployeeSummary = { id: number; name: string; facilityId: number; leftOn: IsoDate | null; restrictedOn: string | null }
const EMPLOYEE_COLUMNS = {
  id: employees.id, name: employees.name, facilityId: employees.facilityId, leftOn: employees.leftOn, restrictedOn: employees.restrictedOn,
}

/**
 * A child or employee with a Sperrvermerk (Art. 18 DSGVO): the item stays listed, but „gesperrt (Sperrvermerk) – nicht
 * löschbar“ – never due (not in „Jetzt löschbar“, „Alle fälligen löschen“ or the reminder), never past a deadline, and
 * removeItem refuses it (409 child_restricted / employee_restricted) until the Träger lifts the mark.
 */
function onHold(item: RetentionItemDto, restrictedOn: string | null): RetentionItemDto {
  if (restrictedOn === null) return item
  return { ...item, restrictionHold: true, due: false, ...(item.inspection ? { inspection: { ...item.inspection, overdue: false } } : {}) }
}

/**
 * While a Lohnbüro keeps the payroll records (the default), „Lohn und Steuer“ is part of the personal data: no item of
 * its own, the personal data's item holds it and deletes it along (categoriesOf). Without one it is an item of its own,
 * due 6 years after the end of the leaving year.
 */
function withPayroll(hasData: Record<RetentionCategory, boolean>, settings: RetentionSettings): Record<RetentionCategory, boolean> {
  if (!settings.payrollOffice) return hasData
  return { ...hasData, immediate: hasData.immediate || hasData.payroll, payroll: false }
}

/** The categories deleting an item removes: the personal data with „Lohn und Steuer“ while a Lohnbüro keeps those. */
function categoriesOf(category: RetentionCategory, settings: RetentionSettings): RetentionCategory[] {
  return category === 'immediate' && settings.payrollOffice ? ['immediate', 'payroll'] : [category]
}

/**
 * The items of an employee with a leaving day: one per category that holds data (categoryHasData), from its due date
 * (retentionDueDates with the facility's periods), and the record, due once no other category holds data. Nothing is
 * due before the day after leaving.
 */
function employeeItems(db: Db, employee: EmployeeRow, ctx: Context): RetentionItemDto[] {
  const hasData = withPayroll(categoryHasData(db, employee.id), ctx.settings(employee.facilityId))
  const dueDates = retentionDueDates(employee.leftOn, ctx.settings(employee.facilityId))
  const left = employee.leftOn < ctx.today
  const item = (category: RetentionItemCategory, deletableFrom: IsoDate | null, due: boolean): RetentionItemDto => ({
    key: `employee:${employee.id}:${category}`, kind: 'employee', category, facilityId: employee.facilityId,
    facilityName: ctx.facilityName(employee.facilityId), name: employee.name, deletableFrom, due,
  })
  const items: RetentionItemDto[] = [
    ...RETENTION_CATEGORIES.filter(category => hasData[category]).flatMap((category) => {
      if (category === 'bem') {
        const bem = bemItem(db, employee, ctx)
        return bem ? [bem] : []
      }
      if (category === 'maternity') {
        const maternity = maternityItem(db, employee, ctx)
        return maternity ? [maternity] : []
      }
      if (category === 'inspection') {
        // From the day after leaving, gone by the deadline (§ 72a Abs. 5 SGB VIII); overdue items come first, in red.
        const { deletableFrom, deleteBy } = inspectionDeadline(employee.leftOn, startedOn(db, employee.id))
        const due = left && deletableFrom <= ctx.today
        return [{ ...item(category, deletableFrom, due), inspection: { deleteBy, overdue: due && inspectionOverdue(deleteBy, ctx.today) } }]
      }
      return [item(category, dueDates[category], left && dueDates[category] <= ctx.today)]
    }),
    item('record', null, left && RETENTION_CATEGORIES.every(category => !hasData[category])),
  ]
  return items.map(one => onHold(one, employee.restrictedOn))
}

/**
 * The day the activity began, for „not taken up“ (inspectionDeadline): „beschäftigt seit“ of the contract data,
 * else the first weekly hours (as „Einstellen“ of an applicant enters them); null without either.
 */
function startedOn(db: Db, employeeId: number): IsoDate | null {
  const employed = db.select({ since: employees.employedSince }).from(employees).where(eq(employees.id, employeeId)).get()?.since ?? null
  if (employed !== null) return employed
  const first = db.select({ validFrom: employeeHours.validFrom }).from(employeeHours).where(eq(employeeHours.employeeId, employeeId))
    .orderBy(employeeHours.validFrom).limit(1).get()
  return first?.validFrom ?? null
}

/**
 * „BEM-Unterlagen“ of an employee, whether still there or left: each process may be deleted the BEM years after it
 * ended (a running one of someone who left: after the leaving day; bemDeletableFrom). The item shows the earliest such
 * day and is due once one process may go; deleting it removes only the processes due (deleteDueBemProcesses). null
 * while no process has ended.
 */
function bemItem(db: Db, employee: EmployeeSummary, ctx: Context): RetentionItemDto | null {
  const [first] = bemDeletableDates(db, employee.id, employee.leftOn, ctx.today, ctx.settings(employee.facilityId).bemYears)
  if (first === undefined) return null
  return onHold({
    key: `employee:${employee.id}:bem`, kind: 'employee', category: 'bem', facilityId: employee.facilityId,
    facilityName: ctx.facilityName(employee.facilityId), name: employee.name, deletableFrom: first.from,
    bem: { endedOn: first.endedOn, employed: employee.leftOn === null || employee.leftOn >= ctx.today }, due: first.from <= ctx.today,
  }, employee.restrictedOn)
}

/**
 * „Mutterschutz-Unterlagen“ of an employee, whether still there or left: each case may be deleted the Mutterschutz years
 * (default 2, § 27 Abs. 5 MuSchG) after it ended (maternityLastDay; a running one of someone who left: after the leaving
 * day). Like the BEM item: the earliest such day, due once one case may go; deleting removes only the cases due.
 */
function maternityItem(db: Db, employee: EmployeeSummary, ctx: Context): RetentionItemDto | null {
  const [first] = maternityDeletableDates(db, employee.id, employee.leftOn, ctx.today, ctx.settings(employee.facilityId).maternityYears)
  if (first === undefined) return null
  return onHold({
    key: `employee:${employee.id}:maternity`, kind: 'employee', category: 'maternity', facilityId: employee.facilityId,
    facilityName: ctx.facilityName(employee.facilityId), name: employee.name, deletableFrom: first.from,
    maternity: { endedOn: first.endedOn, employed: employee.leftOn === null || employee.leftOn >= ctx.today }, due: first.from <= ctx.today,
  }, employee.restrictedOn)
}

/** The Mutterschutz items of employees who have not left (before today): those of the others come with employeeItems. */
function activeMaternityItems(db: Db, ctx: Context): RetentionItemDto[] {
  const ids = employeesWithMaternity(db)
  if (ids.length === 0) return []
  return db.select(EMPLOYEE_COLUMNS).from(employees).where(inArray(employees.id, ids)).all()
    .filter(employee => employee.leftOn === null || employee.leftOn >= ctx.today)
    .flatMap(employee => maternityItem(db, employee, ctx) ?? [])
}

/** The BEM items of employees who have not left (before today): those of the others come with employeeItems. */
function activeBemItems(db: Db, ctx: Context): RetentionItemDto[] {
  const ids = employeesWithBem(db)
  if (ids.length === 0) return []
  return db.select(EMPLOYEE_COLUMNS).from(employees).where(inArray(employees.id, ids)).all()
    .filter(employee => employee.leftOn === null || employee.leftOn >= ctx.today)
    .flatMap(employee => bemItem(db, employee, ctx) ?? [])
}

type ChildRow = { id: number; facilityId: number; firstName: string; lastName: string; leftOn: IsoDate; restrictedOn: string | null }

/**
 * An archived record, deletable from purgeDate with the Träger's child retention, but not before its newest accident
 * report is 5 years old (childPurgeDate, DGUV Vorschrift 1 § 24 Abs. 6): then `accidentHold` says so. `plannedMove`: a
 * move still planned, which would go with the record (named before deleting).
 */
function childItem(child: ChildRow, lastAccident: IsoDate | null, plannedMove: PlannedMoveTargetDto | undefined, ctx: Context): RetentionItemDto {
  const deletableFrom = childPurgeDate(child.leftOn, ctx.childYears(), lastAccident)
  return onHold({
    key: `child:${child.id}`, kind: 'child', category: null, facilityId: child.facilityId,
    facilityName: ctx.facilityName(child.facilityId), name: `${child.firstName} ${child.lastName}`, deletableFrom,
    ...(deletableFrom > purgeDate(child.leftOn, ctx.childYears()) ? { accidentHold: true } : {}),
    ...(plannedMove && { plannedMove }),
    due: child.leftOn < ctx.today && deletableFrom <= ctx.today,
  }, child.restrictedOn)
}

type BoxRow = { id: number; facilityId: number; name: string }

/** An archived box, deletable from its deletableFrom as the cash page shows it (null: no entries or history, due). */
function cashItem(db: Db, box: BoxRow, ctx: Context): RetentionItemDto {
  const deletableFrom = boxDeletableFrom(db, box.facilityId, box.id)
  return {
    key: `cash:${box.id}`, kind: 'cash', category: null, facilityId: box.facilityId, facilityName: ctx.facilityName(box.facilityId),
    name: box.name, deletableFrom, due: deletableFrom === null || deletableFrom <= ctx.today,
  }
}

/**
 * A finished request to sign (Zum Unterschreiben senden) with its sent PDF, deletable one year after its last recipient
 * finished; deleting it keeps the records of signatures and declines (removeSignRequest).
 */
function signRequestItem(row: SignRequestRetentionRow, ctx: Context): RetentionItemDto {
  return {
    key: `signRequest:${row.id}`, kind: 'signRequest', category: null, facilityId: row.facilityId, facilityName: ctx.facilityName(row.facilityId),
    name: row.title, deletableFrom: row.deletableFrom, due: row.deletableFrom <= ctx.today,
  }
}

type InfoVisitRow = { id: number; facilityId: number; familyName: string; visitDate: IsoDate; status: string }

/** An info visit not taken over as a Vormerkung (open or declined), deletable the Träger's months after the visit day. */
function infoVisitItem(row: InfoVisitRow, ctx: Context): RetentionItemDto {
  const deletableFrom = infoVisitDeletableFrom(row.visitDate, ctx.settings(row.facilityId).infoVisitMonths)
  return {
    key: `infoVisit:${row.id}`, kind: 'infoVisit', category: null, facilityId: row.facilityId, facilityName: ctx.facilityName(row.facilityId),
    name: row.familyName, deletableFrom, due: deletableFrom <= ctx.today,
  }
}

type ApplicantRow = { id: number; facilityId: number; name: string; status: string; declinedAt: IsoDate | null; updatedAt: string }

/**
 * An applicant not hired: declined, deletable the Träger's months after the refusal; open without any activity
 * (applicantLastActivity: last change or last day) for the Träger's openApplicantMonths, due from then on („ohne Abschluss“; not
 * listed before). null for a hired one (it goes with the personnel file) and an open one with recent activity.
 */
function applicantItem(db: Db, row: ApplicantRow, ctx: Context): RetentionItemDto | null {
  let deletableFrom: IsoDate
  let applicantState: 'declined' | 'open'
  let quietMonths: number | undefined
  if (row.status === 'declined' && row.declinedAt !== null) {
    deletableFrom = applicantDeletableFrom(row.declinedAt, ctx.settings(row.facilityId).applicantMonths)
    applicantState = 'declined'
  }
  else if (row.status === 'open') {
    const days = db.select({ date: applicantVisitDays.date }).from(applicantVisitDays).where(eq(applicantVisitDays.visitId, row.id)).all()
    quietMonths = ctx.settings(row.facilityId).openApplicantMonths
    deletableFrom = addMonths(applicantLastActivity(row.updatedAt, days.map(day => day.date)), quietMonths)
    if (deletableFrom > ctx.today) return null
    applicantState = 'open'
  }
  else {
    return null
  }
  return {
    key: `applicant:${row.id}`, kind: 'applicant', category: null, facilityId: row.facilityId, facilityName: ctx.facilityName(row.facilityId),
    name: row.name, deletableFrom, applicantState, ...(quietMonths === undefined ? {} : { quietMonths }), due: deletableFrom <= ctx.today,
  }
}

type WaitlistRow = {
  id: number; facilityId: number; firstName: string; lastName: string; plannedEntryDate: IsoDate | null; waitlistedOn: IsoDate | null; createdAt: string
  restrictedOn: string | null
}

/**
 * A Vormerkung (never admitted): the whole record, the Träger's months after the desired start (else the waitlist day,
 * else the day it was created; waitlistDeletableFrom); not before an accident report about it is 5 years old (as an
 * archived record). Listed from WAITLIST_PREVIEW_MONTHS before that day.
 */
function waitlistItem(row: WaitlistRow, lastAccident: IsoDate | null, attended: boolean, ctx: Context): RetentionItemDto {
  const waitlistFrom = waitlistDeletableFrom(row, ctx.settings(row.facilityId).waitlistMonths)
  const accident = lastAccident === null ? null : purgeDate(lastAccident, CHILD_ACCIDENT_RETENTION_YEARS)
  const deletableFrom = accident !== null && accident > waitlistFrom ? accident : waitlistFrom
  const from = row.plannedEntryDate !== null ? 'desiredStart' : row.waitlistedOn !== null ? 'waitlisted' : 'created'
  return onHold({
    key: `waitlist:${row.id}`, kind: 'waitlist', category: null, facilityId: row.facilityId, facilityName: ctx.facilityName(row.facilityId),
    name: `${row.firstName} ${row.lastName}`, deletableFrom,
    waitlist: { from, date: waitlistStart(row) },
    ...(deletableFrom > waitlistFrom ? { accidentHold: true } : {}),
    // A Vormerkung with attendance did come (its status is wrong): never deleted here, like the manual delete
    // (child_has_attendance) – listed with the reason, to be checked in the record.
    ...(attended ? { attendanceHold: true } : {}),
    due: deletableFrom <= ctx.today && !attended,
  }, row.restrictedOn)
}

/** The children of `ids` with a day in the attendance list (a Vormerkung with one is no Vormerkung: waitlistItem). */
function attendedChildren(db: Db, ids: readonly number[]): Set<number> {
  const attended = new Set<number>()
  for (let start = 0; start < ids.length; start += 500) {
    const chunk = ids.slice(start, start + 500)
    for (const row of db.selectDistinct({ id: childAttendanceDays.childId }).from(childAttendanceDays).where(inArray(childAttendanceDays.childId, chunk)).all()) {
      attended.add(row.id)
    }
  }
  return attended
}

/**
 * Vormerkungen not due yet are listed under „Später löschbar“ only from this many months before their day: a waiting
 * list of years would otherwise fill the page.
 */
const WAITLIST_PREVIEW_MONTHS = 3

const WAITLIST_COLUMNS = {
  id: children.id, facilityId: children.facilityId, firstName: children.firstName, lastName: children.lastName,
  plannedEntryDate: children.plannedEntryDate, waitlistedOn: children.waitlistedOn, createdAt: children.createdAt,
  restrictedOn: children.restrictedOn,
}

/**
 * The old rows of one kind in a facility (server/services/retentionOldRows.ts): one item while rows are due – dated
 * before the first day of today's month, the facility's years earlier – with their number; `deletableFrom` the day the
 * oldest month came due. null while nothing is due (rows that are not due yet are not listed: they always come).
 */
function oldRowsItem(db: Db, kind: OldRowKind, facilityId: number, ctx: Context): RetentionItemDto | null {
  const years = ctx.settings(facilityId)[OLD_ROW_YEARS[kind]]
  const before = oldRowsBefore(ctx.today, years)
  const { count, months } = oldRowsOf(db, kind, facilityId, before, ctx.today)
  if (count === 0) return null
  return {
    key: `${kind}:${facilityId}`, kind, category: null, facilityId, facilityName: ctx.facilityName(facilityId), name: '',
    deletableFrom: oldMonthDueFrom(months[0]!, years), oldRows: { count, before, years }, due: true,
  }
}

/** Every facility's old-row items. */
function oldRowsItems(db: Db, ctx: Context): RetentionItemDto[] {
  const ids = db.select({ id: facilities.id }).from(facilities).orderBy(facilities.id).all().map(row => row.id)
  return ids.flatMap(id => OLD_ROW_KINDS.flatMap(kind => oldRowsItem(db, kind, id, ctx) ?? []))
}

const INFO_VISIT_COLUMNS = {
  id: infoVisits.id, facilityId: infoVisits.facilityId, familyName: infoVisits.familyName, visitDate: infoVisits.visitDate, status: infoVisits.status,
}
const APPLICANT_COLUMNS = {
  id: applicantVisits.id, facilityId: applicantVisits.facilityId, name: applicantVisits.name, status: applicantVisits.status,
  declinedAt: applicantVisits.declinedAt, updatedAt: applicantVisits.updatedAt,
}

/**
 * Due first – those past a legal deadline (an inspection record, § 72a Abs. 5 SGB VIII) before the others – by
 * facility, then name; then the later ones by date, the records without a date last.
 */
function compareItems(a: RetentionItemDto, b: RetentionItemDto): number {
  if (a.due !== b.due) return a.due ? -1 : 1
  const overdue = (item: RetentionItemDto) => item.inspection?.overdue === true
  if (overdue(a) !== overdue(b)) return overdue(a) ? -1 : 1
  if (!a.due && a.deletableFrom !== b.deletableFrom) {
    if (a.deletableFrom === null) return 1
    if (b.deletableFrom === null) return -1
    return a.deletableFrom < b.deletableFrom ? -1 : 1
  }
  return a.facilityName.localeCompare(b.facilityName, 'de') || a.facilityId - b.facilityId
    || a.name.localeCompare(b.name, 'de') || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || ITEM_CATEGORIES.indexOf(a.category ?? 'record') - ITEM_CATEGORIES.indexOf(b.category ?? 'record')
    || a.key.localeCompare(b.key)
}

/**
 * What may be deleted after a retention period, in every facility (spec Löschübersicht §2): employees whose leaving
 * day has passed, an item per category with data and the record (employeeItems); archived child records from
 * purgeDate with the Träger's child retention (later while an accident report is younger than 5 years, childItem);
 * archived cash boxes from their deletableFrom; „BEM-Unterlagen“ also of
 * employees still there (bemItem: from the end of each process), „Mutterschutz-Unterlagen“ the same (maternityItem),
 * finished requests to sign with their sent PDF (signRequestItem), Vormerkungen (waitlistItem) and, per facility, the
 * old Anwesenheiten, Zeiterfassung, Teamsitzungen and Gruppenbuch while due (oldRowsItem). Each item says whether it
 * is due today (deletableFrom <= today). The app deletes nothing by itself; the Träger deletes from this list. The
 * route lets only the Träger read it.
 */
export function retentionOverview(db: Db, today: IsoDate): RetentionItemDto[] {
  const ctx = context(db, today)
  const left = db.select(EMPLOYEE_COLUMNS)
    .from(employees).where(and(isNotNull(employees.leftOn), lt(employees.leftOn, today))).all() as EmployeeRow[]
  const archivedChildren = db.select({
    id: children.id, facilityId: children.facilityId, firstName: children.firstName, lastName: children.lastName,
    leftOn: children.leftOn, admissionStatus: children.admissionStatus, entryDate: children.entryDate, restrictedOn: children.restrictedOn,
  }).from(children).where(isNotNull(children.leftOn)).all().filter(row => childStatus(row, today) === 'archived') as ChildRow[]
  const childAccidents = lastChildAccidents(db, archivedChildren.map(child => child.id))
  const plannedMoves = plannedMoveTargets(db)
  const boxes = db.select({ id: cashBoxes.id, facilityId: cashBoxes.facilityId, name: cashBoxes.name }).from(cashBoxes)
    .where(eq(cashBoxes.archived, true)).all()
  const waitlist = db.select(WAITLIST_COLUMNS).from(children).where(eq(children.admissionStatus, 'waitlist')).all()
  const waitlistAccidents = lastChildAccidents(db, waitlist.map(child => child.id))
  const attended = attendedChildren(db, waitlist.map(child => child.id))
  const soon = addMonths(today, WAITLIST_PREVIEW_MONTHS)
  return [
    ...waitlist.map(child => waitlistItem(child, waitlistAccidents.get(child.id) ?? null, attended.has(child.id), ctx))
      .filter(item => item.deletableFrom! <= soon),
    ...oldRowsItems(db, ctx),
    ...left.flatMap(employee => employeeItems(db, employee, ctx)),
    ...activeBemItems(db, ctx),
    ...activeMaternityItems(db, ctx),
    ...archivedChildren.map(child => childItem(child, childAccidents.get(child.id) ?? null, plannedMoves.get(child.id), ctx)),
    ...boxes.map(box => cashItem(db, box, ctx)),
    ...finishedSignRequests(db).map(row => signRequestItem(row, ctx)),
    ...db.select(INFO_VISIT_COLUMNS).from(infoVisits).where(ne(infoVisits.status, 'waitlisted')).all().map(row => infoVisitItem(row, ctx)),
    ...db.select(APPLICANT_COLUMNS).from(applicantVisits).where(ne(applicantVisits.status, 'hired')).all()
      .flatMap(row => applicantItem(db, row, ctx) ?? []),
  ].sort(compareItems)
}

/** The item the key names as the overview computes it (also before the leaving day); 404 retention_item_not_found. */
function findItem(db: Db, key: ItemKey, ctx: Context): RetentionItemDto {
  const missing = () => new ServiceError(404, 'retention_item_not_found')
  if (key.kind === 'employee') {
    const employee = db.select(EMPLOYEE_COLUMNS).from(employees).where(eq(employees.id, key.id)).get()
    if (!employee) throw missing()
    // BEM records count from each process's end, also for someone still employed.
    if (key.category === 'bem') {
      const item = bemItem(db, employee, ctx)
      if (!item) throw missing()
      return item
    }
    // The same for the Mutterschutz records.
    if (key.category === 'maternity') {
      const item = maternityItem(db, employee, ctx)
      if (!item) throw missing()
      return item
    }
    if (employee.leftOn === null) throw missing()
    const item = employeeItems(db, employee as EmployeeRow, ctx).find(candidate => candidate.category === key.category)
    if (!item) throw missing()
    return item
  }
  if (key.kind === 'child') {
    const child = db.select().from(children).where(eq(children.id, key.id)).get()
    if (!child || child.leftOn === null || child.admissionStatus === 'waitlist') throw missing()
    return childItem(child as ChildRow, lastChildAccidents(db, [child.id]).get(child.id) ?? null, plannedMoveTargets(db).get(child.id), ctx)
  }
  if (key.kind === 'signRequest') {
    const row = finishedSignRequests(db).find(candidate => candidate.id === key.id)
    if (!row) throw missing()
    return signRequestItem(row, ctx)
  }
  if (key.kind === 'infoVisit') {
    const row = db.select(INFO_VISIT_COLUMNS).from(infoVisits).where(eq(infoVisits.id, key.id)).get()
    if (!row || row.status === 'waitlisted') throw missing()
    return infoVisitItem(row, ctx)
  }
  if (key.kind === 'applicant') {
    const row = db.select(APPLICANT_COLUMNS).from(applicantVisits).where(eq(applicantVisits.id, key.id)).get()
    const item = row ? applicantItem(db, row, ctx) : null
    if (!item) throw missing()
    return item
  }
  if (key.kind === 'waitlist') {
    const row = db.select({ ...WAITLIST_COLUMNS, admissionStatus: children.admissionStatus }).from(children).where(eq(children.id, key.id)).get()
    if (!row || row.admissionStatus !== 'waitlist') throw missing()
    return waitlistItem(row, lastChildAccidents(db, [row.id]).get(row.id) ?? null, attendedChildren(db, [row.id]).has(row.id), ctx)
  }
  if (isOldRowKind(key.kind)) {
    const facility = db.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, key.id)).get()
    const item = facility ? oldRowsItem(db, key.kind, facility.id, ctx) : null
    if (!item) throw missing()
    return item
  }
  const box = db.select().from(cashBoxes).where(eq(cashBoxes.id, key.id)).get()
  if (!box || !box.archived) throw missing()
  return cashItem(db, box, ctx)
}

/**
 * One transaction; a reference the deletion would leave behind (foreign key check, only violations it adds) or a
 * refused delete rolls it back with 409 retention_delete_blocked. `scope`: only these tables are checked, against the
 * violations `known` before (the old rows: once per run, not the whole database per month).
 */
function checkedTransaction(db: Db, write: (tx: Db) => number, scope?: { tables: readonly string[]; known: ReadonlySet<string> }): number {
  const before = scope?.known ?? new Set(foreignKeyViolations(db))
  try {
    return db.transaction((tx) => {
      const changed = write(tx)
      if (foreignKeyViolations(tx, scope?.tables).some(violation => !before.has(violation))) throw new ServiceError(409, 'retention_delete_blocked')
      return changed
    })
  }
  catch (error) {
    if (!(error instanceof ServiceError) && isForeignKeyError(error)) throw new ServiceError(409, 'retention_delete_blocked')
    throw error
  }
}

/**
 * How the Zugriffsprotokoll names what an employee's item deleted: BEM and Mutterschutz by the neutral word
 * (EMPLOYEE_HEALTH_AREA), so the entry does not tell which kind of case there was.
 */
export const CATEGORY_LOG_LABELS: Record<RetentionItemCategory, string> = {
  immediate: 'Persönliche Daten', payroll: 'Lohn und Steuer', time: 'Zeitdaten', assessment: 'Beurteilungen',
  bem: EMPLOYEE_HEALTH_AREA, maternity: EMPLOYEE_HEALTH_AREA, paidOvertime: 'ausgezahlte Überstunden, Verträge, Gehalt',
  inspection: 'Einsicht-Vermerke (Führungszeugnis)', record: 'Mitarbeiter-Eintrag',
}

/**
 * How the Zugriffsprotokoll names the old rows of a facility (no child or employee named, the facility is the row's):
 * Anwesenheiten and Gruppenbuch under „Kinderakten“, Zeiterfassung and Teamsitzungen under „Personalakten“.
 */
export const OLD_ROW_LOG: Record<OldRowKind, { action: 'child.deleteOld' | 'employee.deleteOld'; label: string }> = {
  attendance: { action: 'child.deleteOld', label: 'Anwesenheiten' },
  staffTime: { action: 'employee.deleteOld', label: 'Zeiterfassung' },
  teamMeetings: { action: 'employee.deleteOld', label: 'Teamsitzungen' },
  groupBook: { action: 'child.deleteOld', label: 'Gruppenbuch' },
  hygiene: { action: 'employee.deleteOld', label: 'Hygieneplan' },
}

/** How long one request deletes old rows before it answers (the Träger clicks again for the rest). */
export const OLD_ROW_BUDGET_MS = 20_000

/** How one request deletes: `budgetMs` (OLD_ROW_BUDGET_MS) and the clock it is measured by (tests). */
export interface RetentionDeleteOptions {
  budgetMs?: number
  clock?: () => number
}

/**
 * One request's deleting: old rows start no new month after `deadline` – the first month of the request always goes,
 * so every click gets further.
 */
interface DeleteRun {
  deadline: number
  clock: () => number
  progressed: boolean
}

function startRun(options: RetentionDeleteOptions): DeleteRun {
  const clock = options.clock ?? Date.now
  return { deadline: clock() + (options.budgetMs ?? OLD_ROW_BUDGET_MS), clock, progressed: false }
}

/** Lets other requests through between two months: better-sqlite3 holds the server while it writes. */
const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve))

/** „01.12.2023“ */
const germanDate = (date: IsoDate) => date.split('-').reverse().join('.')

/**
 * The old rows of the item's kind and facility: those dated before its day, month by month, oldest first, each month in
 * a transaction of its own; between two months other requests get their turn (nextTurn), and after the request's time
 * (DeleteRun) the rest waits for the next click (`remaining`). The foreign key check looks once at what was there and
 * per month only at the tables that could point at the rows (referencingTables). A month that fails is rolled back and
 * stops the rest; the months before it stay deleted. The Zugriffsprotokoll records what went: „nach Löschfrist:
 * Anwesenheiten vor dem 01.12.2023, 120 Einträge“ – stopped early, the day after the last month deleted.
 */
async function removeOldRows(
  db: Db, actor: SessionUser, kind: OldRowKind, item: RetentionItemDto, ctx: Context, now: Date, run: DeleteRun,
): Promise<{ removed: number; remaining: boolean }> {
  const { before } = item.oldRows!
  const { months } = oldRowsOf(db, kind, item.facilityId, before, ctx.today)
  const tables = referencingTables(db, oldRowTables(kind))
  const known = new Set(foreignKeyViolations(db, tables))
  let removed = 0
  let last: string | null = null
  let remaining = false
  try {
    for (const month of months) {
      if (run.progressed && run.clock() >= run.deadline) {
        remaining = true
        break
      }
      removed += checkedTransaction(db, tx => deleteOldMonth(tx, kind, item.facilityId, month, ctx.today), { tables, known })
      last = month
      run.progressed = true
      await nextTurn()
    }
  }
  finally {
    if (removed > 0 && last !== null) {
      const { action, label } = OLD_ROW_LOG[kind]
      const upTo = last === months.at(-1) ? before : addMonths(`${last}-01`, 1)
      logAccess(db, actor, {
        action, subject: { kind: 'system', id: null, label, facilityId: item.facilityId },
        detail: `nach Löschfrist: ${label} vor dem ${germanDate(upTo)}, ${removed === 1 ? '1 Eintrag' : `${removed} Einträge`}`,
      }, now)
    }
  }
  return { removed, remaining }
}

/**
 * Deletes the item (checked to exist and be due); answers the rows deleted or cleared, and for old rows whether some
 * wait for the next click. A child record, an employee's data and an applicant go to the Zugriffsprotokoll (by the
 * Träger, „nach Löschfrist“); cash boxes, requests to sign and info visits are no Kinder- or Personalakte. `before`: the
 * day the old rows shown ran to – a month due since changes what would go (409 retention_item_changed).
 */
async function removeItem(
  db: Db, actor: SessionUser, key: ItemKey, ctx: Context, now: Date, run: DeleteRun, before?: IsoDate,
): Promise<{ removed: number; remaining: boolean }> {
  const item = findItem(db, key, ctx)
  if (item.restrictionHold) throw new ServiceError(409, item.kind === 'employee' ? 'employee_restricted' : 'child_restricted')
  if (item.attendanceHold) throw new ServiceError(409, 'child_has_attendance')
  if (!item.due) throw new ServiceError(409, 'retention_not_due', item.deletableFrom ? { deletableFrom: item.deletableFrom } : undefined)
  if (isOldRowKind(key.kind)) {
    if (before !== undefined && before !== item.oldRows!.before) throw new ServiceError(409, 'retention_item_changed')
    return removeOldRows(db, actor, key.kind, item, ctx, now, run)
  }
  return { removed: removeRecord(db, actor, key, item, ctx, now), remaining: false }
}

/** removeItem of everything but the old rows. */
function removeRecord(db: Db, actor: SessionUser, key: ItemKey, item: RetentionItemDto, ctx: Context, now: Date): number {
  const removed = removeItemRows(db, actor, key, item, ctx, now)
  const subject = { id: key.id, label: item.name, facilityId: item.facilityId }
  if (key.kind === 'employee') {
    logAccess(db, actor, { action: 'employee.delete', subject: { kind: 'employee', ...subject }, detail: `nach Löschfrist: ${CATEGORY_LOG_LABELS[key.category]}` }, now)
  }
  else if (key.kind === 'child') {
    const detail = ['nach Löschfrist', ...(item.plannedMove ? [lostMoveDetail(item.plannedMove)] : [])].join('; ')
    logAccess(db, actor, { action: 'child.delete', subject: { kind: 'child', ...subject }, detail }, now)
  }
  else if (key.kind === 'waitlist') {
    logAccess(db, actor, { action: 'child.delete', subject: { kind: 'child', ...subject }, detail: 'nach Löschfrist: Vormerkung' }, now)
  }
  else if (key.kind === 'applicant') {
    logAccess(db, actor, { action: 'applicant.delete', subject: { kind: 'applicant', ...subject }, detail: 'nach Löschfrist' }, now)
  }
  return removed
}

function removeItemRows(db: Db, actor: SessionUser, key: ItemKey, item: RetentionItemDto, ctx: Context, now: Date): number {
  if (key.kind === 'employee') {
    const { category } = key
    if (category === 'record') return checkedTransaction(db, tx => deleteEmployeeRow(tx, key.id))
    if (category === 'bem') {
      const employee = db.select({ leftOn: employees.leftOn }).from(employees).where(eq(employees.id, key.id)).get()!
      const years = ctx.settings(item.facilityId).bemYears
      return checkedTransaction(db, tx => deleteDueBemProcesses(tx, key.id, employee.leftOn, ctx.today, years))
    }
    if (category === 'maternity') {
      const employee = db.select({ leftOn: employees.leftOn }).from(employees).where(eq(employees.id, key.id)).get()!
      const years = ctx.settings(item.facilityId).maternityYears
      return checkedTransaction(db, tx => deleteDueMaternityCases(tx, key.id, employee.leftOn, ctx.today, years))
    }
    const categories = categoriesOf(category as RetentionCategory, ctx.settings(item.facilityId))
    return checkedTransaction(db, (tx) => {
      const counts = deleteCategories(tx, key.id, categories)
      return categories.reduce((sum, one) => sum + counts[one], 0)
    })
  }
  // A Vormerkung goes as a whole, like a record that never started (consents with their history, notes, documents …).
  if (key.kind === 'child' || key.kind === 'waitlist') {
    return checkedTransaction(db, (tx) => {
      deleteChild(tx, item.facilityId, key.id)
      return 1
    })
  }
  if (key.kind === 'signRequest') return checkedTransaction(db, tx => removeSignRequest(tx, key.id, now))
  // The record with its documents, forms (and days): they go with it (foreign keys).
  if (key.kind === 'infoVisit') return checkedTransaction(db, tx => tx.delete(infoVisits).where(eq(infoVisits.id, key.id)).run().changes)
  if (key.kind === 'applicant') {
    return checkedTransaction(db, tx => tx.delete(applicantVisits).where(eq(applicantVisits.id, key.id)).run().changes)
  }
  const box = db.select().from(cashBoxes).where(eq(cashBoxes.id, key.id)).get()!
  try {
    return removeArchivedBox(db, actor, box, now).rows
  }
  catch (error) {
    // Its own transaction and FK check (rolled back): the same answer as every other item.
    if ((error instanceof ServiceError && error.code === 'cash_box_purge_blocked') || (!(error instanceof ServiceError) && isForeignKeyError(error))) {
      throw new ServiceError(409, 'retention_delete_blocked')
    }
    throw error
  }
}

function assertMayDelete(actor: SessionUser): void {
  if (!can(actor.permissions, 'retention.delete')) throw new ServiceError(403, 'forbidden')
}

/**
 * The Träger deletes one item of the overview, in the item's own facility (never the active one): an employee's
 * category (deleteCategories) or the employee row once nothing else is left, a child record with its contacts and
 * documents, an archived cash box (removeArchivedBox: the counterparts of its transfers stay), a Vormerkung as a whole,
 * or a facility's old rows month by month (removeOldRows: a failing month keeps the months before it deleted; after the
 * request's time the rest waits, `remaining`). Due-ness is checked again: 409 retention_not_due, a Vormerkung with
 * attendance 409 child_has_attendance, a child or employee with a Sperrvermerk 409 child_restricted /
 * employee_restricted (onHold), old rows whose `before` moved on 409 retention_item_changed; 404
 * retention_item_not_found for an item that does not exist (any more), 400 retention_key_invalid, 403 forbidden for
 * everyone but the Träger. Answers the rows deleted or cleared (the caller checkpoints the WAL when that is more than 0).
 */
export async function deleteRetentionItem(
  db: Db, actor: SessionUser, key: string, today: IsoDate, now: Date = new Date(),
  options: RetentionDeleteOptions & { before?: IsoDate } = {},
): Promise<RetentionItemDeleteResult> {
  assertMayDelete(actor)
  const { removed, remaining } = await removeItem(db, actor, parseKey(key), context(db, today), now, startRun(options), options.before)
  return remaining ? { deleted: removed, remaining: true } : { deleted: removed }
}

/**
 * „Alle fälligen löschen“: the given keys (as shown on the page), each in a transaction of its own. Due-ness is
 * decided once before anything is deleted, so an item that only becomes due on the way (a record whose other
 * categories went in the same request) stays until next time; employee records go after the categories. A key not
 * due, gone, invalid or failing in any other way (its transaction rolled back) is skipped and reported (in the order
 * given), the others are deleted; so are old rows whose `befores` day moved on (retention_item_changed). The old rows
 * go last, within the request's time (removeOldRows): those not finished are reported in `remaining` (counted as
 * deleted when a month went). Answers how many items were deleted. 403 forbidden for everyone but the Träger.
 */
export async function deleteDueItems(
  db: Db, actor: SessionUser, keys: readonly string[], today: IsoDate, now: Date = new Date(),
  options: RetentionDeleteOptions & { befores?: Readonly<Record<string, IsoDate>> } = {},
): Promise<RetentionDeleteResult> {
  assertMayDelete(actor)
  const ctx = context(db, today)
  const run = startRun(options)
  const unique = [...new Set(keys)]
  const skipped = new Set<string>()
  const remaining: string[] = []
  const due: { key: string; parsed: ItemKey }[] = []
  for (const key of unique) {
    try {
      const parsed = parseKey(key)
      if (findItem(db, parsed, ctx).due) due.push({ key, parsed })
      else skipped.add(key)
    }
    catch {
      skipped.add(key)
    }
  }
  const order = (parsed: ItemKey) => (isOldRowKind(parsed.kind) ? 2 : parsed.kind === 'employee' && parsed.category === 'record' ? 1 : 0)
  let deleted = 0
  for (const { key, parsed } of due.toSorted((a, b) => order(a.parsed) - order(b.parsed))) {
    try {
      const result = await removeItem(db, actor, parsed, ctx, now, run, Object.hasOwn(options.befores ?? {}, key) ? options.befores![key] : undefined)
      if (result.remaining) remaining.push(key)
      if (result.removed > 0 || !result.remaining) deleted++
    }
    catch {
      // Whatever went wrong, the item's own transaction was rolled back: skip it, go on with the others.
      skipped.add(key)
    }
  }
  const result: RetentionDeleteResult = { deleted, skipped: unique.filter(key => skipped.has(key)) }
  return remaining.length ? { ...result, remaining } : result
}
