import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { absenceCodes, entries, parentalLeaves } from '../../server/db/schema'
import { createLongAbsence, getEmployeeLongAbsences, removeLongAbsenceDuties, type LongAbsenceScope } from '../../server/services/longAbsence'
import { getMonthPlan } from '../../server/services/plan'
import { loadEntries } from '../../server/services/queries'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb } from '../helpers/fixtures'

// „Längere Abwesenheit“, review of 901fa33b: Büro/VZ/Arzt are real duties whatever their „Anrechnung“; Schule and
// „sonstiges“ with times keep nobody in the plan but are named at the period („weitere Einträge – bitte prüfen“).

const TODAY = '2026-11-25'
const NOW = new Date('2026-11-25T09:00:00.000Z')

let db: Db
let traeger: SessionUser
let leitung: SessionUser
let anna: number
let scope: LongAbsenceScope

const codeOn = (date: string, key: string, times: { start?: number; end?: number } = {}) =>
  db.insert(entries).values({
    employeeId: anna, date, kind: 'code', absenceCodeId: codeId(db, key), updatedAt: '2026-11-01T00:00:00.000Z', ...times,
  }).returning({ id: entries.id }).get().id
const setCredit = (key: string, creditMode: 'daily_target' | 'timed' | 'none') =>
  db.update(absenceCodes).set({ creditMode }).where(eq(absenceCodes.key, key)).run()
const hidden = () => getMonthPlan(db, leitung, 1, 2026, 12, TODAY).longAbsence.hidden.includes(anna)

beforeEach(() => {
  db = createTestDb()
  traeger = addUser(db, 'traeger', 'provider')
  const lea = addEmployee(db, 'Lea Leitung')
  leitung = addUser(db, 'leitung', 'admin', lea)
  anna = addEmployee(db, 'Anna Muster')
  scope = { facilityId: 1, ownEmployeeId: lea }
})

describe('Büro, VZ and Arzt are real duties whatever their Anrechnung', () => {
  it.each(['daily_target', 'none'] as const)('Büro with times, Büro set to %s: keeps her, is named, warned and removed', (creditMode) => {
    setCredit('office', creditMode)
    const { id } = createLongAbsence(db, leitung, scope, anna, { reason: 'sick', start: '2026-11-02', end: null })
    const office = codeOn('2026-12-14', 'office', { start: 480, end: 720 })
    expect(hidden()).toBe(false)
    const plan = getMonthPlan(db, leitung, 1, 2026, 12, TODAY)
    expect(plan.longAbsence.dutyCells).toEqual([`${anna}|2026-12-14`])
    expect(plan.admin!.warnings.some(warning => warning.type === 'long_absence_duty')).toBe(true)
    const item = getEmployeeLongAbsences(db, leitung, scope, anna).items[0]!
    expect(item.conflicts.duties.map(duty => duty.id)).toEqual([office])
    expect(item.conflicts.otherEntries).toEqual([])
    expect(removeLongAbsenceDuties(db, leitung, scope, id, NOW)).toEqual({ removed: 1, keptStamped: 0 })
    expect(hidden()).toBe(true)
  })

  it('a whole VZ day with VZ set to „Tagessoll“ keeps her too', () => {
    setCredit('prep_time', 'daily_target')
    createLongAbsence(db, leitung, scope, anna, { reason: 'other', start: '2026-11-02', end: null })
    codeOn('2026-12-14', 'prep_time')
    expect(hidden()).toBe(false)
  })
})

describe('Schule and „sonstiges“ with times: „weitere Einträge – bitte prüfen“', () => {
  function plant() {
    setCredit('school', 'timed')
    setCredit('other', 'timed')
    codeOn('2026-12-08', 'school', { start: 480, end: 780 })
    codeOn('2026-12-10', 'other', { start: 1080, end: 1200 })
    // A whole Schule day (no times) is no such entry.
    codeOn('2026-12-15', 'school')
  }

  it('an entered period: hidden, named with their labels, no duty', () => {
    plant()
    createLongAbsence(db, leitung, scope, anna, { reason: 'sick', start: '2026-11-02', end: null })
    expect(hidden()).toBe(true)
    const conflicts = getEmployeeLongAbsences(db, leitung, scope, anna).items[0]!.conflicts
    expect(conflicts.duties).toEqual([])
    expect(conflicts.otherEntries.map(entry => entry.date)).toEqual(['2026-12-08', '2026-12-10'])
    expect(conflicts.otherEntries.every(entry => entry.label.length > 0)).toBe(true)
    // Only named: nothing removes them from here.
    expect(loadEntries(db, { employeeId: anna, from: '2026-12-01', to: '2026-12-31' })).toHaveLength(3)
  })

  it('a full Elternzeit (taken over): hidden and named for whoever sees the period', () => {
    plant()
    db.insert(parentalLeaves).values({
      employeeId: anna, childBirthDate: '2026-09-01', start: '2026-11-01', end: '2027-06-30', createdAt: 'x', updatedAt: 'x',
    }).run()
    expect(hidden()).toBe(true)
    const item = getEmployeeLongAbsences(db, traeger, { facilityId: 1, ownEmployeeId: null }, anna).items
      .find(entry => entry.reason === 'parental_leave')!
    expect(item.conflicts.otherEntries.map(entry => entry.date)).toEqual(['2026-12-08', '2026-12-10'])
  })
})
