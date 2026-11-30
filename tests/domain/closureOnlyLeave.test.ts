import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { closureOnlyNotice, openShortfall, shortfallChange, shortfallSentence } from '../../app/utils/closureOnlyLeave'
import { errorMessage } from '../../app/utils/errors'
import {
  closureLeaveDates, closureOnlyEntitlementDays, closureOnlyIn, closureOnlyLeave, closuresEnteredIn, contractLeaveInYear,
  contractShortfall, isValidContractDays, switchClosureOnly, tvoedLeaveInYear, unpaidCalendarMonths,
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

  it('counts a year as entered only when a closure in „Urlaub“ mode starts in it (not one running into it)', () => {
    const christmas = { startDate: '2026-12-23', endDate: '2027-01-08', mode: 'vacation' }
    expect(closuresEnteredIn([christmas], 2026)).toBe(true)
    expect(closuresEnteredIn([christmas], 2027)).toBe(false)
    expect(closuresEnteredIn([christmas, { startDate: '2027-08-02', endDate: '2027-08-20', mode: 'vacation' }], 2027)).toBe(true)
    // Closure-day mode takes no leave: not entered.
    expect(closuresEnteredIn([{ startDate: '2027-08-02', endDate: '2027-08-20', mode: 'closure_day' }], 2027)).toBe(false)
  })

  it('counts an own contractual value, pro rata for a year of joining or leaving', () => {
    const basis = (validFrom: string, leftOn: string | null = null, other: [string, string][] = []) => leaveBasisOverYear({
      hours: [{ weeklyMinutes: 2340, validFrom }], leftOn, longAbsences: other.map(([start, end]) => ({ start, end, reason: 'other' as const })),
    }, 2026)
    expect(contractLeaveInYear(26, 2026, basis('2020-01-01'), null)).toBe(26)
    expect(contractLeaveInYear(22.5, 2026, basis('2020-01-01'), null)).toBe(22.5)
    // Joining on 1 August: 5 full months, 26 × 5 / 12 = 10,83 → 11 (§ 5 Abs. 2 BUrlG).
    expect(contractLeaveInYear(26, 2026, basis('2026-08-01'), null)).toBe(11)
    // 24 × 5 / 12 = 10.
    expect(contractLeaveInYear(24, 2026, basis('2026-08-01'), null)).toBe(10)
    // Leaving at the end of May: 5 months, 20 × 5 / 12 = 8,33 (a part below half a day stays).
    expect(contractLeaveInYear(20, 2026, basis('2020-01-01', '2026-05-31'), '2026-05-31')).toBe(8.33)
    // A quarter unpaid: 20 × 9 / 12 = 15.
    expect(contractLeaveInYear(20, 2026, basis('2020-01-01', null, [['2026-01-01', '2026-03-31']]), null)).toBe(15)
    expect(contractLeaveInYear(26, 2026, basis('2027-01-01'), null)).toBe(0)
  })

  it('cuts the TVöD entitlement by full calendar months of unpaid leave (§ 26 Abs. 2 c)', () => {
    const other = (start: string, end: string | null) => ({ start, end, reason: 'other' })
    expect(unpaidCalendarMonths([other('2026-01-15', '2026-04-14')], 2026)).toBe(2)
    expect(unpaidCalendarMonths([other('2026-03-01', '2026-03-31')], 2026)).toBe(1)
    expect(unpaidCalendarMonths([other('2026-03-01', '2026-03-30')], 2026)).toBe(0)
    expect(unpaidCalendarMonths([other('2026-11-01', null)], 2026)).toBe(2)
    // Back to back periods add up; a sick long absence is no unpaid leave.
    expect(unpaidCalendarMonths([other('2026-05-01', '2026-05-15'), other('2026-05-16', '2026-06-30')], 2026)).toBe(2)
    expect(unpaidCalendarMonths([{ start: '2026-05-01', end: '2026-06-30', reason: 'sick' }], 2026)).toBe(0)
    // Months outside the employment are not counted again.
    expect(unpaidCalendarMonths([other('2026-01-01', '2026-03-31')], 2026, '2026-03-01')).toBe(1)
    const basis = leaveBasisOverYear({ hours: [{ weeklyMinutes: 2340, validFrom: '2020-01-01' }], leftOn: null }, 2026)
    expect(tvoedLeaveInYear(2026, basis, null, 2)).toBe(25)
    // 30 × 11 / 12 = 27,5 → 28.
    expect(tvoedLeaveInYear(2026, basis, null, 1)).toBe(28)
    expect(tvoedLeaveInYear(2026, basis, null, 12)).toBe(0)
  })

  it('takes an own value of 0 to 60 days, whole or half', () => {
    expect([0, 0.5, 20, 26.5, 60].every(isValidContractDays)).toBe(true)
    expect([-0.5, 60.5, 20.25, Number.NaN, Number.POSITIVE_INFINITY].some(isValidContractDays)).toBe(false)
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

  it('word the warning so the days are not granted twice, naming its source and where to change it', () => {
    expect(de.closureOnlyLeave.shortfall(15, 20, 5))
      .toBe('Nur 15 Schließtage – gesetzlich stehen 20 Tage zu (Mindesturlaub). 5 Tage sind schon im Anspruch enthalten und können außerhalb der Schließzeiten genommen werden.')
    expect(de.closureOnlyLeave.shortfall(5, 8.33, 3.33)).toContain('gesetzlich stehen 8,33 Tage zu (Mindesturlaub). 3,33 Tage sind schon im Anspruch enthalten')
    const tvoed = closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20, contractDays: 30, contractSource: 'tvoed' })
    expect(shortfallSentence(tvoed))
      .toBe('Nur 25 Schließtage – laut TVöD-Schalter der Einrichtung stehen 30 Tage zu. 5 Tage sind schon im Anspruch enthalten und können außerhalb der Schließzeiten genommen werden.')
    expect(shortfallChange(tvoed)).toBe('Ändern: unter Einstellungen → Mitarbeitende → „TVöD, Heiligabend und Silvester“ oder bei der Person unter „Zeiten & Urlaub“ → „Vertraglicher Urlaubsanspruch“.')
    const own = closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20, contractDays: 26, contractSource: 'own' })
    expect(shortfallSentence(own)).toContain('Nur 15 Schließtage – laut Vertrag stehen 26 Tage zu. 11 Tage sind schon im Anspruch enthalten')
    expect(shortfallChange(own)).toBe('Ändern: bei der Person unter „Zeiten & Urlaub“ → „Vertraglicher Urlaubsanspruch“.')
    expect(shortfallSentence(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20, contractDays: 28, contractSource: 'recorded' })))
      .toContain('laut eingetragenem Urlaubsanspruch stehen 28 Tage zu')
    // The minimum sets the target (no contract, or a lower one): „gesetzlich“, changed at the person.
    expect(shortfallChange(counted)).toBe(shortfallChange(own))
    expect(de.closureOnlyLeave.contract(30, 'tvoed')).toBe('laut TVöD-Schalter der Einrichtung 30 Tage')
    expect(de.closureOnlyLeave.contract(26, 'own')).toBe('laut Vertrag 26 Tage')
  })

  it('show the list line only while days up to the minimum are free, and neutrally without closures', () => {
    expect(openShortfall(counted, { available: 3 })).toBe(3)
    expect(closureOnlyNotice(2026, counted, { available: 5 })).toEqual({
      short: 'Außerhalb noch 5 Tage einplanen (im Anspruch)', full: `${shortfallSentence(counted)} ${shortfallChange(counted)}`, warn: true,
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
    // An old week template holding Urlaub.
    expect(errorMessage({ data: { data: { code: 'closure_only_template', details: { name: 'Anna', year: 2026, left: 0 } } } }))
      .toBe('Die Vorlage enthält noch Urlaub für Anna, und für Anna gilt „Urlaub nur an Schließtagen“: Außerhalb der Schließzeiten ist 2026 kein weiterer Urlaub möglich.'
        + ' Nichts wurde eingetragen. Bitte den Urlaub in der Vorlage entfernen (Bearbeiten).')
    expect(errorMessage({ data: { data: { code: 'closure_only_template' } } })).toBe(de.errors.closure_only_template)
    expect(errorMessage({ data: { data: { code: 'closure_only_contract_days' } } })).toBe(de.errors.closure_only_contract_days)
    expect(de.closureOnlyLeave.period(2026, null)).toBe('Gilt ab 2026.')
    expect(de.closureOnlyLeave.period(2025, 2026)).toBe('Gilt 2025 bis 2026.')
  })
})
