import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { absenceCodes, closures, entries, leaveEntitlements, parentalLeaves } from '../../server/db/schema'
import { createCalendarEvent, type CalendarEventInput } from '../../server/services/calendar'
import { createClosure } from '../../server/services/closures'
import { confirmEventAttendance, getEventAttendance } from '../../server/services/eventRequirements'
import { syncEventTraining } from '../../server/services/eventTraining'
import { getLeaveAccount } from '../../server/services/leave'
import {
  createLongAbsence, deleteLongAbsence, getEmployeeLongAbsences, removeLongAbsenceClosureLeave, removeLongAbsenceTraining,
  type LongAbsenceScope,
} from '../../server/services/longAbsence'
import { bookMaternity, createMaternityCase, getEmployeeMaternity } from '../../server/services/maternity'
import { getMonthPlan } from '../../server/services/plan'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { addRequirementRecord } from '../../server/services/requirements'
import type { LongAbsenceDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, codeId, createTestDb, errorCode, requirementTypeId } from '../helpers/fixtures'

// „Längere Abwesenheit“, round „entries during the absence never keep the person in the plan“: every kind (Langzeitkrank,
// Kur/Reha, Sonstiges, booked Mutterschutz, full Elternzeit) × what else stands in a fully covered month.

const TODAY = '2026-11-25'
const NOW = new Date('2026-11-25T09:00:00.000Z')
const CLOSURE = ['2026-12-21', '2026-12-22', '2026-12-23'] // Monday to Wednesday

type Kind = 'sick' | 'rehab' | 'other' | 'maternity' | 'parental_leave'
const KINDS: Kind[] = ['sick', 'rehab', 'other', 'maternity', 'parental_leave']

let db: Db
let traeger: SessionUser
let leitung: SessionUser
let mitarbeiter: SessionUser
let noHealth: SessionUser
let lea: number
let anna: number
let ben: number
let scope: LongAbsenceScope

function addEntry(employeeId: number, date: string, values: Partial<typeof entries.$inferInsert>) {
  return db.insert(entries).values({ employeeId, date, kind: 'special', updatedAt: '2026-11-01T00:00:00.000Z', ...values })
    .returning({ id: entries.id }).get().id
}
const shiftOn = (employeeId: number, date: string) => addEntry(employeeId, date, { kind: 'special', start: 465, end: 960, breakStart: 700, breakEnd: 730 })
const codeOn = (employeeId: number, date: string, key: string, times: { start?: number; end?: number } = {}) =>
  addEntry(employeeId, date, { kind: 'code', absenceCodeId: codeId(db, key), ...times })
const closureIn = (mode: 'vacation' | 'closure_day' = 'vacation') =>
  createClosure(db, leitung, 1, { startDate: CLOSURE[0]!, endDate: CLOSURE.at(-1)!, label: 'Winter', mode })
const codesOn = (employeeId: number, from: string, to: string) => loadEntries(db, { employeeId, from, to }).map(entry => [entry.date, entry.codeKey])

/** Anna away the whole of December (and longer) for the kind. */
function makeAbsent(kind: Kind) {
  if (kind === 'maternity') {
    const maternityScope = { facilityId: 1, ownEmployeeId: lea }
    // Protected 05.10.2026–11.01.2027, booked in the plan (closure days are left as they are).
    const caseId = createMaternityCase(db, leitung, maternityScope, anna, {
      notifiedOn: '2026-05-04', expectedBirth: '2026-11-16', actualBirth: null, extendedAfter: false, breastfeedingUntil: null,
      authorityNotifiedOn: null, riskAssessmentOn: null, employmentBan: 'none', banFrom: null, banTo: null, banNote: '', endedOn: null,
    }, TODAY)
    bookMaternity(db, leitung, maternityScope, caseId, 'protection', true)
  }
  else if (kind === 'parental_leave') {
    db.insert(parentalLeaves).values({
      employeeId: anna, childBirthDate: '2026-09-01', start: '2026-11-01', end: '2027-06-30', createdAt: 'x', updatedAt: 'x',
    }).run()
  }
  else {
    createLongAbsence(db, leitung, scope, anna, { reason: kind, start: '2026-11-02', end: null })
  }
}

/** The section's item of the kind (an Elternzeit only for viewers of the contract data, e.g. the Träger). */
function itemOf(kind: Kind, viewer = kind === 'parental_leave' ? traeger : leitung): LongAbsenceDto {
  const viewerScope = viewer === traeger ? { facilityId: 1, ownEmployeeId: null } : scope
  return getEmployeeLongAbsences(db, viewer, viewerScope, anna).items.find(item => item.reason === kind)!
}
const refOf = (item: LongAbsenceDto) => ({ source: item.source, start: item.start })

beforeEach(() => {
  db = createTestDb()
  traeger = addUser(db, 'traeger', 'provider')
  lea = addEmployee(db, 'Lea Leitung')
  leitung = addUser(db, 'leitung', 'admin', lea)
  anna = addEmployee(db, 'Anna Muster')
  ben = addEmployee(db, 'Ben Beispiel')
  mitarbeiter = addUser(db, 'ben', 'observer', ben)
  noHealth = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'employees.sickness')) }
  scope = { facilityId: 1, ownEmployeeId: lea }
  for (const employeeId of [anna, ben]) db.insert(leaveEntitlements).values({ employeeId, year: 2026, days: 30 }).run()
})

describe('a month fully covered by the absence: only a real duty keeps the person in the plan', () => {
  type Filler = 'vacation' | 'closure' | 'training' | 'timed_training' | 'duty'
  const FILL: Record<Filler, { before?: () => void; after?: () => void; keeps: boolean }> = {
    vacation: { after: () => codeOn(anna, '2026-12-14', 'vacation'), keeps: false },
    // A closure booked as Urlaub before the absence was known.
    closure: { before: () => closureIn(), keeps: false },
    // A Fortbildung with times (as a Pflichttermin writes it) – also when its code was switched to „mit Uhrzeit“ (timed).
    training: { after: () => codeOn(anna, '2026-12-14', 'training', { start: 540, end: 1020 }), keeps: false },
    timed_training: {
      after: () => {
        db.update(absenceCodes).set({ creditMode: 'timed' }).where(eq(absenceCodes.key, 'training')).run()
        codeOn(anna, '2026-12-14', 'training', { start: 540, end: 1020 })
      },
      keeps: false,
    },
    duty: { after: () => shiftOn(anna, '2026-12-14'), keeps: true },
  }
  const cases = KINDS.flatMap(kind => (Object.keys(FILL) as Filler[]).map(filler => [kind, filler] as const))

  it.each(cases)('%s with %s – the same for every viewer', (kind, filler) => {
    FILL[filler].before?.()
    makeAbsent(kind)
    FILL[filler].after?.()
    const hiddenFor = (viewer: SessionUser) => getMonthPlan(db, viewer, 1, 2026, 12, TODAY).longAbsence.hidden.includes(anna)
    const expected = !FILL[filler].keeps
    expect(hiddenFor(leitung)).toBe(expected)
    expect(hiddenFor(noHealth)).toBe(expected)
    releaseMonth(db, leitung, 1, 2026, 12)
    const staffPlan = getMonthPlan(db, mitarbeiter, 1, 2026, 12, TODAY)
    // Nothing of her when hidden, not even the line (only plan editors get it); never a reason for staff or a plan
    // editor without the health data.
    expect(staffPlan.employees.some(employee => employee.id === anna)).toBe(!expected)
    expect(staffPlan.longAbsence.hidden).toEqual([])
    expect(staffPlan.longAbsence.people).toEqual([])
    for (const viewer of [noHealth, mitarbeiter]) {
      const plan = getMonthPlan(db, viewer, 1, 2026, 12, TODAY)
      if (kind !== 'parental_leave' && viewer === noHealth) expect(plan.longAbsence.people.map(item => item.reason)).toEqual([null])
      expect(JSON.stringify(plan)).not.toMatch(/BUrlG|Langzeit|Kur\/Reha|"sick"|"rehab"/)
    }
  })

  it('keeps a partial month as it was: the column stays, the absence days are marked, Urlaub stays visible', () => {
    createLongAbsence(db, leitung, scope, anna, { reason: 'other', start: '2026-12-10', end: null })
    codeOn(anna, '2026-12-14', 'vacation')
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, TODAY)
    expect(plan.longAbsence.hidden).toEqual([])
    expect(plan.longAbsence.cells[`${anna}|2026-12-11`]).toBe('other')
    expect(plan.entries.some(entry => entry.employeeId === anna && entry.date === '2026-12-14')).toBe(true)
  })
})

describe('closures during a long absence of any kind book nothing', () => {
  it.each(KINDS)('%s: neither „Urlaub“ nor „Schließtag“', (kind) => {
    makeAbsent(kind)
    closureIn('vacation')
    createClosure(db, leitung, 1, { startDate: '2026-12-28', endDate: '2026-12-30', label: 'Zwischen den Jahren', mode: 'closure_day' })
    const booked = loadEntries(db, { employeeId: anna, from: '2026-12-01', to: '2026-12-31' }).filter(entry => entry.codeKey === 'vacation' || entry.codeKey === 'closure_day')
    expect(booked).toEqual([])
    // Ben (no absence) gets the closure as before.
    expect(codesOn(ben, CLOSURE[0]!, CLOSURE.at(-1)!).map(([, key]) => key)).toEqual(['vacation', 'vacation', 'vacation'])
  })

  it('skips a booked Mutterschutz day also where its code is missing', () => {
    makeAbsent('maternity')
    db.delete(entries).where(and(eq(entries.employeeId, anna), eq(entries.date, '2026-12-22'))).run()
    closureIn('vacation')
    expect(codesOn(anna, '2026-12-22', '2026-12-22')).toEqual([])
    expect(codesOn(anna, '2026-12-21', '2026-12-21')).toEqual([['2026-12-21', 'maternity']])
  })
})

describe('the conflict list at the absence', () => {
  it.each(KINDS)('%s: a closure\'s Urlaub booked before is „bitte entfernen“, Urlaub entered by hand „bitte prüfen“', (kind) => {
    closureIn()
    codeOn(anna, '2026-12-14', 'vacation')
    makeAbsent(kind)
    const conflicts = itemOf(kind).conflicts
    expect(conflicts.closureLeave.map(entry => entry.date)).toEqual(CLOSURE)
    // Booking a Mutterschutz with „überschreiben“ gives the Urlaub entered by hand back; closure days it leaves alone.
    expect(conflicts.leave.map(entry => entry.date)).toEqual(kind === 'maternity' ? [] : ['2026-12-14'])
  })

  it('names no duty at a period taken over (work during Mutterschutz/Elternzeit counts), nor stamped days', () => {
    makeAbsent('parental_leave')
    shiftOn(anna, '2026-12-14')
    expect(itemOf('parental_leave').conflicts).toMatchObject({ duties: [], stampedDays: 0 })
  })

  it('„entfernen“ removes exactly the closure\'s Urlaub of that period, with plan.edit, as a plan change', () => {
    closureIn()
    const byHand = codeOn(anna, '2026-12-14', 'vacation')
    makeAbsent('sick')
    releaseMonth(db, leitung, 1, 2026, 12)
    const ref = refOf(itemOf('sick'))
    const noPlan = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'plan.edit')) }
    expect(errorCode(() => removeLongAbsenceClosureLeave(db, noPlan, scope, anna, ref))).toBe('forbidden')
    expect(errorCode(() => removeLongAbsenceClosureLeave(db, leitung, scope, anna, { ...ref, start: '2026-11-03' }))).toBe('long_absence_not_found')
    expect(errorCode(() => removeLongAbsenceClosureLeave(db, leitung, scope, lea, ref))).toBe('long_absence_own')
    expect(errorCode(() => removeLongAbsenceClosureLeave(db, leitung, { facilityId: 2, ownEmployeeId: null }, anna, ref))).toBe('employee_not_found')
    expect(removeLongAbsenceClosureLeave(db, leitung, scope, anna, ref, NOW)).toEqual({ removed: 3 })
    expect(loadEntries(db, { employeeId: anna, from: '2026-12-01', to: '2026-12-31' }).map(entry => entry.id)).toEqual([byHand])
    expect(itemOf('sick').conflicts.closureLeave).toEqual([])
    expect(getMonthPlan(db, leitung, 1, 2026, 12, TODAY).admin!.pendingChanges[`${anna}|2026-12-21`]).toBeDefined()
    // Ben's closure stays.
    expect(codesOn(ben, CLOSURE[0]!, CLOSURE.at(-1)!)).toHaveLength(3)
  })

  it('in a booked Mutterschutz puts the Mutterschutz back on those days (the leave is given back)', () => {
    closureIn()
    makeAbsent('maternity')
    const before = getLeaveAccount(db, anna, 2026, TODAY).account.planned
    expect(removeLongAbsenceClosureLeave(db, leitung, scope, anna, refOf(itemOf('maternity')), NOW)).toEqual({ removed: 3 })
    expect(codesOn(anna, CLOSURE[0]!, CLOSURE.at(-1)!).map(([, key]) => key)).toEqual(['maternity', 'maternity', 'maternity'])
    expect(getLeaveAccount(db, anna, 2026, TODAY).account.planned).toBe(before - 3)
  })

  it('an Elternzeit only for whoever sees it in the section (the contract data)', () => {
    closureIn()
    makeAbsent('parental_leave')
    const ref = refOf(itemOf('parental_leave', traeger))
    expect(errorCode(() => removeLongAbsenceClosureLeave(db, leitung, scope, anna, ref))).toBe('long_absence_not_found')
    expect(removeLongAbsenceClosureLeave(db, traeger, { facilityId: 1, ownEmployeeId: null }, anna, ref, NOW)).toEqual({ removed: 3 })
  })
})

describe('Pflichttermine', () => {
  const event = (changes: Partial<CalendarEventInput>) => createCalendarEvent(db, 1, {
    date: '2026-12-14', endDate: null, start: null, end: null, title: 'Erste Hilfe', visibility: 'all', groupIds: [], employeeIds: [],
    requirementTypeId: requirementTypeId(db, 'first_aid'), ...changes,
  }, { mayRecord: true, mayPlan: true, actor: leitung, now: NOW, today: TODAY })

  it.each(KINDS)('%s: not offered in „Teilnahme bestätigen“, named as „abwesend“', (kind) => {
    makeAbsent(kind)
    const { id } = event({})
    const attendance = getEventAttendance(db, 1, id, '2026-12-15')
    expect(attendance.people.map(person => person.employeeId)).not.toContain(anna)
    expect(attendance.absent).toEqual([{ employeeId: anna, name: 'Anna Muster', groupName: null }])
    expect(JSON.stringify(attendance.absent)).not.toMatch(/sick|rehab|maternity|parental|other/)
    expect(errorCode(() => confirmEventAttendance(db, 1, id, [anna], '2026-12-15', NOW))).toBe('attendance_person_invalid')
    confirmEventAttendance(db, 1, id, [ben], '2026-12-15', NOW)
  })

  it('offers whoever is there on one of its days, and whoever has it entered by hand', () => {
    makeAbsent('sick') // from 02.11.
    const { id } = event({ date: '2026-10-30', endDate: '2026-11-02' })
    expect(getEventAttendance(db, 1, id, '2026-11-03').people.map(person => person.employeeId)).toContain(anna)
    const later = event({ date: '2026-11-10' })
    addRequirementRecord(db, 1, anna, { typeId: requirementTypeId(db, 'first_aid'), date: '2026-11-10' }, '2026-11-11')
    const attendance = getEventAttendance(db, 1, later.id, '2026-11-11')
    expect(attendance.people.find(person => person.employeeId === anna)).toMatchObject({ handEntered: true })
    expect(attendance.absent).toEqual([])
  })

  it('gives no Fortbildung on a Saturday of a booked Mutterschutz (its code is only on working days)', () => {
    makeAbsent('maternity')
    const saved = event({ date: '2026-12-05', start: 540, end: 1020, planTraining: true })
    expect(saved.planEntries!.skipped).toContainEqual({ employeeId: anna, name: 'Anna Muster', reason: 'maternity', dates: ['2026-12-05'] })
    expect(loadEntries(db, { employeeId: anna, from: '2026-12-05', to: '2026-12-05' })).toEqual([])
    expect(loadEntries(db, { employeeId: ben, from: '2026-12-05', to: '2026-12-05' }).map(entry => entry.codeKey)).toEqual(['training'])
  })

  it('Elternzeit over several months, a closure as Urlaub and a Pflichttermin for „Alle“: hidden in the covered months', () => {
    closureIn()
    makeAbsent('parental_leave')
    event({ date: '2026-12-15', start: 540, end: 1020, planTraining: true })
    for (const [year, month] of [[2026, 12], [2027, 1], [2027, 2]] as const) {
      expect(getMonthPlan(db, leitung, 1, year, month, TODAY).longAbsence.hidden).toContain(anna)
    }
    expect(loadEntries(db, { employeeId: anna, from: '2026-12-15', to: '2026-12-15' })).toEqual([])
  })
})

describe('review round 1: a Pflichttermin\'s Fortbildung made before the absence', () => {
  const event = (changes: Partial<CalendarEventInput>) => createCalendarEvent(db, 1, {
    date: '2026-12-15', endDate: null, start: 540, end: 1020, title: 'Erste Hilfe', visibility: 'all', groupIds: [], employeeIds: [],
    requirementTypeId: requirementTypeId(db, 'first_aid'), planTraining: true, ...changes,
  }, { mayRecord: true, mayPlan: true, actor: leitung, now: NOW, today: TODAY })
  const trainingOf = (employeeId: number, date = '2026-12-15') =>
    loadEntries(db, { employeeId, from: date, to: date }).map(entry => entry.codeKey)
  const viewerOf = (kind: Kind) => (kind === 'parental_leave'
    ? { actor: traeger, viewerScope: { facilityId: 1, ownEmployeeId: null } }
    : { actor: leitung, viewerScope: scope })

  it.each(KINDS)('%s: named at the absence, not offered (never ticked) in „Teilnahme bestätigen“, removed on „entfernen“', (kind) => {
    // The reviewer's order: the Pflichttermin with „im Dienstplan eintragen“ first, the absence later.
    const { id } = event({})
    expect(trainingOf(anna)).toEqual(['training'])
    makeAbsent(kind)
    expect(trainingOf(anna)).toEqual(['training'])
    expect(itemOf(kind).conflicts.training.map(entry => entry.date)).toEqual(['2026-12-15'])
    expect(getMonthPlan(db, leitung, 1, 2026, 12, TODAY).longAbsence.hidden).toContain(anna)

    const attendance = getEventAttendance(db, 1, id, '2026-12-16')
    expect(attendance.people.map(person => person.employeeId)).not.toContain(anna)
    expect(attendance.absent.map(person => person.employeeId)).toEqual([anna])
    expect(attendance.people.find(person => person.employeeId === ben)).toMatchObject({ attended: true })
    expect(errorCode(() => confirmEventAttendance(db, 1, id, [anna, ben], '2026-12-16', NOW))).toBe('attendance_person_invalid')

    const { actor, viewerScope } = viewerOf(kind)
    const ref = refOf(itemOf(kind))
    expect(removeLongAbsenceTraining(db, actor, viewerScope, anna, ref, NOW)).toEqual({ removed: 1 })
    // In a booked Mutterschutz the day gets its code back; elsewhere it is empty.
    expect(trainingOf(anna)).toEqual(kind === 'maternity' ? ['maternity'] : [])
    expect(trainingOf(ben)).toEqual(['training'])
    expect(itemOf(kind).conflicts.training).toEqual([])
    expect(removeLongAbsenceTraining(db, actor, viewerScope, anna, ref, NOW)).toEqual({ removed: 0 })
  })

  it('„entfernen“ needs plan.edit and a period the viewer sees, counts as a plan change, and a new sync leaves the day out', () => {
    const { id } = event({})
    const { id: absenceId } = createLongAbsence(db, leitung, scope, anna, { reason: 'sick', start: '2026-11-02', end: null })
    releaseMonth(db, leitung, 1, 2026, 12)
    const ref = refOf(itemOf('sick'))
    const noPlan = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'plan.edit')) }
    expect(errorCode(() => removeLongAbsenceTraining(db, noPlan, scope, anna, ref))).toBe('forbidden')
    expect(errorCode(() => removeLongAbsenceTraining(db, leitung, scope, anna, { ...ref, start: '2026-11-03' }))).toBe('long_absence_not_found')
    expect(errorCode(() => removeLongAbsenceTraining(db, leitung, scope, lea, ref))).toBe('long_absence_own')
    expect(removeLongAbsenceTraining(db, leitung, scope, anna, ref, NOW)).toEqual({ removed: 1 })
    expect(getMonthPlan(db, leitung, 1, 2026, 12, TODAY).admin!.pendingChanges[`${anna}|2026-12-15`]).toBeDefined()
    // Like a removal by hand: even with the absence gone, saving the appointment again does not bring it back.
    deleteLongAbsence(db, scope, absenceId)
    db.transaction(tx => syncEventTraining(tx, leitung, 1, id, { now: NOW, today: TODAY }))
    expect(trainingOf(anna)).toEqual([])
    expect(trainingOf(ben)).toEqual(['training'])
  })

  it('a Fortbildung entered by hand is no Pflichttermin\'s and is not named', () => {
    codeOn(anna, '2026-12-15', 'training', { start: 540, end: 1020 })
    makeAbsent('sick')
    expect(itemOf('sick').conflicts.training).toEqual([])
  })

  it('keeps an explicit earlier confirmation: offered and ticked as confirmed', () => {
    const { id } = event({ date: '2026-11-20' })
    confirmEventAttendance(db, 1, id, [anna, ben], TODAY, NOW)
    makeAbsent('sick') // from 02.11.: away on its only day
    const attendance = getEventAttendance(db, 1, id, TODAY)
    expect(attendance.absent).toEqual([])
    expect(attendance.people.find(person => person.employeeId === anna)).toMatchObject({ attended: true, handEntered: false })
  })

  it('without a confirmation the Fortbildung alone ticks nobody, also once the appointment was confirmed without her', () => {
    const { id } = event({ date: '2026-11-20' })
    makeAbsent('sick')
    expect(getEventAttendance(db, 1, id, TODAY).absent.map(person => person.employeeId)).toEqual([anna])
    confirmEventAttendance(db, 1, id, [ben], TODAY, NOW)
    const after = getEventAttendance(db, 1, id, TODAY)
    expect(after.absent.map(person => person.employeeId)).toEqual([anna])
    expect(after.people.map(person => person.employeeId)).not.toContain(anna)
  })
})

describe('an Elternzeit over New Year with a closure booked before it was entered', () => {
  // Full Elternzeit 01.05.2025–29.02.2028; the Christmas closure (as Urlaub, into January) and a Schließtag in January
  // were booked for her before the Elternzeit was entered, so their entries are still in her cells.
  const WINTER = { startDate: '2026-12-21', endDate: '2027-01-08', label: 'Winter', mode: 'vacation' as const }
  const TEAM = { startDate: '2027-01-11', endDate: '2027-01-11', label: 'Teamtag', mode: 'closure_day' as const }
  function setUp() {
    db.insert(leaveEntitlements).values({ employeeId: anna, year: 2027, days: 30 }).run()
    createClosure(db, leitung, 1, WINTER)
    createClosure(db, leitung, 1, TEAM)
    db.insert(parentalLeaves).values({
      employeeId: anna, childBirthDate: '2025-03-01', start: '2025-05-01', end: '2028-02-29', createdAt: 'x', updatedAt: 'x',
    }).run()
  }
  const keysIn = (from: string, to: string) => codesOn(anna, from, to).map(([, key]) => key)

  it.each(['daily_target', 'timed', 'none'] as const)(
    'hidden in December and January for every viewer, whatever the Anrechnung of Urlaub and Schließtag (%s)', (creditMode) => {
      setUp()
      db.update(absenceCodes).set({ creditMode }).where(eq(absenceCodes.key, 'vacation')).run()
      db.update(absenceCodes).set({ creditMode }).where(eq(absenceCodes.key, 'closure_day')).run()
      // 06.01. is a public holiday of the facility: nothing was booked there.
      expect(keysIn('2027-01-04', '2027-01-11')).toEqual(['vacation', 'vacation', 'vacation', 'vacation', 'closure_day'])
      for (const [year, month] of [[2026, 12], [2027, 1]] as const) {
        for (const viewer of [leitung, noHealth, traeger]) {
          expect(getMonthPlan(db, viewer, 1, year, month, TODAY).longAbsence.hidden).toContain(anna)
        }
        releaseMonth(db, leitung, 1, year, month)
        const staffPlan = getMonthPlan(db, mitarbeiter, 1, year, month, TODAY)
        expect(staffPlan.employees.map(employee => employee.id)).not.toContain(anna)
      }
      // A real duty still keeps her in the plan.
      shiftOn(anna, '2027-01-13')
      expect(getMonthPlan(db, leitung, 1, 2027, 1, TODAY).longAbsence.hidden).not.toContain(anna)
    },
  )

  it('the closure\'s Urlaub counts no leave days (account, closures, carry-over) and is listed as „bitte entfernen“', () => {
    setUp()
    expect(keysIn('2026-12-21', '2026-12-23')).toEqual(['vacation', 'vacation', 'vacation'])
    for (const year of [2026, 2027]) {
      const account = getLeaveAccount(db, anna, year, TODAY)
      expect(account.account).toMatchObject({ taken: 0, planned: 0 })
      // The list names the closures as Urlaub (the Teamtag books no leave).
      expect(account.closures.map(closure => [closure.label, closure.days, closure.closureDays])).toEqual([['Winter', 0, 0]])
    }
    // Nothing of the 30 days of 2026 was used: all of it is carried into 2027.
    expect(getLeaveAccount(db, anna, 2027, TODAY).account.carriedOver).toBe(30)
    const item = itemOf('parental_leave')
    expect(item.start).toBe('2025-05-01')
    expect(item.conflicts.closureLeave.map(entry => entry.date)).toEqual([
      '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30',
      '2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08',
    ])
  })
})

describe('review round 1: closures', () => {
  it('„entfernen“ of a closure\'s Urlaub is idempotent and leaves closure days („Schließtag“) alone', () => {
    closureIn('vacation')
    createClosure(db, leitung, 1, { startDate: '2026-12-28', endDate: '2026-12-30', label: 'Zwischen den Jahren', mode: 'closure_day' })
    makeAbsent('sick')
    const ref = refOf(itemOf('sick'))
    expect(removeLongAbsenceClosureLeave(db, leitung, scope, anna, ref, NOW)).toEqual({ removed: 3 })
    expect(removeLongAbsenceClosureLeave(db, leitung, scope, anna, ref, NOW)).toEqual({ removed: 0 })
    expect(codesOn(anna, '2026-12-28', '2026-12-30').map(([, key]) => key)).toEqual(['closure_day', 'closure_day', 'closure_day'])
  })

  it('names a closure\'s Urlaub from a former facility among the leave („bitte prüfen“)', () => {
    const other = addFacility(db, 'Kita Nord')
    const closureId = db.insert(closures).values({ facilityId: other, startDate: '2026-12-14', endDate: '2026-12-14', label: 'Alt', mode: 'vacation' })
      .returning({ id: closures.id }).get().id
    addEntry(anna, '2026-12-14', { kind: 'code', absenceCodeId: codeId(db, 'vacation'), closureId })
    makeAbsent('sick')
    const conflicts = itemOf('sick').conflicts
    expect(conflicts.leave.map(entry => entry.date)).toEqual(['2026-12-14'])
    expect(conflicts.closureLeave).toEqual([])
  })

  it('„Schutzfristen eintragen“ offers to remove a closure\'s Urlaub in the protection period and does it when ticked', () => {
    closureIn('vacation')
    createClosure(db, leitung, 1, { startDate: '2026-12-28', endDate: '2026-12-30', label: 'Zwischen den Jahren', mode: 'closure_day' })
    const maternityScope = { facilityId: 1, ownEmployeeId: lea }
    const caseId = createMaternityCase(db, leitung, maternityScope, anna, {
      notifiedOn: '2026-05-04', expectedBirth: '2026-11-16', actualBirth: null, extendedAfter: false, breastfeedingUntil: null,
      authorityNotifiedOn: null, riskAssessmentOn: null, employmentBan: 'none', banFrom: null, banTo: null, banNote: '', endedOn: null,
    }, TODAY)
    expect(getEmployeeMaternity(db, leitung, maternityScope, anna).cases[0]!.closureLeave).toEqual({ protection: 3, ban: 0 })
    const planned = getLeaveAccount(db, anna, 2026, TODAY).account.planned
    const noPlan = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'plan.edit')) }
    expect(errorCode(() => bookMaternity(db, noPlan, maternityScope, caseId, 'protection', true, { removeClosureLeave: true }))).toBe('forbidden')
    expect(bookMaternity(db, leitung, maternityScope, caseId, 'protection', true, { removeClosureLeave: true, now: NOW }))
      .toMatchObject({ removedClosureLeave: 3 })
    expect(codesOn(anna, CLOSURE[0]!, CLOSURE.at(-1)!).map(([, key]) => key)).toEqual(['maternity', 'maternity', 'maternity'])
    expect(codesOn(anna, '2026-12-28', '2026-12-30').map(([, key]) => key)).toEqual(['closure_day', 'closure_day', 'closure_day'])
    expect(getLeaveAccount(db, anna, 2026, TODAY).account.planned).toBe(planned - 3)
    expect(getEmployeeMaternity(db, leitung, maternityScope, anna).cases[0]!.closureLeave).toEqual({ protection: 0, ban: 0 })
    expect(itemOf('maternity').conflicts.closureLeave).toEqual([])
    // Ben's closure stays.
    expect(codesOn(ben, CLOSURE[0]!, CLOSURE.at(-1)!).map(([, key]) => key)).toEqual(['vacation', 'vacation', 'vacation'])
  })

  it('unticked, the closure\'s Urlaub stays and is named at the absence', () => {
    closureIn('vacation')
    makeAbsent('maternity') // books without removeClosureLeave
    expect(codesOn(anna, CLOSURE[0]!, CLOSURE.at(-1)!).map(([, key]) => key)).toEqual(['vacation', 'vacation', 'vacation'])
    expect(itemOf('maternity').conflicts.closureLeave.map(entry => entry.date)).toEqual(CLOSURE)
  })
})
