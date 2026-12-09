import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, entries } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { getMyTime } from '../../server/services/myTime'
import { stamp } from '../../server/services/timeTracking'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, errorCode } from '../helpers/fixtures'

describe('my time', () => {
  let db: Db
  let anna: number
  let viewer: SessionUser
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna', { validFrom: '2026-10-01' })
    viewer = addUser(db, 'anna', 'observer', anna)
  })
  it('is disabled without time tracking', () => {
    expect(getMyTime(db, viewer, 2026, 10, new Date('2026-10-06T08:00:00Z')).enabled).toBe(false)
  })
  it('shows today, earlier open records and the own balance', () => {
    setTimeTrackingFrom(db, 1, '2026-10-01')
    stamp(db, anna, 'in', 'self', new Date('2026-10-05T05:42:00Z'))
    stamp(db, anna, 'in', 'self', new Date('2026-10-06T05:45:00Z'))
    const mine = getMyTime(db, viewer, 2026, 10, new Date('2026-10-06T08:00:00Z'))
    expect(mine).toMatchObject({ enabled: true, today: '2026-10-06', clockedInSince: 465, openEarlier: ['2026-10-05'] })
    expect(mine.todayRecords).toHaveLength(1)
    expect(mine.records).toHaveLength(2)
    // 01.–05.10. nothing counted (05.10. open) → 3 workdays (01., 02., 05.) × −468
    expect(mine.balanceToday).toBe(-3 * 468)
  })
  it('never shows records of other employees', () => {
    setTimeTrackingFrom(db, 1, '2026-10-01')
    const berta = addEmployee(db, 'Berta', { validFrom: '2026-10-01' })
    stamp(db, berta, 'in', 'self', new Date('2026-10-05T05:42:00Z'))
    stamp(db, berta, 'in', 'self', new Date('2026-10-06T05:45:00Z'))
    stamp(db, anna, 'in', 'self', new Date('2026-10-06T06:00:00Z'))
    const mine = getMyTime(db, viewer, 2026, 10, new Date('2026-10-06T08:00:00Z'))
    expect(mine.records.map(record => record.employeeId)).toEqual([anna])
    expect(mine.todayRecords.map(record => record.employeeId)).toEqual([anna])
    expect(mine.openEarlier).toEqual([])
    expect(mine.clockedInSince).toBe(480)
  })
  it('shows „Heute gearbeitet“ from the own records of today only, an open record counted until now', () => {
    // Wednesday 2026-12-09, 14:30 in Berlin.
    const now = new Date('2026-12-09T14:30:00+01:00')
    expect(getMyTime(db, viewer, 2026, 12, now).todayWorked).toBeNull() // tracking off
    setTimeTrackingFrom(db, 1, '2026-10-01')
    expect(getMyTime(db, viewer, 2026, 12, now).todayWorked).toBeNull() // nothing recorded today
    const berta = addEmployee(db, 'Berta', { validFrom: '2026-10-01' })
    stamp(db, berta, 'in', 'self', new Date('2026-12-09T06:00:00+01:00'))
    stamp(db, anna, 'in', 'self', new Date('2026-12-08T07:00:00+01:00'))
    stamp(db, anna, 'out', 'self', new Date('2026-12-08T15:00:00+01:00'))
    expect(getMyTime(db, viewer, 2026, 12, now).todayWorked).toBeNull() // yesterday's and Berta's records do not count
    stamp(db, anna, 'in', 'self', new Date('2026-12-09T07:00:00+01:00'))
    stamp(db, anna, 'out', 'self', new Date('2026-12-09T11:00:00+01:00'))
    stamp(db, anna, 'in', 'self', new Date('2026-12-09T11:30:00+01:00'))
    const mine = getMyTime(db, viewer, 2026, 12, now)
    expect(mine.todayWorked).toEqual({ minutes: 240 + 180, open: true })
    // Not part of the account: that stops yesterday.
    expect(mine.balanceToday).toBe(getMyTime(db, viewer, 2026, 12, new Date('2026-12-09T07:30:00+01:00')).balanceToday)
    stamp(db, anna, 'out', 'self', new Date('2026-12-09T14:00:00+01:00'))
    expect(getMyTime(db, viewer, 2026, 12, now).todayWorked).toEqual({ minutes: 240 + 150, open: false })
    // Berta's own view shows her own day.
    expect(getMyTime(db, addUser(db, 'berta', 'observer', berta), 2026, 12, now).todayWorked).toEqual({ minutes: 510, open: true })
  })
  it('says the hours account is not set up while „Stundenkonto ab“ is missing and the hours started before the plan', () => {
    const now = new Date('2026-10-06T08:00:00Z')
    // No plan yet at all: nothing would count.
    expect(getMyTime(db, viewer, 2026, 10, now).balanceNotSetUp).toBe(true)
    db.insert(entries).values({ employeeId: anna, date: '2026-10-01', kind: 'code', absenceCodeId: codeId(db, 'vacation'), updatedAt: now.toISOString() }).run()
    // Anna's hours start with the plan (01.10.).
    expect(getMyTime(db, viewer, 2026, 10, now).balanceNotSetUp).toBe(false)
    const old = addEmployee(db, 'Olga', { validFrom: '2015-08-01' })
    const olga = addUser(db, 'olga', 'observer', old)
    expect(getMyTime(db, olga, 2026, 10, now).balanceNotSetUp).toBe(true)
    db.update(employees).set({ balanceFrom: '2026-10-01' }).where(eq(employees.id, old)).run()
    expect(getMyTime(db, olga, 2026, 10, now).balanceNotSetUp).toBe(false)
  })
  it('requires a linked employee', () => {
    const admin = addUser(db, 'leitung', 'admin')
    expect(errorCode(() => getMyTime(db, admin, 2026, 10))).toBe('no_employee')
  })
})
