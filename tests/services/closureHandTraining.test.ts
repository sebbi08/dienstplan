import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { absenceCodes, appSettings, calendarEvents, changeLog, employees, entries, eventTrainingDays } from '../../server/db/schema'
import { createCalendarEvent } from '../../server/services/calendar'
import { createClosure, updateClosure } from '../../server/services/closures'
import { CLOSURE_TRAINING_HEAL_KEY, healClosureTraining, runClosureTrainingHeal } from '../../server/services/closureTrainingHeal'
import { applyToCells, deleteEntry, updateEntryTimes } from '../../server/services/entries'
import { getMonthPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { loadEmployees, loadEntries } from '../../server/services/queries'
import { setPin } from '../../server/services/terminal'
import { startPlanEdit, tabletPlanEditor, unlockChildren } from '../../server/services/tabletUnlock'
import { computeDay } from '../../shared/domain/balance'
import { cellFillColor, shownCellEntries } from '../../shared/domain/cells'
import type { ClosureDto, ClosureRequirementInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, requirementTypeId, templateId } from '../helpers/fixtures'

/**
 * A Fortbildung with times entered by hand on a Schließtag (user decision 2026-12-14): it goes in beside the closure
 * booking, as a Pflichttermin's does – the reported case: Fr 22.01.2027, Schließzeit „Schließtag“ with its Pflichttermin
 * „Erste-Hilfe-Kurs“ 8:00–16:00, Pause 12:00–12:30, „Ganze Dauer“.
 */
const NOW = new Date('2026-12-14T09:00:00.000Z')
const TODAY = '2026-12-14'
const FRIDAY = '2027-01-22'
const COURSE = { start: 480, end: 960, breakStart: 720, breakEnd: 750 }

let db: Db
let anna: number
let ben: number
let leitung: SessionUser

const training = (extra: Record<string, unknown> = {}) => ({ kind: 'code' as const, codeId: codeId(db, 'training'), ...COURSE, ...extra })
const write = (employeeId: number, mode: 'replace' | 'add' | 'clear', entry: Record<string, unknown> | null, date = FRIDAY, actor = leitung) =>
  applyToCells(db, actor, 1, [{ employeeId, date }], mode, entry as never, { now: NOW })
const dayOf = (employeeId: number, date = FRIDAY) => loadEntries(db, { employeeId, from: date, to: date })
const codesOf = (employeeId: number, date = FRIDAY) => dayOf(employeeId, date).map(entry => [entry.codeKey ?? entry.kind, entry.start, entry.end])
const infoOf = (employeeId: number) => loadEmployees(db, 1).find(employee => employee.id === employeeId)!.info
const schliesstag = (startDate = FRIDAY, endDate = FRIDAY): ClosureDto =>
  createClosure(db, leitung, 1, { startDate, endDate, label: 'Teamtag', mode: 'closure_day' }, NOW)
const requirement = (changes: Partial<ClosureRequirementInput> = {}): ClosureRequirementInput => ({
  title: 'Erste-Hilfe-Kurs', requirementTypeId: requirementTypeId(db, 'first_aid'), ...COURSE,
  visibility: 'all', groupIds: [], employeeIds: [], trainingFullCredit: true, ...changes,
})
/** The Fortbildung entries of the day with their link to a Termin. */
const trainingsOf = (employeeId: number, date = FRIDAY) => db.select({
  id: entries.id, eventId: entries.calendarEventId, start: entries.start, breakStart: entries.breakStart, fullCredit: entries.fullCredit, note: entries.note,
})
  .from(entries).where(and(eq(entries.employeeId, employeeId), eq(entries.date, date), eq(entries.absenceCodeId, codeId(db, 'training')))).all()

beforeEach(() => {
  db = createTestDb()
  // Anna 32 h (6:24 a day), Ben 39 h, Monday to Friday.
  anna = addEmployee(db, 'Anna', { weeklyHours: 32, validFrom: '2027-01-01' })
  ben = addEmployee(db, 'Ben', { weeklyHours: 39, validFrom: '2027-01-01' })
  leitung = addUser(db, 'leitung', 'admin')
})

describe('a Fortbildung with times entered by hand on a Schließtag keeps the Schließtag beside it', () => {
  it('the plan cell: Schließtag booking + Fortbildung, shown as the time only on the Schließtag colour', () => {
    const closure = schliesstag()
    write(anna, 'replace', training())
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(dayOf(anna).find(entry => entry.codeKey === 'closure_day')).toBeDefined()
    expect(loadEntries(db, { closureId: closure.id, employeeId: anna })).toHaveLength(1)
    const plan = getMonthPlan(db, leitung, 1, 2027, 1, TODAY)
    const cell = plan.entries.filter(entry => entry.employeeId === anna && entry.date === FRIDAY)
    expect(shownCellEntries(cell).map(entry => [entry.label, entry.closureDayTraining ?? false])).toEqual([['8:00–16:00', true]])
    expect(cellFillColor(cell)).toBe(cell.find(entry => entry.codeKey === 'closure_day')!.color)
  })

  it('hours: the Schließtag\'s daily target without „volle Dauer“, the course time instead of it with – never both', () => {
    schliesstag()
    write(anna, 'replace', training())
    expect(computeDay(infoOf(anna), FRIDAY, dayOf(anna))).toMatchObject({ target: 384, credit: 384, delta: 0 })
    write(anna, 'replace', training({ fullCredit: true }))
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(computeDay(infoOf(anna), FRIDAY, dayOf(anna))).toMatchObject({ target: 384, credit: 450, delta: 66 })
    const shown = shownCellEntries(dayOf(anna))
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ label: '8:00–16:00', closureDayTraining: true, fullCreditCounts: true })
  })

  it('also with the Anrechnung „tatsächliche Zeit“ of „Fortbildung“ (the dialog adds it instead of replacing)', () => {
    db.update(absenceCodes).set({ creditMode: 'timed' }).where(eq(absenceCodes.key, 'training')).run()
    schliesstag()
    write(anna, 'add', training({ fullCredit: true }))
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(computeDay(infoOf(anna), FRIDAY, dayOf(anna))).toMatchObject({ credit: 450 })
  })

  it('removing it leaves the Schließtag: the chip\'s ×, another course in its place, „Leeren“ (a second „Leeren“ clears the Schließtag)', () => {
    schliesstag()
    write(anna, 'replace', training())
    deleteEntry(db, leitung, 1, trainingsOf(anna)[0]!.id, NOW)
    expect(codesOf(anna)).toEqual([['closure_day', null, null]])
    write(anna, 'replace', training())
    write(anna, 'replace', training({ start: 540, end: 900, breakStart: null, breakEnd: null }))
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 540, 900]])
    write(anna, 'clear', null)
    expect(codesOf(anna)).toEqual([['closure_day', null, null]])
    write(anna, 'clear', null)
    expect(codesOf(anna)).toEqual([])
    // „Nur Dienste löschen“ never touches a Fortbildung or a Schließtag.
    write(anna, 'replace', training())
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: FRIDAY }], 'clear_duties', null, { now: NOW })
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
  })

  it('anything else keeps today\'s behaviour: a shift, Urlaub or a Fortbildung without times replace the Schließtag', () => {
    schliesstag()
    write(anna, 'add', { kind: 'shift', templateId: templateId(db, 'M') })
    expect(codesOf(anna).map(row => row[0])).toEqual(['shift'])
    write(ben, 'replace', { kind: 'code', codeId: codeId(db, 'training') })
    expect(codesOf(ben)).toEqual([['training', null, null]])
    write(anna, 'replace', { kind: 'special', start: 480, end: 720 })
    write(anna, 'clear', null)
    write(ben, 'clear', null)
    // A course over a cleared day brings the Schließtag back (as entered over the booking).
    write(anna, 'replace', training())
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    // Replacing the course by Urlaub replaces the whole day, as before.
    write(anna, 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })
    expect(codesOf(anna)).toEqual([['vacation', null, null]])
  })

  it('only where the closure books the person: not for „Urlaub nur an Schließtagen“, not in an „Urlaub“ closure', () => {
    db.update(employees).set({ closureOnlyFromYear: 2027 }).where(eq(employees.id, anna)).run()
    schliesstag()
    write(anna, 'replace', training())
    expect(codesOf(anna)).toEqual([['training', 480, 960]])
    createClosure(db, leitung, 1, { startDate: '2027-01-29', endDate: '2027-01-29', label: 'Brückentag', mode: 'vacation' }, NOW)
    write(ben, 'replace', training(), '2027-01-29')
    expect(codesOf(ben, '2027-01-29')).toEqual([['training', 480, 960]])
  })

  it('a Schließtag closure made over a day with such a Fortbildung is booked beside it', () => {
    write(anna, 'replace', training())
    write(ben, 'replace', { kind: 'special', start: 480, end: 720 })
    schliesstag()
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(codesOf(ben)).toEqual([['closure_day', null, null]])
  })

  it('at the tablet („Dienstplan bearbeiten“) the same', () => {
    const lena = addEmployee(db, 'Lena')
    const lenaUser = addUser(db, 'lena', 'admin', lena)
    expect(lenaUser).toBeDefined()
    setPin(db, 1, lena, '111111')
    const tablet = { id: addUser(db, 'tablet', 'terminal').id, facilityId: 1 }
    const token = unlockChildren(db, tablet, lena, '111111', NOW).token
    startPlanEdit(db, tablet, token, NOW)
    schliesstag()
    write(anna, 'replace', training({ fullCredit: true }), FRIDAY, tabletPlanEditor(db, tablet, token, NOW))
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
  })
})

describe('the Pflichttermin of the Schließzeit and a Fortbildung entered by hand', () => {
  /** The reported shape before this update: the course entered by hand had replaced Ben's Schließtag booking. */
  const oldHandCourse = (employeeId: number, values: Record<string, unknown> = {}) => {
    db.delete(entries).where(and(eq(entries.employeeId, employeeId), eq(entries.date, FRIDAY))).run()
    db.insert(entries).values({
      employeeId, date: FRIDAY, kind: 'code', absenceCodeId: codeId(db, 'training'), ...COURSE, fullCredit: true,
      countsAsStaff: true, updatedAt: NOW.toISOString(), updatedBy: leitung.id, ...values,
    }).run()
  }
  const eventId = () => db.select({ id: calendarEvents.id }).from(calendarEvents).get()!.id

  it('the reported case heals: Schließtag booked again, the course becomes the Termin\'s own – like everybody else\'s', () => {
    const closure = createClosure(db, leitung, 1, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'employees', employeeIds: [anna] }),
    }, NOW)
    oldHandCourse(ben)
    // Ben added to the Termin again: his course is in the way (as in production), nothing is added.
    const update = updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    expect(update.planEntries).toMatchObject({ added: 0, skipped: [{ employeeId: ben, reason: 'training', dates: [FRIDAY] }] })
    expect(healClosureTraining(db, TODAY, NOW)).toEqual({ booked: 1, linked: 1 })
    for (const employeeId of [anna, ben]) {
      expect(codesOf(employeeId)).toEqual([['closure_day', null, null], ['training', 480, 960]])
      expect(trainingsOf(employeeId)).toEqual([expect.objectContaining({ eventId: eventId() })])
    }
    expect(db.select().from(eventTrainingDays).where(eq(eventTrainingDays.employeeId, ben)).all()).toHaveLength(1)
    // Saving the Termin again changes nothing, and his course follows it from now on.
    const again = updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ start: 510 }),
    }, NOW)
    expect(again.planEntries).toMatchObject({ added: 0, changed: 2, removed: 0, skipped: [] })
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 510, 960]])
  })

  it('a course unlike the Termin\'s (another time) only gets its Schließtag back and stays entered by hand', () => {
    createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement() }, NOW)
    oldHandCourse(ben, { start: 510 })
    expect(healClosureTraining(db, TODAY, NOW)).toEqual({ booked: 1, linked: 0 })
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 510, 960]])
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: null })])
  })

  it('the heal leaves alone: days before today, a day with a duty beside the course, a person the closure does not book', () => {
    schliesstag('2026-12-11', '2026-12-11')
    schliesstag()
    createClosure(db, leitung, 1, { startDate: '2027-01-29', endDate: '2027-01-29', label: 'Teamtag 2', mode: 'closure_day' }, NOW)
    const carla = addEmployee(db, 'Carla', { weeklyHours: 39, validFrom: '2027-01-01' })
    db.update(employees).set({ closureOnlyFromYear: 2027 }).where(eq(employees.id, carla)).run()
    for (const [employeeId, date] of [[anna, '2026-12-11'], [ben, FRIDAY], [carla, FRIDAY], [anna, '2027-01-29']] as const) {
      db.delete(entries).where(and(eq(entries.employeeId, employeeId), eq(entries.date, date))).run()
      db.insert(entries).values({
        employeeId, date, kind: 'code', absenceCodeId: codeId(db, 'training'), start: 480, end: 720, countsAsStaff: true, updatedAt: NOW.toISOString(),
      }).run()
    }
    db.insert(entries).values({
      employeeId: ben, date: FRIDAY, kind: 'special', start: 780, end: 900, countsAsStaff: true, updatedAt: NOW.toISOString(),
    }).run()
    expect(healClosureTraining(db, TODAY, NOW)).toEqual({ booked: 1, linked: 0 })
    expect(codesOf(anna, '2027-01-29')).toEqual([['closure_day', null, null], ['training', 480, 720]])
    expect(codesOf(anna, '2026-12-11')).toEqual([['training', 480, 720]])
    expect(codesOf(ben).map(row => row[0])).toEqual(['training', 'special'])
    expect(codesOf(carla)).toEqual([['training', 480, 720]])
  })

  it('runs once after the update (its mark from 0168), then never again', () => {
    expect(db.select().from(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).get()).toBeDefined()
    schliesstag()
    oldHandCourse(ben)
    expect(runClosureTrainingHeal(db, TODAY, NOW)).toEqual({ booked: 1, linked: 0 })
    expect(runClosureTrainingHeal(db, TODAY, NOW)).toBeNull()
  })

  it('going forward: someone added to the Termin again whose Schließtag holds the same course entered by hand gets the standard day', () => {
    const closure = createClosure(db, leitung, 1, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'employees', employeeIds: [anna] }),
    }, NOW)
    write(ben, 'replace', training({ fullCredit: true }))
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    const update = updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    expect(update.planEntries).toMatchObject({ added: 1, skipped: [] })
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: eventId() })])
  })

  it('going forward: a course at another time stays entered by hand and is listed as „Fortbildung schon eingetragen“', () => {
    const closure = createClosure(db, leitung, 1, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'employees', employeeIds: [anna] }),
    }, NOW)
    write(ben, 'replace', training({ start: 510 }))
    const update = updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    expect(update.planEntries).toMatchObject({ added: 0, skipped: [{ employeeId: ben, reason: 'training', dates: [FRIDAY] }] })
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: null })])
  })

  it('the Termin of the Schließzeit takes over a course with its time even with a note, another break or no „volle Dauer“', () => {
    const closure = createClosure(db, leitung, 1, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'employees', employeeIds: [anna] }),
    }, NOW)
    write(ben, 'replace', training({ breakStart: 690, breakEnd: 720, note: 'Rotes Kreuz' }))
    const update = updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    expect(update.planEntries).toMatchObject({ added: 1, skipped: [] })
    // The Termin's break and „volle Dauer“, the note stays – and stays when the Termin is saved again.
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: eventId(), breakStart: 720, fullCredit: true, note: 'Rotes Kreuz' })])
    updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: eventId(), note: 'Rotes Kreuz' })])
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 480, 960]])
  })

  it('another Termin on the Schließtag takes over only a course just like its own (no note, same break and „volle Dauer“)', () => {
    schliesstag()
    write(ben, 'replace', training({ note: 'Rotes Kreuz', fullCredit: true }))
    write(anna, 'replace', training({ fullCredit: true }))
    const event = createCalendarEvent(db, 1, {
      date: FRIDAY, endDate: null, ...COURSE, trainingBreakStart: 720, trainingBreakEnd: 750, title: 'Erste Hilfe', visibility: 'all',
      groupIds: [], employeeIds: [], requirementTypeId: requirementTypeId(db, 'first_aid'), planTraining: true, trainingFullCredit: true,
    }, { mayRecord: true, mayPlan: true, actor: leitung, now: NOW, today: TODAY })
    expect(event.planEntries).toMatchObject({ added: 1, skipped: [{ employeeId: ben, reason: 'training', dates: [FRIDAY] }] })
    expect(trainingsOf(anna)).toEqual([expect.objectContaining({ eventId: event.id })])
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: null })])
  })

  it('a day whose Fortbildung from the Termin was removed by hand is never taken over', () => {
    const closure = createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement() }, NOW)
    deleteEntry(db, leitung, 1, trainingsOf(ben)[0]!.id, NOW)
    write(ben, 'replace', training({ fullCredit: true }))
    updateClosure(db, leitung, 1, closure.id, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement() }, NOW)
    expect(healClosureTraining(db, TODAY, NOW)).toEqual({ booked: 0, linked: 0 })
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: null })])
  })

  it('the heal in a released month: Ben\'s course becomes the Termin\'s, the month shows the cell as changed (by the app)', () => {
    const closure = createClosure(db, leitung, 1, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'employees', employeeIds: [anna] }),
    }, NOW)
    oldHandCourse(ben, { breakStart: null, breakEnd: null, fullCredit: false, note: 'extern' })
    updateClosure(db, leitung, 1, closure.id, {
      startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'closure_day', requirement: requirement({ visibility: 'all' }),
    }, NOW)
    releaseMonth(db, leitung, 1, 2027, 1, NOW)
    expect(healClosureTraining(db, TODAY, NOW)).toEqual({ booked: 1, linked: 1 })
    expect(trainingsOf(ben)).toEqual([expect.objectContaining({ eventId: eventId(), breakStart: 720, fullCredit: true, note: 'extern' })])
    const logged = db.select({ employeeId: changeLog.employeeId, by: changeLog.changedBy }).from(changeLog).all()
    expect(logged).toEqual([{ employeeId: ben, by: null }, { employeeId: ben, by: null }])
    const plan = getMonthPlan(db, leitung, 1, 2027, 1, TODAY)
    expect(Object.keys(plan.admin!.pendingChanges)).toContain(`${ben}|${FRIDAY}`)
  })

  it('a course entered over a Schließtag that lost its booking gets it back: by the dialog in „add“, by changing its times', () => {
    schliesstag()
    db.update(absenceCodes).set({ creditMode: 'timed' }).where(eq(absenceCodes.key, 'training')).run()
    db.delete(entries).where(eq(entries.employeeId, anna)).run()
    write(anna, 'add', training())
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    oldHandCourse(ben)
    updateEntryTimes(db, leitung, 1, trainingsOf(ben)[0]!.id, { start: 510, end: 960, breakStart: 720, breakEnd: 750 }, NOW)
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 510, 960]])
  })

  it('the start runs the heal guarded: a failure is logged, the mark stays and the next start tries again', () => {
    schliesstag()
    oldHandCourse(ben)
    const failing = () => { throw new Error('unexpected') }
    const error = console.error
    console.error = () => {}
    try {
      expect(runClosureTrainingHeal(db, TODAY, NOW, failing)).toBeNull()
    }
    finally {
      console.error = error
    }
    expect(db.select().from(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).get()).toBeDefined()
    expect(runClosureTrainingHeal(db, TODAY, NOW)).toEqual({ booked: 1, linked: 0 })
    expect(db.select().from(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).get()).toBeUndefined()
  })
})

describe('the Schließzeit around a Fortbildung entered by hand', () => {
  it('turned into „Urlaub“: from today on the course stays alone (no leave used); a plain Schließtag becomes Urlaub', () => {
    const closure = schliesstag()
    write(anna, 'replace', training())
    updateClosure(db, leitung, 1, closure.id, { startDate: FRIDAY, endDate: FRIDAY, label: 'Teamtag', mode: 'vacation' }, NOW)
    expect(codesOf(anna)).toEqual([['training', 480, 960]])
    expect(codesOf(ben)).toEqual([['vacation', null, null]])
  })

  it('made over a course with a „2. Pause“: course and pause stay, the Schließtag goes in beside them', () => {
    write(anna, 'replace', training({ breakStart: null, breakEnd: null, secondBreak: { start: 600, end: 615 } }))
    expect(codesOf(anna)).toEqual([['training', 480, 960], ['break', 600, 615]])
    schliesstag()
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960], ['break', 600, 615]])
  })

  it('several cells at once: the Schließtag stays on the closure day, the other day gets the course alone', () => {
    schliesstag()
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2027-01-21' }, { employeeId: anna, date: FRIDAY }, { employeeId: ben, date: FRIDAY }],
      'replace', training() as never, { now: NOW })
    expect(codesOf(anna, '2027-01-21')).toEqual([['training', 480, 960]])
    expect(codesOf(anna)).toEqual([['closure_day', null, null], ['training', 480, 960]])
    expect(codesOf(ben)).toEqual([['closure_day', null, null], ['training', 480, 960]])
  })
})
