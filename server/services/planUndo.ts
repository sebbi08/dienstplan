import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm'
import { cellKey } from '../../shared/domain/cells'
import { addDays } from '../../shared/domain/dates'
import { PRIVATE_CODE_KEYS } from '../../shared/domain/maternity'
import { can } from '../../shared/domain/permissions'
import { MAX_UNDO_STEP_SIZE, MAX_UNDO_STEPS, MAX_UNDO_USER_SIZE, PLAN_UNDO_TTL_HOURS } from '../../shared/domain/planUndo'
import type { IsoDate } from '../../shared/domain/types'
import type { CellRef, NoteField, PlanUndoLabel, PlanUndoResultDto, PlanUndoStepDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  absenceCodes, calendarEvents, closures, dayNotes, earlySickLeaves, employees, entries, eventTrainingDays, helpOuts, planUndoSteps,
  weekTemplateEntries, weekTemplateMarks, weekTemplates, weekTemplateUses,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { logChange } from './changeLog'
import { isForeignKeyError } from './employeeDeletion'
import { describeCellIn } from './entries'
import { groupNames } from './groups'
import { assertHelpOutRemovable, isHelperOn } from './helpOuts'
import { assertHelpersAllowed } from './helpoutPairs'
import { assertClosureOnlyLeave, closureOnlyChecks } from './leave'

// „Rückgängig“ / „Wiederholen“ in the Dienstplan (user decision 2026-12-14), like Word: each edit made on the plan page
// (it sends PLAN_UNDO_HEADER) is remembered as a step with the rows of everything it may touch – its scope – as they
// were before and after (recordPlanEdit). Undoing writes the before-rows back, redoing the after-rows, with their ids,
// links (closure, appointment, service) and timestamps – but only while what the step changed is still exactly as the
// step left it and the closures and appointments its rows come from are unchanged (UndoContext); otherwise the whole
// step is refused (409 undo_conflict), never a part. Only what the edit changed is remembered (changedScope), at most
// MAX_UNDO_STEP_SIZE (bigger: not remembered, undoTooLarge). Steps live PLAN_UNDO_TTL_HOURS (the hourly run deletes
// older ones); the page keeps only their ids.

/** Who may undo a step: the account that made it, in the same facility, from the same place ('web' or the tablet's unlock). */
export interface UndoOwner {
  userId: number
  facilityId: number
  origin: string
}

/**
 * What a plan edit may touch. Cells are a person's whole day in every facility (their entries – also a help-out
 * elsewhere, a closure booked again – and their „Im Dienst erkrankt“ marker); notes, help-outs and the week marks and
 * uses of a template belong to the step's facility (weeks: the Monday and the mark's group, 0 = the whole facility).
 */
export interface UndoScope {
  cells?: CellRef[]
  notes?: IsoDate[]
  helpOuts?: { employeeId: number; year: number; month: number }[]
  weeks?: { weekStart: IsoDate; groupId: number }[]
}

type EntryRow = typeof entries.$inferSelect
type SickRow = typeof earlySickLeaves.$inferSelect
type NoteRow = typeof dayNotes.$inferSelect
type HelpOutRow = typeof helpOuts.$inferSelect
type MarkRow = typeof weekTemplateMarks.$inferSelect
type UseRow = typeof weekTemplateUses.$inferSelect

/** The rows of a scope at one moment (each list in a fixed order, so two states compare as JSON). */
interface UndoRows {
  entries: EntryRow[]
  sickLeaves: SickRow[]
  notes: NoteRow[]
  helpOuts: HelpOutRow[]
  marks: MarkRow[]
  uses: UseRow[]
}

const CLOSURE_COLUMNS = {
  id: closures.id, facilityId: closures.facilityId, startDate: closures.startDate, endDate: closures.endDate, mode: closures.mode,
}
const EVENT_COLUMNS = {
  id: calendarEvents.id, date: calendarEvents.date, endDate: calendarEvents.endDate, start: calendarEvents.start, end: calendarEvents.end,
  planTraining: calendarEvents.planTraining, trainingFullCredit: calendarEvents.trainingFullCredit,
  trainingBreakStart: calendarEvents.trainingBreakStart, trainingBreakEnd: calendarEvents.trainingBreakEnd, closureId: calendarEvents.closureId,
}
type ClosureRow = { [K in keyof typeof CLOSURE_COLUMNS]: (typeof closures.$inferSelect)[K] }
type EventRow = { [K in keyof typeof EVENT_COLUMNS]: (typeof calendarEvents.$inferSelect)[K] }
type TrainingDayRow = typeof eventTrainingDays.$inferSelect

/**
 * What the rows of a step's cells were made from and are not written by the step: the Schließzeiten over its cells
 * (those of the people's home facility, of the plan and of a help-out) and the ones its entries are booked from (dates
 * and mode decide what a closure books), the Pflichttermine its Fortbildungen come from (days, times, break, credit)
 * and the days those noted in the people's plan. Changed since (a closure shortened or switched to „Schließtag“, an
 * appointment moved): the step's rows no longer fit, so undo and redo refuse.
 */
interface UndoContext {
  closures: ClosureRow[]
  events: EventRow[]
  trainingDays: TrainingDayRow[]
}

/** A step's rows and what they depend on (the context is the same before and after). */
type UndoState = UndoRows & UndoContext

const json = (value: unknown) => JSON.stringify(value)
const byId = <T extends { id: number }>(rows: T[]) => rows.sort((a, b) => a.id - b.id)
/** At most this many rows per INSERT (SQLite's limit of bound values). */
const INSERT_CHUNK = 400

function uniqueCells(cells: readonly CellRef[]): CellRef[] {
  return [...new Map(cells.map(cell => [cellKey(cell.employeeId, cell.date), cell])).values()]
}

/** The cells' rows of a table with employee_id and date, per employee. */
function cellRows<T extends { id: number }>(cells: readonly CellRef[], load: (employeeId: number, dates: IsoDate[]) => T[]): T[] {
  const rows: T[] = []
  for (const [employeeId, own] of Map.groupBy(uniqueCells(cells), cell => cell.employeeId)) {
    rows.push(...load(employeeId, [...new Set(own.map(cell => cell.date))]))
  }
  return byId(rows)
}

/** The scope's rows now. */
function capture(db: Db, facilityId: number, scope: UndoScope): UndoRows {
  const cells = scope.cells ?? []
  return {
    entries: cellRows(cells, (employeeId, dates) => db.select().from(entries)
      .where(and(eq(entries.employeeId, employeeId), inArray(entries.date, dates))).all()),
    sickLeaves: cellRows(cells, (employeeId, dates) => db.select().from(earlySickLeaves)
      .where(and(eq(earlySickLeaves.employeeId, employeeId), inArray(earlySickLeaves.date, dates))).all()),
    notes: scope.notes?.length
      ? db.select().from(dayNotes).where(and(eq(dayNotes.facilityId, facilityId), inArray(dayNotes.date, [...new Set(scope.notes)])))
          .orderBy(asc(dayNotes.date)).all()
      : [],
    helpOuts: byId((scope.helpOuts ?? []).flatMap(key => db.select().from(helpOuts).where(and(
      eq(helpOuts.employeeId, key.employeeId), eq(helpOuts.facilityId, facilityId), eq(helpOuts.year, key.year), eq(helpOuts.month, key.month),
    )).all())),
    marks: (scope.weeks ?? []).flatMap(key => db.select().from(weekTemplateMarks).where(and(
      eq(weekTemplateMarks.facilityId, facilityId), eq(weekTemplateMarks.groupId, key.groupId), eq(weekTemplateMarks.weekStart, key.weekStart),
    )).all()),
    uses: byId([...new Set((scope.weeks ?? []).map(key => key.weekStart))].flatMap(weekStart => db.select().from(weekTemplateUses)
      .where(and(eq(weekTemplateUses.facilityId, facilityId), eq(weekTemplateUses.weekStart, weekStart))).all())),
  }
}

/** The context (UndoContext) of `cells` now; `states`: the step's rows, whose closures and appointments count too. */
function contextOf(db: Db, facilityId: number, cells: readonly CellRef[], states: readonly Pick<UndoRows, 'entries'>[]): UndoContext {
  const unique = uniqueCells(cells)
  if (unique.length === 0) return { closures: [], events: [], trainingDays: [] }
  const keys = new Set(unique.map(cell => cellKey(cell.employeeId, cell.date)))
  const rows = states.flatMap(state => state.entries).filter(row => keys.has(cellKey(row.employeeId, row.date)))
  const homes = new Map(db.select({ id: employees.id, facilityId: employees.facilityId }).from(employees)
    .where(inArray(employees.id, [...new Set(unique.map(cell => cell.employeeId))])).all().map(row => [row.id, row.facilityId]))
  // The facilities whose closures may book a cell, with the cells' dates.
  const datesOf = new Map<number, Set<IsoDate>>()
  const add = (id: number, date: IsoDate) => datesOf.set(id, (datesOf.get(id) ?? new Set()).add(date))
  for (const cell of unique) {
    add(facilityId, cell.date)
    const home = homes.get(cell.employeeId)
    if (home !== undefined) add(home, cell.date)
  }
  for (const row of rows) if (row.helpFacilityId !== null) add(row.helpFacilityId, row.date)
  const found = new Map<number, ClosureRow>()
  for (const [id, set] of datesOf) {
    const dates = [...set].sort()
    const overlapping = db.select(CLOSURE_COLUMNS).from(closures)
      .where(and(eq(closures.facilityId, id), lte(closures.startDate, dates.at(-1)!), gte(closures.endDate, dates[0]!))).all()
    for (const closure of overlapping) {
      if (dates.some(date => closure.startDate <= date && date <= closure.endDate)) found.set(closure.id, closure)
    }
  }
  const booked = [...new Set(rows.flatMap(row => (row.closureId === null || found.has(row.closureId) ? [] : [row.closureId])))]
  if (booked.length > 0) for (const closure of db.select(CLOSURE_COLUMNS).from(closures).where(inArray(closures.id, booked)).all()) found.set(closure.id, closure)
  const eventIds = [...new Set(rows.flatMap(row => (row.calendarEventId === null ? [] : [row.calendarEventId])))]
  const trainingDays: TrainingDayRow[] = []
  for (const [employeeId, own] of Map.groupBy(unique, cell => cell.employeeId)) {
    trainingDays.push(...db.select().from(eventTrainingDays)
      .where(and(eq(eventTrainingDays.employeeId, employeeId), inArray(eventTrainingDays.date, own.map(cell => cell.date)))).all())
  }
  trainingDays.sort((a, b) => a.eventId - b.eventId || a.employeeId - b.employeeId || a.date.localeCompare(b.date))
  return {
    closures: byId([...found.values()]),
    events: eventIds.length === 0 ? [] : byId(db.select(EVENT_COLUMNS).from(calendarEvents).where(inArray(calendarEvents.id, eventIds)).all()),
    trainingDays,
  }
}

/** The part of `rows` that belongs to `scope` (the cells, notes, help-outs and weeks it names). */
function rowsIn(rows: UndoRows, scope: UndoScope): UndoRows {
  const cells = new Set((scope.cells ?? []).map(cell => cellKey(cell.employeeId, cell.date)))
  const notes = new Set(scope.notes ?? [])
  const helpers = new Set((scope.helpOuts ?? []).map(key => `${key.employeeId}:${key.year}:${key.month}`))
  const marks = new Set((scope.weeks ?? []).map(key => `${key.groupId}:${key.weekStart}`))
  const weeks = new Set((scope.weeks ?? []).map(key => key.weekStart))
  return {
    entries: rows.entries.filter(row => cells.has(cellKey(row.employeeId, row.date))),
    sickLeaves: rows.sickLeaves.filter(row => cells.has(cellKey(row.employeeId, row.date))),
    notes: rows.notes.filter(row => notes.has(row.date)),
    helpOuts: rows.helpOuts.filter(row => helpers.has(`${row.employeeId}:${row.year}:${row.month}`)),
    marks: rows.marks.filter(row => marks.has(`${row.groupId}:${row.weekStart}`)),
    uses: rows.uses.filter(row => weeks.has(row.weekStart)),
  }
}

/**
 * What an edit changed of what it may have touched (`scope`): the cells, Info days, helper columns and weeks whose
 * rows differ. Only these are remembered and later compared – a colleague's edit of a cell the step left alone (a day a
 * template skipped, an Info field it kept) does not stop „Rückgängig“.
 */
function changedScope(scope: UndoScope, before: UndoRows, after: UndoRows): UndoScope {
  const differs = <T>(rowsOf: (rows: UndoRows) => T[]) => json(rowsOf(before)) !== json(rowsOf(after))
  const narrowed: UndoScope = {}
  const cells = [...changedCells(before, after).values()]
  if (cells.length > 0) narrowed.cells = cells
  const notes = [...new Set(scope.notes ?? [])].filter(date => differs(rows => rows.notes.filter(row => row.date === date)))
  if (notes.length > 0) narrowed.notes = notes
  const helpers = (scope.helpOuts ?? []).filter(key => differs(rows => rows.helpOuts.filter(row =>
    row.employeeId === key.employeeId && row.year === key.year && row.month === key.month)))
  if (helpers.length > 0) narrowed.helpOuts = helpers
  const weeks = (scope.weeks ?? []).filter(key => differs(rows => [
    ...rows.marks.filter(row => row.groupId === key.groupId && row.weekStart === key.weekStart),
    ...rows.uses.filter(row => row.weekStart === key.weekStart),
  ]))
  if (weeks.length > 0) narrowed.weeks = weeks
  return narrowed
}

/** The keys of the cells whose rows differ between two states. */
function changedCells(a: UndoRows, b: UndoRows): Map<string, CellRef> {
  const rowsOf = (state: UndoRows) => {
    const cells = new Map<string, unknown[]>()
    for (const row of [...state.entries, ...state.sickLeaves]) {
      const key = cellKey(row.employeeId, row.date)
      cells.set(key, [...(cells.get(key) ?? []), row])
    }
    return cells
  }
  const [rowsA, rowsB] = [rowsOf(a), rowsOf(b)]
  const changed = new Map<string, CellRef>()
  for (const row of [...a.entries, ...a.sickLeaves, ...b.entries, ...b.sickLeaves]) {
    const key = cellKey(row.employeeId, row.date)
    if (!changed.has(key) && json(rowsA.get(key) ?? []) !== json(rowsB.get(key) ?? [])) {
      changed.set(key, { employeeId: row.employeeId, date: row.date })
    }
  }
  return changed
}

function employeeName(db: Db, employeeId: number): string {
  return db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).get()?.name ?? ''
}

/**
 * Runs a plan edit (`run`, given the transaction) and, when the plan page asked for it (`owner`), remembers it as a step
 * of „Rückgängig“: of the scope what changed, before and after, with its context, in the same transaction. Nothing
 * changed: no step (null); more than MAX_UNDO_STEP_SIZE: no step either and `undoTooLarge`. `label` 'cells' names the
 * changed cells (one: the person and the day; several: how many). Each place (account, facility, office or tablet
 * unlock) keeps at most twice MAX_UNDO_STEPS steps (the page's history, whose entries may hold two steps), an account
 * at most MAX_UNDO_USER_SIZE in all; older ones go.
 */
export function recordPlanEdit<T>(
  db: Db, owner: UndoOwner | null, scope: UndoScope, label: PlanUndoLabel | 'cells', run: (db: Db) => T, now: Date = new Date(),
): { result: T; undo: PlanUndoResultDto } {
  if (!owner) return { result: run(db), undo: {} }
  return db.transaction((tx) => {
    const wideBefore = capture(tx, owner.facilityId, scope)
    const result = run(tx)
    const wideAfter = capture(tx, owner.facilityId, scope)
    if (json(wideBefore) === json(wideAfter)) return { result, undo: { undoStep: null } }
    const changed = changedScope(scope, wideBefore, wideAfter)
    const context = contextOf(tx, owner.facilityId, changed.cells ?? [], [wideBefore, wideAfter])
    const before: UndoState = { ...rowsIn(wideBefore, changed), ...context }
    const after: UndoState = { ...rowsIn(wideAfter, changed), ...context }
    let named: PlanUndoLabel
    if (label === 'cells') {
      const cells = changed.cells ?? []
      const only = cells.length === 1 ? cells[0]! : null
      named = { kind: 'cells', count: cells.length, name: only && employeeName(tx, only.employeeId), date: only?.date ?? null }
    }
    else named = label
    const stored = { label: json(named), scope: json(changed), before: json(before), after: json(after) }
    if (stored.label.length + stored.scope.length + stored.before.length + stored.after.length > MAX_UNDO_STEP_SIZE) {
      return { result, undo: { undoStep: null, undoTooLarge: true } }
    }
    const id = tx.insert(planUndoSteps).values({
      userId: owner.userId, facilityId: owner.facilityId, origin: owner.origin, ...stored, state: 'done', createdAt: now.toISOString(),
    }).returning({ id: planUndoSteps.id }).get().id
    trimSteps(tx, owner)
    return { result, undo: { undoStep: { id, label: named } } }
  })
}

/** Keeps the owner's place at most twice MAX_UNDO_STEPS steps and the account at most MAX_UNDO_USER_SIZE; the oldest go. */
function trimSteps(tx: Db, owner: UndoOwner): void {
  const size = sql<number>`length(${planUndoSteps.label}) + length(${planUndoSteps.scope}) + length(${planUndoSteps.before}) + length(${planUndoSteps.after})`
  const steps = tx.select({ id: planUndoSteps.id, facilityId: planUndoSteps.facilityId, origin: planUndoSteps.origin, size })
    .from(planUndoSteps).where(eq(planUndoSteps.userId, owner.userId)).orderBy(desc(planUndoSteps.id)).all()
  let inPlace = 0
  let total = 0
  const dropped: number[] = []
  for (const step of steps) {
    const here = step.facilityId === owner.facilityId && step.origin === owner.origin
    if (here) inPlace++
    if (here && inPlace > MAX_UNDO_STEPS * 2) {
      dropped.push(step.id)
      continue
    }
    total += step.size
    if (total > MAX_UNDO_USER_SIZE) dropped.push(step.id)
  }
  for (let index = 0; index < dropped.length; index += INSERT_CHUNK) {
    tx.delete(planUndoSteps).where(inArray(planUndoSteps.id, dropped.slice(index, index + INSERT_CHUNK))).run()
  }
}

/** The rows to delete (in `current`, not identical in `target`) and to insert (in `target`, not identical in `current`). */
function rowDiff<T>(current: T[], target: T[], keyOf: (row: T) => string): { remove: T[]; add: T[] } {
  const wanted = new Map(target.map(row => [keyOf(row), json(row)]))
  const held = new Map(current.map(row => [keyOf(row), json(row)]))
  return {
    remove: current.filter(row => wanted.get(keyOf(row)) !== json(row)),
    add: target.filter(row => held.get(keyOf(row)) !== json(row)),
  }
}

function insertChunked<T>(rows: T[], insert: (chunk: T[]) => void): void {
  for (let index = 0; index < rows.length; index += INSERT_CHUNK) insert(rows.slice(index, index + INSERT_CHUNK))
}

/**
 * Why the scope is no longer as the step left it (for the message): 'context' – a closure or appointment its rows come
 * from changed (often with the cells it booked again); 'other' – provably another person (a differing entry or „Im
 * Dienst erkrankt“ written by another account); 'unknown' – anything else (the user elsewhere, a deleted row, an Info
 * field, the app itself).
 */
function changedBy(current: UndoState, expected: UndoState, actorId: number): 'context' | 'other' | 'unknown' {
  const context: (keyof UndoContext)[] = ['closures', 'events', 'trainingDays']
  if (context.some(key => json(current[key]) !== json(expected[key]))) return 'context'
  const byOther = (id: number | null) => id !== null && id !== actorId
  if (rowDiff(current.entries, expected.entries, row => String(row.id)).remove.some(row => byOther(row.updatedBy))) return 'other'
  return rowDiff(current.sickLeaves, expected.sickLeaves, row => String(row.id)).remove.some(row => byOther(row.createdBy)) ? 'other' : 'unknown'
}

/** The facilities that show a cell: the person's home facility and those of their help-outs in either state. */
function facilitiesOf(db: Db, cell: CellRef, states: UndoState[]): { home: number | null; all: number[] } {
  const home = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, cell.employeeId)).get()?.facilityId ?? null
  const helped = states.flatMap(state => state.entries)
    .filter(row => row.employeeId === cell.employeeId && row.date === cell.date && row.helpFacilityId !== null)
    .map(row => row.helpFacilityId!)
  return { home, all: [...new Set([...(home === null ? [] : [home]), ...helped])] }
}

/**
 * Writes `to` over the scope, which must hold exactly `from`, with the same context (409 undo_conflict otherwise, with
 * `by` from changedBy). Checked as a plan edit would be:
 * - Krank, Kind krank, Mutterschutz, Beschäftigungsverbot: without employees.sickness a changed cell may not hold one
 *   now (403 protected_cell, as „Krank melden“ leaves the day to the Leitung) nor get one back other than Krank;
 * - every changed cell belongs to the facility's plan (its staff or a helper that month) and help-out entries written
 *   back need a helper column and the Träger's permission (help_out_not_paired);
 * - a helper column taken away may hold no entries and no released duties (help_out_has_entries, help_out_released);
 * - „Urlaub nur an Schließtagen“ (closure_only_leave);
 * - a closure, appointment, service or child an entry refers to that no longer exists: 409 undo_gone.
 * In a released month each changed cell and Info field is logged like any change (also in the other facility of a
 * help-out), so the next release tells the people concerned.
 */
function restoreState(
  tx: Db, actor: SessionUser, facilityId: number, scope: UndoScope, from: UndoState, to: UndoState, direction: 'undo' | 'redo', now: Date,
): void {
  const current: UndoState = { ...capture(tx, facilityId, scope), ...contextOf(tx, facilityId, scope.cells ?? [], [from, to]) }
  if (json(current) !== json(from)) throw new ServiceError(409, 'undo_conflict', { by: changedBy(current, from, actor.id), direction })
  const cells = [...changedCells(from, to).values()]
  if (!can(actor.permissions, 'employees.sickness')) {
    const privateCodes = new Map(tx.select({ id: absenceCodes.id, key: absenceCodes.key }).from(absenceCodes)
      .where(inArray(absenceCodes.key, [...PRIVATE_CODE_KEYS])).all().map(row => [row.id, row.key]))
    const keys = new Set(cells.map(cell => cellKey(cell.employeeId, cell.date)))
    const inChanged = (row: EntryRow) => keys.has(cellKey(row.employeeId, row.date)) && row.absenceCodeId !== null && privateCodes.has(row.absenceCodeId)
    if (from.entries.some(inChanged) || to.entries.some(row => inChanged(row) && privateCodes.get(row.absenceCodeId!) !== 'sick')) {
      throw new ServiceError(403, 'protected_cell')
    }
  }
  for (const cell of cells) {
    const home = tx.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, cell.employeeId)).get()
    if (!home) throw new ServiceError(409, 'undo_gone')
    if (home.facilityId !== facilityId && !isHelperOn(tx, facilityId, cell.employeeId, cell.date)) {
      throw new ServiceError(409, 'undo_conflict', { by: 'unknown', direction })
    }
  }
  const closureOnly = closureOnlyChecks(tx, cells)
  const names = new Map<number, Record<number, string>>()
  const namesOf = (id: number) => names.get(id) ?? names.set(id, groupNames(tx, id)).get(id)!
  const shown = cells.map((cell) => {
    const { home, all } = facilitiesOf(tx, cell, [from, to])
    return { cell, views: all.map(id => ({ id, helper: id !== home, before: describeCellIn(tx, id, cell, id !== home, namesOf(id)) })) }
  })

  try {
    const entryDiff = rowDiff(from.entries, to.entries, row => String(row.id))
    if (entryDiff.remove.length > 0) tx.delete(entries).where(inArray(entries.id, entryDiff.remove.map(row => row.id))).run()
    insertChunked(entryDiff.add, chunk => tx.insert(entries).values(chunk).run())
    const sickDiff = rowDiff(from.sickLeaves, to.sickLeaves, row => String(row.id))
    if (sickDiff.remove.length > 0) tx.delete(earlySickLeaves).where(inArray(earlySickLeaves.id, sickDiff.remove.map(row => row.id))).run()
    insertChunked(sickDiff.add, chunk => tx.insert(earlySickLeaves).values(chunk).run())
    const noteDiff = rowDiff(from.notes, to.notes, row => row.date)
    for (const row of noteDiff.remove) tx.delete(dayNotes).where(and(eq(dayNotes.facilityId, row.facilityId), eq(dayNotes.date, row.date))).run()
    if (noteDiff.add.length > 0) tx.insert(dayNotes).values(noteDiff.add).run()
    const helpDiff = rowDiff(from.helpOuts, to.helpOuts, row => String(row.id))
    if (helpDiff.remove.length > 0) tx.delete(helpOuts).where(inArray(helpOuts.id, helpDiff.remove.map(row => row.id))).run()
    if (helpDiff.add.length > 0) tx.insert(helpOuts).values(helpDiff.add).run()
    const markDiff = rowDiff(from.marks, to.marks, row => `${row.groupId}:${row.weekStart}`)
    for (const row of markDiff.remove) {
      tx.delete(weekTemplateMarks).where(and(
        eq(weekTemplateMarks.facilityId, row.facilityId), eq(weekTemplateMarks.groupId, row.groupId), eq(weekTemplateMarks.weekStart, row.weekStart),
      )).run()
    }
    if (markDiff.add.length > 0) tx.insert(weekTemplateMarks).values(markDiff.add).run()
    const useDiff = rowDiff(from.uses, to.uses, row => String(row.id))
    if (useDiff.remove.length > 0) tx.delete(weekTemplateUses).where(inArray(weekTemplateUses.id, useDiff.remove.map(row => row.id))).run()
    if (useDiff.add.length > 0) tx.insert(weekTemplateUses).values(useDiff.add).run()

    // Help-out entries written back: the person is still a helper there, and the Träger still allows it.
    for (const row of entryDiff.add.filter(row => row.helpFacilityId !== null)) {
      if (!isHelperOn(tx, row.helpFacilityId!, row.employeeId, row.date)) throw new ServiceError(409, 'undo_conflict', { by: 'unknown', direction })
      assertHelpersAllowed(tx, row.helpFacilityId!, [row.employeeId])
    }
    const keptHelpOuts = new Set(to.helpOuts.map(row => row.id))
    for (const row of helpDiff.remove.filter(row => !keptHelpOuts.has(row.id))) assertHelpOutRemovable(tx, row)
    if (helpDiff.add.length > 0) assertHelpersAllowed(tx, facilityId, helpDiff.add.map(row => row.employeeId))
    assertClosureOnlyLeave(tx, closureOnly)
  }
  catch (error) {
    if (isForeignKeyError(error)) throw new ServiceError(409, 'undo_gone')
    throw error
  }

  const timestamp = now.toISOString()
  for (const { cell, views } of shown) {
    for (const view of views) {
      logChange(tx, {
        facilityId: view.id, date: cell.date, employeeId: cell.employeeId, field: 'entry', before: view.before,
        after: describeCellIn(tx, view.id, cell, view.helper, namesOf(view.id)), actorId: actor.id, now: timestamp,
      })
    }
  }
  const noteOf = (state: UndoState, date: IsoDate) => state.notes.find(row => row.date === date)
  for (const date of new Set(scope.notes ?? [])) {
    for (const field of ['info1', 'info2'] as NoteField[]) {
      logChange(tx, {
        facilityId, date, employeeId: null, field, before: noteOf(from, date)?.[field] ?? '', after: noteOf(to, date)?.[field] ?? '',
        actorId: actor.id, now: timestamp,
      })
    }
  }
}

/**
 * „Rückgängig“ (direction 'undo') or „Wiederholen“ ('redo') of the actor's steps `ids` (one entry of the page's history,
 * e.g. new times and a new group of one entry), all or none in one transaction: undone newest first, redone oldest
 * first (restoreState). A step that is not the actor's (in this facility, from this place) or no longer kept gives 404
 * undo_step_not_found, one already undone (redone) 409 undo_state. Returns the steps with their labels.
 */
export function replayPlanSteps(
  db: Db, actor: SessionUser & { facilityId: number }, origin: string, ids: readonly number[], direction: 'undo' | 'redo',
  now: Date = new Date(),
): PlanUndoStepDto[] {
  return db.transaction((tx) => {
    const unique = [...new Set(ids)]
    const steps = unique.length === 0
      ? []
      : tx.select().from(planUndoSteps).where(and(
          inArray(planUndoSteps.id, unique), eq(planUndoSteps.userId, actor.id), eq(planUndoSteps.facilityId, actor.facilityId),
          eq(planUndoSteps.origin, origin),
        )).all()
    if (steps.length === 0 || steps.length !== unique.length) throw new ServiceError(404, 'undo_step_not_found')
    const ordered = steps.sort((a, b) => (direction === 'undo' ? b.id - a.id : a.id - b.id))
    for (const step of ordered) {
      if (step.state !== (direction === 'undo' ? 'done' : 'undone')) throw new ServiceError(409, 'undo_state')
      const before = JSON.parse(step.before) as UndoState
      const after = JSON.parse(step.after) as UndoState
      const scope = JSON.parse(step.scope) as UndoScope
      if (direction === 'undo') restoreState(tx, actor, step.facilityId, scope, after, before, direction, now)
      else restoreState(tx, actor, step.facilityId, scope, before, after, direction, now)
      tx.update(planUndoSteps).set({ state: direction === 'undo' ? 'undone' : 'done' }).where(eq(planUndoSteps.id, step.id)).run()
    }
    return ordered.map(step => ({ id: step.id, label: JSON.parse(step.label) as PlanUndoLabel }))
  })
}

/** Deletes the steps older than PLAN_UNDO_TTL_HOURS (daily run); returns how many. */
export function purgePlanUndoSteps(db: Db, now: Date = new Date()): number {
  const before = new Date(now.getTime() - PLAN_UNDO_TTL_HOURS * 3_600_000).toISOString()
  return db.delete(planUndoSteps).where(lt(planUndoSteps.createdAt, before)).run().changes
}

// --- the scope and label of each plan edit (used by its route) -------------------------------------------------------

/** The cell of an entry (none for an unknown id: the edit itself then answers 404). */
export function entryScope(db: Db, id: number): UndoScope {
  const row = db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries).where(eq(entries.id, id)).get()
  return { cells: row ? [row] : [] }
}

/** A template's people (its rows' employees) on `days` days from `from`, the days' Info fields and (a week) its mark. */
function templateScope(db: Db, facilityId: number, templateId: number, from: IsoDate, days: number, week: boolean) {
  const template = db.select().from(weekTemplates).where(and(eq(weekTemplates.id, templateId), eq(weekTemplates.facilityId, facilityId))).get()
  if (!template) return { scope: {}, name: '' }
  const people = [...new Set(db.select({ employeeId: weekTemplateEntries.employeeId }).from(weekTemplateEntries)
    .where(eq(weekTemplateEntries.weekTemplateId, templateId)).all().map(row => row.employeeId))]
  const dates = Array.from({ length: days }, (_, index) => addDays(from, index))
  const scope: UndoScope = {
    cells: people.flatMap(employeeId => dates.map(date => ({ employeeId, date }))),
    notes: dates,
    ...(week ? { weeks: [{ weekStart: from, groupId: template.groupId ?? 0 }] } : {}),
  }
  return { scope, name: template.name }
}

/** „Vorlage einsetzen“ of a week: its scope and label. */
export function weekTemplateEdit(db: Db, facilityId: number, templateId: number, weekStart: IsoDate): { scope: UndoScope; label: PlanUndoLabel } {
  const { scope, name } = templateScope(db, facilityId, templateId, weekStart, 7, true)
  return { scope, label: { kind: 'week_template', name, weekStart } }
}

/** „Tagesvorlage einsetzen“: its scope and label. */
export function dayTemplateEdit(db: Db, facilityId: number, templateId: number, date: IsoDate): { scope: UndoScope; label: PlanUndoLabel } {
  const { scope, name } = templateScope(db, facilityId, templateId, date, 1, false)
  return { scope, label: { kind: 'day_template', name, date } }
}

/** „Aushilfe hinzufügen“ / removing a helper column: its scope and label. */
export function helpOutEdit(
  db: Db, kind: 'helper_add' | 'helper_remove', key: { employeeId: number; year: number; month: number },
): { scope: UndoScope; label: PlanUndoLabel } {
  return { scope: { helpOuts: [key] }, label: { kind, name: employeeName(db, key.employeeId), year: key.year, month: key.month } }
}

/** The helper column `id` of the facility (none: the removal itself answers 404). */
export function helpOutKey(db: Db, facilityId: number, id: number): { employeeId: number; year: number; month: number } | null {
  return db.select({ employeeId: helpOuts.employeeId, year: helpOuts.year, month: helpOuts.month }).from(helpOuts)
    .where(and(eq(helpOuts.id, id), eq(helpOuts.facilityId, facilityId))).get() ?? null
}
