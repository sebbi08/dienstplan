import { randomBytes } from 'node:crypto'
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, max, or } from 'drizzle-orm'
import { isWeekend, monthDates, todayIso } from '../../shared/domain/dates'
import { isHolidayIn } from '../../shared/domain/holidays'
import {
  DEFAULT_HYGIENE_PLAN, HYGIENE_AREA_NAME_MAX, HYGIENE_FREQUENCIES, HYGIENE_SESSION_MAX_MINUTES, HYGIENE_TASK_TEXT_MAX,
  hygieneOpenPeriods, hygienePeriod, hygienePeriodLabel, hygienePeriodsBetween, hygieneShort, hygieneWidestRange, normalizeHygieneText, type HygieneFrequency,
} from '../../shared/domain/hygiene'
import { isRightsRole } from '../../shared/domain/permissionBundles'
import { can } from '../../shared/domain/permissions'
import { oldRowsBefore } from '../../shared/domain/retention'
import { isEmployedInRange, isEmployedOn } from '../../shared/domain/targets'
import { parseTime } from '../../shared/domain/time'
import { nowInBerlin } from '../../shared/domain/timeRecords'
import type { IsoDate } from '../../shared/domain/types'
import type {
  HygieneMonthDto, HygieneMonthRowDto, HygienePlanDto, HygieneTabletDto, HygieneTickDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, facilities, hygieneAreas, hygieneSessions, hygieneTasks, hygieneTicks, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { resolveFacilityId } from './facilities'
import { facilityPublicHolidayRules } from './holidayRules'
import { accountRights } from './permissions'
import { closureOn, loadClosures, loadEmployee, loadEmployees } from './queries'
import { getRetentionSettings } from './retentionSettings'
import { terminalStatus, verifyEmployeePin } from './terminal'

/**
 * „Hygieneplan“ (shared/domain/hygiene.ts, approved 2026-12-17). The office (hygiene.edit) keeps the facility's Bereiche
 * and tasks; removing archives (history stays). At the tablet a person of its list opens the plan with name and PIN –
 * nothing is unlocked; a row of hygiene_sessions remembers who and since when (its token in the tablet's session, at most
 * HYGIENE_SESSION_MAX_MINUTES) – and ticks tasks as done; each tick keeps the task's text as it was. A tick is taken back
 * by the same person on the same day, or by anyone with hygiene.edit (at the tablet: their own active account in this
 * facility holds it); taking back keeps the row with who and when (removedAt), left out everywhere. The month overview
 * shows the ticks like the paper form and marks periods without one „offen“; there the office may also tick after the
 * fact („Nachtragen“, naming who did it; the row names the account that entered it).
 */

type Terminal = { id: number; facilityId: number }
type AreaRow = typeof hygieneAreas.$inferSelect
type TaskRow = typeof hygieneTasks.$inferSelect
type TickRow = typeof hygieneTicks.$inferSelect

// ---- default plan ----

/**
 * Gives the facility DEFAULT_HYGIENE_PLAN once: only while it has no Bereich at all (Bereiche are archived, never
 * deleted, so a facility that had one never gets the defaults again). Answers whether it seeded.
 */
export function seedHygienePlan(db: Db, facilityId: number, now: Date = new Date()): boolean {
  if (db.select({ id: hygieneAreas.id }).from(hygieneAreas).where(eq(hygieneAreas.facilityId, facilityId)).limit(1).get()) return false
  const createdAt = now.toISOString()
  DEFAULT_HYGIENE_PLAN.forEach((area, areaIndex) => {
    const { id: areaId } = db.insert(hygieneAreas).values({ facilityId, name: area.name, sortOrder: areaIndex, createdAt })
      .returning({ id: hygieneAreas.id }).get()
    db.insert(hygieneTasks).values(area.tasks.map((task, sortOrder) => ({
      facilityId, areaId, text: task.text, frequency: task.frequency, sortOrder, createdAt,
    }))).run()
  })
  return true
}

/** Startup step: every facility without a Bereich gets the default plan (each in its own transaction); answers how many. */
export function seedPendingHygienePlans(db: Db, now: Date = new Date()): number {
  const seeded = new Set(db.selectDistinct({ id: hygieneAreas.facilityId }).from(hygieneAreas).all().map(row => row.id))
  const pending = db.select({ id: facilities.id }).from(facilities).all().filter(facility => !seeded.has(facility.id))
  for (const facility of pending) db.transaction(tx => seedHygienePlan(tx, facility.id, now))
  return pending.length
}

// ---- Bereiche and tasks (office) ----

function activeAreas(db: Db, facilityId: number): AreaRow[] {
  return db.select().from(hygieneAreas).where(and(eq(hygieneAreas.facilityId, facilityId), isNull(hygieneAreas.archivedAt)))
    .orderBy(asc(hygieneAreas.sortOrder), asc(hygieneAreas.id)).all()
}

function activeTasks(db: Db, facilityId: number): TaskRow[] {
  return db.select().from(hygieneTasks).where(and(eq(hygieneTasks.facilityId, facilityId), isNull(hygieneTasks.archivedAt)))
    .orderBy(asc(hygieneTasks.sortOrder), asc(hygieneTasks.id)).all()
}

/** The facility's Bereiche with their tasks, both not archived, in their order. */
export function getHygienePlan(db: Db, facilityId: number): HygienePlanDto {
  const tasks = Map.groupBy(activeTasks(db, facilityId), task => task.areaId)
  return {
    areas: activeAreas(db, facilityId).map(area => ({
      id: area.id, name: area.name,
      tasks: (tasks.get(area.id) ?? []).map(task => ({ id: task.id, areaId: task.areaId, text: task.text, frequency: task.frequency })),
    })),
  }
}

/** An active Bereich of the facility (404 hygiene_area_not_found otherwise: archived, another facility's, unknown). */
function loadArea(db: Db, facilityId: number, id: number): AreaRow {
  const row = db.select().from(hygieneAreas).where(eq(hygieneAreas.id, id)).get()
  if (!row || row.facilityId !== facilityId || row.archivedAt !== null) throw new ServiceError(404, 'hygiene_area_not_found')
  return row
}

/** An active task of the facility (404 hygiene_task_not_found otherwise). */
function loadTask(db: Db, facilityId: number, id: number): TaskRow {
  const row = db.select().from(hygieneTasks).where(eq(hygieneTasks.id, id)).get()
  if (!row || row.facilityId !== facilityId || row.archivedAt !== null) throw new ServiceError(404, 'hygiene_task_not_found')
  return row
}

function checkedName(name: string): string {
  const value = normalizeHygieneText(name)
  if (!value) throw new ServiceError(400, 'hygiene_name_required')
  if (value.length > HYGIENE_AREA_NAME_MAX) throw new ServiceError(400, 'hygiene_name_too_long')
  return value
}

function checkedText(text: string): string {
  const value = normalizeHygieneText(text)
  if (!value) throw new ServiceError(400, 'hygiene_text_required')
  if (value.length > HYGIENE_TASK_TEXT_MAX) throw new ServiceError(400, 'hygiene_text_too_long')
  return value
}

function checkedFrequency(value: string): HygieneFrequency {
  if (!(HYGIENE_FREQUENCIES as readonly string[]).includes(value)) throw new ServiceError(400, 'hygiene_frequency_invalid')
  return value as HygieneFrequency
}

/** A new Bereich at the end. */
export function createHygieneArea(db: Db, facilityId: number, input: { name: string }, now: Date = new Date()): number {
  const name = checkedName(input.name)
  const last = db.select({ value: max(hygieneAreas.sortOrder) }).from(hygieneAreas).where(eq(hygieneAreas.facilityId, facilityId)).get()?.value
  return db.insert(hygieneAreas).values({ facilityId, name, sortOrder: (last ?? -1) + 1, createdAt: now.toISOString() })
    .returning({ id: hygieneAreas.id }).get().id
}

export function renameHygieneArea(db: Db, facilityId: number, id: number, input: { name: string }): void {
  loadArea(db, facilityId, id)
  db.update(hygieneAreas).set({ name: checkedName(input.name) }).where(eq(hygieneAreas.id, id)).run()
}

/** Removes a Bereich from the plan with its tasks (archived: the ticks and old months stay). */
export function archiveHygieneArea(db: Db, facilityId: number, id: number, now: Date = new Date()): void {
  loadArea(db, facilityId, id)
  const at = now.toISOString()
  db.transaction((tx) => {
    tx.update(hygieneTasks).set({ archivedAt: at }).where(and(eq(hygieneTasks.areaId, id), isNull(hygieneTasks.archivedAt))).run()
    tx.update(hygieneAreas).set({ archivedAt: at }).where(eq(hygieneAreas.id, id)).run()
  })
}

/** Moves the row one place up or down among `rows` (in order) and numbers them by position; nothing at either end. */
function swapOrder<T extends { id: number; sortOrder: number }>(
  rows: readonly T[], id: number, direction: 'up' | 'down', write: (row: T, sortOrder: number) => void,
): void {
  const index = rows.findIndex(row => row.id === id)
  const target = direction === 'up' ? index - 1 : index + 1
  if (index === -1 || target < 0 || target >= rows.length) return
  const order = [...rows]
  ;[order[index], order[target]] = [order[target]!, order[index]!]
  order.forEach((row, position) => {
    if (row.sortOrder !== position) write(row, position)
  })
}

/** One place up or down among the active Bereiche. */
export function moveHygieneArea(db: Db, facilityId: number, id: number, direction: 'up' | 'down'): void {
  loadArea(db, facilityId, id)
  db.transaction(tx => swapOrder(activeAreas(tx, facilityId), id, direction,
    (row, sortOrder) => tx.update(hygieneAreas).set({ sortOrder }).where(eq(hygieneAreas.id, row.id)).run()))
}

function nextTaskOrder(db: Db, areaId: number): number {
  const last = db.select({ value: max(hygieneTasks.sortOrder) }).from(hygieneTasks).where(eq(hygieneTasks.areaId, areaId)).get()?.value
  return (last ?? -1) + 1
}

/** A new task at the end of its Bereich. */
export function createHygieneTask(
  db: Db, facilityId: number, input: { areaId: number; text: string; frequency: string }, now: Date = new Date(),
): number {
  const area = loadArea(db, facilityId, input.areaId)
  const text = checkedText(input.text)
  const frequency = checkedFrequency(input.frequency)
  return db.insert(hygieneTasks).values({
    facilityId, areaId: area.id, text, frequency, sortOrder: nextTaskOrder(db, area.id), createdAt: now.toISOString(),
  }).returning({ id: hygieneTasks.id }).get().id
}

/**
 * Changes a task's text and Häufigkeit, or moves it to another Bereich (at its end). The ticks keep the text they were
 * made with; the month overview shows them under the task wherever it is now.
 */
export function updateHygieneTask(
  db: Db, facilityId: number, id: number, input: { areaId: number; text: string; frequency: string },
): void {
  const task = loadTask(db, facilityId, id)
  const area = loadArea(db, facilityId, input.areaId)
  const text = checkedText(input.text)
  const frequency = checkedFrequency(input.frequency)
  const sortOrder = area.id === task.areaId ? task.sortOrder : nextTaskOrder(db, area.id)
  db.update(hygieneTasks).set({ areaId: area.id, text, frequency, sortOrder }).where(eq(hygieneTasks.id, id)).run()
}

/** Removes a task from the plan (archived: its ticks and old months stay). */
export function archiveHygieneTask(db: Db, facilityId: number, id: number, now: Date = new Date()): void {
  loadTask(db, facilityId, id)
  db.update(hygieneTasks).set({ archivedAt: now.toISOString() }).where(eq(hygieneTasks.id, id)).run()
}

/** One place up or down among the active tasks of its Bereich. */
export function moveHygieneTask(db: Db, facilityId: number, id: number, direction: 'up' | 'down'): void {
  const task = loadTask(db, facilityId, id)
  db.transaction(tx => swapOrder(activeTasks(tx, facilityId).filter(row => row.areaId === task.areaId), id, direction,
    (row, sortOrder) => tx.update(hygieneTasks).set({ sortOrder }).where(eq(hygieneTasks.id, row.id)).run()))
}

// ---- the tablet ----

/** The person must be on the tablet's list (employed today, with a PIN; helpers planned here today too). */
function onTabletList(db: Db, terminal: Terminal, employeeId: number, now: Date): boolean {
  return terminalStatus(db, terminal.facilityId, now).some(person => person.employeeId === employeeId)
}

/**
 * „Hygieneplan“ from the tablet's start page: a person on the tablet's list (404 employee_not_found otherwise, without
 * counting a PIN attempt) enters their PIN (the same attempts and lock as stamping) and gets the plan. Nothing is
 * unlocked; the plan stays open for this person as a row of hygiene_sessions (one per tablet: a new PIN replaces the
 * previous one), whose token the route keeps in the tablet's session.
 */
export function openTabletHygiene(
  db: Db, terminal: Terminal, employeeId: number, pin: string, now: Date = new Date(),
): { token: string; plan: HygieneTabletDto } {
  if (!onTabletList(db, terminal, employeeId, now)) throw new ServiceError(404, 'employee_not_found')
  verifyEmployeePin(db, employeeId, pin, now)
  const token = randomBytes(32).toString('base64url')
  const max = new Date(now.getTime() - HYGIENE_SESSION_MAX_MINUTES * 60_000).toISOString()
  db.transaction((tx) => {
    // Sessions that ran out (of every tablet) and the tablet's previous one.
    tx.delete(hygieneSessions).where(or(lt(hygieneSessions.createdAt, max), eq(hygieneSessions.terminalUserId, terminal.id))).run()
    tx.insert(hygieneSessions).values({ id: token, terminalUserId: terminal.id, facilityId: terminal.facilityId, employeeId, createdAt: now.toISOString() }).run()
  })
  return { token, plan: tabletHygieneView(db, terminal, employeeId, now) }
}

/** Closes the tablet's plan the token stands for (only that one). */
export function lockTabletHygiene(db: Db, terminal: Terminal, token: string | false | undefined): void {
  if (!token) return
  db.delete(hygieneSessions).where(and(eq(hygieneSessions.terminalUserId, terminal.id), eq(hygieneSessions.id, token))).run()
}

/**
 * The person of the tablet's open plan (403 hygiene_locked without one: no token, closed, another tablet's, older than
 * HYGIENE_SESSION_MAX_MINUTES, or the person no longer on the tablet's list – then the row is deleted).
 */
export function tabletHygienePerson(db: Db, terminal: Terminal, token: string | false | undefined, now: Date = new Date()): number {
  const row = token ? db.select().from(hygieneSessions).where(eq(hygieneSessions.id, token)).get() : undefined
  if (!row || row.terminalUserId !== terminal.id || row.facilityId !== terminal.facilityId) throw new ServiceError(403, 'hygiene_locked')
  const since = Date.parse(row.createdAt)
  if (now.getTime() - since > HYGIENE_SESSION_MAX_MINUTES * 60_000 || since > now.getTime() + 60_000
    || !onTabletList(db, terminal, row.employeeId, now)) {
    db.delete(hygieneSessions).where(eq(hygieneSessions.id, row.id)).run()
    throw new ServiceError(403, 'hygiene_locked')
  }
  return row.employeeId
}

/**
 * Whether the person at the tablet may take back anyone's tick: as for editing the plan at the tablet (tabletUnlock.ts
 * planEditorFor), their own active account – no new password pending, working in this facility itself – holds
 * hygiene.edit here. A person without an account, or a helper from another facility, never.
 */
function tabletEditor(db: Db, terminal: Terminal, employeeId: number): boolean {
  const employee = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()
  if (employee?.facilityId !== terminal.facilityId) return false
  const account = db.select().from(users).where(and(eq(users.employeeId, employeeId), eq(users.active, true))).get()
  if (!account || account.mustChangePassword) return false
  if (isRightsRole(account.role) && resolveFacilityId(db, account) !== terminal.facilityId) return false
  return can(accountRights(db, { id: account.id, role: account.role, facilityId: terminal.facilityId }).permissions, 'hygiene.edit')
}

/** The Berlin day a tick was made (not the typed time: a tick is always of the day it was made). */
const tickDay = (tick: TickRow) => todayIso(new Date(tick.createdAt))
/** The person's own tick made at the tablet today (one entered in the office is not theirs to take back). */
const ownOfToday = (tick: TickRow, employeeId: number, today: IsoDate) =>
  tick.employeeId === employeeId && tick.enteredByName === '' && tickDay(tick) === today
/** The ticks that count: not taken back. */
const counted = isNull(hygieneTicks.removedAt)

/** The plan for the person at the tablet: every Bereich with its tasks and the ticks of their current period. */
export function tabletHygieneView(db: Db, terminal: Terminal, employeeId: number, now: Date = new Date()): HygieneTabletDto {
  const today = nowInBerlin(now).date
  const person = db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).get()
  const editor = tabletEditor(db, terminal, employeeId)
  const plan = getHygienePlan(db, terminal.facilityId)
  const taskIds = plan.areas.flatMap(area => area.tasks.map(task => task.id))
  // Every current period lies in this range (a week may begin in the previous half-year).
  const oldest = hygieneWidestRange(today, today).from
  const ticks = taskIds.length === 0 ? [] : db.select().from(hygieneTicks)
    .where(and(inArray(hygieneTicks.taskId, taskIds), gte(hygieneTicks.doneOn, oldest), lte(hygieneTicks.doneOn, today), counted))
    .orderBy(asc(hygieneTicks.doneOn), asc(hygieneTicks.doneAt), asc(hygieneTicks.id)).all()
  const byTask = Map.groupBy(ticks, tick => tick.taskId)
  const toDto = (tick: TickRow): HygieneTickDto => ({
    id: tick.id, doneOn: tick.doneOn, doneAt: tick.doneAt, name: tick.employeeName, short: tick.employeeShort,
    canUndo: editor || ownOfToday(tick, employeeId, today),
  })
  return {
    name: person?.name ?? '',
    today,
    areas: plan.areas.map(area => ({
      id: area.id, name: area.name,
      tasks: area.tasks.map((task) => {
        const period = hygienePeriod(task.frequency, today) ?? { from: today, to: today }
        const inPeriod = (byTask.get(task.id) ?? []).filter(tick => tick.doneOn >= period.from && tick.doneOn <= period.to)
        return {
          id: task.id, text: task.text, frequency: task.frequency,
          open: task.frequency !== 'asNeeded' && inPeriod.length === 0,
          ticks: inPeriod.map(toDto),
        }
      }),
    })),
  }
}

/**
 * „Erledigt“: the person ticks a task of this facility's plan (404 hygiene_task_not_found otherwise) as done today, at
 * the time typed (H:MM, not later than now: 400 hygiene_time_invalid / hygiene_time_future) or now. A task due once per
 * period that is done in it already is 409 hygiene_already_done; „nach Bedarf“ any number of times.
 */
export function tickHygieneTask(
  db: Db, terminal: Terminal, employeeId: number, input: { taskId: number; time?: string | null }, now: Date = new Date(),
): HygieneTabletDto {
  const { date: today, minutes: nowMinutes } = nowInBerlin(now)
  const task = loadTask(db, terminal.facilityId, input.taskId)
  const doneAt = typedTime(input.time, today, today, nowMinutes) ?? nowMinutes
  const employee = db.select({ name: employees.name, shortName: employees.shortName }).from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  addTick(db, task, { id: employeeId, ...employee }, today, doneAt, null, now)
  return tabletHygieneView(db, terminal, employeeId, now)
}

/**
 * The time typed (H:MM; 400 hygiene_time_invalid), on today not later than now (400 hygiene_time_future); null when
 * nothing was typed.
 */
function typedTime(time: string | null | undefined, date: IsoDate, today: IsoDate, nowMinutes: number): number | null {
  const typed = time?.trim() ?? ''
  if (!typed) return null
  const parsed = parseTime(typed)
  if (parsed === null || parsed >= 24 * 60) throw new ServiceError(400, 'hygiene_time_invalid')
  if (date === today && parsed > nowMinutes) throw new ServiceError(400, 'hygiene_time_future')
  return parsed
}

/**
 * Stores a tick of the task on `doneOn`: a task due once per period that is done in it already is 409
 * hygiene_already_done; „nach Bedarf“ any number of times. `entered`: the office account that ticked after the fact.
 */
function addTick(
  db: Db, task: TaskRow, employee: { id: number; name: string; shortName: string }, doneOn: IsoDate, doneAt: number | null,
  entered: { userId: number; name: string } | null, now: Date,
): void {
  db.transaction((tx) => {
    const period = hygienePeriod(task.frequency, doneOn)
    if (period) {
      const done = tx.select({ id: hygieneTicks.id }).from(hygieneTicks)
        .where(and(eq(hygieneTicks.taskId, task.id), gte(hygieneTicks.doneOn, period.from), lte(hygieneTicks.doneOn, period.to), counted)).get()
      if (done) throw new ServiceError(409, 'hygiene_already_done')
    }
    tx.insert(hygieneTicks).values({
      facilityId: task.facilityId, taskId: task.id, taskText: task.text, doneOn, doneAt, employeeId: employee.id,
      employeeName: employee.name, employeeShort: hygieneShort(employee.name, employee.shortName), createdAt: now.toISOString(),
      enteredByUserId: entered?.userId ?? null, enteredByName: entered?.name ?? '',
    }).run()
  })
}

/** The name an office account is recorded with: its employee's name, else the user name. */
function accountName(db: Db, actor: { username: string; employeeId: number | null }): string {
  const name = actor.employeeId === null
    ? undefined
    : db.select({ name: employees.name }).from(employees).where(eq(employees.id, actor.employeeId)).get()?.name
  return name ?? actor.username
}

/**
 * „Nachtragen“ in the office (hygiene.edit): ticks a task of the facility's plan (404 hygiene_task_not_found otherwise,
 * also for a removed one) as done on a day up to today (400 hygiene_date_future) and not older than the Löschfrist keeps
 * (400 hygiene_date_too_old: it would be due for deletion at once; before the task existed is fine – copying the paper
 * plan) by an employee of the facility employed
 * then (404 employee_not_found / 400 employee_not_employed), at the time typed (optional; on today not later than now).
 * The same rule as at the tablet: once per period (409 hygiene_already_done). The row names the account that entered it.
 */
export function backfillHygieneTick(
  db: Db, actor: { id: number; username: string; employeeId: number | null }, facilityId: number,
  input: { taskId: number; date: IsoDate; employeeId: number; time?: string | null }, now: Date = new Date(),
): void {
  const { date: today, minutes: nowMinutes } = nowInBerlin(now)
  const task = loadTask(db, facilityId, input.taskId)
  if (input.date > today) throw new ServiceError(400, 'hygiene_date_future')
  if (input.date < hygieneKeptFrom(db, facilityId, today)) throw new ServiceError(400, 'hygiene_date_too_old')
  const employee = loadEmployee(db, input.employeeId)
  if (!employee || employee.facilityId !== facilityId) throw new ServiceError(404, 'employee_not_found')
  if (!isEmployedOn(employee.info, input.date)) throw new ServiceError(400, 'employee_not_employed')
  const doneAt = typedTime(input.time, input.date, today, nowMinutes)
  addTick(db, task, employee, input.date, doneAt, { userId: actor.id, name: accountName(db, actor) }, now)
}

/** The oldest day whose ticks the facility's Löschfrist still keeps (older ones are due for deletion). */
function hygieneKeptFrom(db: Db, facilityId: number, today: IsoDate): IsoDate {
  return oldRowsBefore(today, getRetentionSettings(db, facilityId).hygieneYears)
}

/** A tick of the facility that counts (404 hygiene_tick_not_found otherwise: unknown, another facility's, taken back). */
function loadTick(db: Db, facilityId: number, id: number): TickRow {
  const row = db.select().from(hygieneTicks).where(eq(hygieneTicks.id, id)).get()
  if (!row || row.facilityId !== facilityId || row.removedAt !== null) throw new ServiceError(404, 'hygiene_tick_not_found')
  return row
}

/** Who takes a tick back: an office account or the person at the tablet, with the name as it is now. */
type Remover = { userId: number; employeeId: number | null; name: string } | { userId: null; employeeId: number; name: string }

/** Takes a tick back: kept as a trace with who and when (removedAt …), shown nowhere and counted for nothing. */
function removeTick(db: Db, tick: TickRow, remover: Remover, now: Date): void {
  db.update(hygieneTicks).set({
    removedAt: now.toISOString(), removedByUserId: remover.userId, removedByEmployeeId: remover.employeeId, removedByName: remover.name,
  }).where(eq(hygieneTicks.id, tick.id)).run()
}

/**
 * Takes a tick back at the tablet: the person's own of today, or anyone's when their own account may edit the plan
 * (tabletEditor); 403 hygiene_undo_forbidden otherwise, 404 hygiene_tick_not_found for another facility's.
 */
export function undoTabletHygieneTick(db: Db, terminal: Terminal, employeeId: number, tickId: number, now: Date = new Date()): HygieneTabletDto {
  const tick = loadTick(db, terminal.facilityId, tickId)
  const own = ownOfToday(tick, employeeId, nowInBerlin(now).date)
  if (!own && !tabletEditor(db, terminal, employeeId)) throw new ServiceError(403, 'hygiene_undo_forbidden')
  const name = db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).get()?.name ?? ''
  removeTick(db, tick, { userId: null, employeeId, name }, now)
  return tabletHygieneView(db, terminal, employeeId, now)
}

/** Takes a tick back in the office (hygiene.edit; another facility's is 404), naming the account. */
export function undoHygieneTick(
  db: Db, actor: { id: number; username: string; employeeId: number | null }, facilityId: number, tickId: number, now: Date = new Date(),
): void {
  const tick = loadTick(db, facilityId, tickId)
  removeTick(db, tick, { userId: actor.id, employeeId: actor.employeeId, name: accountName(db, actor) }, now)
}

// ---- the month overview ----

/** Days on which the facility is closed: weekends, its public holidays and closure days (grey in the table). */
function closedDays(db: Db, facilityId: number): (date: IsoDate) => boolean {
  const rules = facilityPublicHolidayRules(db, facilityId)
  const closures = loadClosures(db, facilityId)
  return date => isWeekend(date) || isHolidayIn(date, rules) || closureOn(closures, date) !== null
}

/**
 * The month like the paper form: per Bereich (the active ones, and an archived one with ticks in the month) its tasks
 * grouped by Häufigkeit (the active ones, and archived ones with ticks in the month), a cell per day with the ticks of
 * that day (taken-back ones left out). A task due once per period has under `open` its periods touching the month that
 * have no tick (also outside the month: a week reaching into it), see hygieneOpenPeriods – not before the task existed,
 * not before the Löschfrist's cutoff, not while the facility was closed. The legend names every Kürzel of the month.
 */
export function hygieneMonth(db: Db, facilityId: number, year: number, month: number, now: Date = new Date()): HygieneMonthDto {
  const today = nowInBerlin(now).date
  const dates = monthDates(year, month)
  const first = dates[0]!
  const last = dates[dates.length - 1]!
  const closed = closedDays(db, facilityId)
  const ticks = db.select().from(hygieneTicks)
    .where(and(eq(hygieneTicks.facilityId, facilityId), gte(hygieneTicks.doneOn, first), lte(hygieneTicks.doneOn, last), counted))
    .orderBy(asc(hygieneTicks.doneOn), asc(hygieneTicks.doneAt), asc(hygieneTicks.id)).all()
  const ticksByTask = Map.groupBy(ticks, tick => tick.taskId)
  const allAreas = db.select().from(hygieneAreas).where(eq(hygieneAreas.facilityId, facilityId))
    .orderBy(asc(hygieneAreas.sortOrder), asc(hygieneAreas.id)).all()
  const allTasks = db.select().from(hygieneTasks).where(eq(hygieneTasks.facilityId, facilityId))
    .orderBy(asc(hygieneTasks.sortOrder), asc(hygieneTasks.id)).all()
  const shown = allTasks.filter(task => task.archivedAt === null || ticksByTask.has(task.id))
  // The ticks of the periods reaching out of the month (a week, a quarter, a half-year), for „offen“.
  const wide = hygieneWidestRange(first, last)
  const shownIds = shown.map(task => task.id)
  const doneDays = Map.groupBy(shownIds.length === 0 ? [] : db.select({ taskId: hygieneTicks.taskId, doneOn: hygieneTicks.doneOn })
    .from(hygieneTicks)
    .where(and(inArray(hygieneTicks.taskId, shownIds), gte(hygieneTicks.doneOn, wide.from), lte(hygieneTicks.doneOn, wide.to), counted)).all(),
  row => row.taskId)
  // Older periods than the Löschfrist keeps may have lost their ticks: never „offen“.
  const cutoff = hygieneKeptFrom(db, facilityId, today)
  // The ticks taken back in the month: shown in the cell's details on the page (not in the printout).
  const removedByTask = Map.groupBy(db.select().from(hygieneTicks)
    .where(and(eq(hygieneTicks.facilityId, facilityId), gte(hygieneTicks.doneOn, first), lte(hygieneTicks.doneOn, last), isNotNull(hygieneTicks.removedAt)))
    .orderBy(asc(hygieneTicks.doneOn), asc(hygieneTicks.removedAt), asc(hygieneTicks.id)).all(), tick => tick.taskId)
  const tickDto = (tick: TickRow) => ({
    id: tick.id, short: tick.employeeShort, name: tick.employeeName, doneAt: tick.doneAt, taskText: tick.taskText,
    entered: tick.enteredByName === '' ? null : { by: tick.enteredByName, on: todayIso(new Date(tick.createdAt)) },
  })
  const frequencyOrder = (frequency: HygieneFrequency) => HYGIENE_FREQUENCIES.indexOf(frequency)

  const rowOf = (task: TaskRow): HygieneMonthRowDto => {
    const cells: HygieneMonthRowDto['cells'] = {}
    for (const tick of ticksByTask.get(task.id) ?? []) (cells[tick.doneOn] ??= []).push(tickDto(tick))
    const removed: HygieneMonthRowDto['removed'] = {}
    for (const tick of removedByTask.get(task.id) ?? []) {
      (removed[tick.doneOn] ??= []).push({ ...tickDto(tick), removed: { by: tick.removedByName, on: todayIso(new Date(tick.removedAt!)) } })
    }
    const done = (doneDays.get(task.id) ?? []).map(row => row.doneOn)
    // The periods (once per week or longer) touching the month that are done: no „Nachtragen“ on their days.
    const donePeriods = task.frequency === 'daily' || task.frequency === 'asNeeded'
      ? []
      : hygienePeriodsBetween(task.frequency, first, last).filter(period => done.some(day => period.from <= day && day <= period.to))
    const created = todayIso(new Date(task.createdAt))
    const open = task.archivedAt !== null
      ? []
      : hygieneOpenPeriods(task.frequency, first, last, done, today, { created, keptFrom: cutoff, closed })
          .map(period => ({ ...period, label: hygienePeriodLabel(task.frequency, period) }))
    return {
      taskId: task.id, text: task.text, frequency: task.frequency, archived: task.archivedAt !== null, cells, removed, open, done: donePeriods,
    }
  }

  const areas = allAreas.flatMap((area) => {
    const tasks = shown.filter(task => task.areaId === area.id)
      .sort((a, b) => frequencyOrder(a.frequency) - frequencyOrder(b.frequency))
    if (area.archivedAt !== null && !tasks.some(task => ticksByTask.has(task.id))) return []
    return [{ id: area.id, name: area.name, archived: area.archivedAt !== null, rows: tasks.map(rowOf) }]
  })
  const legend = new Map<string, string>()
  for (const tick of ticks) {
    if (!legend.has(`${tick.employeeShort}\u0000${tick.employeeName}`)) legend.set(`${tick.employeeShort}\u0000${tick.employeeName}`, tick.employeeName)
  }
  const facility = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId)).get()
  return {
    year, month, facilityName: facility?.name ?? '',
    days: dates.map(date => ({ date, grey: closed(date) })),
    backfill: { from: cutoff, to: today },
    areas,
    legend: [...legend].map(([key, name]) => ({ short: key.split('\u0000')[0]!, name }))
      .sort((a, b) => a.short.localeCompare(b.short, 'de') || a.name.localeCompare(b.name, 'de')),
    staff: loadEmployees(db, facilityId).filter(employee => isEmployedInRange(employee.info, first, last))
      .map(employee => ({ id: employee.id, name: employee.name })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
  }
}
