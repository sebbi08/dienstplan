import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { errorMessage } from '../../app/utils/errors'
import { closureLeaveDates, closureOnlyEntitlementDays, closureOnlyLeave } from '../../shared/domain/closureOnlyLeave'

describe('„Urlaub nur an Schließtagen“ (shared/domain/closureOnlyLeave.ts)', () => {
  it('tops the closure days up to the statutory minimum', () => {
    expect(closureOnlyLeave(15, 20)).toEqual({ closureDays: 15, statutoryMinimum: 20, shortfall: 5 })
    expect(closureOnlyEntitlementDays(closureOnlyLeave(15, 20))).toBe(20)
    expect(closureOnlyLeave(25, 20).shortfall).toBe(0)
    expect(closureOnlyEntitlementDays(closureOnlyLeave(25, 20))).toBe(25)
    // Pro-rata minimum and half days stay at hundredths.
    expect(closureOnlyLeave(5, 8.33).shortfall).toBe(3.33)
    expect(closureOnlyLeave(7.5, 12).shortfall).toBe(4.5)
    expect(closureOnlyEntitlementDays(closureOnlyLeave(5, 8.33))).toBe(8.33)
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

  it('words the warning as approved and the refusal with the days still free', () => {
    expect(de.closureOnlyLeave.shortfall(15, 20, 5)).toBe('Nur 15 Schließtage – Mindesturlaub 20 Tage. Bitte 5 Tage zusätzlich gewähren.')
    expect(de.closureOnlyLeave.shortfall(5, 8.33, 3.33)).toBe('Nur 5 Schließtage – Mindesturlaub 8,33 Tage. Bitte 3,33 Tage zusätzlich gewähren.')
    const refusal = (left: number) => ({ data: { data: { code: 'closure_only_leave', details: { name: 'Anna', year: 2026, left } } } })
    expect(errorMessage(refusal(2))).toBe('Anna hat „Urlaub nur an Schließtagen“: Außerhalb der Schließzeiten 2026 sind nur noch 2 Tage möglich '
      + '(bis zum gesetzlichen Mindesturlaub und für Zusatztage). Sonderurlaub und Überstundenfrei gehen weiter.')
    expect(errorMessage(refusal(0))).toContain('Außerhalb der Schließzeiten ist 2026 kein weiterer Urlaub möglich')
    expect(errorMessage({ data: { data: { code: 'closure_only_leave' } } })).toBe(de.errors.closure_only_leave)
  })
})
