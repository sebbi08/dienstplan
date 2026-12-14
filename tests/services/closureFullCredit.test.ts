import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { absenceCodes } from '../../server/db/schema'
import { computeBalances } from '../../server/services/balances'
import { createClosure } from '../../server/services/closures'
import { applyToCells } from '../../server/services/entries'
import { getMyTime } from '../../server/services/myTime'
import { getMonthPlan } from '../../server/services/plan'
import { loadEmployees } from '../../server/services/queries'
import { getTimeMonth } from '../../server/services/timeTracking'
import type { ClosureRequirementInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, requirementTypeId } from '../helpers/fixtures'

/**
 * The reported week (KW 3, Mo 18.–So 24.01.2027, decided 2026-12-14): a Schließzeit „Schließtag“ on Friday with its
 * Pflichttermin „Erste-Hilfe-Kurs“ 8:00–16:00, Pause 12:00–12:30, „Ganze Dauer als Arbeitszeit anrechnen“ ticked, for
 * everybody. The course counts its 7:30 instead of the Schließtag's daily target – in every view, whatever the
 * Anrechnung of the codes „Schließtag“ and „Fortbildung“ (Einstellungen → Codes).
 */
const NOW = new Date('2026-12-14T09:00:00.000Z')
const TODAY = '2026-12-14'
const FRIDAY = '2027-01-22'

let db: Db
let anna: number
let ben: number
let leitung: SessionUser

const requirement = (): ClosureRequirementInput => ({
  title: 'Erste-Hilfe-Kurs', requirementTypeId: requirementTypeId(db, 'first_aid'), start: 480, end: 960, breakStart: 720, breakEnd: 750,
  visibility: 'all', groupIds: [], employeeIds: [], trainingFullCredit: true,
})
const put = (employeeId: number, date: string, values: Record<string, unknown>) =>
  applyToCells(db, leitung, 1, [{ employeeId, date }], 'replace', values as never)

beforeEach(() => {
  db = createTestDb()
  // Anna 32 h, Ben 39 h (Monday to Friday); their hours account starts with the week.
  anna = addEmployee(db, 'Anna', { weeklyHours: 32, validFrom: '2027-01-18' })
  ben = addEmployee(db, 'Ben', { weeklyHours: 39, validFrom: '2027-01-18' })
  leitung = addUser(db, 'leitung', 'admin')
  // Anna: Mo–Do 7:00–13:15 without a break (25:00), Sa home office 8:00–8:30.
  for (const date of ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21']) put(anna, date, { kind: 'special', start: 420, end: 795 })
  put(anna, '2027-01-23', { kind: 'special', start: 480, end: 510, homeOffice: true })
  // Ben: 8:00 + 8:15 + Büro 7:15 + Büro 7:45 = 31:15 on Mo–Do.
  put(ben, '2027-01-18', { kind: 'special', start: 450, end: 960, breakStart: 700, breakEnd: 730 })
  put(ben, '2027-01-19', { kind: 'special', start: 435, end: 960, breakStart: 700, breakEnd: 730 })
  put(ben, '2027-01-20', { kind: 'code', codeId: codeId(db, 'office'), start: 435, end: 900, breakStart: 700, breakEnd: 730 })
  put(ben, '2027-01-21', { kind: 'code', codeId: codeId(db, 'office'), start: 435, end: 930, breakStart: 700, breakEnd: 730 })
})

describe.each([
  ['default codes', [] as string[]],
  ['Schließtag with Anrechnung „tatsächliche Zeit“', ['closure_day']],
  ['Fortbildung with Anrechnung „tatsächliche Zeit“', ['training']],
  ['both with „tatsächliche Zeit“', ['closure_day', 'training']],
])('a full-credit course on a Schließtag, %s', (_, timedCodes) => {
  beforeEach(() => {
    for (const key of timedCodes) db.update(absenceCodes).set({ creditMode: 'timed' }).where(eq(absenceCodes.key, key)).run()
    createClosure(db, leitung, 1, { startDate: FRIDAY, endDate: FRIDAY, label: 'Schließtag', mode: 'closure_day', requirement: requirement() }, NOW)
  })

  it('the KW row counts the course\'s 7:30 instead of the daily target: 32 h → +1:00, 39 h → −0:15 (also printed with hours)', () => {
    for (const view of [undefined, { print: true, hours: true }]) {
      const plan = getMonthPlan(db, leitung, 1, 2027, 1, TODAY, undefined, view)
      const week = plan.admin!.weeks.find(item => item.weekStart === '2027-01-18')!
      expect(week.totals).toEqual([
        { employeeId: anna, target: 32 * 60, credit: 33 * 60, delta: 60 },
        { employeeId: ben, target: 39 * 60, credit: 38 * 60 + 45, delta: -15 },
      ])
    }
  })

  it('„mit Plan“, „Mein Dienstplan“ and the time sheet agree (the rest of January is empty: −32:00 / −39:00)', () => {
    const balances = computeBalances(db, 1, loadEmployees(db, 1), '2027-01-31', TODAY)
    expect(balances.map(balance => [balance.employeeId, balance.monthEnd])).toEqual([[anna, 60 - 32 * 60], [ben, -15 - 39 * 60]])
    expect(getMyTime(db, addUser(db, 'anna', 'observer', anna), 2027, 1, NOW).balanceMonthEnd).toBe(60 - 32 * 60)
    const friday = getTimeMonth(db, 1, anna, 2027, 1, TODAY).days.find(day => day.date === FRIDAY)!
    // The course line shows, not „Schließtag (ganzer Tag)“ (wholeTimedDayDecides).
    expect(friday).toMatchObject({ plannedMinutes: 450, counted: 450, target: 384, targetCredit: false, fullDay: null, planCounted: false })
  })
})

it('without the tick the Schließtag counts its daily target, the course nothing (never both)', () => {
  createClosure(db, leitung, 1, {
    startDate: FRIDAY, endDate: FRIDAY, label: 'Schließtag', mode: 'closure_day', requirement: { ...requirement(), trainingFullCredit: false },
  }, NOW)
  const week = getMonthPlan(db, leitung, 1, 2027, 1, TODAY).admin!.weeks.find(item => item.weekStart === '2027-01-18')!
  expect(week.totals.map(total => total.delta)).toEqual([-6, 3])
})
