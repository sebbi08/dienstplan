import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm'
import { cellKey } from '../../shared/domain/cells'
import { addDays } from '../../shared/domain/dates'
import { PRIVATE_CODE_KEYS } from '../../shared/domain/maternity'
import { can } from '../../shared/domain/permissions'
import { MAX_UNDO_STEPS, PLAN_UNDO_TTL_HOURS } from '../../shared/domain/planUndo'
import type { IsoDate } from '../../shared/domain/types'
import type { CellRef, NoteField, PlanUndoLabel, PlanUndoResultDto, PlanUndoStepDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  absenceCodes, dayNotes, earlySickLeaves, employees, entries, helpOuts, planUndoSteps, weekTemplateEntries, weekTemplateMarks,
  weekTemplates, weekTemplateUses,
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
// links (closure, appointment, service) and timestamps – but only while the scope is still exactly as the step left it
// (nobody else, no closure or appointment changed it since); otherwise the whole step is refused (409 undo_conflict),
// never a part. Steps live PLAN_UNDO_TTL_HOURS (the daily run deletes older ones); the page keeps only their ids.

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
interface UndoState {
  entries: EntryRow[]
  sickLeaves: SickRow[]
  notes: NoteRow[]
  helpOuts: HelpOutRow[]
  marks: MarkRow[]
  uses: UseRow[]
}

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
function capture(db: Db, facilityId: number, scope: UndoScope): UndoState {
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

/** The keys of the cells whose rows differ between two states. */
function changedCells(a: UndoState, b: UndoState): Map<string, CellRef> {
  const rowsOf = (state: UndoState) => {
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
 * of „Rückgängig“: the scope's rows before and after, in the same transaction. Nothing changed: no step (null). `label`
 * 'cells' names the changed cells (one: the person and the day; several: how many). The owner keeps at most twice
 * MAX_UNDO_STEPS steps (the page's history and what it can redo); older ones go.
 */
export function recordPlanEdit<T>(
  db: Db, owner: UndoOwner | null, scope: UndoScope, label: PlanUndoLabel | 'cells', run: (db: Db) => T, now: Date = new Date(),
): { result: T; undo: PlanUndoResultDto } {
  if (!owner) return { result: run(db), undo: {} }
  return db.transaction((tx) => {
    const before = capture(tx, owner.facilityId, scope)
    const result = run(tx)
    const after = capture(tx, owner.facilityId, scope)
    if (json(before) === json(after)) return { result, undo: { undoStep: null } }
    let named: PlanUndoLabel
    if (label === 'cells') {
      const cells = [...changedCells(before, after).values()]
      const only = cells.length === 1 ? cells[0]! : null
      named = { kind: 'cells', count: cells.length, name: only && employeeName(tx, only.employeeId), date: only?.date ?? null }
    }
    else named = label
    const id = tx.insert(planUndoSteps).values({
      userId: owner.userId, facilityId: owner.facilityId, origin: owner.origin, label: json(named), scope: json(scope),
      before: json(before), after: json(after), state: 'done', createdAt: now.toISOString(),
    }).returning({ id: planUndoSteps.id }).get().id
    const dropped = tx.select({ id: planUndoSteps.id }).from(planUndoSteps).where(eq(planUndoSteps.userId, owner.userId))
      .orderBy(desc(planUndoSteps.id)).all().slice(MAX_UNDO_STEPS * 2).map(row => row.id)
    if (dropped.length > 0) tx.delete(planUndoSteps).where(inArray(planUndoSteps.id, dropped)).run()
    return { result, undo: { undoStep: { id, label: named } } }
  })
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

/** Who changed the scope since the step (for the message): the actor themselves elsewhere, or somebody (something) else. */
function changedBy(current: UndoState, expected: UndoState, actorId: number): 'self' | 'other' {
  const differing = rowDiff(current.entries, expected.entries, row => String(row.id)).remove
  return differing.length > 0 && differing.every(row => row.updatedBy === actorId) ? 'self' : 'other'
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
 * Writes `to` over the scope, which must hold exactly `from` (409 undo_conflict otherwise, with `by`: 'self' when only
 * the actor's own rows differ, e.g. from another window). Checked as a plan edit would be:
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
  const current = capture(tx, facilityId, scope)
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
      throw new ServiceError(409, 'undo_conflict', { by: 'other', direction })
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
      if (!isHelperOn(tx, row.helpFacilityId!, row.employeeId, row.date)) throw new ServiceError(409, 'undo_conflict', { by: 'other', direction })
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
