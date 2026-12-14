import { and, eq, gte, inArray } from 'drizzle-orm'
import { canBeHomeOffice, isAwayCode, hasPlannedDuty, isFullDayTimed, isWorkEntry } from '../../shared/domain/balance'
import { breakConflict, secondBreakOf } from '../../shared/domain/breaks'
import { cellKey, isTimedTraining } from '../../shared/domain/cells'
import { dutiesToClear } from '../../shared/domain/clearDuties'
import { describeCellDetailed } from '../../shared/domain/describe'
import { isValidIsoDate } from '../../shared/domain/dates'
import { PRIVATE_CODE_KEYS } from '../../shared/domain/maternity'
import { dutiesReplacedBy, sameDuty } from '../../shared/domain/replaceDuty'
import { can } from '../../shared/domain/permissions'
import { checkedSpecialLeaveReason } from '../../shared/domain/specialLeave'
import { dailyTarget } from '../../shared/domain/targets'
import { validateSecondBreak, validateSpan, type BreakSpan, type TimeSpan } from '../../shared/domain/time'
import { isTargetGapCode, TARGET_GAP_CODES } from '../../shared/domain/warnings'
import type { CodeKey, CreditMode, DomainEntry, EntryKind, IsoDate, Minutes } from '../../shared/domain/types'
import type { ApplyEntriesResultDto, ApplyMode, CellRef, EntryDto, EntryInput, EntryTimesInput, NoteField, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, dayNotes, earlySickLeaves, employees, entries, shiftTemplates } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { logChange } from './changeLog'
import { bookClosureDayBeside, closureDayBookingIds, rebookHomeClosure } from './closureBooking'
import { assertChildOf } from './employeeChildren'
import { assertGroup, groupNames } from './groups'
import { isHelperOn } from './helpOuts'
import { assertHelpersAllowed, pairedFacilityIds } from './helpoutPairs'
import { assertClosureOnlyLeave, closureOnlyChecks } from './leave'
import { inPlanOf, loadEmployee, loadEntries } from './queries'
import { withPlainMarkers } from './release'

type ResolvedEntry = Omit<typeof entries.$inferInsert, 'employeeId' | 'date' | 'updatedAt' | 'updatedBy' | 'closureId'>

const NO_TIMES = { start: null, end: null, breakStart: null, breakEnd: null }
const NO_IDS: ReadonlySet<number> = new Set()

/**
 * „Homeoffice – zählt ohne Stempeln“ only fits an entry with working time (shift, special shift, timed code such as
 * Büro or VZ) or a whole Büro/VZ day without times („Homeoffice (ganzer Tag)“); anything else gives
 * home_office_not_allowed.
 */
function assertHomeOffice(
  entry: { kind: EntryKind; creditMode: CreditMode; start: Minutes | null; end: Minutes | null }, codeKey: CodeKey | null = null,
): void {
  if (!canBeHomeOffice(codeKey) || (!isWorkEntry(entry) && !isFullDayTimed(entry))) throw new ServiceError(400, 'home_office_not_allowed')
}

/** The entry to write for the input; homeOffice false unless the input asks for it (see assertHomeOffice). */
export function resolveEntry(db: Db, facilityId: number, input: EntryInput): ResolvedEntry {
  const values = resolveTimes(db, facilityId, input)
  // A shift button that is home office gives home-office entries, unless the input names the flag itself.
  const homeOffice = input.homeOffice ?? values.homeOffice ?? false
  if (homeOffice) {
    const creditMode = values.kind === 'code' ? codeCreditMode(db, values.absenceCodeId) ?? 'none' : 'timed'
    assertHomeOffice({ kind: values.kind, creditMode, start: values.start ?? null, end: values.end ?? null }, codeKeyOf(db, values.absenceCodeId))
  }
  const fullCredit = input.fullCredit ?? false
  if (fullCredit) assertFullCredit(db, { kind: values.kind, absenceCodeId: values.absenceCodeId ?? null, start: values.start ?? null, end: values.end ?? null })
  return { ...values, homeOffice, fullCredit }
}

/**
 * „Volle Dauer anrechnen“ only fits a Fortbildung with times (isFullCreditTraining); anything else gives
 * full_credit_not_allowed.
 */
function assertFullCredit(db: Db, entry: { kind: EntryKind; absenceCodeId: number | null; start: Minutes | null; end: Minutes | null }): void {
  if (entry.kind !== 'code' || codeKeyOf(db, entry.absenceCodeId) !== 'training' || entry.start === null || entry.end === null) {
    throw new ServiceError(400, 'full_credit_not_allowed')
  }
}

function resolveTimes(db: Db, facilityId: number, input: EntryInput): ResolvedEntry {
  const note = input.note?.trim() || null

  if (input.kind === 'shift') {
    const template = db.select().from(shiftTemplates)
      .where(and(eq(shiftTemplates.id, input.templateId ?? -1), eq(shiftTemplates.facilityId, facilityId))).get()
    if (!template) throw new ServiceError(400, 'template_not_found')
    return {
      kind: 'shift', shiftTemplateId: template.id, absenceCodeId: null,
      start: template.start, end: template.end, breakStart: template.breakStart, breakEnd: template.breakEnd,
      countsAsStaff: template.countsAsStaff, homeOffice: template.homeOffice, note,
    }
  }

  const isBreak = input.kind === 'break'
  const span = {
    start: input.start ?? null, end: input.end ?? null,
    breakStart: isBreak ? null : input.breakStart ?? null, breakEnd: isBreak ? null : input.breakEnd ?? null,
  }
  const hasTimes = span.start !== null && span.end !== null
  if (!hasTimes && (span.start !== null || span.end !== null)) throw new ServiceError(400, 'span_incomplete')
  if (hasTimes) {
    const error = validateSpan({ start: span.start!, end: span.end!, breakStart: span.breakStart, breakEnd: span.breakEnd })
    if (error) throw new ServiceError(400, `span_${error}`)
  }

  if (input.kind === 'special' || isBreak) {
    if (!hasTimes) throw new ServiceError(400, 'times_required')
    return { kind: input.kind, shiftTemplateId: null, absenceCodeId: null, ...span, countsAsStaff: !isBreak, note }
  }

  const code = db.select().from(absenceCodes).where(eq(absenceCodes.id, input.codeId ?? -1)).get()
  if (!code) throw new ServiceError(400, 'code_not_found')
  // A timed code (Büro, VZ) without times is a whole working day (isFullDayTimed): no times, no break.
  if (code.requiresTimes && !hasTimes && code.creditMode !== 'timed') throw new ServiceError(400, 'times_required')
  return {
    kind: 'code', shiftTemplateId: null, absenceCodeId: code.id,
    ...(hasTimes ? span : NO_TIMES), countsAsStaff: true, note,
  }
}

/**
 * The „2. Pause“ for an entry with these times (null when none is asked for): never on a break or an entry without
 * times (second_break_not_allowed), inside the times and not overlapping the entry's own break (span_*).
 */
function checkedSecondBreak(
  entry: { kind: EntryKind; start?: Minutes | null; end?: Minutes | null; breakStart?: Minutes | null; breakEnd?: Minutes | null } | null,
  secondBreak: BreakSpan | null | undefined,
): BreakSpan | null {
  if (!secondBreak) return null
  if (!entry || entry.kind === 'break' || entry.start == null || entry.end == null) throw new ServiceError(400, 'second_break_not_allowed')
  const span = { start: entry.start, end: entry.end, breakStart: entry.breakStart ?? null, breakEnd: entry.breakEnd ?? null }
  const error = validateSecondBreak(span, secondBreak)
  if (error) throw new ServiceError(400, `span_${error}`)
  return secondBreak
}

/** Writes a separate break entry („Zusätzliche Pause“, the dialog's „2. Pause“) into a cell; no group, never staff. */
function insertBreak(
  tx: Db, cell: CellRef, span: BreakSpan, helpFacilityId: number | null, actor: SessionUser, now: string, closureId: number | null = null,
): void {
  tx.insert(entries).values({
    kind: 'break', shiftTemplateId: null, absenceCodeId: null, start: span.start, end: span.end, breakStart: null, breakEnd: null,
    countsAsStaff: false, note: null, homeOffice: false, employeeId: cell.employeeId, date: cell.date, helpFacilityId,
    groupId: null, closureId, updatedAt: now, updatedBy: actor.id,
  }).run()
}

/**
 * Gives a duty the cell already holds the typed „2. Pause“: its shown separate break (secondBreakOf) gets the times, or
 * one is added when there is none. It may not overlap another break of the day (break_overlap). False when the shown
 * break has these times already (nothing to write).
 */
function applySecondBreak(
  tx: Db, cell: CellRef, day: EntryDto[], duty: EntryDto, secondBreak: BreakSpan, helpFacilityId: number | null,
  actor: SessionUser, now: string, closureId: number | null,
): boolean {
  const shown = secondBreakOf(day, duty)
  if (shown && shown.start === secondBreak.start && shown.end === secondBreak.end) return false
  const conflict = breakConflict(day.filter(entry => entry !== shown), secondBreak.start, secondBreak.end)
  if (conflict) throw new ServiceError(400, conflict)
  if (shown) tx.update(entries).set({ ...secondBreak, updatedAt: now, updatedBy: actor.id }).where(eq(entries.id, shown.id)).run()
  else insertBreak(tx, cell, secondBreak, helpFacilityId, actor, now, closureId)
  return true
}

/** The reason of a „Sonderurlaub“ input as stored (none without an input); a bad one gives 400 with its code. */
function specialLeaveOf(input: EntryInput | null): { reason: string | null; text: string | null } {
  if (!input) return { reason: null, text: null }
  const checked = checkedSpecialLeaveReason(input.specialLeaveReason, input.specialLeaveText)
  if ('error' in checked) throw new ServiceError(400, checked.error)
  return checked
}

/** The cell's entries as text; a duty counting for another group names it (names: the plan's groupNames). */
export function describeCellAt(db: Db, cell: CellRef, names: Record<number, string>): string {
  return describeCellDetailed(loadEntries(db, { employeeId: cell.employeeId, from: cell.date, to: cell.date }), names)
}

/**
 * The cell as the facility's plan shows it (for its change log): a helper's cell only with the entries planned there,
 * the own staff's help-outs elsewhere as plain markers (times only, never the other plan's note, shift name or group).
 * Duties counting for another group of the facility name it (names: groupNames of facilityId, fetched once per call).
 */
export function describeCellIn(db: Db, facilityId: number, cell: CellRef, helper: boolean, names: Record<number, string>): string {
  const list = loadEntries(db, { employeeId: cell.employeeId, from: cell.date, to: cell.date })
  return describeCellDetailed(
    helper ? list.filter(entry => entry.helpFacilityId === facilityId) : withPlainMarkers(facilityId, list), names,
  )
}

/** A helper's day as the home plan showed it before its closure booking gave way to a help-out. */
export interface ReplacedClosureDay {
  facilityId: number
  before: string
}

/**
 * A helper's day whose home entries are all closure bookings of the home facility gives way to a help-out: the
 * bookings are deleted (leave used by them is returned). Returns how the home plan showed the day, to be logged there
 * by logReplacedClosureDay once the help-out is written; null (nothing deleted) when any other home entry keeps the day
 * taken. The closure is booked again when the help-out day becomes empty (rebookHomeClosure).
 */
export function takeClosureDay(db: Db, cell: CellRef): ReplacedClosureDay | null {
  const wholeDay = and(eq(entries.employeeId, cell.employeeId), eq(entries.date, cell.date))
  const home = db.select({ closureId: entries.closureId, helpFacilityId: entries.helpFacilityId }).from(entries).where(wholeDay).all()
  if (home.length === 0 || home.some(row => row.closureId === null || row.helpFacilityId !== null)) return null
  const facilityId = db.select({ facilityId: employees.facilityId }).from(employees)
    .where(eq(employees.id, cell.employeeId)).get()!.facilityId
  const before = describeCellIn(db, facilityId, cell, false, groupNames(db, facilityId))
  db.delete(entries).where(wholeDay).run()
  return { facilityId, before }
}

/** Logs in the home facility that its closure booking of the day was replaced: it now shows the help-out as a plain marker. */
export function logReplacedClosureDay(db: Db, actor: SessionUser, cell: CellRef, replaced: ReplacedClosureDay, now: string): void {
  logChange(db, {
    facilityId: replaced.facilityId, date: cell.date, employeeId: cell.employeeId, field: 'entry',
    before: replaced.before, after: describeCellIn(db, replaced.facilityId, cell, false, groupNames(db, replaced.facilityId)),
    actorId: actor.id, now,
  })
}

/** The employees whose home facility is facilityId, with their home group (null = Springer or no groups). */
function facilityEmployeeGroups(db: Db, facilityId: number): Map<number, number | null> {
  return new Map(db.select({ id: employees.id, groupId: employees.groupId }).from(employees)
    .where(eq(employees.facilityId, facilityId)).all().map(row => [row.id, row.groupId]))
}

/** Codes whose entries are working duties (VZ/Büro); every other code is an absence. */
function gapCodeIdsOf(db: Db): Set<number> {
  return new Set(db.select({ id: absenceCodes.id }).from(absenceCodes)
    .where(inArray(absenceCodes.key, TARGET_GAP_CODES)).all().map(row => row.id))
}

function codeKeyOf(db: Db, codeId: number | null | undefined): CodeKey | null {
  if (codeId == null) return null
  return (db.select({ key: absenceCodes.key }).from(absenceCodes).where(eq(absenceCodes.id, codeId)).get()?.key as CodeKey | undefined) ?? null
}

function codeCreditMode(db: Db, codeId: number | null | undefined): CreditMode | null {
  if (codeId == null) return null
  return db.select({ creditMode: absenceCodes.creditMode }).from(absenceCodes).where(eq(absenceCodes.id, codeId)).get()?.creditMode ?? null
}

/** Only working duties (shifts, special shifts, VZ, Büro) count for a group; absences and breaks belong to none. */
function mayHaveGroup(entry: { kind: string; absenceCodeId: number | null }, gapCodeIds: Set<number>): boolean {
  if (entry.kind === 'break') return false
  return entry.kind !== 'code' || (entry.absenceCodeId !== null && gapCodeIds.has(entry.absenceCodeId))
}

/**
 * The group stored on a duty of the own staff: none for their own home group, so the duty follows later changes of
 * the home group (helpers have no home group in the plan's facility).
 */
function storedGroup(groupId: number | null, homeGroupId: number | null | undefined): number | null {
  return groupId !== null && groupId === homeGroupId ? null : groupId
}

/**
 * Which plan the person's day belongs to (one day, one facility): the facility of its help-out entries, 'home' for
 * home entries, null when the day is empty.
 */
export function cellOwner(db: Db, employeeId: number, date: IsoDate): number | null | 'home' {
  const rows = db.select({ helpFacilityId: entries.helpFacilityId }).from(entries)
    .where(and(eq(entries.employeeId, employeeId), eq(entries.date, date))).all()
  if (rows.length === 0) return null
  return rows.find(row => row.helpFacilityId !== null)?.helpFacilityId ?? 'home'
}

/**
 * The details of a refused cell in a range (entries_overlap, full_day_needs_target): which cell (employee, day and name
 * for the message).
 */
function refusedCell(db: Db, cell: CellRef): { employeeId: number; date: IsoDate; name: string } {
  const row = db.select({ name: employees.name }).from(employees).where(eq(employees.id, cell.employeeId)).get()
  return { employeeId: cell.employeeId, date: cell.date, name: row?.name ?? '' }
}

/**
 * "Im Dienst erkrankt" needs a duty: once a cell was written and its day has no planned working time any more (it is
 * empty or carries a full-day absence), the day's marker goes. Called inside the transaction that wrote the cell.
 * Every path that can remove a duty must call this: a marker left on a day without duty would credit nothing.
 */
export function dropStaleSickLeave(db: Db, cell: CellRef): void {
  const marker = db.select({ id: earlySickLeaves.id }).from(earlySickLeaves)
    .where(and(eq(earlySickLeaves.employeeId, cell.employeeId), eq(earlySickLeaves.date, cell.date))).get()
  if (!marker || hasPlannedDuty(loadEntries(db, { employeeId: cell.employeeId, from: cell.date, to: cell.date }))) return
  db.delete(earlySickLeaves).where(eq(earlySickLeaves.id, marker.id)).run()
}

/**
 * Writes into plan cells of the facility; if any cell is refused, nothing is written. A cell is accepted when
 * 1. its employee is home staff and the day is no help-out elsewhere;
 * 2. its employee is home staff, the day is a help-out elsewhere and the input is an absence: the help-out is replaced
 *    (logged in both facilities); anything else gives cell_helps_elsewhere;
 * 3. its employee is a helper of the facility that month and the day belongs to no other plan (else cell_taken): the
 *    entries are planned here (help_facility_id); absences give help_code_not_allowed. A day whose home entries are all
 *    closure bookings of the home facility counts as free when something is written: they are replaced (logged in the
 *    home facility) and booked again when the help-out day becomes empty (see rebookHomeClosure).
 * Anyone else gives employee_not_found. The entry's group (input.groupId; none = the home group) must be one of the
 * facility's groups, also in a helper cell (group_not_found otherwise). It is stored as none for absences and breaks
 * and for the own staff's home group (see storedGroup). A written cell without working time loses its "Im Dienst
 * erkrankt" marker (see dropStaleSickLeave). A whole Büro/VZ day without times needs a day with a daily target
 * (full_day_needs_target otherwise, naming the cell).
 * Modes: 'replace' empties the cell first (a shift or special shift keeps timed VZ/Büro), 'clear' only empties it, 'add'
 * keeps its entries, except that a working duty (shift, special shift, timed code) replaces a full-day absence
 * (daily_target code such as Urlaub or Krank) and a whole Büro/VZ day without times (isFullDayTimed), and a shift or
 * special shift replaces the shifts and special shifts it overlaps (dutiesReplacedBy: „Dienst ändern: einfach den neuen
 * Dienst wählen“, breaks left without a duty go too; the new duty takes over the replaced one's note, home office and
 * „→ Gruppe“ unless the input sets its own, and the same duty chosen again leaves the cell untouched). Working entries
 * may not overlap each other (VZ/Büro may overlap a shift): a kept entry such as Arzt still refuses the cell
 * (entries_overlap), and the new entry's own break may not overlap a break that stays (break_overlap). Urlaub (not a
 * closure booking) for someone with „Urlaub nur an Schließtagen“ only within the counted entitlement (400
 * closure_only_leave, see assertClosureOnlyLeave in leave.ts).
 * An input's `secondBreak` („2. Pause“) is written as a separate break entry beside the new entry in each cell
 * (checkedSecondBreak; break_overlap against a break the cell keeps). It takes the place of a replaced duty's shown
 * break (secondBreakOf); for the same duty chosen again only the 2. Pause is applied (applySecondBreak).
 * A Fortbildung with times written by hand into a home cell on a Schließtag (user decision 2026-12-14) leaves the day's
 * booking of a closure in „Schließtag“ mode beside it ('replace' keeps it, 'add' does not count it as a full-day
 * absence), the shape a Pflichttermin's Fortbildung gets (eventTraining.ts); a cell that lost its booking gets it back
 * where the closure books the person (bookClosureDayBeside). 'clear' of a cell holding such a Fortbildung leaves the
 * Schließtag. Anything else (a shift, Urlaub, a Fortbildung without times) replaces the booking as before.
 * Returns whether days already „abwesend“ were left alone („Krank melden“ without the right, see privateCellsToSkip).
 * 'clear_duties' („Nur Dienste löschen“) removes only the duties (see clearDuties).
 */
export function applyToCells(
  db: Db, actor: SessionUser, facilityId: number, cells: CellRef[], mode: ApplyMode, input: EntryInput | null,
  options: {
    now?: Date
    closureId?: number | null
    /** Entries 'replace' leaves in their cells (a Schließtag booked beside a Pflichttermin's Fortbildung, closures.ts). */
    keep?: ReadonlySet<number>
    /** 'clear_duties' only: the duties of this group of the facility (none = every duty, see clearDuties). */
    dutiesOfGroup?: number | null
  } = {},
): ApplyEntriesResultDto {
  if (mode === 'clear_duties') {
    return clearDuties(db, actor, facilityId, cells, options.dutiesOfGroup ?? null, (options.now ?? new Date()).toISOString())
  }
  if (mode !== 'clear' && !input) throw new ServiceError(400, 'entry_required')
  const own = facilityEmployeeGroups(db, facilityId)
  const isHelperCell = (cell: CellRef) => !own.has(cell.employeeId)
  if (cells.some(cell => isHelperCell(cell) && !isHelperOn(db, facilityId, cell.employeeId, cell.date))) {
    throw new ServiceError(400, 'employee_not_found')
  }
  // Duties of helpers only between paired facilities (403 help_out_not_paired); emptying their cells always works.
  if (mode !== 'clear') assertHelpersAllowed(db, facilityId, cells.filter(isHelperCell).map(cell => cell.employeeId))
  const values = mode === 'clear' ? null : resolveEntry(db, facilityId, input!)
  // „2. Pause“ of the entry dialog: a separate break written beside the new entry in each cell.
  const secondBreak = checkedSecondBreak(values, input?.secondBreak)
  // A closure books for everybody (it skips private absences itself, closures.ts) and never tells what it replaces.
  // „Krank melden“ without the right leaves the days already „abwesend“ alone (privateCellsToSkip).
  const skipped = options.closureId == null
    ? privateCellsToSkip(db, actor, cells.filter(cell => !isHelperCell(cell)), values?.absenceCodeId)
    : new Set<string>()
  const inputGroupId = input?.groupId ?? null
  if (values) assertGroup(db, facilityId, inputGroupId)
  if (values?.kind === 'break' && mode !== 'add') throw new ServiceError(400, 'break_requires_add')
  const now = (options.now ?? new Date()).toISOString()
  const gapCodeIds = gapCodeIdsOf(db)
  const isGapCode = values?.absenceCodeId != null && gapCodeIds.has(values.absenceCodeId)
  const groupId = values && mayHaveGroup({ kind: values.kind, absenceCodeId: values.absenceCodeId ?? null }, gapCodeIds)
    ? inputGroupId
    : null
  const names = groupNames(db, facilityId)
  // An absence is any code other than the timed VZ/Büro (Urlaub, Krank, Fortbildung, Schließtag …, with or without times).
  const isAbsence = values?.kind === 'code' && !isGapCode
  // A working duty added to a cell replaces its full-day absence (Urlaub, Krank …) or its whole Büro/VZ day without
  // times: a duty next to them makes no sense.
  const addsWork = mode === 'add' && values !== null && values.start != null && (values.kind === 'shift'
    || values.kind === 'special' || (values.kind === 'code' && codeCreditMode(db, values.absenceCodeId) === 'timed'))
  const isTimedCode = values?.kind === 'code' && codeCreditMode(db, values.absenceCodeId) === 'timed'
  const addedCodeKey = codeKeyOf(db, values?.absenceCodeId)
  /** A Fortbildung with times is written: it goes in beside a Schließtag (besideClosure below). */
  const writesTimedTraining = values !== null && isTimedTraining({ kind: values.kind, codeKey: addedCodeKey, start: values.start ?? null, end: values.end ?? null })
  const addedCreditMode: CreditMode = values?.kind === 'code' ? codeCreditMode(db, values.absenceCodeId) ?? 'none' : 'timed'
  if (isAbsence && cells.some(isHelperCell)) throw new ServiceError(400, 'help_code_not_allowed')
  const unique = [...new Map(cells.map(cell => [cellKey(cell.employeeId, cell.date), cell])).values()]
  // „Kind krank“ may name one of the employee's children (the cells must all be that employee's); other entries none.
  const employeeChildId = values && codeKeyOf(db, values.absenceCodeId) === 'child_sick' ? input?.employeeChildId ?? null : null
  if (employeeChildId !== null) assertChildOf(db, employeeChildId, unique.map(cell => cell.employeeId))
  // „Sonderurlaub“ may carry a reason (checked: special_leave_reason_invalid, special_leave_text_*); other entries none.
  const specialLeave = specialLeaveOf(values && codeKeyOf(db, values.absenceCodeId) === 'special_leave' ? input : null)
  // A whole Büro/VZ day credits the day's target: on a day without one (weekend, public holiday, a part-timer's day off)
  // it would credit nothing and hide what was stamped, so it needs times there.
  const isFullDay = values !== null && isFullDayTimed({
    kind: values.kind, creditMode: codeCreditMode(db, values.absenceCodeId) ?? 'none', start: values.start ?? null, end: values.end ?? null,
  })
  // „Urlaub nur an Schließtagen“: Urlaub written by hand (not a closure booking) only within the counted entitlement.
  const closureOnly = values?.kind === 'code' && options.closureId == null && codeKeyOf(db, values.absenceCodeId) === 'vacation'
    ? closureOnlyChecks(db, unique.filter(cell => !isHelperCell(cell) && !skipped.has(cellKey(cell.employeeId, cell.date))))
    : []

  db.transaction((tx) => {
    for (const cell of unique) {
      if (skipped.has(cellKey(cell.employeeId, cell.date))) continue
      if (!isValidIsoDate(cell.date)) throw new ServiceError(400, 'invalid_date')
      if (isFullDay) {
        const info = loadEmployee(tx, cell.employeeId)?.info
        if (!info || dailyTarget(info, cell.date) === 0) throw new ServiceError(400, 'full_day_needs_target', refusedCell(tx, cell))
      }
      const cellFilter = { employeeId: cell.employeeId, from: cell.date, to: cell.date }
      const helper = isHelperCell(cell)
      const owner = cellOwner(tx, cell.employeeId, cell.date)
      const before = describeCellIn(tx, facilityId, cell, helper, names)
      const wholeDay = and(eq(entries.employeeId, cell.employeeId), eq(entries.date, cell.date))
      /** The home facility's closure booking replaced by this help-out (logged there after the write). */
      let replacedHome: ReplacedClosureDay | null = null
      /** The duty an added shift or Sonderdienst replaced (its note, home office and group carry over). */
      let carried: EntryDto | null = null
      /** The same shift or Sonderdienst the cell already holds (it stays; only a typed „2. Pause“ is applied to it). */
      let held: EntryDto | null = null
      /** The entry to write, as the day's rules see it. */
      const added: DomainEntry | null = values && {
        employeeId: cell.employeeId, date: cell.date, kind: values.kind, codeKey: addedCodeKey, creditMode: addedCreditMode,
        start: values.start ?? null, end: values.end ?? null, breakStart: values.breakStart ?? null,
        breakEnd: values.breakEnd ?? null, countsAsStaff: values.countsAsStaff ?? true,
      }
      // Clearing a helper's day that belongs to another plan (e.g. a home closure day in a cleared range) leaves it alone.
      if (helper && !values && owner !== null && owner !== facilityId) continue
      if (helper && owner === 'home') {
        replacedHome = takeClosureDay(tx, cell)
        if (!replacedHome) throw new ServiceError(409, 'cell_taken')
      }
      else if (helper && owner !== null && owner !== facilityId) throw new ServiceError(409, 'cell_taken')
      if (!helper && typeof owner === 'number') {
        if (!isAbsence || isTimedCode) throw new ServiceError(409, 'cell_helps_elsewhere')
        // The absence replaces the help-out; the other plan sees its cell emptied (and keeps its full text in its log).
        const ownerNames = groupNames(tx, owner)
        const helpBefore = describeCellIn(tx, owner, cell, true, ownerNames)
        tx.delete(entries).where(wholeDay).run()
        logChange(tx, {
          facilityId: owner, date: cell.date, employeeId: cell.employeeId, field: 'entry',
          before: helpBefore, after: describeCellIn(tx, owner, cell, true, ownerNames), actorId: actor.id, now,
        })
      }
      // A Fortbildung with times on a Schließtag (user decision 2026-12-14): written by hand it goes in beside the day's
      // booking of a closure in „Schließtag“ mode, as a Pflichttermin's does (eventTraining.ts); „Leeren“ of a cell holding
      // such a Fortbildung takes the course and leaves the Schließtag (emptying it again clears the Schließtag too).
      const besideClosure = !helper && options.closureId == null
        && (writesTimedTraining || (mode === 'clear' && loadEntries(tx, cellFilter).some(isTimedTraining)))
        ? closureDayBookingIds(tx, cell.employeeId, cell.date)
        : NO_IDS
      if (mode !== 'add') {
        // Entering a shift into a cell with VZ/Büro adds it next to them instead of removing them.
        const keepTimedCodes = mode === 'replace' && (values?.kind === 'shift' || values?.kind === 'special')
        for (const existing of loadEntries(tx, cellFilter)) {
          const kept = (keepTimedCodes && existing.start !== null && isTargetGapCode(existing.codeKey))
            || options.keep?.has(existing.id) === true || besideClosure.has(existing.id)
          if (!kept) tx.delete(entries).where(eq(entries.id, existing.id)).run()
        }
      }
      else if (addsWork) {
        const day = loadEntries(tx, cellFilter)
        // The same shift or Sonderdienst chosen again leaves the duty as it is (its note, home office and group stay);
        // only a typed „2. Pause“ that differs from the duty's is applied (nothing changed: the cell is skipped).
        const same = added!.kind === 'shift' || added!.kind === 'special' ? day.find(existing => sameDuty(existing, added!)) : undefined
        if (same) {
          if (!secondBreak || !applySecondBreak(tx, cell, day, same, secondBreak, helper ? facilityId : null, actor, now, options.closureId ?? null)) continue
          held = same
        }
        else {
          for (const existing of day) {
            if ((existing.creditMode === 'daily_target' || isFullDayTimed(existing)) && !besideClosure.has(existing.id)) {
              tx.delete(entries).where(eq(entries.id, existing.id)).run()
            }
          }
          // „Dienst ändern: einfach den neuen Dienst wählen“: a shift or Sonderdienst replaces the overlapping ones (and
          // breaks left without a duty); what stays is checked below as before. The new duty takes over the first
          // replaced one's note, home office and „→ Gruppe“ unless the input sets its own.
          const current = loadEntries(tx, cellFilter)
          const replaced = dutiesReplacedBy(current, added!)
          carried = replaced.find(entry => entry.kind !== 'break') ?? null
          // A typed „2. Pause“ takes the place of the replaced duty's one (secondBreakOf), also where that would still fit.
          const oldSecond = secondBreak && carried ? secondBreakOf(current, carried) : null
          const gone = oldSecond && !replaced.includes(oldSecond) ? [...replaced, oldSecond] : replaced
          if (gone.length > 0) tx.delete(entries).where(inArray(entries.id, gone.map(entry => entry.id))).run()
        }
      }
      // A duty the cell already holds stays as it is (its „2. Pause“ was applied above): no checks, no new entry.
      if (!held && values?.kind === 'break') {
        const conflict = breakConflict(loadEntries(tx, cellFilter), values.start!, values.end!)
        if (conflict) throw new ServiceError(400, conflict)
      }
      else if (!held && values && values.start != null && values.end != null) {
        // Only VZ/Büro may overlap a working entry (e.g. VZ inside a full shift); working times counted once.
        const { start, end } = values
        const overlapping = loadEntries(tx, cellFilter).some(other => other.kind !== 'break'
          && other.start !== null && other.end !== null && start < other.end && other.start < end
          && (isTargetGapCode(other.codeKey) === isGapCode || isAwayCode(other.codeKey) || isAwayCode(codeKeyOf(tx, values.absenceCodeId))))
        if (overlapping) throw new ServiceError(400, 'entries_overlap', refusedCell(tx, cell))
        // Its own break may not overlap a separate break that stays (as the template editor checks).
        if (added && added.breakStart !== null && added.breakEnd !== null) {
          const conflict = breakConflict([...loadEntries(tx, cellFilter), added], added.breakStart, added.breakEnd, { ignoreBreakOf: added })
          if (conflict) throw new ServiceError(400, conflict)
        }
      }
      if (values && !held) {
        tx.insert(entries).values({
          ...values, employeeId: cell.employeeId, date: cell.date, helpFacilityId: helper ? facilityId : null,
          ...(carried && {
            note: values.note ?? carried.note,
            homeOffice: input?.homeOffice ?? (values.homeOffice || carried.homeOffice),
          }),
          groupId: carried && inputGroupId === null
            ? carried.groupId
            : helper ? groupId : storedGroup(groupId, own.get(cell.employeeId)),
          closureId: options.closureId ?? null, updatedAt: now, updatedBy: actor.id, employeeChildId,
          specialLeaveReason: specialLeave.reason, specialLeaveText: specialLeave.text,
        }).run()
        // The „2. Pause“ may not overlap a separate break that stays in the cell (the duty's own break is checked already).
        if (secondBreak) {
          const conflict = breakConflict(loadEntries(tx, cellFilter), secondBreak.start, secondBreak.end)
          if (conflict) throw new ServiceError(400, conflict)
          insertBreak(tx, cell, secondBreak, helper ? facilityId : null, actor, now, options.closureId ?? null)
        }
        // A day whose booking went earlier (a Fortbildung entered over it before 2026-12-14, or the Schließtag cleared)
        // gets it back beside the course, where the closure books the person's day (bookClosureDayBeside).
        if (writesTimedTraining && !helper && options.closureId == null && besideClosure.size === 0) {
          bookClosureDayBeside(tx, cell.employeeId, cell.date, actor.id, now)
        }
      }
      logChange(tx, {
        facilityId, date: cell.date, employeeId: cell.employeeId, field: 'entry',
        before, after: describeCellIn(tx, facilityId, cell, helper, names), actorId: actor.id, now,
      })
      if (replacedHome) logReplacedClosureDay(tx, actor, cell, replacedHome, now)
      if (helper && owner === facilityId) rebookHomeClosure(tx, actor, cell.employeeId, cell.date, now)
      dropStaleSickLeave(tx, cell)
    }
    assertClosureOnlyLeave(tx, closureOnly)
  })
  return { skippedAbsent: skipped.size > 0 }
}

/**
 * „Nur Dienste löschen“ (user decision 2026-12-03): removes the duties (isClearableDuty: shifts, special shifts, breaks,
 * VZ/Büro) from the cells and keeps everything else – absences, Arzt, closure bookings and what an appointment entered
 * (calendar_event_id). Cells are accepted as for 'clear' (employee_not_found otherwise); a day of another plan (the own
 * staff's help-out elsewhere, a helper's home day) is left alone without refusing, and so is a day with a private code
 * for whoever may not see it (privateCells): it is neither touched nor counted, so the count tells nothing. Changes are
 * logged like 'clear' (a released month shows them), a helper's emptied day gets its home closure back, a day without
 * duty loses its „Im Dienst erkrankt“ marker. Returns how many entries went.
 * `groupId` (the month of one group view): only the duties counting for that group of the facility go (dutiesToClear;
 * group_not_found for any other group).
 */
function clearDuties(
  db: Db, actor: SessionUser, facilityId: number, cells: CellRef[], groupId: number | null, now: string,
): ApplyEntriesResultDto {
  assertGroup(db, facilityId, groupId)
  const own = facilityEmployeeGroups(db, facilityId)
  const isHelperCell = (cell: CellRef) => !own.has(cell.employeeId)
  if (cells.some(cell => isHelperCell(cell) && !isHelperOn(db, facilityId, cell.employeeId, cell.date))) {
    throw new ServiceError(400, 'employee_not_found')
  }
  if (cells.some(cell => !isValidIsoDate(cell.date))) throw new ServiceError(400, 'invalid_date')
  const unique = [...new Map(cells.map(cell => [cellKey(cell.employeeId, cell.date), cell])).values()]
  const hidden = can(actor.permissions, 'employees.sickness') ? new Set<string>() : privateCells(db, unique.filter(cell => !isHelperCell(cell)))
  const names = groupNames(db, facilityId)
  let deleted = 0
  db.transaction((tx) => {
    for (const cell of unique) {
      if (hidden.has(cellKey(cell.employeeId, cell.date))) continue
      const helper = isHelperCell(cell)
      const owner = cellOwner(tx, cell.employeeId, cell.date)
      if (owner !== (helper ? facilityId : 'home')) continue
      const rows = tx.select({
        id: entries.id, kind: entries.kind, codeKey: absenceCodes.key, groupId: entries.groupId, closureId: entries.closureId,
        calendarEventId: entries.calendarEventId,
      }).from(entries).leftJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
        .where(and(eq(entries.employeeId, cell.employeeId), eq(entries.date, cell.date))).all()
        .map(row => ({ ...row, codeKey: row.codeKey as CodeKey | null }))
      const duties = dutiesToClear(rows, helper ? null : own.get(cell.employeeId) ?? null, groupId,
        row => row.closureId !== null || row.calendarEventId !== null)
      if (duties.length === 0) continue
      const before = describeCellIn(tx, facilityId, cell, helper, names)
      tx.delete(entries).where(inArray(entries.id, duties.map(row => row.id))).run()
      deleted += duties.length
      logChange(tx, {
        facilityId, date: cell.date, employeeId: cell.employeeId, field: 'entry',
        before, after: describeCellIn(tx, facilityId, cell, helper, names), actorId: actor.id, now,
      })
      if (helper) rebookHomeClosure(tx, actor, cell.employeeId, cell.date, now)
      dropStaleSickLeave(tx, cell)
    }
  })
  return { skippedAbsent: false, deleted }
}

/** The keys of the cells that hold a private code (Krank, Kind krank, Mutterschutz, Beschäftigungsverbot). */
function privateCells(db: Db, cells: CellRef[]): Set<string> {
  if (cells.length === 0) return new Set()
  const wanted = new Set(cells.map(cell => cellKey(cell.employeeId, cell.date)))
  return new Set(db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries)
    .innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(inArray(entries.employeeId, [...new Set(cells.map(cell => cell.employeeId))]), inArray(absenceCodes.key, [...PRIVATE_CODE_KEYS])))
    .all().map(row => cellKey(row.employeeId, row.date)).filter(key => wanted.has(key)))
}

/**
 * Krank, Kind krank, Mutterschutz and Beschäftigungsverbot (health data, server/lib/protectedCodes.ts) are booked and
 * changed only by whoever has employees.sickness: anyone else gets 403 protected_cell for writing such a code or for
 * writing into, clearing or deleting from a cell that holds one (they see it as „abwesend“).
 * The one exception is „Krank melden“ (user decision 2026-11-19): Krank itself may be entered by anyone who may write
 * the cells, on days without a private code. Over several days the ones already „abwesend“ are left alone and returned
 * (the person is absent there anyway, and they all look the same, so nothing is told); when all of them are, 403 again.
 * Only the cells of the writer's own staff count: the caller leaves out a helper's cells, whose home day belongs to the
 * home plan and is refused with cell_taken like for everybody, never with protected_cell.
 */
function privateCellsToSkip(db: Db, actor: SessionUser, cells: CellRef[], codeId: number | null | undefined): Set<string> {
  if (can(actor.permissions, 'employees.sickness') || cells.length === 0) return new Set()
  const privateKeys = new Map(db.select({ id: absenceCodes.id, key: absenceCodes.key }).from(absenceCodes)
    .where(inArray(absenceCodes.key, [...PRIVATE_CODE_KEYS])).all().map(row => [row.id, row.key]))
  if (privateKeys.size === 0) return new Set()
  const reportsSick = codeId != null && privateKeys.get(codeId) === 'sick'
  if (codeId != null && privateKeys.has(codeId) && !reportsSick) throw new ServiceError(403, 'protected_cell')
  const wanted = new Set(cells.map(cell => cellKey(cell.employeeId, cell.date)))
  const held = new Set(db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries)
    .where(and(inArray(entries.employeeId, [...new Set(cells.map(cell => cell.employeeId))]), inArray(entries.absenceCodeId, [...privateKeys.keys()])))
    .all().map(row => cellKey(row.employeeId, row.date)).filter(key => wanted.has(key)))
  if (held.size > 0 && (!reportsSick || held.size === wanted.size)) throw new ServiceError(403, 'protected_cell')
  return held
}

/**
 * An entry in the facility's plan (its staff's home entries and its helpers' entries planned here); 404
 * entry_not_found for any other id, including its staff's help-outs elsewhere.
 */
function requireOwnEntry(db: Db, facilityId: number, id: number): typeof entries.$inferSelect {
  const row = db.select({ entry: entries }).from(entries).innerJoin(employees, eq(entries.employeeId, employees.id))
    .where(and(eq(entries.id, id), inPlanOf(facilityId))).get()
  if (!row) throw new ServiceError(404, 'entry_not_found')
  return row.entry
}

export function deleteEntry(db: Db, actor: SessionUser, facilityId: number, id: number, now: Date = new Date()): void {
  const entry = requireOwnEntry(db, facilityId, id)
  const cell = { employeeId: entry.employeeId, date: entry.date }
  // Deleting from a private day needs the right (privateCellsToSkip skips nothing here: it refuses).
  privateCellsToSkip(db, actor, [cell], null)
  const names = groupNames(db, facilityId)
  db.transaction((tx) => {
    const before = describeCellAt(tx, cell, names)
    tx.delete(entries).where(eq(entries.id, id)).run()
    logChange(tx, {
      facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now: now.toISOString(),
    })
    if (entry.helpFacilityId !== null) rebookHomeClosure(tx, actor, cell.employeeId, cell.date, now.toISOString())
    dropStaleSickLeave(tx, cell)
  })
}

/** New times of one entry; homeOffice changes the flag (missing = kept). */
export type EntryTimesChange = EntryTimesInput

/**
 * Lets one entry of the facility's plan count for another group of the facility (null = the home group again). The
 * entry follows the plan ownership of requireOwnEntry (entry_not_found otherwise); the group must be one of the plan's
 * facility's groups, also for a helper's entry (group_not_found otherwise). Absences and breaks belong to no group
 * (group_not_allowed); the own staff's home group is stored as none (see storedGroup).
 */
export function setEntryGroup(
  db: Db, actor: SessionUser, facilityId: number, id: number, groupId: number | null, now: Date = new Date(),
): void {
  const entry = requireOwnEntry(db, facilityId, id)
  if (entry.helpFacilityId !== null) assertHelpersAllowed(db, facilityId, [entry.employeeId])
  assertGroup(db, facilityId, groupId)
  if (groupId !== null && !mayHaveGroup(entry, gapCodeIdsOf(db))) throw new ServiceError(400, 'group_not_allowed')
  const helper = entry.helpFacilityId !== null
  const stored = helper ? groupId : storedGroup(groupId, facilityEmployeeGroups(db, facilityId).get(entry.employeeId))
  if (entry.groupId === stored) return
  const cell = { employeeId: entry.employeeId, date: entry.date }
  const names = groupNames(db, facilityId)
  db.transaction((tx) => {
    const before = describeCellIn(tx, facilityId, cell, helper, names)
    tx.update(entries).set({ groupId: stored, updatedAt: now.toISOString(), updatedBy: actor.id }).where(eq(entries.id, id)).run()
    logChange(tx, {
      facilityId, ...cell, field: 'entry', before, after: describeCellIn(tx, facilityId, cell, helper, names),
      actorId: actor.id, now: now.toISOString(),
    })
  })
}

/** First rule a day breaks after entry `changed` got new times: overlapping work or a misplaced break. */
export function dayConflict(day: DomainEntry[], changed: DomainEntry): string | null {
  if (changed.kind !== 'break') {
    const overlapping = day.some(other => other !== changed && other.kind !== 'break' && other.start !== null && other.end !== null
      && changed.start! < other.end && other.start < changed.end!
      && (isTargetGapCode(other.codeKey) === isTargetGapCode(changed.codeKey) || isAwayCode(other.codeKey) || isAwayCode(changed.codeKey)))
    if (overlapping) return 'entries_overlap'
  }
  for (const entry of day) {
    const conflict = entry.kind === 'break'
      ? breakConflict(day.filter(other => other !== entry), entry.start!, entry.end!)
      : entry.breakStart !== null && entry.breakEnd !== null
        ? breakConflict(day, entry.breakStart, entry.breakEnd, { ignoreBreakOf: entry })
        : null
    if (conflict) return conflict
  }
  return null
}

/**
 * Changes the times of one timed entry (clicked in the plan). A fixed shift whose start or end changes
 * becomes a special shift; a fixed shift with only a changed break stays a fixed shift. The entry keeps its group.
 * `homeOffice` sets „Homeoffice – zählt ohne Stempeln“ (only on working time, else home_office_not_allowed); missing
 * keeps it. `fullCredit` sets „volle Dauer anrechnen“ (only on a Fortbildung, else full_credit_not_allowed); missing
 * keeps it. A Fortbildung made from a Pflichttermin counts as entered by hand once changed here (its link goes).
 * `secondBreak` („2. Pause“ of the dialog; missing = the separate breaks stay): the cell's separate break inside the
 * entry's old times (secondBreakOf) gets the new times, is added when there is none, or is deleted with null – in the
 * same transaction and change-log entry; the whole day is checked as changed (dayConflict). A Fortbildung with times on
 * a Schließtag without its booking gets it back (bookClosureDayBeside, as applyToCells).
 */
export function updateEntryTimes(
  db: Db, actor: SessionUser, facilityId: number, id: number, change: EntryTimesChange, now: Date = new Date(),
): void {
  const entry = requireOwnEntry(db, facilityId, id)
  if (entry.helpFacilityId !== null) assertHelpersAllowed(db, facilityId, [entry.employeeId])
  if (entry.start === null || entry.end === null) throw new ServiceError(400, 'not_a_timed_entry')
  const isBreak = entry.kind === 'break'
  const { homeOffice, fullCredit, secondBreak, ...times } = change
  const span = { ...times, breakStart: isBreak ? null : times.breakStart, breakEnd: isBreak ? null : times.breakEnd }
  if (isBreak && secondBreak !== undefined) throw new ServiceError(400, 'second_break_not_allowed')
  if (homeOffice) {
    const creditMode = entry.kind === 'code' ? codeCreditMode(db, entry.absenceCodeId) ?? 'none' : 'timed'
    assertHomeOffice({ kind: entry.kind, creditMode, start: span.start, end: span.end }, codeKeyOf(db, entry.absenceCodeId))
  }
  if (fullCredit) assertFullCredit(db, { kind: entry.kind, absenceCodeId: entry.absenceCodeId, start: span.start, end: span.end })
  const spanError = validateSpan(span)
  if (spanError) throw new ServiceError(400, `span_${spanError}`)
  checkedSecondBreak({ kind: entry.kind, ...span }, secondBreak)
  const becomesSpecial = entry.kind === 'shift' && (span.start !== entry.start || span.end !== entry.end)

  const cell = { employeeId: entry.employeeId, date: entry.date }
  const names = groupNames(db, facilityId)
  db.transaction((tx) => {
    const dayEntries = loadEntries(tx, { employeeId: cell.employeeId, from: cell.date, to: cell.date })
    const self = dayEntries.find(candidate => candidate.id === id)!
    const changed: EntryDto = { ...self, ...span, kind: becomesSpecial ? 'special' : self.kind, homeOffice: homeOffice ?? self.homeOffice }
    // „2. Pause“: the separate break the dialog showed (the first one inside the old times) is changed, added or deleted.
    const shown = secondBreak === undefined ? null : secondBreakOf(dayEntries, self)
    const added: DomainEntry | null = secondBreak && !shown
      ? { ...changed, kind: 'break', codeKey: null, ...secondBreak, breakStart: null, breakEnd: null, countsAsStaff: false }
      : null
    const day: DomainEntry[] = dayEntries
      .filter(candidate => !(secondBreak === null && candidate === shown))
      .map(candidate => (candidate === self ? changed : candidate === shown && secondBreak ? { ...shown, ...secondBreak } : candidate))
    const conflict = dayConflict(added ? [...day, added] : day, changed)
    if (conflict) throw new ServiceError(400, conflict)

    // A Fortbildung made from a Pflichttermin and changed by hand is entered by hand from now on: the appointment leaves it be.
    const changedByHand = span.start !== entry.start || span.end !== entry.end || span.breakStart !== entry.breakStart
      || span.breakEnd !== entry.breakEnd || (homeOffice !== undefined && homeOffice !== entry.homeOffice)
      || (fullCredit !== undefined && fullCredit !== entry.fullCredit)
    const timestamp = now.toISOString()
    tx.update(entries).set({
      ...span, ...(becomesSpecial ? { kind: 'special' as const, shiftTemplateId: null } : {}),
      ...(homeOffice === undefined ? {} : { homeOffice }),
      ...(fullCredit === undefined ? {} : { fullCredit }),
      ...(changedByHand ? { calendarEventId: null } : {}),
      updatedAt: timestamp, updatedBy: actor.id,
    }).where(eq(entries.id, id)).run()
    if (secondBreak === null && shown) tx.delete(entries).where(eq(entries.id, shown.id)).run()
    else if (secondBreak && shown && (shown.start !== secondBreak.start || shown.end !== secondBreak.end)) {
      tx.update(entries).set({ ...secondBreak, updatedAt: timestamp, updatedBy: actor.id }).where(eq(entries.id, shown.id)).run()
    }
    else if (secondBreak && !shown) insertBreak(tx, cell, secondBreak, entry.helpFacilityId, actor, timestamp)
    // A Fortbildung with times on a Schließtag whose booking went earlier gets it back (as written anew, applyToCells).
    if (entry.helpFacilityId === null && isTimedTraining(changed) && closureDayBookingIds(tx, cell.employeeId, cell.date).size === 0) {
      bookClosureDayBeside(tx, cell.employeeId, cell.date, actor.id, timestamp)
    }
    logChange(tx, {
      facilityId, ...cell, field: 'entry', before: describeCellDetailed(dayEntries, names), after: describeCellAt(tx, cell, names),
      actorId: actor.id, now: now.toISOString(),
    })
  })
}

/** Sets one of the two info lines of a day in the facility's plan. */
export function setDayNote(
  db: Db, actor: SessionUser, facilityId: number, date: IsoDate, field: NoteField, value: string, now: Date = new Date(),
): void {
  if (!isValidIsoDate(date)) throw new ServiceError(400, 'invalid_date')
  const text = value.trim()
  const values = field === 'info1' ? { info1: text } : { info2: text }
  db.transaction((tx) => {
    const existing = tx.select().from(dayNotes).where(and(eq(dayNotes.facilityId, facilityId), eq(dayNotes.date, date))).get()
    const before = existing?.[field] ?? ''
    tx.insert(dayNotes).values({ facilityId, date, ...values })
      .onConflictDoUpdate({ target: [dayNotes.facilityId, dayNotes.date], set: values }).run()
    logChange(tx, { facilityId, date, employeeId: null, field, before, after: text, actorId: actor.id, now: now.toISOString() })
  })
}

/**
 * After a service (Dienst) of the facility got new times: its fixed shifts in the facility's plan (helpers' included) from `from` on
 * that still have the old times get the new ones.
 * Earlier days and individually changed shifts stay as they are; a cell where the new times would clash with other
 * entries (e.g. VZ inside the shift or an extra break), and a helper's shift whose facility is not paired with this one
 * (updateEntryTimes refuses it too), is left alone and counted as skipped. Shifts keep their group.
 */
export function adoptShiftTimes(
  db: Db, actor: SessionUser, facilityId: number, shiftTemplateId: number, oldTimes: TimeSpan, newTimes: TimeSpan,
  from: IsoDate, now: Date = new Date(),
): { updated: number; skipped: number } {
  const result = { updated: 0, skipped: 0 }
  const timestamp = now.toISOString()
  const names = groupNames(db, facilityId)
  const paired = pairedFacilityIds(db, facilityId)
  const outdated = db.select({ entry: entries, home: employees.facilityId }).from(entries).innerJoin(employees, eq(entries.employeeId, employees.id))
    .where(and(
      eq(entries.shiftTemplateId, shiftTemplateId), eq(entries.kind, 'shift'), gte(entries.date, from),
      inPlanOf(facilityId),
    )).all().filter(({ entry }) => entry.start === oldTimes.start && entry.end === oldTimes.end
    && entry.breakStart === oldTimes.breakStart && entry.breakEnd === oldTimes.breakEnd)
  db.transaction((tx) => {
    for (const { entry, home } of outdated) {
      if (entry.helpFacilityId !== null && home !== facilityId && !paired.has(home)) {
        result.skipped += 1
        continue
      }
      const cell = { employeeId: entry.employeeId, date: entry.date }
      const day = loadEntries(tx, { employeeId: cell.employeeId, from: cell.date, to: cell.date })
      const self = day.find(candidate => candidate.id === entry.id)!
      const changed: EntryDto = { ...self, ...newTimes }
      if (dayConflict(day.map(candidate => (candidate === self ? changed : candidate)), changed)) {
        result.skipped += 1
        continue
      }
      tx.update(entries).set({ ...newTimes, updatedAt: timestamp, updatedBy: actor.id }).where(eq(entries.id, entry.id)).run()
      logChange(tx, {
        facilityId, ...cell, field: 'entry', before: describeCellDetailed(day, names), after: describeCellAt(tx, cell, names),
        actorId: actor.id, now: timestamp,
      })
      result.updated += 1
    }
  })
  return result
}
