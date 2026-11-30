import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { closureOnlyNotice, openShortfall, shortfallSentence } from '../../app/utils/closureOnlyLeave'
import { errorMessage } from '../../app/utils/errors'
import {
  closureExcess, closureLeaveDates, closureOnlyEntitlementDays, closureOnlyIn, closureOnlyLeave, contractShortfall,
  switchClosureOnly, tvoedLeaveInYear,
} from '../../shared/domain/closureOnlyLeave'
import { leaveBasisOverYear, monthShare, statutoryLeaveOverYear } from '../../shared/domain/statutoryLeave'

describe('„Urlaub nur an Schließtagen“ (shared/domain/closureOnlyLeave.ts)', () => {
  it('tops the closure days up to the statutory minimum', () => {
    expect(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 })).toEqual({
      closureDays: 15, closuresEntered: true, statutoryMinimum: 20, contractDays: null, contractSource: null, shortfall: 5,
    })
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 }))).toBe(20)
    expect(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 }).shortfall).toBe(0)
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 }))).toBe(25)
    // Pro-rata minimum and half days stay at hundredths.
    expect(closureOnlyLeave({ closureDays: 5, statutoryMinimum: 8.33 }).shortfall).toBe(3.33)
    expect(closureOnlyLeave({ closureDays: 7.5, statutoryMinimum: 12 }).shortfall).toBe(4.5)
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 5, statutoryMinimum: 8.33 }))).toBe(8.33)
  })

  it('tops up to the contract when it asks for more than the minimum', () => {
    const tvoed = closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20, contractDays: 30, contractSource: 'tvoed' })
    expect(tvoed.shortfall).toBe(5)
    expect(contractShortfall(tvoed)).toBe(true)
    expect(closureOnlyEntitlementDays(tvoed)).toBe(30)
    // A lower contract changes nothing: the minimum stays the floor.
    const low = closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20, contractDays: 18, contractSource: 'recorded' })
    expect(low.shortfall).toBe(5)
    expect(contractShortfall(low)).toBe(false)
  })

  it('tops nothing up while no closure is entered for the year', () => {
    const none = closureOnlyLeave({ closureDays: 0, statutoryMinimum: 20, closuresEntered: false, contractDays: 30, contractSource: 'tvoed' })
    expect(none.shortfall).toBe(0)
    expect(closureOnlyEntitlementDays(none)).toBe(0)
  })

  it('lets only the closure days above minimum and contract lapse', () => {
    expect(closureExcess(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 }))).toBe(5)
    expect(closureExcess(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20, contractDays: 30, contractSource: 'tvoed' }))).toBe(0)
    expect(closureExcess(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 }))).toBe(0)
  })

  it('applies from its first year up to its last one', () => {
    expect(closureOnlyIn({ closureOnlyFromYear: null, closureOnlyUntilYear: null }, 2026)).toBe(false)
    expect(closureOnlyIn({ closureOnlyFromYear: 2026, closureOnlyUntilYear: null }, 2025)).toBe(false)
    expect(closureOnlyIn({ closureOnlyFromYear: 2026, closureOnlyUntilYear: null }, 2030)).toBe(true)
    expect(closureOnlyIn({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2027 }, 2027)).toBe(true)
    expect(closureOnlyIn({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2027 }, 2028)).toBe(false)
  })

  it('switches from a year on without touching the years before', () => {
    const off = { closureOnlyFromYear: null, closureOnlyUntilYear: null }
    const on = { closureOnlyFromYear: 2026, closureOnlyUntilYear: null }
    expect(switchClosureOnly(off, true, 2026)).toEqual(on)
    expect(switchClosureOnly(on, false, 2027)).toEqual({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2026 })
    expect(switchClosureOnly(on, false, 2026)).toEqual(off)
    expect(switchClosureOnly(on, false, 2024)).toEqual(off)
    // Again on right after (or within) the period: it goes on; after a gap: refused (null).
    expect(switchClosureOnly({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2026 }, true, 2027)).toEqual(on)
    expect(switchClosureOnly({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2026 }, true, 2028)).toBeNull()
    expect(switchClosureOnly(on, true, 2025)).toEqual({ closureOnlyFromYear: 2025, closureOnlyUntilYear: null })
  })

  it('takes the days of closures in „Urlaub“ mode within the year that the rule accepts, each once', () => {
    const closures = [
      { startDate: '2025-12-29', endDate: '2026-01-02', mode: 'vacation' },
      { startDate: '2026-01-02', endDate: '2026-01-05', mode: 'vacation' },
      { startDate: '2026-02-02', endDate: '2026-02-03', mode: 'closure_day' },
      { startDate: '2026-12-30', endDate: '2027-01-04', mode: 'vacation' },
    ]
    expect(closureLeaveDates(closures, 2026, () => true))
      .toEqual(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-12-30', '2026-12-31'])
    // E.g. the person's working days only.
    expect(closureLeaveDates(closures, 2026, date => date !== '2026-01-03' && date !== '2026-01-04'))
      .toEqual(['2026-01-01', '2026-01-02', '2026-01-05', '2026-12-30', '2026-12-31'])
    expect(closureLeaveDates(closures, 2028, () => true)).toEqual([])
  })

  it('counts the TVöD entitlement over the year, pro rata for a year of joining', () => {
    const basis = (hours: { validFrom: string; workdays?: number }[], leftOn: string | null = null) =>
      leaveBasisOverYear({ hours: hours.map(period => ({ weeklyMinutes: 2340, ...period })), leftOn }, 2026)
    expect(tvoedLeaveInYear(2026, basis([{ validFrom: '2020-01-01' }]), null)).toBe(30)
    expect(tvoedLeaveInYear(2027, leaveBasisOverYear({ hours: [{ weeklyMinutes: 2340, validFrom: '2020-01-01' }], leftOn: null }, 2027), null)).toBe(31)
    // Monday–Wednesday: 30 × 3 / 5 = 18.
    expect(tvoedLeaveInYear(2026, basis([{ validFrom: '2020-01-01', workdays: 0b0000111 }]), null)).toBe(18)
    // Joining on 1 August: 5 full months, 30 × 5 / 12 = 12,5 → 13 (at least half a day up).
    expect(tvoedLeaveInYear(2026, basis([{ validFrom: '2026-08-01' }]), null)).toBe(13)
    expect(tvoedLeaveInYear(2026, basis([{ validFrom: '2027-01-01' }]), null)).toBe(0)
  })
})

describe('the statutory minimum over the year (statutoryLeaveOverYear)', () => {
  const employee = (hours: { validFrom: string; workdays?: number }[], extra: { leftOn?: string | null; other?: [string, string | null] } = {}) => ({
    hours: hours.map(period => ({ weeklyMinutes: 2340, ...period })), leftOn: extra.leftOn ?? null,
    longAbsences: extra.other ? [{ start: extra.other[0], end: extra.other[1], reason: 'other' as const }] : [],
  })

  it('counts months by their days', () => {
    expect(monthShare('2026-01-01', '2026-12-31')).toBe(12)
    expect(monthShare('2026-07-01', '2026-12-31')).toBe(6)
    expect(monthShare('2026-03-15', '2026-03-31')).toBeCloseTo(17 / 31, 10)
    expect(monthShare('2026-04-01', '2026-03-31')).toBe(0)
  })

  it('weighs every weekly-hours entry by the months it is valid', () => {
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }]), 2026, false).inYear).toBe(20)
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01', workdays: 0b0000111 }, { validFrom: '2026-07-01' }]), 2026, false).inYear).toBe(16)
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }, { validFrom: '2026-07-01', workdays: 0b0000111 }]), 2026, false).inYear).toBe(16)
    // A change in another year does not count; a later one only from its day.
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01', workdays: 0b0000111 }, { validFrom: '2027-01-01' }]), 2026, false).inYear).toBe(12)
  })

  it('keeps § 5 BUrlG for a year of joining or leaving', () => {
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2026-08-01' }]), 2026, false).inYear).toBe(8.33)
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }], { leftOn: '2026-05-31' }), 2026, false).inYear).toBe(8.33)
    // Joining before July: the full minimum once the waiting period ends in the year.
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2026-03-01' }]), 2026, false).inYear).toBe(20)
  })

  it('lowers the minimum by the share of an unpaid long absence', () => {
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }], { other: ['2026-01-01', '2026-03-31'] }), 2026, false).inYear).toBe(15)
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }], { other: ['2025-06-01', null] }), 2026, false).inYear).toBe(0)
  })

  it('adds the severe disability as the hint does', () => {
    expect(statutoryLeaveOverYear(employee([{ validFrom: '2020-01-01' }]), 2026, true).inYear).toBe(25)
  })
})

describe('the texts', () => {
  const counted = closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 })

  it('word the warning so the days are not granted twice', () => {
    expect(de.closureOnlyLeave.shortfall(15, 20, 5))
      .toBe('Nur 15 Schließtage – Mindesturlaub 20 Tage. 5 Tage sind schon im Anspruch enthalten und können außerhalb der Schließzeiten genommen werden.')
    expect(de.closureOnlyLeave.shortfall(5, 8.33, 3.33)).toContain('Mindesturlaub 8,33 Tage. 3,33 Tage sind schon im Anspruch enthalten')
    expect(shortfallSentence(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20, contractDays: 30, contractSource: 'tvoed' })))
      .toBe('Nur 25 Schließtage – laut TVöD stehen 30 Tage zu. 5 Tage sind schon im Anspruch enthalten und können außerhalb der Schließzeiten genommen werden.')
  })

  it('show the list line only while days up to the minimum are free, and neutrally without closures', () => {
    expect(openShortfall(counted, { available: 3 })).toBe(3)
    expect(closureOnlyNotice(2026, counted, { available: 5 })).toEqual({
      short: 'Außerhalb noch 5 Tage einplanen (im Anspruch)', full: shortfallSentence(counted), warn: true,
    })
    expect(closureOnlyNotice(2026, counted, { available: 0 })).toBeNull()
    expect(closureOnlyNotice(2027, closureOnlyLeave({ closureDays: 0, statutoryMinimum: 20, closuresEntered: false }), { available: 0 })).toEqual({
      short: 'Schließzeiten 2027 noch nicht eingetragen',
      full: 'Schließzeiten für 2027 sind noch nicht eingetragen – der Anspruch ergibt sich, sobald sie feststehen', warn: false,
    })
    expect(closureOnlyNotice(2026, null, { available: 5 })).toBeNull()
  })

  it('word the refusal with the days still free', () => {
    const refusal = (left: number) => ({ data: { data: { code: 'closure_only_leave', details: { name: 'Anna', year: 2026, left } } } })
    expect(errorMessage(refusal(2))).toBe('Anna hat „Urlaub nur an Schließtagen“: Außerhalb der Schließzeiten 2026 sind nur noch 2 Tage möglich '
      + '(bis zum Mindesturlaub bzw. Anspruch laut TVöD oder Vertrag, für Zusatztage und Resturlaub). Sonderurlaub und Überstundenfrei gehen weiter.')
    expect(errorMessage(refusal(0))).toContain('Außerhalb der Schließzeiten ist 2026 kein weiterer Urlaub möglich')
    expect(errorMessage({ data: { data: { code: 'closure_only_leave' } } })).toBe(de.errors.closure_only_leave)
    expect(de.closureOnlyLeave.period(2026, null)).toBe('Gilt ab 2026.')
    expect(de.closureOnlyLeave.period(2025, 2026)).toBe('Gilt 2025 bis 2026.')
  })
})
