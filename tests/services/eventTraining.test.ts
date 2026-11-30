import { asc, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, changeLog, employeeRequirements, entries, longAbsences } from '../../server/db/schema'
import {
  createCalendarEvent, deleteCalendarEvent, listCalendarEvents, updateCalendarEvent, type CalendarEventInput, type CalendarEventOptions,
} from '../../server/services/calendar'
import { applyToCells, updateEntryTimes } from '../../server/services/entries'
import { confirmEventAttendance } from '../../server/services/eventRequirements'
import { trainingConflictWarnings } from '../../server/services/eventTraining'
import { getMonthPlan } from '../../server/services/plan'
import { loadEmployees, loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { computeDay } from '../../shared/domain/balance'
import { cellKey } from '../../shared/domain/cells'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addGroup, addUser, codeId, createTestDb, errorCode, requirementTypeId } from '../helpers/fixtures'

const DAY = '2026-12-01' // Tuesday
const NOW = new Date('2026-11-20T09:00:00.000Z')

let db: Db
let baeren: number
let anna: number // Bären, 20 hours a week (4 hours a day)
let ben: number
let carla: number
let lea: number // the Leitung's own employee
let firstAid: number
let leitung: SessionUser
let opts: CalendarEventOptions

/** A Pflichttermin „Erste Hilfe“ for everyone on DAY 9:00–17:00, into the plan with the whole time credited. */
const input = (changes: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  date: DAY, endDate: null, start: 540, end: 1020, title: 'Erste Hilfe', visibility: 'all', groupIds: [], employeeIds: [],
  requirementTypeId: firstAid, planTraining: true, trainingFullCredit: true, ...changes,
})

/** The Fortbildung entries of the plan: who, which day, times, mark and link. */
const trainings = () => db.select({
  employeeId: entries.employeeId, date: entries.date, start: entries.start, end: entries.end, fullCredit: entries.fullCredit,
  eventId: entries.calendarEventId, note: entries.note,
}).from(entries).where(eq(entries.absenceCodeId, codeId(db, 'training'))).orderBy(asc(entries.employeeId), asc(entries.date)).all()
const cellsOf = () => trainings().map(row => [row.employeeId, row.date])

/** Hand entries: a special shift / a code into one cell. */
const special = (employeeId: number, date: string, start: number, end: number) =>
  applyToCells(db, leitung, 1, [{ employeeId, date }], 'replace', { kind: 'special', start, end })
const codeEntry = (employeeId: number, date: string, key: string, times: { start?: number; end?: number } = {}) =>
  applyToCells(db, leitung, 1, [{ employeeId, date }], 'replace', { kind: 'code', codeId: codeId(db, key), ...times })

beforeEach(() => {
  db = createTestDb()
  baeren = addGroup(db, 1, 'Bären')
  anna = addEmployee(db, 'Anna', { groupId: baeren, weeklyHours: 20 })
  ben = addEmployee(db, 'Ben')
  carla = addEmployee(db, 'Carla')
  lea = addEmployee(db, 'Lea', { groupId: baeren })
  firstAid = requirementTypeId(db, 'first_aid')
  leitung = addUser(db, 'leitung', 'admin', lea)
  opts = { mayRecord: true, mayPlan: true, actor: leitung, now: NOW }
})

describe('Pflichttermin as Fortbildung: entries for the participants', () => {
  it('puts „Fortbildung“ with the time into every participant\'s day, linked to the appointment, as a plan change of the actor', () => {
    const event = createCalendarEvent(db, 1, input(), opts)
    expect(event.training).toEqual({ fullCredit: true })
    expect(event.planEntries).toEqual({ added: 4, changed: 0, removed: 0, skipped: [] })
    expect(trainings()).toEqual([anna, ben, carla, lea].map(employeeId => ({
      // No note: the title stays with the appointment, whose audience may be narrower than the plan's.
      employeeId, date: DAY, start: 540, end: 1020, fullCredit: true, eventId: event.id, note: null,
    })))
    const row = db.select().from(entries).where(eq(entries.employeeId, anna)).get()!
    expect(row.updatedBy).toBe(leitung.id)
    expect(listCalendarEvents(db, 1, 2026)[0]!.training).toEqual({ fullCredit: true })
  })

  it('leaves out absent people and lists them; an entry in its time keeps the day (conflict, plan hint), others stay beside it', () => {
    codeEntry(ben, DAY, 'vacation')
    special(carla, DAY, 480, 720) // 8:00–12:00 overlaps
    special(lea, DAY, 420, 540) // 7:00–9:00 touches only
    const event = createCalendarEvent(db, 1, input(), opts)
    expect(event.planEntries!.added).toBe(2)
    expect(event.planEntries!.skipped).toEqual([
      { employeeId: ben, name: 'Ben', reason: 'leave', dates: [DAY] },
      { employeeId: carla, name: 'Carla', reason: 'conflict', dates: [DAY] },
    ])
    expect(cellsOf()).toEqual([[anna, DAY], [lea, DAY]])
    // The hand entries are untouched.
    expect(loadEntries(db, { employeeId: carla, from: DAY, to: DAY }).map(entry => [entry.kind, entry.start, entry.end])).toEqual([['special', 480, 720]])
    expect(loadEntries(db, { employeeId: lea, from: DAY, to: DAY }).map(entry => entry.kind)).toEqual(['special', 'code'])
    expect(trainingConflictWarnings(db, 1, '2026-12-01', '2026-12-31')).toEqual([
      { type: 'training_conflict', date: DAY, employeeId: carla, title: 'Erste Hilfe' },
    ])
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, '2026-11-20')
    expect(plan.admin!.warnings.filter(warning => warning.type === 'training_conflict').map(warning => warning.employeeId)).toEqual([carla])
    // Moving the duty away and saving again: the Fortbildung goes in, the hint is gone.
    special(carla, DAY, 1020, 1140)
    expect(updateCalendarEvent(db, 1, event.id, input(), opts)).toMatchObject({ added: 1, changed: 0, removed: 0 })
    expect(trainingConflictWarnings(db, 1, '2026-12-01', '2026-12-31')).toEqual([])
  })

  it('gives nobody one on a holiday, a closure, in a long absence, before starting or after leaving, or with a Fortbildung entered by hand', () => {
    db.insert(longAbsences).values({
      employeeId: ben, start: '2026-11-01', end: null, reason: 'sick', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    }).run()
    const dora = addEmployee(db, 'Dora', { validFrom: '2026-12-15' })
    codeEntry(carla, DAY, 'training', { start: 600, end: 660 })
    const event = createCalendarEvent(db, 1, input({ endDate: '2026-12-25', visibility: 'employees', employeeIds: [ben, carla, dora] }), opts)
    const skipped = Object.fromEntries(event.planEntries!.skipped.map(item => [`${item.name}:${item.reason}`, item.dates.length]))
    // 19 weekdays from 1. to 25.12.; the 24th (paid free in Baden-Württemberg's default eve rule) and the 25th are holidays.
    expect(skipped).toEqual({
      'Ben:absent': 17, 'Ben:holiday': 2, 'Carla:holiday': 2, 'Carla:training': 1, 'Dora:holiday': 2,
      'Dora:not_employed': 10, // the weekdays 1.–14.12., before her first day
    })
    // Carla on the other 16 weekdays, Dora on the 7 from the 15th.
    expect(trainings().filter(row => row.eventId === event.id).length).toBe(16 + 7)
    // The hand Fortbildung stays as it was.
    expect(trainings().find(row => row.employeeId === carla && row.date === DAY)).toMatchObject({ start: 600, end: 660, eventId: null })
  })

  it('goes on every weekday of a longer appointment, not on its weekend', () => {
    createCalendarEvent(db, 1, input({ date: '2026-12-04', endDate: '2026-12-07', visibility: 'employees', employeeIds: [anna] }), opts)
    expect(cellsOf()).toEqual([[anna, '2026-12-04'], [anna, '2026-12-07']])
  })
})

describe('changing and deleting the appointment', () => {
  it('follows time, day and participants; hand entries are never touched; a generated entry changed by hand becomes one', () => {
    codeEntry(carla, '2026-12-02', 'training') // Fortbildung by hand on the day the appointment moves to
    const event = createCalendarEvent(db, 1, input(), opts)
    expect(updateCalendarEvent(db, 1, event.id, input({ start: 480, end: 900 }), opts)).toMatchObject({ added: 0, changed: 4, removed: 0 })
    expect(trainings().filter(row => row.eventId === event.id).every(row => row.start === 480 && row.end === 900)).toBe(true)
    // Moved to the next day: off the old one, onto the new one; Carla keeps her own Fortbildung there.
    const moved = updateCalendarEvent(db, 1, event.id, input({ date: '2026-12-02', start: 480, end: 900 }), opts)!
    expect(moved).toMatchObject({ added: 3, changed: 0, removed: 4 })
    expect(moved.skipped).toEqual([{ employeeId: carla, name: 'Carla', reason: 'training', dates: ['2026-12-02'] }])
    expect(cellsOf()).toEqual([[anna, '2026-12-02'], [ben, '2026-12-02'], [carla, '2026-12-02'], [lea, '2026-12-02']])
    // Only the Bären now: Ben's goes.
    expect(updateCalendarEvent(db, 1, event.id, input({ date: '2026-12-02', start: 480, end: 900, visibility: 'groups', groupIds: [baeren] }), opts))
      .toMatchObject({ added: 0, changed: 0, removed: 1 })
    // Anna's entry changed by hand: entered by hand from now on.
    const annas = db.select().from(entries).where(eq(entries.employeeId, anna)).get()!
    updateEntryTimes(db, leitung, 1, annas.id, { start: 480, end: 960, breakStart: null, breakEnd: null })
    expect(db.select().from(entries).where(eq(entries.id, annas.id)).get()!.calendarEventId).toBeNull()
    // „Ganze Dauer“ off: the remaining entry changes; „im Dienstplan eintragen“ off: it goes, the hand ones stay.
    const group = { date: '2026-12-02', start: 480, end: 900, visibility: 'groups' as const, groupIds: [baeren] }
    updateCalendarEvent(db, 1, event.id, input({ ...group, trainingFullCredit: false }), opts)
    expect(trainings().filter(row => row.eventId === event.id).map(row => [row.employeeId, row.fullCredit])).toEqual([[lea, false]])
    expect(updateCalendarEvent(db, 1, event.id, input({ ...group, planTraining: false }), opts)).toMatchObject({ removed: 1 })
    expect(cellsOf()).toEqual([[anna, '2026-12-02'], [carla, '2026-12-02']])
    expect(listCalendarEvents(db, 1, 2026)[0]!.training).toBeUndefined()
  })

  it('a change leaving the fields out keeps the marks; taking „Pflichttermin“ off takes the Fortbildung out', () => {
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts)
    const { planTraining: _p, trainingFullCredit: _f, ...rest } = input({ visibility: 'employees', employeeIds: [anna], title: 'Erste Hilfe Kurs' })
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, start: 600 }, opts)).toMatchObject({ changed: 1 })
    expect(trainings()).toMatchObject([{ employeeId: anna, fullCredit: true, start: 600 }])
    // Only the title changed: nothing to do in the plan.
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, start: 600, title: 'Kurs' }, opts)).toEqual({ added: 0, changed: 0, removed: 0, skipped: [] })
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, requirementTypeId: null }, opts)).toMatchObject({ removed: 1 })
    expect(db.select().from(calendarEvents).get()).toMatchObject({ planTraining: false, trainingFullCredit: false })
  })

  it('deleting removes only the entries made from it', () => {
    codeEntry(ben, '2026-12-02', 'training', { start: 540, end: 1020 })
    const event = createCalendarEvent(db, 1, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben] }), opts)
    expect(cellsOf()).toEqual([[anna, DAY], [anna, '2026-12-02'], [ben, DAY], [ben, '2026-12-02']])
    expect(deleteCalendarEvent(db, 1, event.id, opts)).toMatchObject({ removed: 3 })
    expect(cellsOf()).toEqual([[ben, '2026-12-02']])
    expect(db.select().from(calendarEvents).all()).toEqual([])
  })
})

describe('rights and validation', () => {
  it('needs the plan right on top of the Pflichttermin rights, server-side', () => {
    const noPlan = { ...opts, mayPlan: false }
    expect(errorCode(() => createCalendarEvent(db, 1, input(), noPlan))).toBe('forbidden')
    expect(errorCode(() => createCalendarEvent(db, 1, input(), { ...opts, mayRecord: false }))).toBe('forbidden')
    const event = createCalendarEvent(db, 1, input(), opts)
    expect(errorCode(() => updateCalendarEvent(db, 1, event.id, input({ title: 'Neu' }), noPlan))).toBe('forbidden')
    expect(errorCode(() => updateCalendarEvent(db, 1, event.id, input({ planTraining: false }), noPlan))).toBe('forbidden')
    expect(errorCode(() => deleteCalendarEvent(db, 1, event.id, noPlan))).toBe('forbidden')
    expect(trainings()).toHaveLength(4)
    // An ordinary Pflichttermin stays possible without it.
    expect(createCalendarEvent(db, 1, input({ planTraining: false, trainingFullCredit: false }), noPlan).planEntries).toBeUndefined()
  })

  it('only on a Pflichttermin with a time from–to', () => {
    expect(errorCode(() => createCalendarEvent(db, 1, input({ requirementTypeId: null }), opts))).toBe('event_training_requirement')
    expect(errorCode(() => createCalendarEvent(db, 1, input({ start: null, end: null }), opts))).toBe('event_training_times')
    expect(errorCode(() => createCalendarEvent(db, 1, input({ start: 540, end: null }), opts))).toBe('event_training_times')
    expect(errorCode(() => createCalendarEvent(db, 1, input({ endDate: '2026-12-02', start: 1020, end: 540 }), opts))).toBe('event_training_times')
    expect(trainings()).toEqual([])
  })
})

describe('released month', () => {
  it('records the entries as changes of the acting person, pending until the next release', () => {
    releaseMonth(db, leitung, 1, 2026, 12, NOW)
    createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts)
    expect(db.select({ employeeId: changeLog.employeeId, after: changeLog.after, by: changeLog.changedBy }).from(changeLog).all())
      .toEqual([{ employeeId: anna, after: 'Fortbildung 9:00–17:00 (volle Dauer)', by: leitung.id }])
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, '2026-11-20')
    expect(Object.keys(plan.admin!.pendingChanges)).toContain(cellKey(anna, DAY))
  })
})

describe('Teilnahme bestätigen', () => {
  const PAST = '2026-11-10'
  const LATER = '2026-11-20'
  it('removes the Fortbildung of those who did not take part (only those made from it), in the same transaction', () => {
    codeEntry(carla, PAST, 'training', { start: 600, end: 660 })
    const event = createCalendarEvent(db, 1, input({ date: PAST }), opts)
    expect(cellsOf().length).toBe(4)
    // Without the plan right nothing changes at all.
    expect(errorCode(() => confirmEventAttendance(db, 1, event.id, [anna], LATER, NOW, { actor: leitung, mayPlan: false }))).toBe('forbidden')
    expect(db.select().from(employeeRequirements).all()).toEqual([])
    expect(cellsOf().length).toBe(4)
    const result = confirmEventAttendance(db, 1, event.id, [anna, lea], LATER, NOW, { actor: leitung, mayPlan: true })
    expect(result).toMatchObject({ removed: 1 })
    expect(cellsOf()).toEqual([[anna, PAST], [carla, PAST], [lea, PAST]])
    expect(trainings().find(row => row.employeeId === carla)!.eventId).toBeNull()
    // Ticked again: Ben gets it back; later changes keep to those who took part.
    confirmEventAttendance(db, 1, event.id, [anna, ben, lea], LATER, NOW, { actor: leitung, mayPlan: true })
    expect(cellsOf()).toEqual([[anna, PAST], [ben, PAST], [carla, PAST], [lea, PAST]])
    updateCalendarEvent(db, 1, event.id, input({ date: PAST, start: 480 }), { ...opts, today: LATER })
    expect(trainings().filter(row => row.eventId === event.id).map(row => [row.employeeId, row.start])).toEqual([[anna, 480], [ben, 480], [lea, 480]])
  })
})

describe('crediting in the hours account', () => {
  it('part-time 4-hour day + 8-hour course: +4 hours with „Ganze Dauer“, the daily target without', () => {
    const info = loadEmployees(db, 1).find(employee => employee.id === anna)!.info
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts)
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY }))).toMatchObject({ target: 240, credit: 480, delta: 240 })
    updateCalendarEvent(db, 1, event.id, input({ visibility: 'employees', employeeIds: [anna], trainingFullCredit: false }), opts)
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY }))).toMatchObject({ target: 240, credit: 240, delta: 0 })
  })

  it('works for a Fortbildung entered by hand with „volle Dauer anrechnen“ (only on a Fortbildung with times)', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: DAY }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), start: 540, end: 1020, fullCredit: true })
    const info = loadEmployees(db, 1).find(employee => employee.id === anna)!.info
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY })).delta).toBe(240)
    expect(errorCode(() => applyToCells(db, leitung, 1, [{ employeeId: ben, date: DAY }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), fullCredit: true })))
      .toBe('full_credit_not_allowed')
    expect(errorCode(() => applyToCells(db, leitung, 1, [{ employeeId: ben, date: DAY }], 'replace', { kind: 'special', start: 540, end: 600, fullCredit: true })))
      .toBe('full_credit_not_allowed')
    const entry = loadEntries(db, { employeeId: anna, from: DAY, to: DAY })[0]!
    updateEntryTimes(db, leitung, 1, entry.id, { start: 540, end: 1020, breakStart: null, breakEnd: null, fullCredit: false })
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY })).delta).toBe(0)
  })
})
