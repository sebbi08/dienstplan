import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or } from 'drizzle-orm'
import { isTimeOff, isWorkEntry, OVERTIME_OFF, timeOffMinutes } from '../../shared/domain/balance'
import { closureFor, closureOnlyIn } from '../../shared/domain/closureOnlyLeave'
import { addDays, dateRange, parseIsoDate, todayIso } from '../../shared/domain/dates'
import { countLeaveDays, isDayAbsenceKind } from '../../shared/domain/leave'
import { daysOverLimit, leaveLoad, type LeaveDay } from '../../shared/domain/leaveLoad'
import { can } from '../../shared/domain/permissions'
import { STAFF_ROLES } from '../../shared/domain/roles'
import { dailyTarget, isLeaveWorkday } from '../../shared/domain/targets'
import { isTargetGapCode } from '../../shared/domain/warnings'
import type { IsoDate } from '../../shared/domain/types'
import type {
  CalendarRequestsDto, EntryDto, LeavePlanningDto, LeavePlanningSummaryDto, LeaveRequestDto, LeaveRequestKind, LeaveRequestPreviewDto, LeaveSettingsDto,
  MyLeaveHint, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  absenceCodes, appSettings, employees, entries, facilities, leavePlanners, leaveRequests, users,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { activeTrackingFrom } from './appSettings'
import { computeBalances, ownBalanceNotSetUp } from './balances'
import { seesProtectedCodes } from '../lib/protectedCodes'
import { getYearCalendar } from './calendar'
import { applyToCells } from './entries'
import { getLeaveAccount, leaveAvailable, yearEntitlement } from './leave'
import { accountPermissions, accountsRights } from './permissions'
import { loadClosures, loadEmployees, loadEntries, type EmployeeRecord } from './queries'

/** The module switch is installation-wide; the limit and the planning are per facility. */
const ENABLED = 'leave_requests_enabled'
/** Requests and leave are looked at this far around a range when counting people on leave. */
const MAX_RANGE_DAYS = 366

function setting(db: Db, key: string): string | null {
  return db.select().from(appSettings).where(eq(appSettings.key, key)).get()?.value ?? null
}

function saveSetting(db: Db, key: string, value: string | null): void {
  if (value === null) {
    db.delete(appSettings).where(eq(appSettings.key, key)).run()
    return
  }
  db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } }).run()
}

export function leaveRequestsEnabled(db: Db): boolean {
  return setting(db, ENABLED) === 'true'
}

/** How many people of the facility may be on leave at the same time (null = no limit). */
export function maxConcurrent(db: Db, facilityId: number): number | null {
  return db.select({ value: facilities.leaveMaxConcurrent }).from(facilities).where(eq(facilities.id, facilityId)).get()?.value ?? null
}

function plannerIds(db: Db): number[] {
  return db.select().from(leavePlanners).all().map(row => row.userId)
}

/**
 * Plans leave in the facility (the permission leave.plan there, fresh from the database): a Träger always, in every
 * facility; a Leitung or Mitarbeiter only in its own facility and only with the bundle „planen und genehmigen“ (see
 * accountPermissions).
 */
export function isPlanner(db: Db, user: SessionUser, facilityId: number): boolean {
  return can(accountPermissions(db, user, facilityId), 'leave.plan')
}

function requireEnabled(db: Db): void {
  if (!leaveRequestsEnabled(db)) throw new ServiceError(403, 'leave_requests_off')
}

export function requirePlanner(db: Db, user: SessionUser, facilityId: number): void {
  requireEnabled(db)
  if (!isPlanner(db, user, facilityId)) throw new ServiceError(403, 'not_leave_planner')
}

// --- leave days and limits -------------------------------------------------------------------------------

/**
 * Working days of the employee in the range that are not inside a closure freeing them (the days a request is about; a
 * closure in „Schließtag“ mode is an ordinary working day in a year of „Urlaub nur an Schließtagen“, closureFor); not
 * the days of Langzeitkrank or Kur/Reha (sick days, no leave is used there).
 */
function requestDays(employee: EmployeeRecord, from: IsoDate, to: IsoDate, closures: ReturnType<typeof loadClosures>): IsoDate[] {
  return dateRange(from, to).filter(date => isLeaveWorkday(employee.info, date) && !closureFor(employee, closures, date))
}

/**
 * People of the staff (one facility's employees) on leave per day between from and to: "Urlaub" entries not belonging
 * to a closure and "Überstundenfrei" entries, plus open requests of these two kinds (always whole days; Fortbildung and
 * Schule are no leave, neither entered nor requested). Überstundenfrei
 * with a time range next to a work entry of the day (e.g. half a day off after a duty) does not count: the person is
 * there. Alone in the cell it still counts, the rest of the day is missing too.
 */
function loadInRange(db: Db, from: IsoDate, to: IsoDate, staff: EmployeeRecord[], closures: ReturnType<typeof loadClosures>): LeaveDay[] {
  const byId = new Map(staff.map(employee => [employee.id, employee]))
  const leave = db.select({ employeeId: entries.employeeId, date: entries.date, key: absenceCodes.key, start: entries.start })
    .from(entries).innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(inArray(absenceCodes.key, ['vacation', OVERTIME_OFF]), isNull(entries.closureId), gte(entries.date, from), lte(entries.date, to)))
    .all()
    .filter(day => byId.has(day.employeeId))
  const timedOff = leave.filter(day => day.key === OVERTIME_OFF && day.start !== null)
  const working = new Set(timedOff.length === 0
    ? []
    : loadEntries(db, { from, to, employeeIds: [...new Set(timedOff.map(day => day.employeeId))] })
        .filter(isWorkEntry).map(entry => `${entry.employeeId}:${entry.date}`))
  const vacation = leave
    .filter(day => !(day.key === OVERTIME_OFF && day.start !== null && working.has(`${day.employeeId}:${day.date}`)))
    .map(({ employeeId, date }) => ({ employeeId, date }))
  const requested = db.select().from(leaveRequests)
    .where(and(eq(leaveRequests.status, 'open'), lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from))).all()
    .flatMap((request) => {
      const employee = byId.get(request.employeeId)
      if (!employee || isDayAbsenceKind(request.kind)) return []
      const start = request.startDate < from ? from : request.startDate
      const end = request.endDate > to ? to : request.endDate
      return requestDays(employee, start, end, closures).map(date => ({ employeeId: request.employeeId, date }))
    })
  return [...vacation, ...requested]
}

/**
 * The days a request counts: leave days for Urlaub (24/31 December maybe half), plain working days for Überstundenfrei,
 * Fortbildung and Schule.
 */
function requestedDays(kind: LeaveRequestKind, days: IsoDate[], employee: EmployeeRecord): number {
  return kind === 'vacation' ? countLeaveDays(days, employee.halfLeaveOnEves) : days.length
}

/** The code a request of this kind writes into the plan when approved (Urlaub, ÜF, Fortbildung, Schule). */
function codeKeyOf(kind: LeaveRequestKind): BookedCodeKey {
  return kind === 'overtime_off' ? OVERTIME_OFF : kind
}

function toDto(
  db: Db, request: typeof leaveRequests.$inferSelect, staff: EmployeeRecord[], closures: ReturnType<typeof loadClosures>,
  limit: number | null, deciders: Map<number, string>,
): LeaveRequestDto {
  const employee = staff.find(candidate => candidate.id === request.employeeId)
  const days = employee ? requestDays(employee, request.startDate, request.endDate, closures) : []
  // Fortbildung and Schule are no leave: they never count towards the people on leave.
  const overLimitDates = request.status === 'open' && days.length > 0 && !isDayAbsenceKind(request.kind)
    ? daysOverLimit(leaveLoad(loadInRange(db, days[0]!, days.at(-1)!, staff, closures)), days, limit)
    : []
  return {
    id: request.id, employeeId: request.employeeId, name: employee?.name ?? '', startDate: request.startDate,
    endDate: request.endDate, note: request.note, status: request.status, kind: request.kind, createdAt: request.createdAt,
    decidedAt: request.decidedAt, decidedBy: request.decidedBy === null ? null : deciders.get(request.decidedBy) ?? null,
    decisionNote: request.decisionNote, workdays: employee ? requestedDays(request.kind, days, employee) : 0, overLimitDates,
  }
}

function userNames(db: Db): Map<number, string> {
  return new Map(db.select({ id: users.id, username: users.username }).from(users).all().map(row => [row.id, row.username]))
}

// --- settings ----------------------------------------------------------------------------------------------

/**
 * Whether anyone besides the Träger plans leave in the facility: an active Leitung, Gruppenleitung or Mitarbeiter
 * account of it with
 * leave.plan (the bundle „planen und genehmigen“).
 */
function facilityHasPlanner(db: Db, facilityId: number): boolean {
  // Only the facility's accounts (a Leitung by its own facility, Gruppenleitung and Mitarbeiter by their employee's),
  // their rights in one read.
  const candidates = db.select({ id: users.id, role: users.role }).from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(and(eq(users.active, true), or(
      and(eq(users.role, 'admin'), eq(users.facilityId, facilityId)),
      and(inArray(users.role, [...STAFF_ROLES]), eq(employees.facilityId, facilityId)),
    ))).all()
  const rights = accountsRights(db, candidates.map(user => ({ ...user, facilityId })))
  return [...rights.values()].some(account => account.permissions.has('leave.plan'))
}

/** The chosen Träger accounts (the list may still hold Leitung accounts from before the rights page; they count no more). */
function chosenProviders(db: Db): number[] {
  const chosen = plannerIds(db)
  if (chosen.length === 0) return []
  return db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, chosen)).all()
    .filter(user => user.role === 'provider').map(user => user.id).sort((a, b) => a - b)
}

/**
 * The module state for the viewer, in the viewer's facility (for an employee: the employee's home facility). Who plans
 * follows from the viewer's permissions (leave.plan, the bundle „planen und genehmigen“).
 */
export function getLeaveSettings(db: Db, viewer: SessionUser): LeaveSettingsDto {
  const enabled = leaveRequestsEnabled(db)
  const facilityId = viewer.facilityId
  const permissions = viewer.permissions
  const planner = enabled && facilityId !== null && can(permissions, 'leave.plan')
  const chosen = chosenProviders(db)
  // The count (menu badge) goes to every planner of the facility; to a Träger when chosen for the notification, or while
  // nobody at all is chosen or plans there (no Träger chosen, no Leitung or Mitarbeiter of the facility planning).
  const notified = planner && (!can(permissions, 'leave.configure') || chosen.includes(viewer.id)
    || (chosen.length === 0 && !facilityHasPlanner(db, facilityId)))
  return {
    enabled,
    maxConcurrent: facilityId === null ? null : maxConcurrent(db, facilityId),
    plannerIds: can(permissions, 'leave.configure') ? chosen : [],
    isPlanner: planner,
    openCount: notified ? listOpenRequests(db, viewer, facilityId).length : 0,
  }
}

/**
 * Träger only: switch the module and choose the Träger accounts told about new requests (`plannerIds`; any other
 * account is 400 invalid_leave_planner). Who plans and decides is a right (the bundle „planen und genehmigen“).
 */
export function setLeaveModule(db: Db, input: { enabled: boolean; plannerIds: number[] }): void {
  const ids = [...new Set(input.plannerIds)]
  const valid = ids.length === 0 ? [] : db.select().from(users)
    .where(and(inArray(users.id, ids), eq(users.active, true), eq(users.role, 'provider'))).all()
  if (valid.length !== ids.length) throw new ServiceError(400, 'invalid_leave_planner')
  db.transaction((tx) => {
    saveSetting(tx, ENABLED, String(input.enabled))
    tx.delete(leavePlanners).run()
    if (ids.length) tx.insert(leavePlanners).values(ids.map(userId => ({ userId }))).run()
  })
}

/** Planners: how many people of the facility may be on leave at the same time (null = no limit). */
export function setMaxConcurrent(db: Db, user: SessionUser, facilityId: number, value: number | null): void {
  requirePlanner(db, user, facilityId)
  if (value !== null && (!Number.isInteger(value) || value < 1)) throw new ServiceError(400, 'invalid_max_concurrent')
  db.update(facilities).set({ leaveMaxConcurrent: value }).where(eq(facilities.id, facilityId)).run()
}

// --- requesting ----------------------------------------------------------------------------------------------

function requireEmployee(user: SessionUser): number {
  if (user.employeeId === null) throw new ServiceError(403, 'no_employee')
  return user.employeeId
}

/** The employee's home facility with its staff and closures: requests are handled there. */
function homeOf(db: Db, employeeId: number) {
  const facilityId = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()?.facilityId
  if (facilityId === undefined) throw new ServiceError(403, 'no_employee')
  const staff = loadEmployees(db, facilityId)
  return { facilityId, staff, employee: staff.find(candidate => candidate.id === employeeId)!, closures: loadClosures(db, facilityId) }
}

function validateRange(db: Db, employeeId: number, from: IsoDate, to: IsoDate, today: IsoDate) {
  if (to < from || dateRange(from, to).length > MAX_RANGE_DAYS) throw new ServiceError(400, 'invalid_range')
  if (from < today) throw new ServiceError(400, 'leave_in_past')
  const home = homeOf(db, employeeId)
  const days = requestDays(home.employee, from, to, home.closures)
  if (days.length === 0) throw new ServiceError(400, 'no_leave_days')
  return { ...home, days }
}

/** The days of the person's other open requests of this kind. */
function otherOpenDays(db: Db, employee: EmployeeRecord, kind: LeaveRequestKind, closures: ReturnType<typeof loadClosures>): IsoDate[] {
  return db.select().from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, employee.id), eq(leaveRequests.status, 'open'), eq(leaveRequests.kind, kind))).all()
    .flatMap(request => requestDays(employee, request.startDate, request.endDate, closures))
}

/**
 * „Urlaub nur an Schließtagen“: an Urlaub request (its days lie outside closures, requestDays) only within the counted
 * entitlement (shortfall up to the minimum or the contract, extra and carried-over days): per year of its days with the
 * switch (closureOnlyIn), the free leave minus its new days and those of the person's other open Urlaub requests (days
 * already „Urlaub“ left out) must not go below 0, else 400 closure_only_leave with the year and the days still free for
 * it. Nothing for anyone else.
 */
function assertClosureOnlyRequest(db: Db, employee: EmployeeRecord, days: IsoDate[], closures: ReturnType<typeof loadClosures>): void {
  const years = [...new Set(days.map(date => parseIsoDate(date).year))].filter(year => closureOnlyIn(employee, year))
  if (!years.length) return
  const otherOpen = otherOpenDays(db, employee, 'vacation', closures)
  for (const year of years) {
    const free = leaveAvailable(db, employee, year)
    if (free === null) continue
    const alreadyLeave = new Set(loadEntries(db, { employeeId: employee.id, from: `${year}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
      .map(entry => entry.date))
    const fresh = (list: IsoDate[]) => [...new Set(list.filter(date => date.startsWith(`${year}-`) && !alreadyLeave.has(date)))]
    const leftForThis = free - countLeaveDays(fresh(otherOpen), employee.halfLeaveOnEves)
    if (free - countLeaveDays(fresh([...days, ...otherOpen]), employee.halfLeaveOnEves) < 0) {
      throw new ServiceError(400, 'closure_only_leave', { name: employee.name, year, left: Math.max(0, leftForThis) })
    }
  }
}

/**
 * Überstundenfrei: the balance as of today ("Stand heute", as the balance overview shows it) minus what is already
 * planned as Überstundenfrei after it, the person's other open Überstundenfrei requests and this request. A requested
 * day costs its daily target (nothing while the code is set to credit the daily target, and nothing on a day that
 * already holds another full-day absence, which the approval keeps); a planned day costs what it really takes (its time
 * range only, when it has one).
 */
function overtimeOffPreview(
  db: Db, facilityId: number, employee: EmployeeRecord, days: IsoDate[], closures: ReturnType<typeof loadClosures>, today: IsoDate,
): { minutesTaken: number; balanceAfter?: number } {
  // "Stand heute" ends yesterday while the time tracking runs (today is not finished yet), see computeBalances.
  const until = activeTrackingFrom(db, facilityId, today) !== null ? addDays(today, -1) : today
  const later = loadEntries(db, { employeeId: employee.id, from: addDays(until, 1) })
  const kept = new Set(later.filter(entry => entry.codeKey !== null && entry.codeKey !== OVERTIME_OFF
    && entry.creditMode === 'daily_target').map(entry => entry.date))
  const code = db.select().from(absenceCodes).where(eq(absenceCodes.key, OVERTIME_OFF)).get()
  const dayCost = (date: IsoDate) => (code?.creditMode === 'daily_target' || kept.has(date) ? 0 : dailyTarget(employee.info, date))
  const planned = new Map<IsoDate, typeof later>()
  for (const entry of later) {
    if (entry.codeKey === OVERTIME_OFF && !kept.has(entry.date)) planned.set(entry.date, [...(planned.get(entry.date) ?? []), entry])
  }
  const cost = new Map<IsoDate, number>()
  for (const [date, list] of planned) {
    const wholeDay = list.some(entry => entry.start === null && entry.creditMode !== 'daily_target')
    cost.set(date, wholeDay ? dailyTarget(employee.info, date) : timeOffMinutes(list.filter(isTimeOff)))
  }
  for (const date of [...otherOpenDays(db, employee, 'overtime_off', closures), ...days]) {
    if (!cost.has(date)) cost.set(date, dayCost(date))
  }
  const [balance] = computeBalances(db, facilityId, [employee], until, today)
  const taken = [...cost.values()].reduce((sum, minutes) => sum + minutes, 0)
  const minutesTaken = days.reduce((sum, date) => sum + dayCost(date), 0)
  // No „Stundenkonto ab“ while the hours started before the plan: no (huge) balance in the own view (balances.ts).
  return ownBalanceNotSetUp(db, employee, today) ? { minutesTaken } : { minutesTaken, balanceAfter: balance!.today - taken }
}

export function previewLeaveRequest(
  db: Db, user: SessionUser, from: IsoDate, to: IsoDate, today: IsoDate, kind: LeaveRequestKind = 'vacation',
): LeaveRequestPreviewDto {
  requireEnabled(db)
  const employeeId = requireEmployee(user)
  const { facilityId, staff, employee, closures, days } = validateRange(db, employeeId, from, to, today)
  // Fortbildung and Schule: the working days only – no leave used, no balance taken, not counted as on leave.
  if (isDayAbsenceKind(kind)) return { workdays: days.length, availableAfter: null, overLimitDates: [] }
  const load = leaveLoad([
    ...loadInRange(db, days[0]!, days.at(-1)!, staff, closures),
    ...days.map(date => ({ employeeId, date })),
  ])
  const overLimitDates = daysOverLimit(load, days, maxConcurrent(db, facilityId))
  if (kind === 'overtime_off') {
    const balance = overtimeOffPreview(db, facilityId, employee, days, closures, today)
    return { workdays: days.length, availableAfter: null, overLimitDates, ...balance }
  }
  assertClosureOnlyRequest(db, employee, days, closures)
  // Remaining leave of the start year: what the leave account has left (planned leave already counted), minus this
  // request and the person's other open leave requests, each without days that are already "Urlaub".
  const year = parseIsoDate(from).year
  const hasEntitlement = yearEntitlement(db, employee, year) !== null
  const alreadyLeave = new Set(loadEntries(db, { employeeId, from: `${year}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
    .map(entry => entry.date))
  const otherOpen = otherOpenDays(db, employee, 'vacation', closures)
  const newDays = new Set([...days, ...otherOpen].filter(date => date.startsWith(`${year}-`) && !alreadyLeave.has(date)))
  return {
    workdays: countLeaveDays(days, employee.halfLeaveOnEves),
    availableAfter: hasEntitlement
      ? getLeaveAccount(db, employeeId, year, today).account.available - countLeaveDays([...newDays], employee.halfLeaveOnEves)
      : null,
    overLimitDates,
  }
}

export function createLeaveRequest(
  db: Db, user: SessionUser, input: { from: IsoDate; to: IsoDate; note: string; kind?: LeaveRequestKind }, today: IsoDate,
  now: Date = new Date(),
): number {
  requireEnabled(db)
  const employeeId = requireEmployee(user)
  const { employee, days, closures } = validateRange(db, employeeId, input.from, input.to, today)
  if ((input.kind ?? 'vacation') === 'vacation') assertClosureOnlyRequest(db, employee, days, closures)
  const overlapping = db.select().from(leaveRequests).where(and(
    eq(leaveRequests.employeeId, employeeId), inArray(leaveRequests.status, ['open', 'approved']),
    lte(leaveRequests.startDate, input.to), gte(leaveRequests.endDate, input.from),
  )).get()
  if (overlapping) throw new ServiceError(409, 'leave_request_overlaps')
  return db.insert(leaveRequests).values({
    employeeId, startDate: input.from, endDate: input.to, note: input.note.trim(), kind: input.kind ?? 'vacation',
    createdAt: now.toISOString(), createdBy: user.id,
  }).returning().get().id
}

/** The signed-in employee's requests, newest first. */
export function listMyLeaveRequests(db: Db, user: SessionUser, today: IsoDate = todayIso()): LeaveRequestDto[] {
  requireEnabled(db)
  const employeeId = requireEmployee(user)
  const { facilityId, staff, closures } = homeOf(db, employeeId)
  const limit = maxConcurrent(db, facilityId)
  const names = userNames(db)
  const since = addDays(today, -LEAVE_DECISION_DAYS)
  return db.select().from(leaveRequests).where(eq(leaveRequests.employeeId, employeeId))
    .orderBy(desc(leaveRequests.startDate), desc(leaveRequests.id)).all()
    .map((request) => {
      const dto = toDto(db, request, staff, closures, limit, names)
      // „Rückmeldung zu deinem Urlaubsantrag“: decided in the last 14 days and not seen on „Mein Urlaub“ since.
      const fresh = (request.status === 'approved' || request.status === 'rejected') && request.decidedAt !== null
        && request.decidedAt >= since && (request.decisionSeenAt === null || request.decisionSeenAt < request.decidedAt)
      return fresh ? { ...dto, newDecision: true } : dto
    })
}

export function withdrawLeaveRequest(db: Db, user: SessionUser, id: number, now: Date = new Date()): void {
  requireEnabled(db)
  const employeeId = requireEmployee(user)
  const request = db.select().from(leaveRequests).where(eq(leaveRequests.id, id)).get()
  if (!request || request.employeeId !== employeeId) throw new ServiceError(404, 'leave_request_not_found')
  if (request.status !== 'open') throw new ServiceError(409, 'leave_request_decided')
  db.update(leaveRequests).set({ status: 'withdrawn', decidedAt: now.toISOString(), decidedBy: user.id })
    .where(eq(leaveRequests.id, id)).run()
}

/** How long a decision on an own leave request shows as news („Rückmeldung zu deinem Urlaubsantrag“) unless seen earlier. */
export const LEAVE_DECISION_DAYS = 14

/** A decision on the request the employee has not seen since it was made (no „Mein Urlaub“ opened after it). */
export const unseenDecision = or(isNull(leaveRequests.decisionSeenAt), lt(leaveRequests.decisionSeenAt, leaveRequests.decidedAt))

/**
 * „Mein Urlaub“ opened by the employee: every decision on their own requests (approved, rejected) not seen since it
 * was made counts as seen now, so „Rückmeldung zu deinem Urlaubsantrag“ leaves „Offen für dich“ (openItems.ts; the 14
 * days stay as the fallback). Only the session's own employee (403 no_employee without one); also while the module is
 * off (nothing to mark then). Answers how many decisions were newly seen.
 */
export function markLeaveDecisionsSeen(db: Db, user: SessionUser, now: Date = new Date()): { seen: number } {
  const employeeId = requireEmployee(user)
  const at = now.toISOString()
  const result = db.update(leaveRequests).set({ decisionSeenAt: at }).where(and(
    eq(leaveRequests.employeeId, employeeId), inArray(leaveRequests.status, ['approved', 'rejected']),
    isNotNull(leaveRequests.decidedAt), lte(leaveRequests.decidedAt, at), unseenDecision,
  )).run()
  return { seen: result.changes }
}

/**
 * The employee's own leave requests as hints per day between from and to („Mein Dienstplan“, never another person's):
 * an open request on its request days (requestDays: working days outside a closure freeing the person); an approved one
 * on the days the current plan holds its code (Urlaub, ÜF, Fortbildung, Schule) while the released plan shown there
 * does not yet (`shownCodes`: the codes of the day's shown entries) – „wird noch eingetragen“ until the month is
 * released again.
 * Approved leave the Leitung replaced again before releasing shows nothing.
 */
export function ownLeaveHints(
  db: Db, employee: EmployeeRecord, closures: ReturnType<typeof loadClosures>, from: IsoDate, to: IsoDate,
  shownCodes: (date: IsoDate) => (string | null)[],
): Map<IsoDate, MyLeaveHint> {
  const requests = db.select().from(leaveRequests).where(and(
    eq(leaveRequests.employeeId, employee.id), inArray(leaveRequests.status, ['open', 'approved']),
    lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from),
  )).all()
  const hints = new Map<IsoDate, MyLeaveHint>()
  if (requests.length === 0) return hints
  const planned = Map.groupBy(loadEntries(db, { employeeId: employee.id, from, to }), entry => entry.date)
  for (const request of requests) {
    const days = requestDays(employee, request.startDate < from ? from : request.startDate, request.endDate > to ? to : request.endDate, closures)
    const code = codeKeyOf(request.kind)
    for (const date of days) {
      const pending = request.status === 'open'
        || ((planned.get(date) ?? []).some(entry => entry.codeKey === code) && !shownCodes(date).includes(code))
      if (pending) hints.set(date, { status: request.status === 'open' ? 'open' : 'approved', kind: request.kind })
    }
  }
  return hints
}

// --- deciding ------------------------------------------------------------------------------------------------

/** The Träger decides their own requests too; everyone else leaves their own to another planner. */
function decidesOwn(user: SessionUser): boolean {
  return user.role === 'provider'
}

/** Open requests of the facility's employees a planner may decide (not their own, except for the Träger), oldest first. */
export function listOpenRequests(db: Db, user: SessionUser, facilityId: number): LeaveRequestDto[] {
  const staff = loadEmployees(db, facilityId)
  if (staff.length === 0) return []
  const closures = loadClosures(db, facilityId)
  const limit = maxConcurrent(db, facilityId)
  const names = userNames(db)
  return db.select().from(leaveRequests)
    .where(and(
      eq(leaveRequests.status, 'open'),
      inArray(leaveRequests.employeeId, staff.map(employee => employee.id)),
      user.employeeId === null || decidesOwn(user) ? undefined : ne(leaveRequests.employeeId, user.employeeId),
    ))
    .orderBy(asc(leaveRequests.startDate), asc(leaveRequests.id)).all()
    .map(request => toDto(db, request, staff, closures, limit, names))
}

/**
 * Every request of the facility's employees touching the range, whatever its status, by start date („Alle Anträge und
 * Urlaube“; callers check the planner).
 */
export function listFacilityRequests(db: Db, facilityId: number, from: IsoDate, to: IsoDate): LeaveRequestDto[] {
  const staff = loadEmployees(db, facilityId)
  if (staff.length === 0) return []
  const closures = loadClosures(db, facilityId)
  const limit = maxConcurrent(db, facilityId)
  const names = userNames(db)
  return db.select().from(leaveRequests)
    .where(and(
      inArray(leaveRequests.employeeId, staff.map(employee => employee.id)),
      lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from),
    ))
    .orderBy(asc(leaveRequests.startDate), asc(leaveRequests.id)).all()
    .map(request => toDto(db, request, staff, closures, limit, names))
}

/** Whether the planner may decide the request here: open, and not their own (the Träger decides their own too). */
export function mayDecide(user: SessionUser, request: Pick<LeaveRequestDto, 'status' | 'employeeId'>): boolean {
  return request.status === 'open' && (request.employeeId !== user.employeeId || decidesOwn(user))
}

/**
 * Approves (writes "Urlaub", for an Überstundenfrei request "Überstundenfrei", for Fortbildung and Schule those codes, on
 * the request's days) or rejects an open request of one of the facility's employees. Fortbildung and Schule are booked
 * exactly as „Abwesenheit eintragen“ books them (whole days without time; an appointment's Fortbildung or one with a
 * time kept, see dayAbsenceKeeps). Approving over planned duties needs `overwrite`; otherwise the server answers
 * cells_occupied so the UI can ask first. The own request only by the Träger (403 own_leave_request for everyone else).
 */
export function decideLeaveRequest(
  db: Db, user: SessionUser, facilityId: number, id: number, decision: { approve: boolean; note: string; overwrite: boolean },
  now: Date = new Date(),
): { keptAbsences: number } {
  requirePlanner(db, user, facilityId)
  const request = db.select({ request: leaveRequests }).from(leaveRequests)
    .innerJoin(employees, eq(leaveRequests.employeeId, employees.id))
    .where(and(eq(leaveRequests.id, id), eq(employees.facilityId, facilityId))).get()?.request
  if (!request) throw new ServiceError(404, 'leave_request_not_found')
  if (request.status !== 'open') throw new ServiceError(409, 'leave_request_decided')
  if (request.employeeId === user.employeeId && !decidesOwn(user)) throw new ServiceError(403, 'own_leave_request')
  const decided = { decidedAt: now.toISOString(), decidedBy: user.id, decisionNote: decision.note.trim() }
  if (!decision.approve) {
    db.update(leaveRequests).set({ status: 'rejected', ...decided }).where(eq(leaveRequests.id, id)).run()
    return { keptAbsences: 0 }
  }
  const employee = loadEmployees(db, facilityId).find(candidate => candidate.id === request.employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const codeKey = codeKeyOf(request.kind)
  const keeps = dayAbsenceKeeps(db, employee.id, codeKey, request.startDate, request.endDate)
  const booking = planLeaveBooking(db, employee, loadClosures(db, facilityId), request.startDate, request.endDate, codeKey, keeps)
  if (booking.occupiedDays > 0 && !decision.overwrite) {
    throw new ServiceError(409, 'cells_occupied', { days: booking.occupiedDays, entries: booking.occupiedByOtherEntries })
  }
  db.transaction((tx) => {
    bookLeaveDays(tx, user, facilityId, employee.id, booking.days, codeKey, now)
    tx.update(leaveRequests).set({ status: 'approved', ...decided }).where(eq(leaveRequests.id, id)).run()
  })
  return { keptAbsences: booking.keptAbsences }
}

// --- booking leave into the plan (approved requests, „Urlaub eintragen“) ----------------------------------------

/** The codes leave is booked with: Urlaub, Sonderurlaub, Überstundenfrei. */
export type LeaveCodeKey = 'vacation' | 'special_leave' | typeof OVERTIME_OFF
/** The codes booked this way: the leave codes, and Fortbildung and Schule from „Abwesenheit eintragen“ (leaveEntries.ts). */
export type BookedCodeKey = LeaveCodeKey | 'training' | 'school'

export interface LeaveBooking {
  /** The employee's working days in the range outside closures (none: the range has no day to book). */
  requested: IsoDate[]
  /** The days to write the code on. */
  days: IsoDate[]
  /** Days kept because another full-day absence holds them (Krank, Fortbildung, Sonderurlaub …). */
  keptAbsences: number
  /** Days of `days` with entries the code replaces (duties, shifts, VZ, Büro, a help-out …): ask before writing. */
  occupiedDays: number
  /** Some of those days hold ÜF or another code that is no duty (not VZ/Büro): the question says „Einträge“. */
  occupiedByOtherEntries: boolean
}

/** The ids of the employee's entries an appointment made (Fortbildung from a Pflichttermin) between from and to. */
function appointmentEntryIds(db: Db, employeeId: number, from: IsoDate, to: IsoDate): Set<number> {
  return new Set(db.select({ id: entries.id }).from(entries).where(and(
    eq(entries.employeeId, employeeId), isNotNull(entries.calendarEventId), gte(entries.date, from), lte(entries.date, to),
  )).all().map(row => row.id))
}

/**
 * planLeaveBooking's `keeps` for booking `codeKey` between from and to: Fortbildung and Schule keep the entries of the
 * same code that are no whole day entered by hand as another absence (never replaced, never made a whole day) – an
 * appointment's Fortbildung, and one with a time or „Ganze Dauer anrechnen“ (plan cell features). Nothing for the
 * leave codes. „Abwesenheit eintragen“ (leaveEntries.ts) and approving a Fortbildung or Schule request use it alike.
 */
export function dayAbsenceKeeps(
  db: Db, employeeId: number, codeKey: BookedCodeKey, from: IsoDate, to: IsoDate,
): (entry: EntryDto) => boolean {
  if (!isDayAbsenceKind(codeKey)) return () => false
  const linked = appointmentEntryIds(db, employeeId, from, to)
  return entry => entry.codeKey === codeKey && (linked.has(entry.id) || entry.start !== null || entry.fullCredit === true)
}

/**
 * What booking leave (the code `codeKey`) on the employee's working days between from and to does: weekends, public
 * holidays of the home facility, the person's days off and closure days are never booked (see requestDays). Days with
 * another full-day absence (Krank, Fortbildung, Sonderurlaub …) stay as they are: e.g. a sick day must never become
 * leave (and planned leave never Überstundenfrei). Days that hold nothing but the same code for the whole day stay as
 * they are too. Only planned duties (shifts, VZ, Büro …) may be replaced, after asking (`occupiedDays`).
 * `keeps`: entries of the same code that count as another absence all the same (kept, never replaced), e.g. a
 * Fortbildung from an appointment when Fortbildung is entered by hand (leaveEntries.ts). `isBooked`: entries of the
 * same code with a time that count as booked all the same (their day is left alone and not counted), e.g. a timed ÜF
 * inside a period changed with „Bearbeiten“.
 */
export function planLeaveBooking(
  db: Db, employee: EmployeeRecord, closures: ReturnType<typeof loadClosures>, from: IsoDate, to: IsoDate, codeKey: BookedCodeKey,
  keeps: (entry: EntryDto) => boolean = () => false, isBooked: (entry: EntryDto) => boolean = () => false,
): LeaveBooking {
  const requested = requestDays(employee, from, to, closures)
  const wanted = new Set(requested)
  const dayEntries = loadEntries(db, { employeeId: employee.id, from, to }).filter(entry => wanted.has(entry.date))
  const absent = new Set(dayEntries.filter(entry => (entry.codeKey !== null && entry.codeKey !== codeKey
    && entry.creditMode === 'daily_target') || keeps(entry)).map(entry => entry.date))
  const notYetBooked = new Set(dayEntries.filter(entry => entry.codeKey !== codeKey || (entry.start !== null && !isBooked(entry)))
    .map(entry => entry.date))
  const booked = new Set(dayEntries.map(entry => entry.date).filter(date => !notYetBooked.has(date)))
  const days = requested.filter(date => !absent.has(date) && !booked.has(date))
  const occupied = dayEntries.filter(entry => !absent.has(entry.date) && entry.codeKey !== codeKey)
  return {
    requested, days, keptAbsences: absent.size, occupiedDays: new Set(occupied.map(entry => entry.date)).size,
    occupiedByOtherEntries: occupied.some(entry => entry.kind === 'code' && !isTargetGapCode(entry.codeKey)),
  }
}

/**
 * Writes the leave code on the days (replacing what they hold; logged and marked like any plan edit, see applyToCells);
 * Sonderurlaub with its reason (`reason`, checked by applyToCells).
 */
export function bookLeaveDays(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, days: IsoDate[], codeKey: BookedCodeKey, now: Date,
  reason: { specialLeaveReason?: string | null; specialLeaveText?: string | null } = {},
): void {
  if (days.length === 0) return
  const code = db.select().from(absenceCodes).where(eq(absenceCodes.key, codeKey)).get()
  if (!code) throw new ServiceError(500, 'code_not_found')
  const cells = days.map(date => ({ employeeId, date }))
  applyToCells(db, actor, facilityId, cells, 'replace', { kind: 'code', codeId: code.id, ...reason }, { now })
}

// --- planning page -------------------------------------------------------------------------------------------

/**
 * „Kalender & Urlaub“ for a leave planner: the facility's people on leave per day, the limit and the open requests to
 * decide (whoever edits the calendar gets the year calendar itself from /api/calendar).
 */
export function getLeavePlanningSummary(db: Db, user: SessionUser, facilityId: number, year: number): LeavePlanningSummaryDto {
  requirePlanner(db, user, facilityId)
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const days = loadInRange(db, from, to, loadEmployees(db, facilityId), loadClosures(db, facilityId))
  return {
    counts: Object.fromEntries(leaveLoad(days)),
    maxConcurrent: maxConcurrent(db, facilityId),
    openRequests: listOpenRequests(db, user, facilityId).filter(request => request.endDate >= from && request.startDate <= to),
  }
}

/**
 * The same with the facility's year calendar of leave and open requests, without Termine (for a planner who does not
 * edit the calendar: the leave planning's calendar as before).
 */
export function getLeavePlanning(db: Db, user: SessionUser, facilityId: number, year: number): LeavePlanningDto {
  const summary = getLeavePlanningSummary(db, user, facilityId, year)
  const calendar = getYearCalendar(db, facilityId, year, {
    showsProtected: seesProtectedCodes(user), parentalLeaveViewer: user,
  })
  const staff = loadEmployees(db, facilityId)
  const closures = loadClosures(db, facilityId)
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  // Requested days without another absence show as "beantragt" (Urlaub and ÜF; Fortbildung and Schule are no leave:
  // they are in the open requests above the calendar).
  const open = db.select().from(leaveRequests)
    .where(and(eq(leaveRequests.status, 'open'), lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from))).all()
    .filter(request => !isDayAbsenceKind(request.kind))
  for (const request of open) {
    const employee = staff.find(candidate => candidate.id === request.employeeId)
    const row = calendar.days[request.employeeId]
    if (!employee || !row) continue
    for (const date of requestDays(employee, request.startDate, request.endDate, closures)) row[date] ??= 'requested'
  }
  return { calendar: { ...calendar, events: [] }, ...summary }
}

// --- year calendar ---------------------------------------------------------------------------------------------

/**
 * The open requests of the facility's employees for the year calendar („Kalender & Urlaub“), with the days on which planned
 * leave and open requests together exceed the limit (counted as on the planning page). Only for the Leitung, the
 * Träger and the leave planners while leave requests are on; null for everyone else, so nobody else gets other
 * people's requests. Approved requests are leave in the plan already; rejected and withdrawn ones are not shown.
 */
export function calendarLeaveRequests(db: Db, user: SessionUser, facilityId: number, year: number): CalendarRequestsDto | null {
  if (!leaveRequestsEnabled(db)) return null
  const canPlan = isPlanner(db, user, facilityId)
  if (user.role !== 'admin' && user.role !== 'provider' && !canPlan) return null
  const staff = loadEmployees(db, facilityId)
  const closures = loadClosures(db, facilityId)
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const byId = new Map(staff.map(employee => [employee.id, employee]))
  const requests = staff.length === 0
    ? []
    : db.select().from(leaveRequests)
        .where(and(
          eq(leaveRequests.status, 'open'), inArray(leaveRequests.employeeId, staff.map(employee => employee.id)),
          lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from),
        ))
        .orderBy(asc(leaveRequests.startDate), asc(leaveRequests.id)).all()
        .map((request) => {
          const employee = byId.get(request.employeeId)!
          const days = requestDays(employee, request.startDate, request.endDate, closures)
          return {
            id: request.id, employeeId: request.employeeId, kind: request.kind, startDate: request.startDate,
            endDate: request.endDate, workdays: requestedDays(request.kind, days, employee), createdAt: request.createdAt,
            dates: days.filter(date => date >= from && date <= to),
          }
        })
  const limit = maxConcurrent(db, facilityId)
  const load = leaveLoad(loadInRange(db, from, to, staff, closures))
  const overLimit = daysOverLimit(load, dateRange(from, to), limit)
  return { requests, maxConcurrent: limit, overLimit: Object.fromEntries(overLimit.map(date => [date, load.get(date)!])), canPlan }
}
