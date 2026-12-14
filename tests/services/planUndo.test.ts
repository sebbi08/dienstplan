import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  changeLog, closures, dayNotes, earlySickLeaves, entries, eventTrainingDays, groups, helpOuts, planUndoSteps, weekTemplateMarks, weekTemplateUses,
} from '../../server/db/schema'
import { createCalendarEvent, updateCalendarEvent } from '../../server/services/calendar'
import { createClosure, updateClosure } from '../../server/services/closures'
import { applyToCells, deleteEntry, setDayNote, setEntryGroup, updateEntryTimes } from '../../server/services/entries'
import { addHelpOut as addHelpOutColumn, removeHelpOut } from '../../server/services/helpOuts'
import {
  dayTemplateEdit, entryScope, helpOutEdit, helpOutKey, purgePlanUndoSteps, recordPlanEdit, replayPlanSteps, weekTemplateEdit,
  type UndoOwner, type UndoScope,
} from '../../server/services/planUndo'
import { releaseMonth } from '../../server/services/release'
import { applyDayTemplate, applyWeekTemplate, saveDayTemplate, saveWeekTemplate } from '../../server/services/weekTemplates'
import { MAX_UNDO_STEPS } from '../../shared/domain/planUndo'
import type { CalendarEventInput, ClosureRequirementInput, PlanUndoLabel, SessionUser } from '../../shared/types/api'
import {
  addEmployee, addFacility, addGroup, addHelpOut, addHelpoutPair, addUser, codeId, createTestDb, errorCode, requirementTypeId, templateId,
} from '../helpers/fixtures'

/**
 * „Rückgängig“ / „Wiederholen“ in the Dienstplan (user decision 2026-12-14): every plan edit of the plan page becomes a
 * step with its cells before and after; undo and redo write them back exactly (ids, links, timestamps), only while
 * nobody changed them since, all or nothing.
 */
const NOW = new Date('2026-12-14T09:00:00.000Z')
const MONDAY = '2027-01-18'
const TUESDAY = '2027-01-19'
const WEDNESDAY = '2027-01-20'
const THURSDAY = '2027-01-21'
const FRIDAY = '2027-01-22'

let db: Db
let anna: number
let ben: number
let leitung: SessionUser
let owner: UndoOwner

const facilityUser = (user: SessionUser, facilityId = 1) => ({ ...user, facilityId })
const shift = (short = 'F1') => ({ kind: 'shift' as const, templateId: templateId(db, short) })
/** A plan edit as the plan page makes it (with the step); returns the step's id. */
function edit<T>(scope: UndoScope, label: PlanUndoLabel | 'cells', run: (tx: Db) => T, as: UndoOwner = owner): number {
  const step = recordPlanEdit(db, as, scope, label, run, NOW).undo.undoStep
  if (!step) throw new Error('no step')
  return step.id
}
const write = (cells: { employeeId: number; date: string }[], mode: 'replace' | 'add' | 'clear' | 'clear_duties', entry: object | null, actor = leitung) =>
  edit({ cells }, 'cells', tx => applyToCells(tx, actor, 1, cells, mode, entry as never, { now: NOW }), { ...owner, userId: actor.id })
const undo = (ids: number[], actor = leitung, origin = 'web') => replayPlanSteps(db, facilityUser(actor), origin, ids, 'undo', NOW)
const redo = (ids: number[], actor = leitung, origin = 'web') => replayPlanSteps(db, facilityUser(actor), origin, ids, 'redo', NOW)
/** Every entry row of the person's day, as stored (ids, links and timestamps included). */
const rowsOf = (employeeId: number, date = MONDAY) => db.select().from(entries)
  .where(and(eq(entries.employeeId, employeeId), eq(entries.date, date))).orderBy(entries.id).all()
const allRows = () => db.select().from(entries).orderBy(entries.id).all()
/** The details of a refused undo or redo (409 undo_conflict). */
function conflict(fn: () => unknown): unknown {
  try {
    fn()
  }
  catch (error) {
    expect(error).toMatchObject({ code: 'undo_conflict' })
    return (error as { details: unknown }).details
  }
  throw new Error('not refused')
}

beforeEach(() => {
  db = createTestDb()
  anna = addEmployee(db, 'Anna')
  ben = addEmployee(db, 'Ben')
  leitung = addUser(db, 'leitung', 'admin')
  owner = { userId: leitung.id, facilityId: 1, origin: 'web' }
})

describe('cell edits', () => {
  it('undoes and redoes a written shift exactly (ids and timestamps), named by person and day', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: MONDAY }], 'replace', shift('F1'), { now: NOW })
    const before = rowsOf(anna)
    const step = recordPlanEdit(db, owner, { cells: [{ employeeId: anna, date: MONDAY }] }, 'cells', tx =>
      applyToCells(tx, leitung, 1, [{ employeeId: anna, date: MONDAY }], 'replace', shift('S'), { now: new Date('2026-12-14T10:00:00Z') }), NOW).undo.undoStep!
    expect(step.label).toEqual({ kind: 'cells', count: 1, name: 'Anna', date: MONDAY })
    const after = rowsOf(anna)
    expect(after).not.toEqual(before)
    expect(undo([step.id])).toEqual([{ id: step.id, label: step.label }])
    expect(rowsOf(anna)).toEqual(before)
    redo([step.id])
    expect(rowsOf(anna)).toEqual(after)
  })

  it('counts the cells of a range, also „Leeren“, „Nur Dienste löschen“ and deleting a chip', () => {
    write([{ employeeId: anna, date: MONDAY }, { employeeId: ben, date: MONDAY }, { employeeId: anna, date: TUESDAY }], 'replace', shift())
    const planned = allRows()
    const cleared = write([{ employeeId: anna, date: MONDAY }, { employeeId: ben, date: MONDAY }], 'clear', null)
    expect(JSON.parse(db.select().from(planUndoSteps).where(eq(planUndoSteps.id, cleared)).get()!.label)).toMatchObject({ count: 2, name: null })
    undo([cleared])
    expect(allRows()).toEqual(planned)
    const duties = write([{ employeeId: anna, date: TUESDAY }], 'clear_duties', null)
    expect(rowsOf(anna, TUESDAY)).toEqual([])
    undo([duties])
    expect(allRows()).toEqual(planned)
    const chip = rowsOf(ben)[0]!
    const removed = edit(entryScope(db, chip.id), 'cells', tx => deleteEntry(tx, leitung, 1, chip.id, NOW))
    undo([removed])
    expect(allRows()).toEqual(planned)
  })

  it('takes back new times and a new group of one entry as one history entry (both steps, newest first)', () => {
    const group = addGroup(db, 1, 'Mäuse')
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    const planned = allRows()
    const id = rowsOf(anna)[0]!.id
    const times = edit(entryScope(db, id), 'cells', tx => updateEntryTimes(tx, leitung, 1, id, { start: 420, end: 900, breakStart: 720, breakEnd: 750 }, NOW))
    const moved = edit(entryScope(db, id), 'cells', tx => setEntryGroup(tx, leitung, 1, id, group, NOW))
    undo([times, moved])
    expect(allRows()).toEqual(planned)
    redo([times, moved])
    expect(rowsOf(anna)[0]).toMatchObject({ kind: 'special', start: 420, groupId: group })
  })

  it('remembers nothing when nothing changed (the same duty chosen again)', () => {
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    const again = recordPlanEdit(db, owner, { cells: [{ employeeId: anna, date: MONDAY }] }, 'cells', tx =>
      applyToCells(tx, leitung, 1, [{ employeeId: anna, date: MONDAY }], 'add', shift(), { now: NOW }), NOW)
    expect(again.undo).toEqual({ undoStep: null })
    // Without the plan page's header: no step at all, the same answer as before.
    expect(recordPlanEdit(db, null, {}, 'cells', () => 1).undo).toEqual({})
  })

  it('undoes an Info field of a day', () => {
    setDayNote(db, leitung, 1, TUESDAY, 'info1', 'Fototag', NOW)
    const step = edit({ notes: [TUESDAY] }, { kind: 'note', field: 'info1', date: TUESDAY }, tx => setDayNote(tx, leitung, 1, TUESDAY, 'info1', 'Ausflug', NOW))
    undo([step])
    expect(db.select().from(dayNotes).all()).toEqual([{ facilityId: 1, date: TUESDAY, info1: 'Fototag', info2: '' }])
    redo([step])
    expect(db.select().from(dayNotes).get()?.info1).toBe('Ausflug')
    const fresh = edit({ notes: [FRIDAY] }, { kind: 'note', field: 'info2', date: FRIDAY }, tx => setDayNote(tx, leitung, 1, FRIDAY, 'info2', 'Elternabend', NOW))
    undo([fresh])
    expect(db.select().from(dayNotes).where(eq(dayNotes.date, FRIDAY)).all()).toEqual([])
  })
})

describe('templates', () => {
  const NEXT_MONDAY = '2027-01-25'

  it('„Vorlage einsetzen“ with „Dienste ersetzen“: undo brings back the duties, Info fields, the week\'s mark and its use', () => {
    write([{ employeeId: anna, date: MONDAY }, { employeeId: ben, date: TUESDAY }], 'replace', shift('F1'))
    setDayNote(db, leitung, 1, TUESDAY, 'info1', 'Fototag', NOW)
    const template = saveWeekTemplate(db, 1, { name: 'A-Woche', weekStart: MONDAY }, NOW)
    // The next week: Anna planned otherwise, Ben nothing, no Info.
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: NEXT_MONDAY }], 'replace', shift('S'), { now: NOW })
    const before = { rows: allRows(), notes: db.select().from(dayNotes).all(), marks: db.select().from(weekTemplateMarks).all() }
    const { scope, label } = weekTemplateEdit(db, 1, template.id, NEXT_MONDAY)
    expect(label).toEqual({ kind: 'week_template', name: 'A-Woche', weekStart: NEXT_MONDAY })
    const step = edit(scope, label, tx => applyWeekTemplate(tx, leitung, 1, template.id, NEXT_MONDAY, 'replace', NOW))
    const after = { rows: allRows(), notes: db.select().from(dayNotes).all(), uses: db.select().from(weekTemplateUses).all() }
    expect(after.rows.filter(row => row.date === NEXT_MONDAY).map(row => row.shiftTemplateId)).toEqual([templateId(db, 'F1')])
    expect(after.uses).toHaveLength(1)
    undo([step])
    expect({ rows: allRows(), notes: db.select().from(dayNotes).all(), marks: db.select().from(weekTemplateMarks).all() }).toEqual(before)
    expect(db.select().from(weekTemplateUses).all()).toEqual([])
    redo([step])
    expect({ rows: allRows(), notes: db.select().from(dayNotes).all(), uses: db.select().from(weekTemplateUses).all() }).toEqual(after)
  })

  it('remembers only what the template changed: a colleague\'s edit of a day or Info field it left alone does not stop undo', () => {
    write([{ employeeId: anna, date: MONDAY }, { employeeId: ben, date: TUESDAY }], 'replace', shift('F1'))
    const template = saveWeekTemplate(db, 1, { name: 'A-Woche', weekStart: MONDAY }, NOW)
    // The next week Ben's Tuesday is taken: „Nur leere Felder füllen“ skips it.
    applyToCells(db, leitung, 1, [{ employeeId: ben, date: '2027-01-26' }], 'replace', shift('S'), { now: NOW })
    const { scope, label } = weekTemplateEdit(db, 1, template.id, NEXT_MONDAY)
    const step = edit(scope, label, tx => applyWeekTemplate(tx, leitung, 1, template.id, NEXT_MONDAY, 'fill', NOW))
    const stored = JSON.parse(db.select().from(planUndoSteps).where(eq(planUndoSteps.id, step)).get()!.scope) as UndoScope
    expect(stored.cells).toEqual([{ employeeId: anna, date: NEXT_MONDAY }])
    const other = addUser(db, 'zweite', 'admin')
    applyToCells(db, other, 1, [{ employeeId: ben, date: '2027-01-26' }, { employeeId: anna, date: '2027-01-27' }], 'replace', shift('F1'), { now: NOW })
    setDayNote(db, other, 1, '2027-01-27', 'info2', 'Elternabend', NOW)
    undo([step])
    expect(rowsOf(anna, NEXT_MONDAY)).toEqual([])
    expect(rowsOf(ben, '2027-01-26')).toHaveLength(1)
    expect(db.select().from(dayNotes).where(eq(dayNotes.date, '2027-01-27')).get()?.info2).toBe('Elternabend')
  })

  it('„Tagesvorlage einsetzen“ is undone for its day', () => {
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift('F1'))
    const template = saveDayTemplate(db, 1, { name: 'Kurzer Tag', date: MONDAY }, NOW)
    const before = allRows()
    const { scope, label } = dayTemplateEdit(db, 1, template.id, FRIDAY)
    const step = edit(scope, label, tx => applyDayTemplate(tx, leitung, 1, template.id, FRIDAY, 'fill', NOW))
    expect(rowsOf(anna, FRIDAY)).toHaveLength(1)
    undo([step])
    expect(allRows()).toEqual(before)
  })
})

describe('closures and appointments', () => {
  const COURSE = { start: 480, end: 960, breakStart: 720, breakEnd: 750 }
  const requirement = (): ClosureRequirementInput => ({
    title: 'Erste-Hilfe-Kurs', requirementTypeId: requirementTypeId(db, 'first_aid'), ...COURSE,
    visibility: 'all', groupIds: [], employeeIds: [], trainingFullCredit: true,
  })

  it('a Fortbildung entered by hand on a Schließtag: undo leaves the booking as it was (same id, no second one)', () => {
    createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day' }, NOW)
    const booked = rowsOf(anna, FRIDAY)
    expect(booked).toHaveLength(1)
    const step = write([{ employeeId: anna, date: FRIDAY }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), ...COURSE })
    expect(rowsOf(anna, FRIDAY).map(row => row.closureId !== null)).toEqual([true, false])
    undo([step])
    expect(rowsOf(anna, FRIDAY)).toEqual(booked)
    redo([step])
    expect(rowsOf(anna, FRIDAY)).toHaveLength(2)
    // „Leeren“ of the course leaves the Schließtag; undone, the course is back beside the same booking.
    const withCourse = rowsOf(anna, FRIDAY)
    const clear = write([{ employeeId: anna, date: FRIDAY }], 'clear', null)
    expect(rowsOf(anna, FRIDAY)).toEqual(booked)
    undo([clear])
    expect(rowsOf(anna, FRIDAY)).toEqual(withCourse)
  })

  it('the Schließtag beside a Pflichttermin\'s Fortbildung comes back with its links (closure and appointment)', () => {
    createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement() }, NOW)
    const day = rowsOf(ben, FRIDAY)
    expect(day.map(row => [row.closureId !== null, row.calendarEventId !== null])).toEqual([[true, false], [false, true]])
    const twice = write([{ employeeId: ben, date: FRIDAY }], 'clear', null)
    write([{ employeeId: ben, date: FRIDAY }], 'clear', null)
    expect(rowsOf(ben, FRIDAY)).toEqual([])
    // Undone newest first: the second „Leeren“, then the first – both links back, nothing twice.
    const last = db.select().from(planUndoSteps).all().at(-1)!.id
    undo([last])
    undo([twice])
    expect(rowsOf(ben, FRIDAY)).toEqual(day)
  })

  it('refuses when the closure a booking came from was shortened since (no Urlaub outside it); its name does not matter', () => {
    const closure = createClosure(db, leitung, 1, { startDate: THURSDAY, endDate: FRIDAY, label: 'Brücke', mode: 'vacation' }, NOW)
    const step = write([{ employeeId: anna, date: FRIDAY }], 'replace', shift())
    updateClosure(db, leitung, 1, closure.id, { startDate: THURSDAY, endDate: FRIDAY, label: 'Brückentage', mode: 'vacation' }, NOW)
    undo([step])
    redo([step])
    updateClosure(db, leitung, 1, closure.id, { startDate: THURSDAY, endDate: THURSDAY, label: 'Brückentage', mode: 'vacation' }, NOW)
    const rows = allRows()
    expect(conflict(() => undo([step]))).toEqual({ by: 'context', direction: 'undo' })
    expect(allRows()).toEqual(rows)
    expect(rowsOf(anna, FRIDAY).every(row => row.closureId === null)).toBe(true)
  })

  it('refuses when the closure was switched to „Schließtag“ since (the booking would be the wrong code), also for redo', () => {
    const closure = createClosure(db, leitung, 1, { startDate: THURSDAY, endDate: FRIDAY, label: 'Brücke', mode: 'vacation' }, NOW)
    const step = write([{ employeeId: anna, date: FRIDAY }], 'replace', shift())
    const done = write([{ employeeId: anna, date: TUESDAY }], 'replace', shift())
    updateClosure(db, leitung, 1, closure.id, { startDate: THURSDAY, endDate: FRIDAY, label: 'Brücke', mode: 'closure_day' }, NOW)
    expect(rowsOf(anna, THURSDAY).map(row => row.absenceCodeId)).toEqual([codeId(db, 'closure_day')])
    const rows = allRows()
    expect(conflict(() => undo([step]))).toEqual({ by: 'context', direction: 'undo' })
    expect(allRows()).toEqual(rows)
    // A step whose cells no closure touches is not concerned.
    undo([done])
    // Redo: undone before the closure changed, redone after.
    const later = write([{ employeeId: ben, date: THURSDAY }], 'clear', null)
    undo([later])
    updateClosure(db, leitung, 1, closure.id, { startDate: THURSDAY, endDate: FRIDAY, label: 'Brücke', mode: 'vacation' }, NOW)
    expect(conflict(() => redo([later]))).toEqual({ by: 'context', direction: 'redo' })
  })

  it('refuses when the Pflichttermin of a Fortbildung deleted by hand was moved since (no second linked day)', () => {
    const training: CalendarEventInput = {
      date: THURSDAY, endDate: null, start: 540, end: 1020, title: 'Erste Hilfe', visibility: 'all', groupIds: [], employeeIds: [],
      requirementTypeId: requirementTypeId(db, 'first_aid'), planTraining: true, trainingFullCredit: true,
    }
    const options = { mayRecord: true, mayPlan: true, actor: leitung, now: NOW, today: '2026-12-14' }
    const event = createCalendarEvent(db, 1, training, options)
    const course = rowsOf(anna, THURSDAY)[0]!
    expect(course.calendarEventId).toBe(event.id)
    const step = edit(entryScope(db, course.id), 'cells', tx => deleteEntry(tx, leitung, 1, course.id, NOW))
    updateCalendarEvent(db, 1, event.id, { ...training, date: FRIDAY }, options)
    expect(db.select().from(eventTrainingDays).where(eq(eventTrainingDays.employeeId, anna)).all().map(row => row.date)).toEqual([FRIDAY])
    const rows = allRows()
    expect(conflict(() => undo([step]))).toEqual({ by: 'context', direction: 'undo' })
    expect(allRows()).toEqual(rows)
    expect(allRows().filter(row => row.employeeId === anna && row.calendarEventId === event.id).map(row => row.date)).toEqual([FRIDAY])
  })

  it('refuses when the closure a booking came from is gone, and changes nothing', () => {
    const closure = createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day' }, NOW)
    const booking = rowsOf(anna, FRIDAY)[0]!
    const removed = edit(entryScope(db, booking.id), 'cells', tx => deleteEntry(tx, leitung, 1, booking.id, NOW))
    db.delete(entries).where(eq(entries.closureId, closure.id)).run()
    db.delete(closures).where(eq(closures.id, closure.id)).run()
    const rows = allRows()
    expect(conflict(() => undo([removed]))).toEqual({ by: 'context', direction: 'undo' })
    expect(allRows()).toEqual(rows)
  })

  it('refuses when something else an entry refers to is gone (409 undo_gone), and changes nothing', () => {
    const group = addGroup(db, 1, 'Mäuse')
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    const duty = rowsOf(anna)[0]!
    setEntryGroup(db, leitung, 1, duty.id, group, NOW)
    const step = edit(entryScope(db, duty.id), 'cells', tx => deleteEntry(tx, leitung, 1, duty.id, NOW))
    db.delete(groups).where(eq(groups.id, group)).run()
    const rows = allRows()
    expect(errorCode(() => undo([step]))).toBe('undo_gone')
    expect(allRows()).toEqual(rows)
  })
})

describe('help-outs', () => {
  let hort: number
  let hanna: number

  beforeEach(() => {
    hort = addFacility(db, 'Hort')
    hanna = addEmployee(db, 'Hanna', { facilityId: hort })
  })

  it('a helper\'s home closure day replaced by a duty comes back on undo (same booking), logged in both released plans', () => {
    const hortLeitung = addUser(db, 'hortleitung', 'admin', null, hort)
    createClosure(db, hortLeitung, hort, { startDate: MONDAY, endDate: MONDAY, label: 'Brückentag', mode: 'vacation' }, NOW)
    addHelpOut(db, hanna, 1, 2027, 1)
    const home = rowsOf(hanna)
    expect(home).toHaveLength(1)
    releaseMonth(db, leitung, 1, 2027, 1, NOW)
    releaseMonth(db, hortLeitung, hort, 2027, 1, NOW)
    const step = write([{ employeeId: hanna, date: MONDAY }], 'replace', shift())
    expect(rowsOf(hanna).map(row => row.helpFacilityId)).toEqual([1])
    const logged = db.select().from(changeLog).all().length
    undo([step])
    expect(rowsOf(hanna)).toEqual(home)
    const log = db.select().from(changeLog).all().slice(logged)
    expect(log.map(row => [row.facilityId, row.after])).toEqual(expect.arrayContaining([[1, '—'], [hort, expect.stringContaining('Urlaub')]]))
    // Deleting the duty instead books the closure again (a new row); undoing that deletion takes the new booking away.
    redo([step])
    const duty = rowsOf(hanna)[0]!
    const removed = edit(entryScope(db, duty.id), 'cells', tx => deleteEntry(tx, leitung, 1, duty.id, NOW))
    expect(rowsOf(hanna)[0]!.closureId).not.toBeNull()
    undo([removed])
    expect(rowsOf(hanna)).toEqual([duty])
  })

  it('adding and removing a helper column; taking back the adding is refused while the helper has entries', () => {
    const key = { employeeId: hanna, year: 2027, month: 1 }
    const added = helpOutEdit(db, 'helper_add', key)
    expect(added.label).toEqual({ kind: 'helper_add', name: 'Hanna', year: 2027, month: 1 })
    addHelpoutPair(db, hort, 1)
    const step = edit(added.scope, added.label, tx => addHelpOutColumn(tx, 1, key))
    const column = helpOutKey(db, 1, db.select().from(helpOuts).where(eq(helpOuts.year, 2027)).get()!.id)
    expect(column).toEqual(key)
    const duty = write([{ employeeId: hanna, date: MONDAY }], 'replace', shift())
    expect(errorCode(() => undo([step]))).toBe('help_out_has_entries')
    undo([duty])
    undo([step])
    expect(db.select().from(helpOuts).where(eq(helpOuts.year, 2027)).all()).toEqual([])
    redo([step])
    const id = db.select().from(helpOuts).where(eq(helpOuts.year, 2027)).get()!.id
    const removal = helpOutEdit(db, 'helper_remove', key)
    const removed = edit(removal.scope, removal.label, tx => removeHelpOut(tx, 1, id))
    undo([removed])
    expect(db.select().from(helpOuts).where(eq(helpOuts.year, 2027)).get()?.id).toBe(id)
  })
})

describe('safety', () => {
  it('refuses the whole step when a cell changed since, and says „jemand anderes“ only when it provably was', () => {
    const other = addUser(db, 'zweite', 'admin')
    const step = write([{ employeeId: anna, date: MONDAY }, { employeeId: ben, date: MONDAY }], 'replace', shift())
    applyToCells(db, other, 1, [{ employeeId: ben, date: MONDAY }], 'replace', shift('S'), { now: NOW })
    const rows = allRows()
    const refused = (() => {
      try {
        undo([step])
      }
      catch (error) {
        return error as { code: string; details: unknown }
      }
    })()
    expect(refused).toMatchObject({ code: 'undo_conflict', details: { by: 'other', direction: 'undo' } })
    expect(allRows()).toEqual(rows)
    // The user's own change elsewhere (another window), or one nobody can be named for: the neutral text.
    const mine = write([{ employeeId: anna, date: TUESDAY }], 'replace', shift())
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: TUESDAY }], 'replace', shift('S'), { now: NOW })
    expect(conflict(() => undo([mine]))).toEqual({ by: 'unknown', direction: 'undo' })
    // „Im Dienst erkrankt“ the user added on the plan page (not a step): theirs, so not „jemand anderes“ either.
    const sick = write([{ employeeId: ben, date: TUESDAY }], 'replace', shift())
    db.insert(earlySickLeaves).values({ employeeId: ben, date: TUESDAY, leftAt: 600, note: null, createdAt: NOW.toISOString(), createdBy: leitung.id }).run()
    expect(conflict(() => undo([sick]))).toEqual({ by: 'unknown', direction: 'undo' })
    db.update(earlySickLeaves).set({ createdBy: other.id }).run()
    expect(conflict(() => undo([sick]))).toEqual({ by: 'other', direction: 'undo' })
    // Redo the same way: undone, then changed by someone else.
    const third = write([{ employeeId: anna, date: FRIDAY }], 'replace', shift())
    undo([third])
    applyToCells(db, other, 1, [{ employeeId: anna, date: FRIDAY }], 'replace', shift('S'), { now: NOW })
    expect(() => redo([third])).toThrow(expect.objectContaining({ code: 'undo_conflict', details: { by: 'other', direction: 'redo' } }))
  })

  it('only the user who made a step undoes it, in the same facility and from the same place, once', () => {
    const other = addUser(db, 'zweite', 'admin')
    const step = write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    expect(errorCode(() => undo([step], other))).toBe('undo_step_not_found')
    expect(errorCode(() => undo([step], leitung, 'tablet:abc'))).toBe('undo_step_not_found')
    const hort = addFacility(db, 'Hort')
    expect(errorCode(() => replayPlanSteps(db, facilityUser(leitung, hort), 'web', [step], 'undo', NOW))).toBe('undo_step_not_found')
    expect(errorCode(() => redo([step]))).toBe('undo_state')
    undo([step])
    expect(errorCode(() => undo([step]))).toBe('undo_state')
    expect(errorCode(() => undo([step, 9999]))).toBe('undo_step_not_found')
  })

  it('„Krank melden“ is not taken back without the sick days right (the day is the Leitung\'s then)', () => {
    const mitarbeiter = addUser(db, 'gruppenleitung', 'admin')
    const withoutSickness = { ...mitarbeiter, permissions: new Set([...mitarbeiter.permissions].filter(key => key !== 'employees.sickness')) }
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    const step = write([{ employeeId: anna, date: MONDAY }], 'replace', { kind: 'code', codeId: codeId(db, 'sick') }, withoutSickness as SessionUser)
    expect(errorCode(() => undo([step], withoutSickness as SessionUser))).toBe('protected_cell')
    expect(rowsOf(anna)[0]!.absenceCodeId).toBe(codeId(db, 'sick'))
  })

  it('deletes steps older than 12 hours and keeps at most twice the history per place (office, each tablet unlock)', () => {
    write([{ employeeId: anna, date: MONDAY }], 'replace', shift())
    expect(purgePlanUndoSteps(db, new Date(NOW.getTime() + 11 * 3_600_000))).toBe(0)
    expect(purgePlanUndoSteps(db, new Date(NOW.getTime() + 13 * 3_600_000))).toBe(1)
    const note = (index: number, as = owner) => edit({ notes: [MONDAY] }, { kind: 'note', field: 'info1', date: MONDAY }, tx =>
      setDayNote(tx, leitung, 1, MONDAY, 'info1', `Text ${index}`, NOW), as)
    for (let index = 0; index < MAX_UNDO_STEPS * 2 + 3; index++) note(index)
    expect(db.select().from(planUndoSteps).all()).toHaveLength(MAX_UNDO_STEPS * 2)
    // A step at the tablet takes nothing from the office's history.
    note(999, { ...owner, origin: 'tablet:abc' })
    expect(db.select().from(planUndoSteps).where(eq(planUndoSteps.origin, 'web')).all()).toHaveLength(MAX_UNDO_STEPS * 2)
  })
})
