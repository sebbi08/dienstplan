import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { setEntitlement } from '../../server/services/employees'
import { myLeaveForfeitInfo } from '../../server/services/leaveForfeit'
import { addEmployee, createTestDb } from '../helpers/fixtures'

/** „Mein Urlaub“'s short line: which leave lapses when, and when the carry-over into a year lapses. */
describe('myLeaveForfeitInfo', () => {
  let db: Db
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna', { validFrom: '2020-01-01' })
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 2 })
  })

  it('names the year\'s remaining days and their forfeiture date from 1 October on, for the current year only', () => {
    expect(myLeaveForfeitInfo(db, anna, 2026, '2026-12-04')).toEqual({
      remaining: { year: 2026, days: 32, forfeitDate: '2027-03-31' }, carryForfeitDate: '2026-03-31',
    })
    // The coming year: no short-line part of its own, its carry-over lapses on 31.03. of it.
    expect(myLeaveForfeitInfo(db, anna, 2027, '2026-12-04')).toEqual({ remaining: null, carryForfeitDate: '2027-03-31' })
    // Before 1 October nothing lapses yet that the line would name.
    expect(myLeaveForfeitInfo(db, anna, 2026, '2026-06-01').remaining).toBeNull()
  })

  it('names last year\'s rest in the new year until its forfeiture date', () => {
    expect(myLeaveForfeitInfo(db, anna, 2027, '2027-02-01').remaining).toEqual({ year: 2026, days: 32, forfeitDate: '2027-03-31' })
    expect(myLeaveForfeitInfo(db, anna, 2027, '2027-04-01').remaining).toBeNull()
  })
})
