import { describe, expect, it } from 'vitest'
import {
  applyWarningRules, isValidRuleScope, LEGAL_WARNING_KINDS, notHideableReason, ruleHides, ruleScopeFor, sameScope, type WarningRule,
} from '../../shared/domain/warningRules'
import type { Warning } from '../../shared/domain/warnings'
import { namedScopeFor, ruleScopeText, ruleText } from '../../app/utils/warningRules'

// 2026-10-05 is a Monday, 2026-10-06 a Tuesday, 2026-10-12 the next Monday.
const MONDAY = '2026-10-05'
const TUESDAY = '2026-10-06'
const NEXT_MONDAY = '2026-10-12'

const missing = (date: string, employeeId = 4): Warning => ({ type: 'missing_entry', date, employeeId })
const coverage = (date: string, ruleId = 7): Warning => ({ type: 'coverage', date, ruleId, label: 'Frühdienst', found: 0, required: 1, groupName: 'Mäuse' })
const edge = (date: string, groupId?: number): Warning => ({
  type: 'edge', date, edge: 'opening', time: 420, found: 0, required: 1, ...(groupId ? { groupId, groupName: 'Bären' } : {}),
})
const staffing = (date: string, from: number, to: number, fachkraft = true): Warning => ({
  type: 'staffing', date, groupId: 3, groupName: 'Bären', from, to, have: 1, need: 2, fachkraft,
})
const rule = (scope: ReturnType<typeof ruleScopeFor>, until: string | null = null): WarningRule => ({ ...scope!, until })

describe('the scope of a rule „Immer ausblenden…“', () => {
  it('takes a person\'s warning for the person, on all days or only on its weekday', () => {
    expect(ruleScopeFor(missing(MONDAY))).toEqual({
      kind: 'missing_entry', employeeId: 4, weekday: null, groupId: null, coverageRuleId: null, variant: null, from: null, to: null,
    })
    expect(ruleScopeFor(missing(MONDAY), true)).toMatchObject({ kind: 'missing_entry', employeeId: 4, weekday: 0 })
    expect(ruleScopeFor({ type: 'target_gap', date: TUESDAY, employeeId: 2, missingMinutes: 60 }, true)).toMatchObject({ employeeId: 2, weekday: 1 })
  })

  it('takes a facility or group warning on its weekday, with the Pflichtdienst, the group and the time window', () => {
    expect(ruleScopeFor(coverage(MONDAY))).toMatchObject({ kind: 'coverage', coverageRuleId: 7, weekday: 0, groupId: null })
    expect(ruleScopeFor(edge(MONDAY))).toMatchObject({ kind: 'edge', variant: 'opening', groupId: null, weekday: 0 })
    expect(ruleScopeFor(edge(MONDAY, 3))).toMatchObject({ kind: 'edge', variant: 'opening', groupId: 3 })
    expect(ruleScopeFor(staffing(TUESDAY, 420, 480, false))).toMatchObject({ kind: 'staffing', groupId: 3, variant: 'a', from: 420, to: 480, weekday: 1 })
  })

  it('offers none for the legal hints and the hints that ask for a change', () => {
    const legal: Warning[] = [
      { type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 },
      { type: 'short_rest', date: MONDAY, employeeId: 4, from: 1320, to: 420 },
      { type: 'long_stretch', date: MONDAY, employeeId: 4, minutes: 400 },
      { type: 'break_rule', date: MONDAY, employeeId: 4 },
      { type: 'work_limit', date: MONDAY, employeeId: 4, minutes: 600 },
      { type: 'youth_birth_year', date: MONDAY, employeeId: 4 },
      { type: 'child_sick_days', date: MONDAY, employeeId: 4, taken: 16, entitlement: 15 },
    ]
    for (const warning of legal) {
      expect(ruleScopeFor(warning), warning.type).toBeNull()
      expect(notHideableReason(warning.type), warning.type).toBe('legal')
    }
    for (const kind of ['maternity', 'youth', 'max_hours_recorded', 'short_rest_recorded']) expect(notHideableReason(kind)).toBe('legal')
    expect(notHideableReason('long_absence_duty')).toBe('other')
    expect(notHideableReason('missing_entry')).toBeNull()
    expect(notHideableReason('staffing')).toBeNull()
    expect(LEGAL_WARNING_KINDS.has('coverage')).toBe(false)
  })

  it('checks that a scope has exactly the fields of its kind', () => {
    for (const warning of [missing(MONDAY), coverage(MONDAY), edge(MONDAY, 3), staffing(MONDAY, 420, 480)]) {
      expect(isValidRuleScope(ruleScopeFor(warning)!), warning.type).toBe(true)
    }
    const person = ruleScopeFor(missing(MONDAY))!
    expect(isValidRuleScope({ ...person, employeeId: null })).toBe(false)
    expect(isValidRuleScope({ ...person, groupId: 3 })).toBe(false)
    expect(isValidRuleScope({ ...person, weekday: 7 })).toBe(false)
    // A facility or group warning needs its weekday.
    expect(isValidRuleScope({ ...ruleScopeFor(coverage(MONDAY))!, weekday: null })).toBe(false)
    expect(isValidRuleScope({ ...ruleScopeFor(coverage(MONDAY))!, employeeId: 4 })).toBe(false)
    expect(isValidRuleScope({ ...ruleScopeFor(edge(MONDAY))!, variant: 'noon' })).toBe(false)
    const window = ruleScopeFor(staffing(MONDAY, 420, 480))!
    expect(isValidRuleScope({ ...window, from: 480, to: 420 })).toBe(false)
    expect(isValidRuleScope({ ...window, to: null })).toBe(false)
    expect(isValidRuleScope({ ...window, to: 1500 })).toBe(false)
    expect(isValidRuleScope({ ...window, groupId: null })).toBe(false)
  })

  it('tells the same scope', () => {
    expect(sameScope(ruleScopeFor(missing(MONDAY), true)!, ruleScopeFor(missing(NEXT_MONDAY), true)!)).toBe(true)
    expect(sameScope(ruleScopeFor(missing(MONDAY), true)!, ruleScopeFor(missing(MONDAY))!)).toBe(false)
  })
})

describe('ruleHides', () => {
  it('hides a person\'s warning of the person on every day, until the last day of the rule', () => {
    const always = rule(ruleScopeFor(missing(MONDAY)))
    expect(ruleHides(always, missing(MONDAY))).toBe(true)
    expect(ruleHides(always, missing(TUESDAY))).toBe(true)
    expect(ruleHides(always, missing(MONDAY, 5))).toBe(false)
    expect(ruleHides(always, { type: 'target_gap', date: MONDAY, employeeId: 4, missingMinutes: 30 })).toBe(false)
    const untilTuesday = rule(ruleScopeFor(missing(MONDAY)), TUESDAY)
    expect(ruleHides(untilTuesday, missing(TUESDAY))).toBe(true)
    expect(ruleHides(untilTuesday, missing('2026-10-07'))).toBe(false)
  })

  it('hides only on the weekday of a weekday rule', () => {
    const mondays = rule(ruleScopeFor(missing(MONDAY), true))
    expect(ruleHides(mondays, missing(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(mondays, missing(TUESDAY))).toBe(false)
    const coverageMondays = rule(ruleScopeFor(coverage(MONDAY)))
    expect(ruleHides(coverageMondays, coverage(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(coverageMondays, coverage(TUESDAY))).toBe(false)
    expect(ruleHides(coverageMondays, coverage(NEXT_MONDAY, 8))).toBe(false)
  })

  it('hides an opening or closing warning of the same group (or the facility\'s) only', () => {
    const facility = rule(ruleScopeFor(edge(MONDAY)))
    expect(ruleHides(facility, edge(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(facility, edge(NEXT_MONDAY, 3))).toBe(false)
    expect(ruleHides(facility, { ...edge(NEXT_MONDAY), edge: 'closing' } as Warning)).toBe(false)
    expect(ruleHides(rule(ruleScopeFor(edge(MONDAY, 3))), edge(NEXT_MONDAY, 3))).toBe(true)
  })

  it('hides a Personalschlüssel gap of the group inside the window, of the same kind (Fachkräfte or all)', () => {
    const window = rule(ruleScopeFor(staffing(MONDAY, 420, 510)))
    expect(ruleHides(window, staffing(NEXT_MONDAY, 420, 510))).toBe(true)
    expect(ruleHides(window, staffing(NEXT_MONDAY, 450, 480))).toBe(true)
    expect(ruleHides(window, staffing(NEXT_MONDAY, 420, 540))).toBe(false)
    expect(ruleHides(window, staffing(NEXT_MONDAY, 390, 480))).toBe(false)
    expect(ruleHides(window, staffing(NEXT_MONDAY, 420, 510, false))).toBe(false)
    expect(ruleHides(window, { ...staffing(NEXT_MONDAY, 420, 510), groupId: 9 } as Warning)).toBe(false)
    expect(ruleHides(window, staffing(TUESDAY, 420, 510))).toBe(false)
  })

  it('never hides a legal hint, even with a rule of that kind in the database', () => {
    const forged = { ...rule(ruleScopeFor(missing(MONDAY))), kind: 'max_hours' } as unknown as WarningRule
    expect(ruleHides(forged, { type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 })).toBe(false)
  })
})

describe('applyWarningRules', () => {
  it('splits the warnings into the shown ones (in their order) and the hidden ones with their rule', () => {
    const mondays = { ...rule(ruleScopeFor(missing(MONDAY), true)), id: 1 }
    const facility = { ...rule(ruleScopeFor(edge(MONDAY))), id: 2 }
    const warnings = [missing(MONDAY), edge(MONDAY), missing(TUESDAY), edge(TUESDAY), missing(MONDAY, 5)]
    const { shown, hidden } = applyWarningRules(warnings, [mondays, facility])
    expect(shown).toEqual([missing(TUESDAY), edge(TUESDAY), missing(MONDAY, 5)])
    expect(hidden).toEqual([{ warning: missing(MONDAY), rule: mondays }, { warning: edge(MONDAY), rule: facility }])
    expect(applyWarningRules(warnings, []).hidden).toHaveLength(0)
  })
})

describe('the texts of a rule', () => {
  const names = new Map([[4, 'Anna']])
  const date = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`

  it('names the kind, the person or group and the weekday', () => {
    expect(ruleScopeText(namedScopeFor(missing(MONDAY), false, names)!)).toBe('Kein Eintrag – Anna')
    expect(ruleScopeText(namedScopeFor(missing(MONDAY), true, names)!)).toBe('Kein Eintrag – Anna, montags')
    expect(ruleScopeText(namedScopeFor(coverage(MONDAY), false, names)!)).toBe('Pflichtdienst Mäuse – Frühdienst, montags')
    expect(ruleScopeText(namedScopeFor(edge(TUESDAY), false, names)!)).toBe('Besetzung zur Öffnung (Einrichtung), dienstags')
    expect(ruleScopeText(namedScopeFor(staffing(MONDAY, 420, 480), false, names)!)).toBe('Personalschlüssel Bären 7:00–8:00 (Fachkräfte), montags')
    expect(namedScopeFor({ type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 }, false, names)).toBeNull()
  })

  it('adds the end', () => {
    const scope = namedScopeFor(missing(MONDAY), true, names)!
    expect(ruleText({ ...scope, until: '2026-12-31' }, date)).toBe('Kein Eintrag – Anna, montags, bis 31.12.2026')
    expect(ruleText({ ...scope, until: null }, date)).toBe('Kein Eintrag – Anna, montags')
  })
})
