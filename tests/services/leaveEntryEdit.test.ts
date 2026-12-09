import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEventEmployees, calendarEvents, changeLog, entries } from '../../server/db/schema'
import { leaveEntryReplaceSchema } from '../../server/schemas'
import { eventAudienceOf } from '../../server/services/calendar'
import { createClosure } from '../../server/services/closures'
import { setEntitlement } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount, getLeaveOverview } from '../../server/services/leave'
import { createLongAbsence } from '../../server/services/longAbsence'
import { bookMaternity, createMaternityCase } from '../../server/services/maternity'
import { createParentalLeave } from '../../server/services/parentalLeave'
import { enterLeave, removeLeave, replaceLeave, type ListedPeriod } from '../../server/services/leaveEntries'
import { createLeaveRequest, decideLeaveRequest, setLeaveModule } from '../../server/services/leaveRequests'
import { getLeaveYearList } from '../../server/services/leaveYearList'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { creditsTargetOnly, dayCredit } from '../../shared/domain/balance'
import type { AbsenceEntryKind, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, codeId, createTestDb, makePlanner, templateId } from '../helpers/fixtures'

const today = '2026-11-19'
const now = new Date('2026-11-19T10:00:00Z')

function failure(fn: () => unknown): { code: string; status: number; details?: Record<string, unknown> } | null {
  try {
    fn()
    return null
  }
  catch (error) {
    const { code, statusCode, details } = error as { code: string; statusCode: number; details?: Record<string, unknown> }
    return { code, status: statusCode, details }
  }
}

describe('„Bearbeiten“ of an entered period, Fortbildung and Schule in „Abwesenheit eintragen“', () => {
  let db: Db
  let provider: SessionUser
  let leitung: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    provider = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
  })
  const enter = (from: string, to: string, kind: AbsenceEntryKind = 'vacation', overwrite = false, employeeId = anna) =>
    enterLeave(db, leitung, 1, employeeId, { from, to, kind, overwrite }, now)
  const replace = (old: ListedPeriod, from: string, to: string, kind: AbsenceEntryKind = 'vacation', overwrite = false,
    actor = leitung, employeeId = anna) => replaceLeave(db, actor, 1, employeeId, { old, from, to, kind, overwrite }, now)
  const days = (employeeId = anna) => loadEntries(db, { employeeId }).map(entry => [entry.date, entry.codeKey])
  const ids = (employeeId = anna) => loadEntries(db, { employeeId }).map(entry => entry.id)
  const vacation = (from: string, to: string): ListedPeriod => ({ from, to, kind: 'vacation' })

  describe('Bearbeiten', () => {
    it('shortens, lengthens and shifts a period; days that stay keep their entries', () => {
      // Mo 23.11. – Fr 27.11.
      enter('2026-11-23', '2026-11-27')
      const before = ids()
      expect(replace(vacation('2026-11-23', '2026-11-27'), '2026-11-23', '2026-11-25')).toEqual({ booked: 0, keptAbsences: 0, freed: 2 })
      expect(days().map(([date]) => date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25'])
      expect(ids()).toEqual(before.slice(0, 3))

      expect(replace(vacation('2026-11-23', '2026-11-25'), '2026-11-23', '2026-11-30')).toEqual({ booked: 3, keptAbsences: 0, freed: 0 })
      expect(days().map(([date]) => date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30'])

      // Shifted: 23.–30. → 25.11.–1.12.
      expect(replace(vacation('2026-11-23', '2026-11-30'), '2026-11-25', '2026-12-01')).toEqual({ booked: 1, keptAbsences: 0, freed: 2 })
      expect(days().map(([date]) => date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01'])
      expect(getLeaveAccount(db, anna, 2026, today).entryRanges).toEqual([{ kind: 'vacation', from: '2026-11-25', to: '2026-12-01', days: 5 }])
    })

    it('changes the kind (Urlaub → ÜF, → Fortbildung): the leave account follows the plan', () => {
      setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
      enter('2026-11-23', '2026-11-25')
      expect(getLeaveAccount(db, anna, 2026, today).account).toMatchObject({ planned: 3, available: 27 })
      expect(replace(vacation('2026-11-23', '2026-11-25'), '2026-11-23', '2026-11-25', 'overtime_off')).toEqual({ booked: 3, keptAbsences: 0, freed: 0 })
      expect(days()).toEqual([['2026-11-23', 'overtime_off'], ['2026-11-24', 'overtime_off'], ['2026-11-25', 'overtime_off']])
      expect(getLeaveAccount(db, anna, 2026, today).account).toMatchObject({ planned: 0, available: 30 })
      // ÜF 23.–25. → Fortbildung on the 24th only (a single day).
      expect(replace({ from: '2026-11-23', to: '2026-11-25', kind: 'overtime_off' }, '2026-11-24', '2026-11-24', 'training'))
        .toEqual({ booked: 1, keptAbsences: 0, freed: 2 })
      expect(days()).toEqual([['2026-11-24', 'training']])
    })

    it('keeps the closure bookings of the old period, as „Entfernen“ does', () => {
      createClosure(db, provider, 1, { startDate: '2026-11-16', endDate: '2026-11-18', label: 'Fortbildungstage', mode: 'vacation' })
      enter('2026-11-19', '2026-11-20')
      expect(replace(vacation('2026-11-16', '2026-11-20'), '2026-11-20', '2026-11-20')).toEqual({ booked: 0, keptAbsences: 0, freed: 1 })
      const rows = db.select().from(entries).where(eq(entries.employeeId, anna)).all().map(row => [row.date, row.closureId !== null]).sort()
      expect(rows).toEqual([['2026-11-16', true], ['2026-11-17', true], ['2026-11-18', true], ['2026-11-20', false]])
    })

    it('asks before replacing duties and changes nothing without the confirmation; then replaces', () => {
      enter('2026-11-23', '2026-11-25')
      applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-26' }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
      const before = loadEntries(db, { employeeId: anna })
      // Shifted onto the duty: refused as a whole, the old days are still there.
      expect(failure(() => replace(vacation('2026-11-23', '2026-11-25'), '2026-11-26', '2026-11-27'))).toEqual({
        status: 409, code: 'cells_occupied', details: { days: 1, entries: false },
      })
      expect(loadEntries(db, { employeeId: anna })).toEqual(before)
      expect(replace(vacation('2026-11-23', '2026-11-25'), '2026-11-26', '2026-11-27', 'vacation', true)).toEqual({ booked: 2, keptAbsences: 0, freed: 3 })
      expect(days()).toEqual([['2026-11-26', 'vacation'], ['2026-11-27', 'vacation']])
    })

    it('keeps other absences as entering does, and leaves the old period intact on any refusal', () => {
      enter('2026-11-23', '2026-11-25')
      applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-26' }], 'replace', { kind: 'code', codeId: codeId(db, 'sick') })
      expect(replace(vacation('2026-11-23', '2026-11-25'), '2026-11-23', '2026-11-26')).toEqual({ booked: 0, keptAbsences: 1, freed: 0 })
      const before = loadEntries(db, { employeeId: anna })
      // Weekend only, before the employment, reversed: nothing changes.
      expect(failure(() => replace(vacation('2026-11-23', '2026-11-25'), '2026-11-28', '2026-11-29'))).toMatchObject({ status: 400, code: 'no_leave_days' })
      expect(failure(() => replace(vacation('2026-11-23', '2026-11-25'), '2026-11-25', '2026-11-23'))).toMatchObject({ status: 400, code: 'invalid_range' })
      expect(failure(() => replace(vacation('2026-11-25', '2026-11-23'), '2026-11-23', '2026-11-24'))).toMatchObject({ status: 400, code: 'invalid_range' })
      const carla = addEmployee(db, 'Carla', { validFrom: '2026-11-25' })
      enter('2026-11-25', '2026-11-26', 'vacation', false, carla)
      const carlaBefore = loadEntries(db, { employeeId: carla })
      expect(failure(() => replace(vacation('2026-11-25', '2026-11-26'), '2026-11-24', '2026-11-26', 'vacation', false, leitung, carla)))
        .toMatchObject({ status: 400, code: 'leave_before_employment' })
      expect(loadEntries(db, { employeeId: anna })).toEqual(before)
      expect(loadEntries(db, { employeeId: carla })).toEqual(carlaBefore)
    })

    it('is refused for the own employee (except for the Träger) and for employees of another facility', () => {
      const lena = addEmployee(db, 'Lena')
      const leitungLena = addUser(db, 'leitung-lena', 'admin', lena)
      enter('2026-11-23', '2026-11-24', 'vacation', false, lena)
      expect(failure(() => replace(vacation('2026-11-23', '2026-11-24'), '2026-11-23', '2026-11-23', 'vacation', false, leitungLena, lena)))
        .toMatchObject({ status: 403, code: 'own_leave_entry' })
      expect(days(lena)).toEqual([['2026-11-23', 'vacation'], ['2026-11-24', 'vacation']])
      const tom = addEmployee(db, 'Tom')
      const traegerTom = addUser(db, 'traeger-tom', 'provider', tom)
      enter('2026-11-23', '2026-11-24', 'vacation', false, tom)
      expect(replace(vacation('2026-11-23', '2026-11-24'), '2026-11-23', '2026-11-23', 'vacation', false, traegerTom, tom).freed).toBe(1)
      const krippe = addFacility(db, 'Krippe')
      const kurt = addEmployee(db, 'Kurt', { facilityId: krippe })
      expect(failure(() => replace(vacation('2026-11-23', '2026-11-24'), '2026-11-23', '2026-11-23', 'vacation', false, leitung, kurt)))
        .toMatchObject({ status: 404, code: 'employee_not_found' })
    })

    it('leaves an entry with a time inside the new period as it is (same kind), asks before replacing it (other kind)', () => {
      enter('2026-11-23', '2026-11-27', 'overtime_off')
      applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-25' }], 'replace', { kind: 'code', codeId: codeId(db, 'overtime_off'), start: 780, end: 1020 })
      const timed = () => loadEntries(db, { employeeId: anna, from: '2026-11-25', to: '2026-11-25' }).map(entry => [entry.codeKey, entry.start, entry.end])
      const off = (from: string, to: string): ListedPeriod => ({ from, to, kind: 'overtime_off' })
      expect(getLeaveAccount(db, anna, 2026, today).entryRanges).toEqual([{ kind: 'overtime_off', from: '2026-11-23', to: '2026-11-27', days: 5 }])
      expect(replace(off('2026-11-23', '2026-11-27'), '2026-11-23', '2026-11-26', 'overtime_off')).toEqual({ booked: 0, keptAbsences: 0, freed: 1 })
      expect(timed()).toEqual([['overtime_off', 780, 1020]])
      const before = loadEntries(db, { employeeId: anna })
      expect(failure(() => replace(off('2026-11-23', '2026-11-26'), '2026-11-23', '2026-11-26', 'vacation'))).toEqual({
        status: 409, code: 'cells_occupied', details: { days: 1, entries: true },
      })
      expect(loadEntries(db, { employeeId: anna })).toEqual(before)
      // Dropped from the period it goes as „Entfernen“ takes it.
      expect(replace(off('2026-11-23', '2026-11-26'), '2026-11-23', '2026-11-24', 'overtime_off').freed).toBe(2)
      expect(timed()).toEqual([])
    })

    it('takes no `timed` for the old period (the list never offers „Bearbeiten“ there)', () => {
      const body = leaveEntryReplaceSchema.parse({
        from: '2026-11-23', to: '2026-11-24', kind: 'training', old: { from: '2026-11-23', to: '2026-11-24', kind: 'training', timed: true },
      })
      expect(body.old).toEqual({ from: '2026-11-23', to: '2026-11-24', kind: 'training' })
      expect(body.overwrite).toBe(false)
    })

    it('logs a released month like „Entfernen“ and „Eintragen“ one after the other', () => {
      releaseMonth(db, leitung, 1, 2026, 11, new Date('2026-10-30T10:00:00Z'))
      enter('2026-11-23', '2026-11-24')
      replace(vacation('2026-11-23', '2026-11-24'), '2026-11-24', '2026-11-24', 'overtime_off')
      const log = db.select().from(changeLog).where(eq(changeLog.employeeId, anna)).all().map(row => [row.date, row.before, row.after])
      expect(log).toEqual([
        ['2026-11-23', '—', 'Urlaub'], ['2026-11-24', '—', 'Urlaub'],
        ['2026-11-23', 'Urlaub', '—'], ['2026-11-24', 'Urlaub', '—'], ['2026-11-24', '—', 'ÜF'],
      ])
    })
  })

  describe('Fortbildung and Schule', () => {
    it('books whole days without time on working days only; they credit the daily target and take no leave', () => {
      setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
      // Mo 2.11. – So 8.11.: five working days.
      expect(enter('2026-11-02', '2026-11-08', 'training')).toEqual({ booked: 5, keptAbsences: 0 })
      expect(enter('2026-11-09', '2026-11-09', 'school')).toEqual({ booked: 1, keptAbsences: 0 })
      const written = db.select().from(entries).where(eq(entries.employeeId, anna)).all()
      expect(written.map(row => [row.start, row.end, row.fullCredit, row.calendarEventId])).toEqual(Array(6).fill([null, null, false, null]))
      for (const date of ['2026-11-02', '2026-11-09']) {
        const day = loadEntries(db, { employeeId: anna, from: date, to: date })
        expect(creditsTargetOnly(day)).toBe(true)
        expect(dayCredit(day, 468)).toBe(468)
      }
      const account = getLeaveAccount(db, anna, 2026, today)
      expect(account.account).toMatchObject({ taken: 0, planned: 0, available: 30 })
      expect(account.entryRanges).toEqual([
        { kind: 'training', from: '2026-11-02', to: '2026-11-06', days: 5 },
        { kind: 'school', from: '2026-11-09', to: '2026-11-09', days: 1 },
      ])
      expect(failure(() => enter('2026-11-07', '2026-11-08', 'school'))).toMatchObject({ status: 400, code: 'no_leave_days' })
    })

    it('keeps leave and other absences (never replaced silently) and asks before replacing duties', () => {
      enter('2026-11-24', '2026-11-24')
      applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-25' }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
      expect(failure(() => enter('2026-11-23', '2026-11-25', 'training'))).toEqual({
        status: 409, code: 'cells_occupied', details: { days: 1, entries: false },
      })
      expect(days()).toEqual([['2026-11-24', 'vacation'], ['2026-11-25', null]])
      expect(enter('2026-11-23', '2026-11-25', 'training', true)).toEqual({ booked: 2, keptAbsences: 1 })
      expect(days()).toEqual([['2026-11-23', 'training'], ['2026-11-24', 'vacation'], ['2026-11-25', 'training']])
    })

    it('lists an appointment\'s Fortbildung read-only and never touches it when entering, editing or removing', () => {
      const event = db.insert(calendarEvents).values({ date: '2026-11-04', title: 'Erste Hilfe', facilityId: 1, planTraining: true })
        .returning({ id: calendarEvents.id }).get().id
      const linked = db.insert(entries).values({
        employeeId: anna, date: '2026-11-04', kind: 'code', absenceCodeId: codeId(db, 'training'), start: 540, end: 960,
        calendarEventId: event, updatedAt: now.toISOString(),
      }).returning().get()
      const linkedRow = () => db.select().from(entries).where(eq(entries.id, linked.id)).get()

      expect(enter('2026-11-02', '2026-11-06', 'training')).toEqual({ booked: 4, keptAbsences: 1 })
      expect(enter('2026-11-04', '2026-11-04', 'vacation')).toEqual({ booked: 0, keptAbsences: 1 })
      expect(linkedRow()).toEqual(linked)
      expect(getLeaveAccount(db, anna, 2026, today, false, eventAudienceOf(db, leitung)).entryRanges).toEqual([
        { kind: 'training', from: '2026-11-02', to: '2026-11-03', days: 2 },
        { kind: 'training', from: '2026-11-04', to: '2026-11-04', days: 1, fromEvent: { id: event, title: 'Erste Hilfe' } },
        { kind: 'training', from: '2026-11-05', to: '2026-11-06', days: 2 },
      ])
      // The neighbouring period moved over the appointment's day: that day stays the appointment's.
      expect(replace({ from: '2026-11-05', to: '2026-11-06', kind: 'training' }, '2026-11-04', '2026-11-05', 'training'))
        .toEqual({ booked: 0, keptAbsences: 1, freed: 1 })
      expect(replace({ from: '2026-11-02', to: '2026-11-03', kind: 'training' }, '2026-11-02', '2026-11-03', 'school'))
        .toEqual({ booked: 2, keptAbsences: 0, freed: 0 })
      // Removing over the whole week leaves it too (and so does a period listed with the appointment's dates).
      expect(removeLeave(db, leitung, 1, anna, { from: '2026-11-02', to: '2026-11-06', kind: 'training' }, now)).toEqual({ removed: 1, keptClosureDays: 0 })
      expect(removeLeave(db, leitung, 1, anna, { from: '2026-11-04', to: '2026-11-04', kind: 'training', timed: true }, now).removed).toBe(0)
      expect(linkedRow()).toEqual(linked)
      expect(days()).toEqual([['2026-11-02', 'school'], ['2026-11-03', 'school'], ['2026-11-04', 'training']])
    })

    it('lists a Fortbildung with a time apart and keeps it when entering or removing the days without time', () => {
      applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-10' }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), start: 540, end: 720 })
      expect(enter('2026-11-09', '2026-11-11', 'training')).toEqual({ booked: 2, keptAbsences: 1 })
      expect(getLeaveAccount(db, anna, 2026, today).entryRanges).toEqual([
        { kind: 'training', from: '2026-11-09', to: '2026-11-09', days: 1 },
        { kind: 'training', from: '2026-11-10', to: '2026-11-10', days: 1, timed: true },
        { kind: 'training', from: '2026-11-11', to: '2026-11-11', days: 1 },
      ])
      expect(removeLeave(db, leitung, 1, anna, { from: '2026-11-09', to: '2026-11-11', kind: 'training' }, now).removed).toBe(2)
      expect(loadEntries(db, { employeeId: anna }).map(entry => [entry.date, entry.start])).toEqual([['2026-11-10', 540]])
      expect(removeLeave(db, leitung, 1, anna, { from: '2026-11-10', to: '2026-11-10', kind: 'training', timed: true }, now).removed).toBe(1)
      expect(days()).toEqual([])
    })

    it('names the appointment only to viewers who see it in the calendar', () => {
      const event = db.insert(calendarEvents).values({ date: '2026-11-04', title: 'Nachschulung', facilityId: 1, planTraining: true, visibility: 'employees' })
        .returning({ id: calendarEvents.id }).get().id
      db.insert(calendarEventEmployees).values({ eventId: event, employeeId: anna }).run()
      db.insert(entries).values({
        employeeId: anna, date: '2026-11-04', kind: 'code', absenceCodeId: codeId(db, 'training'), calendarEventId: event, updatedAt: now.toISOString(),
      }).run()
      const ben = addEmployee(db, 'Ben')
      const benUser = addUser(db, 'ben', 'observer', ben)
      const annaUser = addUser(db, 'anna', 'observer', anna)
      const titleFor = (audience: Parameters<typeof getLeaveOverview>[5]) =>
        getLeaveOverview(db, 1, 2026, today, false, audience).find(row => row.employeeId === anna)!.entryRanges[0]!.fromEvent
      expect(titleFor(eventAudienceOf(db, leitung))).toEqual({ id: event, title: 'Nachschulung' })
      expect(titleFor(eventAudienceOf(db, benUser))).toEqual({ id: event, title: '' })
      expect(titleFor(null)).toEqual({ id: event, title: '' })
      expect(getLeaveAccount(db, anna, 2026, today, true, eventAudienceOf(db, annaUser)).entryRanges[0]!.fromEvent)
        .toEqual({ id: event, title: 'Nachschulung' })
    })

    it('are no leave days under Langzeitkrank or in an Elternzeit without part time', () => {
      createLongAbsence(db, leitung, { facilityId: 1, ownEmployeeId: null }, anna, { reason: 'sick', start: '2026-12-07', end: '2026-12-11' })
      expect(failure(() => enter('2026-12-07', '2026-12-11', 'training'))).toMatchObject({ status: 400, code: 'no_leave_days' })
      createParentalLeave(db, provider, 1, anna, {
        childId: null, childBirthDate: '2026-11-16', start: '2027-01-12', end: '2028-01-11', partTimeWeeklyMinutes: null, reduceLeave: false, note: '',
      })
      expect(failure(() => enter('2027-01-12', '2027-01-15', 'school'))).toMatchObject({ status: 400, code: 'no_leave_days' })
      expect(days()).toEqual([])
    })

    it('are replaced by a Schutzfrist entered later after the same question as duties; an appointment\'s stays', () => {
      const scope = { facilityId: 1, ownEmployeeId: null }
      // Expected birth Mo 16.11.2026: protected 05.10.2026 – 11.01.2027.
      const id = createMaternityCase(db, leitung, scope, anna, {
        notifiedOn: '2026-05-04', expectedBirth: '2026-11-16', actualBirth: null, extendedAfter: false, breastfeedingUntil: null,
        authorityNotifiedOn: null, riskAssessmentOn: null, employmentBan: 'none', banFrom: null, banTo: null, banNote: '', endedOn: null,
      }, today)
      expect(enter('2026-12-01', '2026-12-02', 'school')).toEqual({ booked: 2, keptAbsences: 0 })
      const event = db.insert(calendarEvents).values({ date: '2026-12-03', title: 'Erste Hilfe', facilityId: 1, planTraining: true })
        .returning({ id: calendarEvents.id }).get().id
      db.insert(entries).values({
        employeeId: anna, date: '2026-12-03', kind: 'code', absenceCodeId: codeId(db, 'training'), calendarEventId: event, updatedAt: now.toISOString(),
      }).run()
      expect(failure(() => bookMaternity(db, leitung, scope, id, 'protection', false))).toEqual({
        status: 409, code: 'cells_occupied', details: { days: 2, entries: true, leaveDays: 0 },
      })
      expect(bookMaternity(db, leitung, scope, id, 'protection', true).keptAbsences).toBe(1)
      expect(loadEntries(db, { employeeId: anna, from: '2026-12-01', to: '2026-12-03' }).map(entry => [entry.date, entry.codeKey]))
        .toEqual([['2026-12-01', 'maternity'], ['2026-12-02', 'maternity'], ['2026-12-03', 'training']])
    })

    it('keeps Fortbildung and Schule out of the leave lists; an edited approved request keeps its request', () => {
      setLeaveModule(db, { enabled: true, plannerIds: [] })
      makePlanner(db, leitung)
      const annaUser = addUser(db, 'anna', 'observer', anna)
      const id = createLeaveRequest(db, annaUser, { from: '2026-11-23', to: '2026-11-25', note: '' }, today, now)
      decideLeaveRequest(db, leitung, 1, id, { approve: true, note: '', overwrite: false }, now)
      enter('2026-11-02', '2026-11-03', 'training')
      enter('2026-11-04', '2026-11-04', 'school')
      replace(vacation('2026-11-23', '2026-11-25'), '2026-11-23', '2026-11-24')
      const rows = db.select().from(entries).where(and(eq(entries.employeeId, anna), eq(entries.absenceCodeId, codeId(db, 'vacation')))).all()
      expect(rows.map(row => row.date)).toEqual(['2026-11-23', '2026-11-24'])
      expect(getLeaveAccount(db, anna, 2026, today).ranges).toEqual([{ from: '2026-11-23', to: '2026-11-24', days: 2 }])
      const list = getLeaveYearList(db, leitung, 1, 2026, { employeeId: anna }, today)
      expect(list.people[0]!.ranges).toMatchObject([{ kind: 'vacation', from: '2026-11-23', to: '2026-11-24', origin: 'request', requestId: id }])
      expect(list.requests).toMatchObject([{ id, status: 'approved', startDate: '2026-11-23', endDate: '2026-11-25' }])
    })
  })
})
