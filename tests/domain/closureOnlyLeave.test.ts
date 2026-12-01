import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { closureOnlyNotice, openShortfall, shortfallSentence } from '../../app/utils/closureOnlyLeave'
import { errorMessage } from '../../app/utils/errors'
import {
  closureAppliesTo, closureFor, closureLeaveDates, closureOnlyEntitlementDays, closureOnlyIn, closureOnlyLeave, closuresEnteredIn,
  isValidContractDays, switchClosureOnly,
} from '../../shared/domain/closureOnlyLeave'
import { monthShare, statutoryLeaveOverYear } from '../../shared/domain/statutoryLeave'

describe('„Urlaub nur an Schließtagen“ (shared/domain/closureOnlyLeave.ts)', () => {
  it('tops the closure days up to the statutory minimum', () => {
    expect(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 })).toEqual({
      closureDays: 15, closuresEntered: true, statutoryMinimum: 20, shortfall: 5,
    })
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 15, statutoryMinimum: 20 }))).toBe(20)
    expect(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 }).shortfall).toBe(0)
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 }))).toBe(25)
    // Pro-rata minimum and half days stay at hundredths.
    expect(closureOnlyLeave({ closureDays: 5, statutoryMinimum: 8.33 }).shortfall).toBe(3.33)
    expect(closureOnlyLeave({ closureDays: 7.5, statutoryMinimum: 12 }).shortfall).toBe(4.5)
    expect(closureOnlyEntitlementDays(closureOnlyLeave({ closureDays: 5, statutoryMinimum: 8.33 }))).toBe(8.33)
  })

  it('never tops up beyond the statutory minimum: more closure days than the minimum are the entitlement as they are', () => {
    const many = closureOnlyLeave({ closureDays: 25, statutoryMinimum: 20 })
    expect(many.shortfall).toBe(0)
    expect(closureOnlyEntitlementDays(many)).toBe(25)
  })

  it('tops nothing up while no closure is entered for the year', () => {
    const none = closureOnlyLeave({ closureDays: 0, statutoryMinimum: 20, closuresEntered: false })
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

  it('frees the person on a closure in „Urlaub“ mode always, on one in „Schließtag“ mode only outside its years', () => {
    const anna = { closureOnlyFromYear: 2026, closureOnlyUntilYear: 2026 }
    const berta = { closureOnlyFromYear: null, closureOnlyUntilYear: null }
    expect(closureAppliesTo(anna, 'vacation', '2026-08-03')).toBe(true)
    expect(closureAppliesTo(anna, 'closure_day', '2026-09-14')).toBe(false)
    expect(closureAppliesTo(anna, 'closure_day', '2025-09-15')).toBe(true)
    expect(closureAppliesTo(anna, 'closure_day', '2027-09-13')).toBe(true)
    expect(closureAppliesTo(berta, 'closure_day', '2026-09-14')).toBe(true)
    const closures = [
      { startDate: '2026-08-03', endDate: '2026-08-21', mode: 'vacation' },
      { startDate: '2026-09-14', endDate: '2026-09-14', mode: 'closure_day' },
    ]
    expect(closureFor(anna, closures, '2026-08-04')).toBe(closures[0])
    expect(closureFor(anna, closures, '2026-09-14')).toBeNull()
    expect(closureFor(berta, closures, '2026-09-14')).toBe(closures[1])
    expect(closureFor(berta, closures, '2026-09-15')).toBeNull()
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

  it('word the warning with the days she still has to get off, and that they are already in the entitlement', () => {
    expect(de.closureOnlyLeave.shortfall(15, 20, 5))
      .toBe('Nur 15 Schließtage – gesetzlich stehen 20 Tage zu (Mindesturlaub). Muss noch 5 Tage zusätzlich frei bekommen.')
    expect(de.closureOnlyLeave.shortfall(5, 8.33, 3.33)).toContain('gesetzlich stehen 8,33 Tage zu (Mindesturlaub). Muss noch 3,33 Tage zusätzlich frei bekommen.')
    expect(shortfallSentence(counted)).toBe(de.closureOnlyLeave.shortfall(15, 20, 5))
    // With some of them planned, the days still open.
    expect(shortfallSentence(counted, 2)).toContain('Muss noch 2 Tage zusätzlich frei bekommen.')
    expect(de.closureOnlyLeave.mustGet(1)).toBe('Muss noch 1 Tag zusätzlich frei bekommen')
    expect(de.closureOnlyLeave.shortfallHint).toContain('kein Zusatztag nötig')
    expect(de.closureOnlyLeave.hint).toMatch(/^Der Anspruch des Jahres ergibt sich aus den Schließtagen \(„Urlaub“\)/)
    expect(de.closureOnlyLeave.hint).toContain('auch an Schließtagen ohne Urlaub')
    expect(de.closureOnlyLeave.tariffHint).toBe('Gilt für die Person ein Tarifvertrag (z. B. TVöD), stehen ihr ggf. mehr Tage zu.')
    expect(de.closureOnlyLeave.contractNotApplied).toBe('Vertraglicher Urlaubsanspruch: gilt nicht bei „Urlaub nur an Schließtagen“.')
  })

  it('show the list line only while days up to the minimum are free, and neutrally without closures', () => {
    expect(openShortfall(counted, { available: 3 })).toBe(3)
    expect(closureOnlyNotice(2026, counted, { available: 5 })).toEqual({
      short: 'Muss noch 5 Tage zusätzlich frei bekommen', full: `${shortfallSentence(counted)} ${de.closureOnlyLeave.shortfallHint}`, warn: true,
    })
    // 2 of the 5 still free: the line names those 2.
    expect(closureOnlyNotice(2026, counted, { available: 2 })?.short).toBe('Muss noch 2 Tage zusätzlich frei bekommen')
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
      + '(bis zum gesetzlichen Mindesturlaub, für Zusatztage und Resturlaub). Sonderurlaub und Überstundenfrei gehen weiter.')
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
