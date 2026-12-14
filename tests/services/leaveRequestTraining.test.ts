import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, entries } from '../../server/db/schema'
import { leaveRangeQuery, leaveRequestSchema, leaveYearListQuery } from '../../server/schemas'
import { setEntitlement } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { removeLeave } from '../../server/services/leaveEntries'
import {
  calendarLeaveRequests, createLeaveRequest, decideLeaveRequest, getLeavePlanning, listMyLeaveRequests, listOpenRequests,
  ownLeaveHints, previewLeaveRequest, setLeaveModule, setMaxConcurrent, withdrawLeaveRequest,
} from '../../server/services/leaveRequests'
import { getLeaveYearList } from '../../server/services/leaveYearList'
import { loadClosures, loadEmployee, loadEntries } from '../../server/services/queries'
import { creditsTargetOnly, dayCredit } from '../../shared/domain/balance'
import type { LeaveRequestKind, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, errorCode, makePlanner, templateId } from '../helpers/fixtures'

const today = '2026-10-07'
const now = new Date('2026-10-07T10:00:00Z')

describe('Fortbildung and Schule requested under „Mein Urlaub“', () => {
  let db: Db
  let leitung: SessionUser
  let anna: number
  let berta: number
  let annaUser: SessionUser
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    annaUser = addUser(db, 'anna', 'observer', anna)
    setLeaveModule(db, { enabled: true, plannerIds: [] })
    makePlanner(db, leitung)
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
  })
  const request = (kind: LeaveRequestKind, from: string, to: string) =>
    createLeaveRequest(db, annaUser, { from, to, note: '', kind }, today, now)
  const approve = (id: number, overwrite = false) => decideLeaveRequest(db, leitung, 1, id, { approve: true, note: '', overwrite }, now)
  const days = () => loadEntries(db, { employeeId: anna }).map(entry => [entry.date, entry.codeKey])

  it('accepts the new kinds in the schemas and nothing else', () => {
    const body = { from: '2026-11-02', to: '2026-11-03', note: '' }
    for (const kind of ['vacation', 'overtime_off', 'training', 'school']) {
      expect(leaveRequestSchema.parse({ ...body, kind }).kind).toBe(kind)
      expect(leaveRangeQuery.parse({ from: body.from, to: body.to, kind }).kind).toBe(kind)
    }
    expect(leaveRequestSchema.parse(body).kind).toBe('vacation')
    for (const kind of ['special_leave', 'sick', 'Fortbildung', '']) {
      expect(leaveRequestSchema.safeParse({ ...body, kind }).success, kind).toBe(false)
    }
  })

  it('previews the working days only (no leave, no balance) and lists the request with its kind', () => {
    // Mo 2.11. – So 8.11.: five working days.
    expect(previewLeaveRequest(db, annaUser, '2026-11-02', '2026-11-08', today, 'training'))
      .toEqual({ workdays: 5, availableAfter: null, overLimitDates: [] })
    expect(previewLeaveRequest(db, annaUser, '2026-11-09', '2026-11-09', today, 'school'))
      .toEqual({ workdays: 1, availableAfter: null, overLimitDates: [] })
    expect(errorCode(() => previewLeaveRequest(db, annaUser, '2026-11-07', '2026-11-08', today, 'school'))).toBe('no_leave_days')
    const training = request('training', '2026-11-02', '2026-11-08')
    const school = request('school', '2026-11-09', '2026-11-09')
    expect(listMyLeaveRequests(db, annaUser, today)).toMatchObject([
      { id: school, kind: 'school', status: 'open', workdays: 1 },
      { id: training, kind: 'training', status: 'open', workdays: 5 },
    ])
    // An open Fortbildung request leaves the leave untouched (the Urlaub preview still has all 30 days).
    expect(previewLeaveRequest(db, annaUser, '2026-11-16', '2026-11-16', today).availableAfter).toBe(29)
    expect(errorCode(() => request('vacation', '2026-11-06', '2026-11-10'))).toBe('leave_request_overlaps')
    expect(errorCode(() => request('training', '2026-10-01', '2026-10-02'))).toBe('leave_in_past')
  })

  it('is decided by the planners like Urlaub: open list, year calendar, menu count', () => {
    const id = request('training', '2026-11-02', '2026-11-04')
    expect(listOpenRequests(db, leitung, 1)).toMatchObject([{ id, kind: 'training', workdays: 3, overLimitDates: [] }])
    expect(calendarLeaveRequests(db, leitung, 1, 2026)?.requests).toMatchObject([
      { id, kind: 'training', workdays: 3, dates: ['2026-11-02', '2026-11-03', '2026-11-04'] },
    ])
    expect(getLeavePlanning(db, leitung, 1, 2026).openRequests.map(open => open.id)).toEqual([id])
    // The person's own plan shows it as „Fortbildung beantragt“.
    const employee = loadEmployee(db, anna)!
    const hints = ownLeaveHints(db, employee, loadClosures(db, 1), '2026-11-01', '2026-11-30', () => [])
    expect(hints.get('2026-11-03')).toEqual({ status: 'open', kind: 'training' })
  })

  it('never counts as on leave for the limit, open or approved', () => {
    setMaxConcurrent(db, leitung, 1, 1)
    applyToCells(db, leitung, 1, [{ employeeId: berta, date: '2026-11-03' }], 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })
    const id = request('school', '2026-11-02', '2026-11-04')
    expect(listOpenRequests(db, leitung, 1)).toMatchObject([{ id, overLimitDates: [] }])
    const planning = getLeavePlanning(db, leitung, 1, 2026)
    expect([planning.counts['2026-11-02'], planning.counts['2026-11-03']]).toEqual([undefined, 1])
    expect(planning.calendar.days[anna]?.['2026-11-02']).toBeUndefined()
    expect(calendarLeaveRequests(db, leitung, 1, 2026)?.overLimit).toEqual({})
    approve(id)
    expect(getLeavePlanning(db, leitung, 1, 2026).counts['2026-11-02']).toBeUndefined()
  })

  it('books whole days without time on working days on approval, as „Abwesenheit eintragen“ does: day credit, no leave', () => {
    // Mo 2.11. – So 8.11.; Mi 4.11. a duty (asked about), Do 5.11. sick (kept).
    const id = request('training', '2026-11-02', '2026-11-08')
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-04' }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-05' }], 'replace', { kind: 'code', codeId: codeId(db, 'sick') })
    expect(errorCode(() => approve(id))).toBe('cells_occupied')
    expect(listMyLeaveRequests(db, annaUser, today)[0]!.status).toBe('open')
    expect(approve(id, true)).toEqual({ keptAbsences: 1 })
    expect(days()).toEqual([
      ['2026-11-02', 'training'], ['2026-11-03', 'training'], ['2026-11-04', 'training'], ['2026-11-05', 'sick'],
      ['2026-11-06', 'training'],
    ])
    const written = db.select().from(entries).where(eq(entries.absenceCodeId, codeId(db, 'training'))).all()
    expect(written.map(row => [row.start, row.end, row.fullCredit, row.calendarEventId])).toEqual(Array(4).fill([null, null, false, null]))
    const day = loadEntries(db, { employeeId: anna, from: '2026-11-02', to: '2026-11-02' })
    expect(creditsTargetOnly(day)).toBe(true)
    expect(dayCredit(day, 468)).toBe(468)
    const account = getLeaveAccount(db, anna, 2026, today)
    expect(account.account).toMatchObject({ taken: 0, planned: 0, available: 30 })
    expect(account.ranges).toEqual([])
    expect(listMyLeaveRequests(db, annaUser, today)[0]).toMatchObject({ kind: 'training', status: 'approved', workdays: 5 })
    // Not in the leave lists: no „Urlaubstage“, the request itself is listed with its kind.
    const list = getLeaveYearList(db, leitung, 1, 2026, { employeeId: anna }, today)
    expect(list.people[0]!.ranges).toEqual([])
    expect(list.requests).toMatchObject([{ id, kind: 'training', status: 'approved' }])
  })

  it('keeps an appointment\'s Fortbildung and one with a time, as „Abwesenheit eintragen“ does; Schule writes Schule', () => {
    const event = db.insert(calendarEvents).values({ date: '2026-11-03', title: 'Erste Hilfe', facilityId: 1, planTraining: true })
      .returning({ id: calendarEvents.id }).get().id
    db.insert(entries).values({
      employeeId: anna, date: '2026-11-03', kind: 'code', absenceCodeId: codeId(db, 'training'), start: 540, end: 960,
      calendarEventId: event, updatedAt: now.toISOString(),
    }).run()
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-04' }], 'replace', { kind: 'code', codeId: codeId(db, 'training'), start: 540, end: 720 })
    const training = request('training', '2026-11-02', '2026-11-04')
    expect(approve(training)).toEqual({ keptAbsences: 2 })
    expect(loadEntries(db, { employeeId: anna }).map(entry => [entry.date, entry.codeKey, entry.start])).toEqual([
      ['2026-11-02', 'training', null], ['2026-11-03', 'training', 540], ['2026-11-04', 'training', 540],
    ])
    const school = request('school', '2026-11-09', '2026-11-10')
    expect(approve(school)).toEqual({ keptAbsences: 0 })
    expect(days().slice(3)).toEqual([['2026-11-09', 'school'], ['2026-11-10', 'school']])
  })

  it('filters „Alle Anträge und Urlaube“ by Fortbildung and Schule: their requests only, no leave days', () => {
    expect(leaveYearListQuery.parse({ year: '2026', kind: 'school' }).kind).toBe('school')
    expect(leaveYearListQuery.safeParse({ year: '2026', kind: 'sick' }).success).toBe(false)
    const vacation = request('vacation', '2026-11-23', '2026-11-24')
    approve(vacation)
    const training = request('training', '2026-11-02', '2026-11-03')
    approve(training)
    const school = request('school', '2026-11-09', '2026-11-09')
    const list = (kind: 'vacation' | 'training' | 'school') => getLeaveYearList(db, leitung, 1, 2026, { kind }, today)
    expect(list('training').requests.map(item => item.id)).toEqual([training])
    expect(list('training').people).toEqual([])
    expect(list('school').requests.map(item => item.id)).toEqual([school])
    expect(list('vacation').requests.map(item => item.id)).toEqual([vacation])
    expect(list('vacation').people.map(person => person.ranges.map(range => range.kind))).toEqual([['vacation']])
  })

  it('rejects without writing anything', () => {
    const id = request('school', '2026-11-02', '2026-11-03')
    expect(decideLeaveRequest(db, leitung, 1, id, { approve: false, note: 'Kein Platz', overwrite: false }, now)).toEqual({ keptAbsences: 0 })
    expect(listMyLeaveRequests(db, annaUser, today)[0]).toMatchObject({ status: 'rejected', decisionNote: 'Kein Platz' })
    expect(days()).toEqual([])
  })

  it('is withdrawn only while open; after approval the Leitung removes the days like ÜF (the request stays approved)', () => {
    const open = request('training', '2026-11-16', '2026-11-16')
    withdrawLeaveRequest(db, annaUser, open, now)
    expect(listMyLeaveRequests(db, annaUser, today)[0]!.status).toBe('withdrawn')
    const id = request('training', '2026-11-02', '2026-11-03')
    approve(id)
    expect(errorCode(() => withdrawLeaveRequest(db, annaUser, id, now))).toBe('leave_request_decided')
    expect(removeLeave(db, leitung, 1, anna, { from: '2026-11-02', to: '2026-11-03', kind: 'training' }, now)).toEqual({ removed: 2, keptClosureDays: 0 })
    expect(days()).toEqual([])
    expect(listMyLeaveRequests(db, annaUser, today).find(item => item.id === id)!.status).toBe('approved')
  })
})
