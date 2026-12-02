import { asc, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, closures, employeeRequirements, entries } from '../../server/db/schema'
import { deleteCalendarEvent, listCalendarEvents, updateCalendarEvent } from '../../server/services/calendar'
import { createClosure, deleteClosure, listClosures, updateClosure } from '../../server/services/closures'
import { confirmEventAttendance } from '../../server/services/eventRequirements'
import { loadEntries } from '../../server/services/queries'
import type { ClosureRequirementInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, errorCode, requirementTypeId } from '../helpers/fixtures'

// Monday 7 and Tuesday 8 December 2026; the 4th is a Friday.
const NOW = new Date('2026-11-20T09:00:00.000Z')
const AFTER = new Date('2026-12-10T09:00:00.000Z')

let db: Db
let anna: number
let ben: number
let leitung: SessionUser
let firstAid: number

const requirement = (changes: Partial<ClosureRequirementInput> = {}): ClosureRequirementInput => ({
  title: 'Erste-Hilfe-Kurs', requirementTypeId: firstAid, start: 540, end: 960, breakStart: null, breakEnd: null,
  visibility: 'all', groupIds: [], employeeIds: [], trainingFullCredit: false, ...changes,
})
const teamtag = (changes: Record<string, unknown> = {}) => ({
  startDate: '2026-12-07', endDate: '2026-12-07', label: 'Teamtag', mode: 'closure_day' as const, requirement: requirement(), ...changes,
})
const events = () => db.select().from(calendarEvents).all()
/** The Fortbildung entries: [employee, date, start, end, event]. */
const trainings = () => db.select({ employeeId: entries.employeeId, date: entries.date, start: entries.start, end: entries.end, eventId: entries.calendarEventId })
  .from(entries).where(eq(entries.absenceCodeId, codeId(db, 'training'))).orderBy(asc(entries.employeeId), asc(entries.date)).all()
  .map(row => [row.employeeId, row.date, row.start, row.end, row.eventId])
const codesOf = (employeeId: number, date: string) => loadEntries(db, { employeeId, from: date, to: date }).map(entry => entry.codeKey)
/** The acting person without „Mitarbeiter pflegen“ (no Pflichttermine). */
const withoutRecord = () => ({ ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'employees.edit')) })

beforeEach(() => {
  db = createTestDb()
  anna = addEmployee(db, 'Anna')
  ben = addEmployee(db, 'Ben')
  leitung = addUser(db, 'leitung', 'admin')
  firstAid = requirementTypeId(db, 'first_aid')
})

describe('Schließtag as Pflichttermin: creating', () => {
  it('creates one linked Pflichttermin over the closure\'s days with the Fortbildung in the plan beside the Schließtag', () => {
    const closure = createClosure(db, leitung, 1, teamtag(), NOW)
    expect(events()).toMatchObject([{
      closureId: closure.id, date: '2026-12-07', endDate: null, start: 540, end: 960, title: 'Erste-Hilfe-Kurs',
      requirementTypeId: firstAid, planTraining: true, trainingFullCredit: false, visibility: 'all',
    }])
    const eventId = events()[0]!.id
    expect(trainings()).toEqual([[anna, '2026-12-07', 540, 960, eventId], [ben, '2026-12-07', 540, 960, eventId]])
    expect(codesOf(anna, '2026-12-07')).toEqual(['closure_day', 'training'])
    expect(listClosures(db, 1)[0]!.requirement).toMatchObject({
      eventId, title: 'Erste-Hilfe-Kurs', requirementTypeId: firstAid, typeName: expect.any(String), start: 540, end: 960,
      visibility: 'all', trainingFullCredit: false, confirmedAt: null,
    })
    expect(listCalendarEvents(db, 1, 2026)[0]!.closure).toEqual({ id: closure.id, label: 'Teamtag' })
  })

  it('a multi-day closure: the same time on each of its days, not on the weekend inside it', () => {
    createClosure(db, leitung, 1, teamtag({ startDate: '2026-12-04', endDate: '2026-12-07' }), NOW)
    expect(events()[0]).toMatchObject({ date: '2026-12-04', endDate: '2026-12-07' })
    expect(trainings().filter(row => row[0] === anna).map(row => row[1])).toEqual(['2026-12-04', '2026-12-07'])
  })

  it('never for an „Urlaub“ closure; invalid Pflichttermin data rolls the closure back too', () => {
    expect(errorCode(() => createClosure(db, leitung, 1, teamtag({ mode: 'vacation' }), NOW))).toBe('closure_requirement_mode')
    expect(errorCode(() => createClosure(db, leitung, 1, teamtag({ requirement: requirement({ breakStart: 720, breakEnd: 730 }) }), NOW)))
      .toBe('event_training_break_short')
    expect(errorCode(() => createClosure(db, leitung, 1, teamtag({ requirement: requirement({ end: 500 }) }), NOW))).toBe('span_end_before_start')
    expect(db.select().from(closures).all()).toEqual([])
    expect(loadEntries(db, {})).toEqual([])
    expect(events()).toEqual([])
  })

  it('needs the Pflichttermin right (Mitarbeiter pflegen) and the plan right besides the closures right', () => {
    expect(errorCode(() => createClosure(db, withoutRecord(), 1, teamtag(), NOW))).toBe('closure_requirement_forbidden')
    const noPlan = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'plan.edit')) }
    expect(errorCode(() => createClosure(db, noPlan, 1, teamtag(), NOW))).toBe('closure_requirement_forbidden')
    // Without the checkbox the closure works as before.
    expect(createClosure(db, withoutRecord(), 1, teamtag({ requirement: undefined }), NOW).id).toBeGreaterThan(0)
  })
})

describe('Schließtag as Pflichttermin: changing and removing', () => {
  it('new dates move the Termin and its Fortbildung; a new time or title changes it', () => {
    const closure = createClosure(db, leitung, 1, teamtag(), NOW)
    updateClosure(db, leitung, 1, closure.id, teamtag({ startDate: '2026-12-08', endDate: '2026-12-08', requirement: undefined }), NOW)
    expect(events()).toMatchObject([{ date: '2026-12-08', endDate: null, title: 'Erste-Hilfe-Kurs' }])
    expect(trainings().map(row => row.slice(0, 2))).toEqual([[anna, '2026-12-08'], [ben, '2026-12-08']])
    expect(codesOf(anna, '2026-12-07')).toEqual([])
    updateClosure(db, leitung, 1, closure.id, teamtag({
      startDate: '2026-12-08', endDate: '2026-12-08', requirement: requirement({ title: 'Kurs', start: 600, visibility: 'employees', employeeIds: [anna] }),
    }), NOW)
    expect(events()).toMatchObject([{ title: 'Kurs', start: 600, visibility: 'employees' }])
    expect(trainings().map(row => row.slice(0, 3))).toEqual([[anna, '2026-12-08', 600]])
  })

  it('ticking it on an existing closure adds the Termin; the label alone changes nothing', () => {
    const closure = createClosure(db, leitung, 1, teamtag({ requirement: undefined }), NOW)
    expect(events()).toEqual([])
    updateClosure(db, leitung, 1, closure.id, teamtag(), NOW)
    expect(events()).toHaveLength(1)
    updateClosure(db, leitung, 1, closure.id, teamtag({ label: 'Teamtag 2026', requirement: undefined }), NOW)
    expect(events()).toMatchObject([{ title: 'Erste-Hilfe-Kurs', closureId: closure.id }])
  })

  it('unticking, turning into „Urlaub“ or deleting removes the Termin; confirmed participations stay with the people', () => {
    const closure = createClosure(db, leitung, 1, teamtag(), NOW)
    const eventId = events()[0]!.id
    confirmEventAttendance(db, 1, eventId, [anna, ben], '2026-12-10', AFTER, { actor: leitung, mayPlan: true })
    expect(db.select().from(employeeRequirements).all()).toHaveLength(2)
    updateClosure(db, leitung, 1, closure.id, teamtag({ requirement: null }), AFTER)
    expect(events()).toEqual([])
    expect(db.select({ eventId: employeeRequirements.calendarEventId }).from(employeeRequirements).all()).toEqual([{ eventId: null }, { eventId: null }])
    // Past days stay as the record (as deleting any Pflichttermin leaves them).
    expect(trainings()).toHaveLength(2)

    const second = createClosure(db, leitung, 1, teamtag({ startDate: '2026-12-14', endDate: '2026-12-14' }), AFTER)
    updateClosure(db, leitung, 1, second.id, teamtag({ startDate: '2026-12-14', endDate: '2026-12-14', mode: 'vacation', requirement: undefined }), AFTER)
    expect(events()).toEqual([])
    expect(codesOf(anna, '2026-12-14')).toEqual(['vacation'])
    expect(errorCode(() => updateClosure(db, leitung, 1, second.id, teamtag({ startDate: '2026-12-14', endDate: '2026-12-14', mode: 'vacation' }), AFTER)))
      .toBe('closure_requirement_mode')

    const third = createClosure(db, leitung, 1, teamtag({ startDate: '2026-12-15', endDate: '2026-12-15' }), AFTER)
    deleteClosure(db, leitung, 1, third.id, AFTER)
    expect(events()).toEqual([])
    expect(codesOf(anna, '2026-12-15')).toEqual([])
  })

  it('without the Pflichttermin right: the label may change, new dates, the mode and deleting are refused', () => {
    const closure = createClosure(db, leitung, 1, teamtag(), NOW)
    const actor = withoutRecord()
    updateClosure(db, actor, 1, closure.id, teamtag({ label: 'Neu', requirement: undefined }), NOW)
    expect(errorCode(() => updateClosure(db, actor, 1, closure.id, teamtag({ endDate: '2026-12-08', requirement: undefined }), NOW)))
      .toBe('closure_requirement_forbidden')
    expect(errorCode(() => updateClosure(db, actor, 1, closure.id, teamtag({ requirement: requirement({ title: 'x' }) }), NOW)))
      .toBe('closure_requirement_forbidden')
    expect(errorCode(() => deleteClosure(db, actor, 1, closure.id, NOW))).toBe('closure_requirement_forbidden')
    expect(events()).toHaveLength(1)
  })
})

describe('Schließtag as Pflichttermin: the Termin itself', () => {
  it('is changed and deleted only at the closure; „Teilnahme bestätigen“ works as usual', () => {
    createClosure(db, leitung, 1, teamtag(), NOW)
    const event = events()[0]!
    const opts = { mayRecord: true, mayPlan: true, actor: leitung, now: NOW }
    const input = {
      date: event.date, endDate: null, start: 540, end: 960, title: 'Anders', visibility: 'all' as const, groupIds: [], employeeIds: [],
    }
    expect(errorCode(() => updateCalendarEvent(db, 1, event.id, input, opts))).toBe('event_closure_linked')
    expect(errorCode(() => deleteCalendarEvent(db, 1, event.id, opts))).toBe('event_closure_linked')
    expect(confirmEventAttendance(db, 1, event.id, [anna], '2026-12-10', AFTER, { actor: leitung, mayPlan: true })).toMatchObject({ removed: 1 })
  })
})
