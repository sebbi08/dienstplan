import { asc, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  calendarEvents, changeLog, closures, employeeRequirements, employees, entries, eventTrainingDays, longAbsences, requirementTypes,
} from '../../server/db/schema'
import {
  createCalendarEvent, deleteCalendarEvent, listCalendarEvents, updateCalendarEvent, type CalendarEventInput, type CalendarEventOptions,
} from '../../server/services/calendar'
import { createClosure, deleteClosure, updateClosure } from '../../server/services/closures'
import { applyToCells, updateEntryTimes } from '../../server/services/entries'
import { confirmEventAttendance, getEventAttendance } from '../../server/services/eventRequirements'
import { removedTrainingDays, trainingConflictWarnings } from '../../server/services/eventTraining'
import { getMonthPlan } from '../../server/services/plan'
import { loadEmployees, loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { deleteRequirementType } from '../../server/services/requirements'
import { computeDay } from '../../shared/domain/balance'
import { cellFillColor, cellKey, shownCellEntries } from '../../shared/domain/cells'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addGroup, addUser, codeId, createTestDb, errorCode, requirementTypeId } from '../helpers/fixtures'

const DAY = '2026-12-01' // Tuesday
const TODAY = '2026-11-20'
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

/** Hand entries: a special shift / a code into one cell, or the cell emptied. */
const special = (employeeId: number, date: string, start: number, end: number) =>
  applyToCells(db, leitung, 1, [{ employeeId, date }], 'replace', { kind: 'special', start, end })
const codeEntry = (employeeId: number, date: string, key: string, times: { start?: number; end?: number } = {}) =>
  applyToCells(db, leitung, 1, [{ employeeId, date }], 'replace', { kind: 'code', codeId: codeId(db, key), ...times })
const clearCell = (employeeId: number, date: string) => applyToCells(db, leitung, 1, [{ employeeId, date }], 'clear', null)

/** The result of a save with nothing in it. */
const NOTHING = { added: 0, changed: 0, removed: 0, skipped: [], daysOff: [] }

beforeEach(() => {
  db = createTestDb()
  baeren = addGroup(db, 1, 'Bären')
  anna = addEmployee(db, 'Anna', { groupId: baeren, weeklyHours: 20 })
  ben = addEmployee(db, 'Ben')
  carla = addEmployee(db, 'Carla')
  lea = addEmployee(db, 'Lea', { groupId: baeren })
  firstAid = requirementTypeId(db, 'first_aid')
  leitung = addUser(db, 'leitung', 'admin', lea)
  opts = { mayRecord: true, mayPlan: true, actor: leitung, now: NOW, today: TODAY }
})

describe('Pflichttermin as Fortbildung: entries for the participants', () => {
  it('puts „Fortbildung“ with the time into every participant\'s day, linked to the appointment, as a plan change of the actor', () => {
    const event = createCalendarEvent(db, 1, input(), opts)
    expect(event.training).toEqual({ fullCredit: true, breakStart: null, breakEnd: null })
    expect(event.planEntries).toEqual({ ...NOTHING, added: 4 })
    expect(trainings()).toEqual([anna, ben, carla, lea].map(employeeId => ({
      // No note: the title stays with the appointment, whose audience may be narrower than the plan's.
      employeeId, date: DAY, start: 540, end: 1020, fullCredit: true, eventId: event.id, note: null,
    })))
    const row = db.select().from(entries).where(eq(entries.employeeId, anna)).get()!
    expect(row.updatedBy).toBe(leitung.id)
    expect(listCalendarEvents(db, 1, 2026)[0]!.training).toEqual({ fullCredit: true, breakStart: null, breakEnd: null })
    // The days given are noted (what tells a day removed by hand later).
    expect(db.select().from(eventTrainingDays).all()).toHaveLength(4)
  })

  it('leaves out absent people and lists them; an entry in its time keeps the day (conflict, plan hint without the title)', () => {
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
    // The hint names the time, never the appointment's title (plan editors may be outside its audience).
    expect(trainingConflictWarnings(db, 1, '2026-12-01', '2026-12-31', TODAY)).toEqual([
      { type: 'training_conflict', date: DAY, employeeId: carla, start: 540, end: 1020 },
    ])
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, TODAY)
    expect(JSON.stringify(plan.admin!.warnings)).not.toContain('Erste Hilfe')
    // Days before today give no hint any more (saving no longer changes them).
    expect(trainingConflictWarnings(db, 1, '2026-12-01', '2026-12-31', '2026-12-02')).toEqual([])
    // Moving the duty away and saving again: the Fortbildung goes in, the hint is gone.
    special(carla, DAY, 1020, 1140)
    expect(updateCalendarEvent(db, 1, event.id, input(), opts)).toMatchObject({ added: 1, changed: 0, removed: 0 })
    expect(trainingConflictWarnings(db, 1, '2026-12-01', '2026-12-31', TODAY)).toEqual([])
  })

  it('lists every day left out with its reason – weekends included; Krank etc. only for a viewer of sicknesses', () => {
    db.insert(longAbsences).values({
      employeeId: ben, start: '2026-11-01', end: null, reason: 'sick', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    }).run()
    const dora = addEmployee(db, 'Dora', { validFrom: '2026-12-15' })
    codeEntry(carla, DAY, 'training', { start: 600, end: 660 })
    const event = createCalendarEvent(db, 1, input({ endDate: '2026-12-25', visibility: 'employees', employeeIds: [ben, carla, dora] }), opts)
    const skipped = Object.fromEntries(event.planEntries!.skipped.map(item => [`${item.name}:${item.reason}`, item.dates.length]))
    // All 25 days from 1. to 25.12.; the 24th (paid free in Baden-Württemberg's default eve rule) and the 25th are holidays.
    expect(skipped).toEqual({
      'Ben:sick': 23, 'Ben:holiday': 2, 'Carla:holiday': 2, 'Carla:training': 1, 'Dora:holiday': 2,
      'Dora:not_employed': 14, // 1.–14.12., before her first day
    })
    // Carla on the other 22 days (Saturdays and Sundays too), Dora on the 9 from the 15th.
    expect(trainings().filter(row => row.eventId === event.id).length).toBe(22 + 9)
    expect(trainings().some(row => row.employeeId === carla && row.date === '2026-12-05')).toBe(true)
    // The hand Fortbildung stays as it was.
    expect(trainings().find(row => row.employeeId === carla && row.date === DAY)).toMatchObject({ start: 600, end: 660, eventId: null })
    // A plan editor without the sickness right reads „abwesend“.
    const noSickness = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'employees.sickness')) }
    const masked = createCalendarEvent(db, 1, input({ date: '2026-12-28', visibility: 'employees', employeeIds: [ben] }), { ...opts, actor: noSickness })
    expect(masked.planEntries!.skipped).toEqual([{ employeeId: ben, name: 'Ben', reason: 'absent', dates: ['2026-12-28'] }])
  })

  it('goes on every day of a longer appointment, also on its weekend', () => {
    createCalendarEvent(db, 1, input({ date: '2026-12-04', endDate: '2026-12-07', visibility: 'employees', employeeIds: [anna] }), opts)
    expect(cellsOf()).toEqual([[anna, '2026-12-04'], [anna, '2026-12-05'], [anna, '2026-12-06'], [anna, '2026-12-07']])
  })

  it('without „Ganze Dauer“ names the days off it went on (they credit nothing)', () => {
    const event = createCalendarEvent(db, 1, input({
      date: '2026-12-04', endDate: '2026-12-05', visibility: 'employees', employeeIds: [anna], trainingFullCredit: false,
    }), opts)
    expect(event.planEntries!.daysOff).toEqual([{ employeeId: anna, name: 'Anna', dates: ['2026-12-05'] }])
    expect(createCalendarEvent(db, 1, input({ date: '2026-12-12', visibility: 'employees', employeeIds: [anna] }), opts).planEntries!.daysOff).toEqual([])
  })

  it('an „Urlaub“ closure is a reason only where the person has the closure booking (those working get it)', () => {
    const closure = db.insert(closures).values({ facilityId: 1, startDate: DAY, endDate: DAY, label: 'Weihnachten', mode: 'vacation' }).returning().get()
    db.insert(entries).values({
      employeeId: anna, date: DAY, kind: 'code', absenceCodeId: codeId(db, 'vacation'), closureId: closure.id, countsAsStaff: true,
      updatedAt: NOW.toISOString(),
    }).run()
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna, ben] }), opts)
    expect(event.planEntries!.skipped).toEqual([{ employeeId: anna, name: 'Anna', reason: 'leave', dates: [DAY] }])
    expect(cellsOf()).toEqual([[ben, DAY]])
  })

  it('copies the appointment\'s break to its entries; a break shorter than the law asks is refused', () => {
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna], trainingBreakStart: 720, trainingBreakEnd: 750 }), opts)
    expect(event.training).toEqual({ fullCredit: true, breakStart: 720, breakEnd: 750 })
    const row = db.select().from(entries).where(eq(entries.calendarEventId, event.id)).get()!
    expect([row.breakStart, row.breakEnd]).toEqual([720, 750])
    const info = loadEmployees(db, 1).find(employee => employee.id === anna)!.info
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY })).credit).toBe(450)
    // Left out on a change: kept; a later break moves the entries along.
    const { trainingBreakStart: _s, trainingBreakEnd: _e, ...rest } = input({ visibility: 'employees', employeeIds: [anna] })
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, title: 'Kurs' }, opts)).toEqual(NOTHING)
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, trainingBreakStart: 750, trainingBreakEnd: 780 }, opts)).toMatchObject({ changed: 1 })
    const pause = (start: number | null, end: number | null) => input({ trainingBreakStart: start, trainingBreakEnd: end })
    expect(errorCode(() => createCalendarEvent(db, 1, pause(720, 740), opts))).toBe('event_training_break_short')
    expect(errorCode(() => createCalendarEvent(db, 1, pause(720, null), opts))).toBe('event_training_break')
    expect(errorCode(() => createCalendarEvent(db, 1, pause(1000, 1040), opts))).toBe('event_training_break')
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
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, start: 600, title: 'Kurs' }, opts)).toEqual(NOTHING)
    expect(updateCalendarEvent(db, 1, event.id, { ...rest, requirementTypeId: null }, opts)).toMatchObject({ removed: 1 })
    expect(db.select().from(calendarEvents).get()).toMatchObject({ planTraining: false, trainingFullCredit: false })
  })

  it('deleting removes only the entries made from it, from today on', () => {
    codeEntry(ben, '2026-12-02', 'training', { start: 540, end: 1020 })
    const event = createCalendarEvent(db, 1, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben] }), opts)
    expect(cellsOf()).toEqual([[anna, DAY], [anna, '2026-12-02'], [ben, DAY], [ben, '2026-12-02']])
    // Deleted on the 2nd: the 1st has passed and stays (as entered by hand).
    expect(deleteCalendarEvent(db, 1, event.id, { ...opts, today: '2026-12-02' })).toMatchObject({ removed: 1 })
    expect(trainings().map(row => [row.employeeId, row.date, row.eventId])).toEqual([[anna, DAY, null], [ben, DAY, null], [ben, '2026-12-02', null]])
    expect(db.select().from(calendarEvents).all()).toEqual([])
    expect(db.select().from(eventTrainingDays).all()).toEqual([])
  })
})

describe('the past stays as it was (I-1)', () => {
  const COURSE = '2026-10-06' // Tuesday
  const LATER = '2026-11-20'
  let mause: number
  let bernd: number
  beforeEach(() => {
    mause = addGroup(db, 1, 'Mäuse')
    bernd = addEmployee(db, 'Bernd', { groupId: mause })
  })
  const bearsCourse = (changes: Partial<CalendarEventInput> = {}) => input({ date: COURSE, visibility: 'groups', groupIds: [baeren], ...changes })

  it('saving the appointment again after a group change changes nothing on its past day, in a released month', () => {
    const event = createCalendarEvent(db, 1, bearsCourse(), opts)
    expect(cellsOf()).toEqual([[anna, COURSE], [lea, COURSE]])
    releaseMonth(db, leitung, 1, 2026, 10, NOW)
    // Anna moves to the Mäuse, Bernd to the Bären; the Leitung only corrects the title (also the time).
    db.update(employees).set({ groupId: mause }).where(eq(employees.id, anna)).run()
    db.update(employees).set({ groupId: baeren }).where(eq(employees.id, bernd)).run()
    expect(updateCalendarEvent(db, 1, event.id, bearsCourse({ title: 'Erste-Hilfe-Kurs', start: 480 }), { ...opts, today: LATER })).toEqual(NOTHING)
    expect(trainings().map(row => [row.employeeId, row.date, row.start, row.eventId])).toEqual([[anna, COURSE, 540, event.id], [lea, COURSE, 540, event.id]])
    expect(db.select().from(changeLog).all()).toEqual([])
    // Taking „im Dienstplan eintragen“ off leaves the past day too.
    expect(updateCalendarEvent(db, 1, event.id, bearsCourse({ planTraining: false }), { ...opts, today: LATER })).toBeNull()
    expect(cellsOf()).toEqual([[anna, COURSE], [lea, COURSE]])
  })

  it('a late confirmation adds nobody and removes only those marked as not attended (said before, with the released month)', () => {
    const event = createCalendarEvent(db, 1, bearsCourse(), opts)
    releaseMonth(db, leitung, 1, 2026, 10, NOW)
    db.update(employees).set({ groupId: mause }).where(eq(employees.id, anna)).run()
    db.update(employees).set({ groupId: baeren }).where(eq(employees.id, bernd)).run()
    // Anna is listed because the plan has her Fortbildung, Bernd because the Bären are meant now.
    const roster = getEventAttendance(db, 1, event.id, LATER)
    expect(roster.people.map(person => [person.name, person.attended, person.trainingDates])).toEqual([
      ['Anna', true, [COURSE]], ['Lea', true, [COURSE]], ['Bernd', true, []],
    ])
    expect(roster.releasedTrainingMonths).toEqual(['2026-10'])
    // Everyone ticked: nothing changes in the plan; Bernd gets no Fortbildung.
    expect(confirmEventAttendance(db, 1, event.id, [anna, lea, bernd], LATER, NOW, { actor: leitung, mayPlan: true })).toEqual(NOTHING)
    expect(cellsOf()).toEqual([[anna, COURSE], [lea, COURSE]])
    // Anna marked as not attended: only her Fortbildung goes, logged in the released month.
    expect(confirmEventAttendance(db, 1, event.id, [lea, bernd], LATER, NOW, { actor: leitung, mayPlan: true })).toMatchObject({ added: 0, removed: 1 })
    expect(cellsOf()).toEqual([[lea, COURSE]])
    expect(db.select({ employeeId: changeLog.employeeId, before: changeLog.before, after: changeLog.after }).from(changeLog).all())
      .toEqual([{ employeeId: anna, before: 'Fortbildung 9:00–17:00 (volle Dauer)', after: '—' }])
  })

  it('ticking someone again later gives no Fortbildung back', () => {
    const event = createCalendarEvent(db, 1, bearsCourse(), opts)
    confirmEventAttendance(db, 1, event.id, [anna], LATER, NOW, { actor: leitung, mayPlan: true })
    expect(cellsOf()).toEqual([[anna, COURSE]])
    expect(confirmEventAttendance(db, 1, event.id, [anna, lea], LATER, NOW, { actor: leitung, mayPlan: true })).toEqual(NOTHING)
    expect(cellsOf()).toEqual([[anna, COURSE]])
  })

  it('removing from the plan at the confirmation needs the plan right (event_training_plan_right, nothing saved)', () => {
    const PAST = '2026-11-10'
    codeEntry(carla, PAST, 'training', { start: 600, end: 660 })
    const event = createCalendarEvent(db, 1, input({ date: PAST }), opts)
    expect(cellsOf().length).toBe(5) // Anna, Ben, Bernd, Lea from it, Carla's own
    expect(errorCode(() => confirmEventAttendance(db, 1, event.id, [anna, lea, bernd], LATER, NOW, { actor: leitung, mayPlan: false })))
      .toBe('event_training_plan_right')
    expect(db.select().from(employeeRequirements).all()).toEqual([])
    // Without the plan right, a confirmation that removes nothing goes through.
    expect(confirmEventAttendance(db, 1, event.id, [anna, ben, lea, bernd], LATER, NOW, { actor: leitung, mayPlan: false })).toEqual(NOTHING)
    // With it: Ben goes; Carla's own Fortbildung stays.
    expect(confirmEventAttendance(db, 1, event.id, [anna, lea, bernd], LATER, NOW, { actor: leitung, mayPlan: true })).toMatchObject({ removed: 1 })
    expect(cellsOf()).toEqual([[anna, PAST], [carla, PAST], [lea, PAST], [bernd, PAST]].sort((a, b) => Number(a[0]) - Number(b[0])))
    // Saving the appointment afterwards changes nothing on its past day.
    expect(updateCalendarEvent(db, 1, event.id, input({ date: PAST, start: 480 }), { ...opts, today: LATER })).toEqual(NOTHING)
    expect(trainings().filter(row => row.eventId === event.id).every(row => row.start === 540)).toBe(true)
  })
})

describe('a day removed by hand stays out (I-2)', () => {
  it('saving again leaves it out and lists it; „wieder eintragen“ brings it back', () => {
    const event = createCalendarEvent(db, 1, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben] }), opts)
    clearCell(anna, DAY)
    expect(cellsOf()).toEqual([[anna, '2026-12-02'], [ben, DAY], [ben, '2026-12-02']])
    const again = updateCalendarEvent(db, 1, event.id, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben], title: 'Kurs' }), opts)!
    expect(again).toEqual({ ...NOTHING, skipped: [{ employeeId: anna, name: 'Anna', reason: 'removed', dates: [DAY] }] })
    expect(cellsOf()).toEqual([[anna, '2026-12-02'], [ben, DAY], [ben, '2026-12-02']])
    // Also a change of the time leaves it out.
    expect(updateCalendarEvent(db, 1, event.id, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben], start: 480 }), opts))
      .toMatchObject({ added: 0, changed: 3 })
    // The appointment dialog lists it (from today on) …
    expect(removedTrainingDays(db, event.id, TODAY)).toEqual([{ employeeId: anna, name: 'Anna', date: DAY }])
    expect(listCalendarEvents(db, 1, 2026)[0]!.training!.removed ?? removedTrainingDays(db, event.id, TODAY)).toHaveLength(1)
    expect(removedTrainingDays(db, event.id, '2026-12-02')).toEqual([])
    // … and gives it back.
    const restored = updateCalendarEvent(db, 1, event.id, {
      ...input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben], start: 480 }), restoreTraining: [{ employeeId: anna, date: DAY }],
    }, opts)
    expect(restored).toMatchObject({ added: 1, skipped: [] })
    expect(removedTrainingDays(db, event.id, TODAY)).toEqual([])
    // A day whose Fortbildung was changed by hand is no „removed“ day: the hand Fortbildung counts.
    const bens = db.select().from(entries).where(eq(entries.employeeId, ben)).all().find(row => row.date === DAY)!
    updateEntryTimes(db, leitung, 1, bens.id, { start: 600, end: 900, breakStart: null, breakEnd: null })
    expect(removedTrainingDays(db, event.id, TODAY)).toEqual([])
    expect(updateCalendarEvent(db, 1, event.id, input({ endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna, ben], start: 480 }), opts)!.skipped)
      .toEqual([{ employeeId: ben, name: 'Ben', reason: 'training', dates: [DAY] }])
  })

  it('a day no longer meant is forgotten: coming back to the appointment, the person gets it again', () => {
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna, ben] }), opts)
    clearCell(anna, DAY)
    updateCalendarEvent(db, 1, event.id, input({ visibility: 'employees', employeeIds: [ben] }), opts)
    expect(updateCalendarEvent(db, 1, event.id, input({ visibility: 'employees', employeeIds: [anna, ben] }), opts)).toMatchObject({ added: 1 })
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

  it('deleting the kind of the Pflichttermin leaves its Fortbildungen in the plan, as entered by hand (M-6)', () => {
    const own = db.insert(requirementTypes).values({ facilityId: 1, name: 'Teamtag', intervalMonths: null }).returning().get()
    const event = createCalendarEvent(db, 1, input({ requirementTypeId: own.id, visibility: 'employees', employeeIds: [anna] }), opts)
    deleteRequirementType(db, 1, own.id)
    expect(trainings()).toMatchObject([{ employeeId: anna, eventId: null }])
    expect(db.select().from(calendarEvents).get()).toMatchObject({ requirementTypeId: null, planTraining: false })
    // Saving the appointment (now an ordinary one) leaves the entry be.
    expect(updateCalendarEvent(db, 1, event.id, { ...input({ visibility: 'employees', employeeIds: [anna] }), requirementTypeId: null, planTraining: false }, opts))
      .toBeNull()
    expect(trainings()).toHaveLength(1)
  })
})

/** The ServiceError a call throws (code and details), or null. */
function refusal(action: () => unknown): { code: string; details?: Record<string, unknown> } | null {
  try {
    action()
    return null
  }
  catch (error) {
    return { code: (error as { code: string }).code, details: (error as { details?: Record<string, unknown> }).details }
  }
}

describe('released month', () => {
  it('records the entries as changes of the acting person, pending until the next release', () => {
    releaseMonth(db, leitung, 1, 2026, 12, NOW)
    createCalendarEvent(db, 1, { ...input({ visibility: 'employees', employeeIds: [anna] }), confirmReleased: true }, opts)
    expect(db.select({ employeeId: changeLog.employeeId, after: changeLog.after, by: changeLog.changedBy }).from(changeLog).all())
      .toEqual([{ employeeId: anna, after: 'Fortbildung 9:00–17:00 (volle Dauer)', by: leitung.id }])
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, TODAY)
    expect(Object.keys(plan.admin!.pendingChanges)).toContain(cellKey(anna, DAY))
  })

  it('asks before creating writes into a released month (N-2): 409 with the months and entries, nothing saved', () => {
    const OCT = '2026-10-06' // Tuesday, before today
    releaseMonth(db, leitung, 1, 2026, 10, NOW)
    const course = input({ date: OCT, endDate: '2026-10-07', visibility: 'employees', employeeIds: [anna, ben] })
    expect(refusal(() => createCalendarEvent(db, 1, course, opts)))
      .toEqual({ code: 'event_training_released', details: { months: ['2026-10'], entries: 4 } })
    expect(db.select().from(calendarEvents).all()).toEqual([])
    expect(trainings()).toEqual([])
    expect(db.select().from(eventTrainingDays).all()).toEqual([])
    expect(db.select().from(changeLog).all()).toEqual([])
    // Confirmed: entered, and the month shows the 4 cells as changes.
    expect(createCalendarEvent(db, 1, { ...course, confirmReleased: true }, opts).planEntries).toMatchObject({ added: 4 })
    expect(db.select().from(changeLog).all()).toHaveLength(4)
    // A month not released asks nothing.
    expect(createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts).planEntries).toMatchObject({ added: 1 })
  })
})

describe('switching „im Dienstplan eintragen“ on for the first time is like creating it (N-1)', () => {
  const PAST = '2026-10-06' // Tuesday, last month
  const LATER = '2026-11-20'
  const plain = (changes: Partial<CalendarEventInput> = {}) => input({ date: PAST, endDate: '2026-10-07', planTraining: false, ...changes })

  it('a past Pflichttermin ticked afterwards gets its past days – absences left out, overlaps listed (reverses probe P2)', () => {
    const event = createCalendarEvent(db, 1, plain(), opts)
    expect(event.planEntries).toBeUndefined()
    expect(trainings()).toEqual([])
    codeEntry(ben, PAST, 'vacation')
    special(carla, '2026-10-07', 480, 720)
    const result = updateCalendarEvent(db, 1, event.id, plain({ planTraining: true }), { ...opts, today: LATER })!
    expect(result.added).toBe(6) // Anna, Lea both days, Ben the 7th, Carla the 6th
    expect(result.skipped).toEqual([
      { employeeId: ben, name: 'Ben', reason: 'leave', dates: [PAST] },
      { employeeId: carla, name: 'Carla', reason: 'conflict', dates: ['2026-10-07'] },
    ])
    expect(trainings().every(row => row.eventId === event.id && row.start === 540 && row.fullCredit)).toBe(true)
    // From now on it is no first time: saving again leaves the past days as they are, a day removed by hand stays out.
    clearCell(anna, PAST)
    expect(updateCalendarEvent(db, 1, event.id, plain({ planTraining: true, start: 480 }), { ...opts, today: LATER })).toEqual(NOTHING)
    expect(trainings()).toHaveLength(5)
    // Off and on again: the past days stay as they are (nothing added twice, Anna's day not back).
    expect(updateCalendarEvent(db, 1, event.id, plain(), { ...opts, today: LATER })).toBeNull()
    expect(updateCalendarEvent(db, 1, event.id, plain({ planTraining: true }), { ...opts, today: LATER })).toEqual(NOTHING)
    expect(trainings()).toHaveLength(5)
  })

  it('asks before it writes into a released month (N-2); an ordinary re-save in a released month asks nothing', () => {
    const event = createCalendarEvent(db, 1, plain({ visibility: 'employees', employeeIds: [anna] }), opts)
    releaseMonth(db, leitung, 1, 2026, 10, NOW)
    const on = plain({ visibility: 'employees', employeeIds: [anna], planTraining: true })
    expect(refusal(() => updateCalendarEvent(db, 1, event.id, on, { ...opts, today: LATER })))
      .toEqual({ code: 'event_training_released', details: { months: ['2026-10'], entries: 2 } })
    expect(trainings()).toEqual([])
    expect(db.select({ planTraining: calendarEvents.planTraining }).from(calendarEvents).get()).toEqual({ planTraining: false })
    expect(updateCalendarEvent(db, 1, event.id, { ...on, confirmReleased: true }, { ...opts, today: LATER })).toMatchObject({ added: 2 })
    expect(db.select().from(changeLog).all()).toHaveLength(2)
    // A December course already on: changing its time in released December is no first switch-on.
    const december = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts)
    releaseMonth(db, leitung, 1, 2026, 12, NOW)
    expect(updateCalendarEvent(db, 1, december.id, input({ visibility: 'employees', employeeIds: [anna], start: 480 }), opts)).toMatchObject({ changed: 1 })
  })
})

describe('the attendance roster after a Fortbildung was removed by hand (N-4)', () => {
  it('starts the person unticked, marked „im Dienstplan von Hand entfernt“', () => {
    const PAST = '2026-11-10'
    const event = createCalendarEvent(db, 1, input({ date: PAST, endDate: '2026-11-11', visibility: 'employees', employeeIds: [anna, ben, carla] }), opts)
    clearCell(anna, PAST)
    clearCell(anna, '2026-11-11')
    clearCell(ben, PAST) // one of two days: still has the other
    const people = getEventAttendance(db, 1, event.id, TODAY).people
    expect(people.map(person => [person.name, person.attended, person.trainingRemoved])).toEqual([
      ['Anna', false, true], ['Ben', true, false], ['Carla', true, false],
    ])
  })
})

describe('the plan\'s hint follows the plan\'s today (N-5)', () => {
  it('getMonthPlan passes its today to the training conflict hint', () => {
    const PAST = '2026-11-10' // before the real date
    special(carla, PAST, 480, 720)
    createCalendarEvent(db, 1, input({ date: PAST, visibility: 'employees', employeeIds: [carla] }), opts)
    const warnings = getMonthPlan(db, leitung, 1, 2026, 11, '2026-11-05').admin!.warnings
    expect(warnings.filter(warning => warning.type === 'training_conflict')).toMatchObject([
      { type: 'training_conflict', date: PAST, employeeId: carla, start: 540, end: 1020 },
    ])
  })
})

describe('crediting in the hours account', () => {
  it('part-time 4-hour day + 9–17 course: +3:30 with „Ganze Dauer“ (the legal break off), the daily target without', () => {
    const info = loadEmployees(db, 1).find(employee => employee.id === anna)!.info
    const event = createCalendarEvent(db, 1, input({ visibility: 'employees', employeeIds: [anna] }), opts)
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY }))).toMatchObject({ target: 240, credit: 450, delta: 210 })
    updateCalendarEvent(db, 1, event.id, input({ visibility: 'employees', employeeIds: [anna], trainingFullCredit: false }), opts)
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY }))).toMatchObject({ target: 240, credit: 240, delta: 0 })
  })

  it('works for a Fortbildung entered by hand with „volle Dauer anrechnen“ (only on a Fortbildung with times)', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: DAY }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), start: 540, end: 1020, fullCredit: true })
    const info = loadEmployees(db, 1).find(employee => employee.id === anna)!.info
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY })).delta).toBe(210)
    expect(errorCode(() => applyToCells(db, leitung, 1, [{ employeeId: ben, date: DAY }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), fullCredit: true })))
      .toBe('full_credit_not_allowed')
    expect(errorCode(() => applyToCells(db, leitung, 1, [{ employeeId: ben, date: DAY }], 'replace', { kind: 'special', start: 540, end: 600, fullCredit: true })))
      .toBe('full_credit_not_allowed')
    const entry = loadEntries(db, { employeeId: anna, from: DAY, to: DAY })[0]!
    updateEntryTimes(db, leitung, 1, entry.id, { start: 540, end: 1020, breakStart: null, breakEnd: null, fullCredit: false })
    expect(computeDay(info, DAY, loadEntries(db, { employeeId: anna, from: DAY, to: DAY })).delta).toBe(0)
  })
})

describe('Pflichttermin as Fortbildung on a Schließtag: the entry with its time, the Schließtag stays', () => {
  const COURSE = { start: 540, end: 960 } // 9:00–16:00
  const schliesstag = (startDate = DAY, endDate = DAY) => createClosure(db, leitung, 1, { startDate, endDate, label: 'Teamtag', mode: 'closure_day' }, NOW)
  const dayOf = (employeeId: number, date = DAY) => loadEntries(db, { employeeId, from: date, to: date })
  const codesOf = (employeeId: number, date = DAY) => dayOf(employeeId, date).map(entry => [entry.codeKey, entry.start, entry.end])
  const infoOf = (employeeId: number) => loadEmployees(db, 1).find(employee => employee.id === employeeId)!.info

  it('puts the Fortbildung beside the Schließtag booking; none of those days is listed as skipped', () => {
    const closure = schliesstag()
    const event = createCalendarEvent(db, 1, input({ ...COURSE, trainingFullCredit: false }), opts)
    expect(event.planEntries).toMatchObject({ added: 4, skipped: [] })
    for (const employeeId of [anna, ben, carla, lea]) {
      expect(codesOf(employeeId)).toEqual([['closure_day', null, null], ['training', 540, 960]])
    }
    // The booking is still the closure's.
    expect(loadEntries(db, { closureId: closure.id })).toHaveLength(4)
  })

  it('an „Urlaub“ closure (and its days booked as Schließtag for a joiner without leave) still keeps it out and is listed', () => {
    createClosure(db, leitung, 1, { startDate: DAY, endDate: DAY, label: 'Weihnachten', mode: 'vacation' }, NOW)
    const event = createCalendarEvent(db, 1, input({ ...COURSE, visibility: 'employees', employeeIds: [anna] }), opts)
    expect(event.planEntries).toMatchObject({ added: 0, skipped: [{ employeeId: anna, reason: 'leave', dates: [DAY] }] })
    const other = db.insert(closures).values({ facilityId: 1, startDate: '2026-12-02', endDate: '2026-12-02', label: 'Sommer', mode: 'vacation' }).returning().get()
    db.insert(entries).values({
      employeeId: ben, date: '2026-12-02', kind: 'code', absenceCodeId: codeId(db, 'closure_day'), closureId: other.id, countsAsStaff: true,
      updatedAt: NOW.toISOString(),
    }).run()
    const second = createCalendarEvent(db, 1, input({ ...COURSE, date: '2026-12-02', visibility: 'employees', employeeIds: [ben] }), opts)
    expect(second.planEntries).toMatchObject({ added: 0, skipped: [{ employeeId: ben, reason: 'closure', dates: ['2026-12-02'] }] })
  })

  it('„Urlaub nur an Schließtagen“: a Schließtag is a working day for her – the normal Fortbildung, as before', () => {
    db.update(employees).set({ closureOnlyFromYear: 2026 }).where(eq(employees.id, anna)).run()
    schliesstag()
    createCalendarEvent(db, 1, input({ ...COURSE, visibility: 'employees', employeeIds: [anna] }), opts)
    expect(codesOf(anna)).toEqual([['training', 540, 960]])
  })

  it('hours: the Schließtag counts by default, the course time instead of it with „Ganze Dauer“ – never both', () => {
    schliesstag()
    const event = createCalendarEvent(db, 1, input({ ...COURSE, visibility: 'employees', employeeIds: [anna], trainingFullCredit: false }), opts)
    expect(computeDay(infoOf(anna), DAY, dayOf(anna))).toMatchObject({ target: 240, credit: 240, delta: 0 })
    updateCalendarEvent(db, 1, event.id, input({ ...COURSE, visibility: 'employees', employeeIds: [anna], trainingFullCredit: true }), opts)
    // 9:00–16:00 less the legal 30 minutes.
    expect(computeDay(infoOf(anna), DAY, dayOf(anna))).toMatchObject({ target: 240, credit: 390, delta: 150 })
  })

  it('the plan: away at the course – no „Eintrag fehlt“, not counted as working in the group', () => {
    schliesstag()
    createCalendarEvent(db, 1, input({ ...COURSE, visibility: 'employees', employeeIds: [anna, lea] }), opts)
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, TODAY)
    expect(plan.admin!.warnings.filter(warning => 'date' in warning && warning.date === DAY && 'employeeId' in warning)).toEqual([])
    expect(plan.attendance[String(baeren)]?.[DAY] ?? 0).toBe(0)
    // The cell shows the course time only; the Schließtag stays as its color.
    const cell = plan.entries.filter(entry => entry.employeeId === anna && entry.date === DAY)
    expect(shownCellEntries(cell).map(entry => entry.label)).toEqual(['9:00–16:00'])
    expect(cellFillColor(cell)).toBe(cell.find(entry => entry.codeKey === 'closure_day')!.color)
  })

  it('changing or deleting the Termin touches only its own entries: the Schließtag always stays', () => {
    schliesstag()
    const event = createCalendarEvent(db, 1, input({ ...COURSE, visibility: 'employees', employeeIds: [anna, ben] }), opts)
    expect(updateCalendarEvent(db, 1, event.id, input({ start: 600, end: 900, visibility: 'employees', employeeIds: [anna] }), opts))
      .toMatchObject({ changed: 1, removed: 1 })
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 600, 900]])
    expect(codesOf(ben)).toEqual([['closure_day', null, null]])
    deleteCalendarEvent(db, 1, event.id, opts)
    expect(codesOf(anna)).toEqual([['closure_day', null, null]])
  })

  it('a Schließtag closure made (or extended) over a day with such a Fortbildung is booked beside it; deleting it leaves the Fortbildung', () => {
    createCalendarEvent(db, 1, input({ ...COURSE, endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna] }), opts)
    special(ben, DAY, 480, 720) // a duty: replaced as before
    const closure = schliesstag()
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 540, 960]])
    expect(codesOf(ben)).toEqual([['closure_day', null, null]])
    updateClosure(db, leitung, 1, closure.id, { startDate: DAY, endDate: '2026-12-02', label: 'Teamtag', mode: 'closure_day' }, NOW)
    expect(codesOf(anna, '2026-12-02')).toEqual([['closure_day', null, null], ['training', 540, 960]])
    deleteClosure(db, leitung, 1, closure.id, NOW)
    expect(codesOf(anna)).toEqual([['training', 540, 960]])
  })

  it('a closure turned into „Urlaub“ takes the Termin\'s Fortbildung (Urlaub keeps the day free); an „Urlaub“ closure replaces it as before', () => {
    const closure = schliesstag()
    createCalendarEvent(db, 1, input({ ...COURSE, endDate: '2026-12-02', visibility: 'employees', employeeIds: [anna] }), opts)
    updateClosure(db, leitung, 1, closure.id, { startDate: DAY, endDate: DAY, label: 'Teamtag', mode: 'vacation' }, NOW)
    expect(codesOf(anna)).toEqual([['vacation', null, null]])
    createClosure(db, leitung, 1, { startDate: '2026-12-02', endDate: '2026-12-02', label: 'Brückentag', mode: 'vacation' }, NOW)
    expect(codesOf(anna, '2026-12-02')).toEqual([['vacation', null, null]])
  })

  it('a Fortbildung with times entered by hand over a Schließtag goes in beside it (2026-12-14, closureHandTraining.test.ts)', () => {
    schliesstag()
    codeEntry(anna, DAY, 'training', COURSE)
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 540, 960]])
  })
})
