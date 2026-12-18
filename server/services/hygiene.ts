import { and, asc, eq, gte, inArray, isNull, lte, max } from 'drizzle-orm'
import { isWeekend, monthDates, todayIso } from '../../shared/domain/dates'
import { isHolidayIn } from '../../shared/domain/holidays'
import {
  DEFAULT_HYGIENE_PLAN, HYGIENE_AREA_NAME_MAX, HYGIENE_FREQUENCIES, HYGIENE_SESSION_MAX_MINUTES, HYGIENE_TASK_TEXT_MAX, hygieneOpen,
  hygienePeriod, hygienePeriodLabel, hygienePeriodsBetween, hygieneShort, normalizeHygieneText, type HygieneFrequency,
} from '../../shared/domain/hygiene'
import { can } from '../../shared/domain/permissions'
import { parseTime } from '../../shared/domain/time'
import { nowInBerlin } from '../../shared/domain/timeRecords'
import type { IsoDate } from '../../shared/domain/types'
import type {
  HygieneMonthDto, HygieneMonthRowDto, HygienePlanDto, HygieneTabletDto, HygieneTickDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, facilities, hygieneAreas, hygieneTasks, hygieneTicks, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { facilityPublicHolidayRules } from './holidayRules'
import { accountRights } from './permissions'
import { closureOn, loadClosures } from './queries'
import { terminalStatus, verifyEmployeePin } from './terminal'

/**
 * „Hygieneplan“ (shared/domain/hygiene.ts, approved 2026-12-17). The office (hygiene.edit) keeps the facility's Bereiche
 * and tasks; removing archives (history stays). At the tablet a person of its list opens the plan with name and PIN –
 * nothing is unlocked, the session only remembers who and since when (server/utils/auth.ts hygieneSession, at most
 * HYGIENE_SESSION_MAX_MINUTES) – and ticks tasks as done; each tick keeps the task's text as it was. A tick is taken back
 * by the same person on the same day, or by anyone with hygiene.edit (at the tablet: their own active account in this
 * facility holds it). The month overview shows the ticks like the paper form and marks periods without one „offen“.
 */

type Terminal = { id: number; facilityId: number }
type AreaRow = typeof hygieneAreas.$inferSelect
type TaskRow = typeof hygieneTasks.$inferSelect
type TickRow = typeof hygieneTicks.$inferSelect

/** The tablet session of the plan (the session's server-only part): who entered the PIN and when. */
export interface HygieneSession {
  employeeId: number
  since: string
}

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
function assertOnTabletList(db: Db, terminal: Terminal, employeeId: number, now: Date): void {
  if (!terminalStatus(db, terminal.facilityId, now).some(person => person.employeeId === employeeId)) {
    throw new ServiceError(404, 'employee_not_found')
  }
}

/**
 * „Hygieneplan“ from the tablet's start page: a person on the tablet's list (404 employee_not_found otherwise, without
 * counting a PIN attempt) enters their PIN (the same attempts and lock as stamping) and gets the plan. Nothing is
 * unlocked; the route keeps the person in the session (HygieneSession).
 */
export function openTabletHygiene(db: Db, terminal: Terminal, employeeId: number, pin: string, now: Date = new Date()): HygieneTabletDto {
  assertOnTabletList(db, terminal, employeeId, now)
  verifyEmployeePin(db, employeeId, pin, now)
  return tabletHygieneView(db, terminal, employeeId, now)
}

/**
 * The person of the tablet's plan session (403 hygiene_locked without one, from another time than the last
 * HYGIENE_SESSION_MAX_MINUTES, or when the person is no longer on the tablet's list).
 */
export function tabletHygienePerson(db: Db, terminal: Terminal, session: HygieneSession | false | undefined, now: Date = new Date()): number {
  if (!session || !session.employeeId) throw new ServiceError(403, 'hygiene_locked')
  const since = Date.parse(session.since)
  if (!Number.isFinite(since) || now.getTime() - since > HYGIENE_SESSION_MAX_MINUTES * 60_000 || since > now.getTime() + 60_000) {
    throw new ServiceError(403, 'hygiene_locked')
  }
  if (!terminalStatus(db, terminal.facilityId, now).some(person => person.employeeId === session.employeeId)) {
    throw new ServiceError(403, 'hygiene_locked')
  }
  return session.employeeId
}

/**
 * Whether the person at the tablet may take back anyone's tick: their own active account of this facility (as for
 * changing child records at the tablet) holds hygiene.edit here. Helpers of another facility never.
 */
function tabletEditor(db: Db, terminal: Terminal, employeeId: number): boolean {
  const employee = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()
  if (employee?.facilityId !== terminal.facilityId) return false
  const account = db.select().from(users).where(and(eq(users.employeeId, employeeId), eq(users.active, true))).get()
  if (!account) return false
  return can(accountRights(db, { id: account.id, role: account.role, facilityId: terminal.facilityId }).permissions, 'hygiene.edit')
}

/** The Berlin day a tick was made (not the typed time: a tick is always of the day it was made). */
const tickDay = (tick: TickRow) => todayIso(new Date(tick.createdAt))

/** The plan for the person at the tablet: every Bereich with its tasks and the ticks of their current period. */
export function tabletHygieneView(db: Db, terminal: Terminal, employeeId: number, now: Date = new Date()): HygieneTabletDto {
  const today = nowInBerlin(now).date
  const person = db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).get()
  const editor = tabletEditor(db, terminal, employeeId)
  const plan = getHygienePlan(db, terminal.facilityId)
  const taskIds = plan.areas.flatMap(area => area.tasks.map(task => task.id))
  // The longest period is the half-year: its ticks are the oldest any task needs.
  const oldest = hygienePeriod('halfYearly', today)!.from
  const ticks = taskIds.length === 0 ? [] : db.select().from(hygieneTicks)
    .where(and(inArray(hygieneTicks.taskId, taskIds), gte(hygieneTicks.doneOn, oldest), lte(hygieneTicks.doneOn, today)))
    .orderBy(asc(hygieneTicks.doneOn), asc(hygieneTicks.doneAt), asc(hygieneTicks.id)).all()
  const byTask = Map.groupBy(ticks, tick => tick.taskId)
  const toDto = (tick: TickRow): HygieneTickDto => ({
    id: tick.id, doneOn: tick.doneOn, doneAt: tick.doneAt, name: tick.employeeName, short: tick.employeeShort,
    canUndo: editor || (tick.employeeId === employeeId && tickDay(tick) === today),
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
  let doneAt = nowMinutes
  const typed = input.time?.trim() ?? ''
  if (typed) {
    const parsed = parseTime(typed)
    if (parsed === null || parsed >= 24 * 60) throw new ServiceError(400, 'hygiene_time_invalid')
    if (parsed > nowMinutes) throw new ServiceError(400, 'hygiene_time_future')
    doneAt = parsed
  }
  const employee = db.select({ name: employees.name, shortName: employees.shortName }).from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  db.transaction((tx) => {
    const period = hygienePeriod(task.frequency, today)
    if (period) {
      const done = tx.select({ id: hygieneTicks.id }).from(hygieneTicks)
        .where(and(eq(hygieneTicks.taskId, task.id), gte(hygieneTicks.doneOn, period.from), lte(hygieneTicks.doneOn, period.to))).get()
      if (done) throw new ServiceError(409, 'hygiene_already_done')
    }
    tx.insert(hygieneTicks).values({
      facilityId: terminal.facilityId, taskId: task.id, taskText: task.text, doneOn: today, doneAt, employeeId,
      employeeName: employee.name, employeeShort: hygieneShort(employee.name, employee.shortName), createdAt: now.toISOString(),
    }).run()
  })
  return tabletHygieneView(db, terminal, employeeId, now)
}

function loadTick(db: Db, facilityId: number, id: number): TickRow {
  const row = db.select().from(hygieneTicks).where(eq(hygieneTicks.id, id)).get()
  if (!row || row.facilityId !== facilityId) throw new ServiceError(404, 'hygiene_tick_not_found')
  return row
}

/**
 * Takes a tick back at the tablet: the person's own of today, or anyone's when their own account may edit the plan
 * (tabletEditor); 403 hygiene_undo_forbidden otherwise, 404 hygiene_tick_not_found for another facility's.
 */
export function undoTabletHygieneTick(db: Db, terminal: Terminal, employeeId: number, tickId: number, now: Date = new Date()): HygieneTabletDto {
  const tick = loadTick(db, terminal.facilityId, tickId)
  const own = tick.employeeId === employeeId && tickDay(tick) === nowInBerlin(now).date
  if (!own && !tabletEditor(db, terminal, employeeId)) throw new ServiceError(403, 'hygiene_undo_forbidden')
  db.delete(hygieneTicks).where(eq(hygieneTicks.id, tick.id)).run()
  return tabletHygieneView(db, terminal, employeeId, now)
}

/** Takes a tick back in the office (hygiene.edit; another facility's is 404). */
export function undoHygieneTick(db: Db, facilityId: number, tickId: number): void {
  const tick = loadTick(db, facilityId, tickId)
  db.delete(hygieneTicks).where(eq(hygieneTicks.id, tick.id)).run()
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
 * that day. A task due once per period has its periods that touch the month, have begun by today and hold no tick (also
 * outside the month: a week reaching into it) under `open`. The legend names every Kürzel of the month.
 */
export function hygieneMonth(db: Db, facilityId: number, year: number, month: number, now: Date = new Date()): HygieneMonthDto {
  const today = nowInBerlin(now).date
  const dates = monthDates(year, month)
  const first = dates[0]!
  const last = dates[dates.length - 1]!
  const closed = closedDays(db, facilityId)
  const ticks = db.select().from(hygieneTicks)
    .where(and(eq(hygieneTicks.facilityId, facilityId), gte(hygieneTicks.doneOn, first), lte(hygieneTicks.doneOn, last)))
    .orderBy(asc(hygieneTicks.doneOn), asc(hygieneTicks.doneAt), asc(hygieneTicks.id)).all()
  const ticksByTask = Map.groupBy(ticks, tick => tick.taskId)
  const allAreas = db.select().from(hygieneAreas).where(eq(hygieneAreas.facilityId, facilityId))
    .orderBy(asc(hygieneAreas.sortOrder), asc(hygieneAreas.id)).all()
  const allTasks = db.select().from(hygieneTasks).where(eq(hygieneTasks.facilityId, facilityId))
    .orderBy(asc(hygieneTasks.sortOrder), asc(hygieneTasks.id)).all()
  const shown = allTasks.filter(task => task.archivedAt === null || ticksByTask.has(task.id))
  // The ticks of the periods reaching out of the month (a week, a quarter, a half-year), for „offen“.
  const wideFrom = hygienePeriod('halfYearly', first)!.from
  const wideTo = hygienePeriod('halfYearly', last)!.to
  const shownIds = shown.map(task => task.id)
  const doneDays = Map.groupBy(shownIds.length === 0 ? [] : db.select({ taskId: hygieneTicks.taskId, doneOn: hygieneTicks.doneOn })
    .from(hygieneTicks)
    .where(and(inArray(hygieneTicks.taskId, shownIds), gte(hygieneTicks.doneOn, wideFrom), lte(hygieneTicks.doneOn, wideTo))).all(),
  row => row.taskId)
  const frequencyOrder = (frequency: HygieneFrequency) => HYGIENE_FREQUENCIES.indexOf(frequency)

  const rowOf = (task: TaskRow): HygieneMonthRowDto => {
    const cells: HygieneMonthRowDto['cells'] = {}
    for (const tick of ticksByTask.get(task.id) ?? []) {
      (cells[tick.doneOn] ??= []).push({ id: tick.id, short: tick.employeeShort, name: tick.employeeName, doneAt: tick.doneAt, taskText: tick.taskText })
    }
    const done = (doneDays.get(task.id) ?? []).map(row => row.doneOn)
    const open = task.frequency === 'daily' || task.frequency === 'asNeeded' || task.archivedAt !== null
      ? []
      : hygienePeriodsBetween(task.frequency, first, last).filter(period => hygieneOpen(period, done, today))
          .map(period => ({ ...period, label: hygienePeriodLabel(task.frequency, period) }))
    return { taskId: task.id, text: task.text, frequency: task.frequency, archived: task.archivedAt !== null, cells, open }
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
    areas,
    legend: [...legend].map(([key, name]) => ({ short: key.split('\u0000')[0]!, name }))
      .sort((a, b) => a.short.localeCompare(b.short, 'de') || a.name.localeCompare(b.name, 'de')),
  }
}
