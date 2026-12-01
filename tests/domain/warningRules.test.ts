import { describe, expect, it } from 'vitest'
import {
  applyWarningRules, isValidRuleScope, isValidThreshold, LEGAL_WARNING_KINDS, looserThreshold, notHideableReason, ruleHides,
  ruleMatches, ruleScopeFor, ruleToEdit, sameScope, thresholdOf, worseThanRule, type WarningRule,
} from '../../shared/domain/warningRules'
import type { Warning } from '../../shared/domain/warnings'
import { namedScopeFor, ruleLine, ruleScopeText, ruleText } from '../../app/utils/warningRules'

// 2026-10-05 is a Monday, 2026-10-06 a Tuesday, 2026-10-12 the next Monday.
const MONDAY = '2026-10-05'
const TUESDAY = '2026-10-06'
const NEXT_MONDAY = '2026-10-12'

const missing = (date: string, employeeId = 4): Warning => ({ type: 'missing_entry', date, employeeId })
const coverage = (date: string, ruleId = 7, found = 0, required = 1): Warning => ({
  type: 'coverage', date, ruleId, label: 'Frühdienst', found, required, groupName: 'Mäuse',
})
const edge = (date: string, groupId?: number, found = 0, required = 1): Warning => ({
  type: 'edge', date, edge: 'opening', time: 420, found, required, ...(groupId ? { groupId, groupName: 'Bären' } : {}),
})
const staffing = (date: string, from: number, to: number, fachkraft = true): Warning => ({
  type: 'staffing', date, groupId: 3, groupName: 'Bären', from, to, have: 1, need: 2, fachkraft,
})
/** The rule „Immer ausblenden…“ at this warning would make (with its numbers), optionally with an end. */
const ruleFor = (warning: Warning, until: string | null = null, onWeekday = false): WarningRule =>
  ({ ...ruleScopeFor(warning, onWeekday)!, ...thresholdOf(warning), until })

describe('the scope of a rule „Immer ausblenden…“', () => {
  it('takes a person\'s warning for the person, on all days or only on its weekday', () => {
    expect(ruleScopeFor(missing(MONDAY))).toEqual({
      kind: 'missing_entry', employeeId: 4, weekday: null, groupId: null, coverageRuleId: null, variant: null,
    })
    expect(ruleScopeFor(missing(MONDAY), true)).toMatchObject({ kind: 'missing_entry', employeeId: 4, weekday: 0 })
    expect(ruleScopeFor({ type: 'target_gap', date: TUESDAY, employeeId: 2, missingMinutes: 60 }, true)).toMatchObject({ employeeId: 2, weekday: 1 })
  })

  it('takes a facility or group warning on its weekday, with the Pflichtdienst or the group', () => {
    expect(ruleScopeFor(coverage(MONDAY))).toMatchObject({ kind: 'coverage', coverageRuleId: 7, weekday: 0, groupId: null })
    expect(ruleScopeFor(edge(MONDAY))).toMatchObject({ kind: 'edge', variant: 'opening', groupId: null, weekday: 0 })
    expect(ruleScopeFor(edge(MONDAY, 3))).toMatchObject({ kind: 'edge', variant: 'opening', groupId: 3 })
  })

  it('keeps the numbers of a facility or group warning (found there, missing), none of a person\'s', () => {
    expect(thresholdOf(coverage(MONDAY, 7, 1, 2))).toEqual({ found: 1, missing: 1 })
    expect(thresholdOf(edge(MONDAY, 3, 0, 2))).toEqual({ found: 0, missing: 2 })
    expect(thresholdOf(missing(MONDAY))).toEqual({ found: null, missing: null })
  })

  it('offers none for the legal hints – the Personalschlüssel among them – and the hints that ask for a change', () => {
    const legal: Warning[] = [
      { type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 },
      { type: 'short_rest', date: MONDAY, employeeId: 4, from: 1320, to: 420 },
      { type: 'long_stretch', date: MONDAY, employeeId: 4, minutes: 400 },
      { type: 'break_rule', date: MONDAY, employeeId: 4 },
      { type: 'work_limit', date: MONDAY, employeeId: 4, minutes: 600 },
      { type: 'youth_birth_year', date: MONDAY, employeeId: 4 },
      { type: 'child_sick_days', date: MONDAY, employeeId: 4, taken: 16, entitlement: 15 },
      staffing(MONDAY, 420, 480), staffing(MONDAY, 420, 480, false),
    ]
    for (const warning of legal) {
      expect(ruleScopeFor(warning), warning.type).toBeNull()
      expect(notHideableReason(warning.type), warning.type).toBe('legal')
    }
    for (const kind of ['maternity', 'youth', 'youth_birthday', 'max_hours_recorded', 'short_rest_recorded']) expect(notHideableReason(kind)).toBe('legal')
    expect(notHideableReason('long_absence_duty')).toBe('other')
    expect(notHideableReason('training_conflict')).toBe('other')
    expect(notHideableReason('missing_entry')).toBeNull()
    expect(notHideableReason('coverage')).toBeNull()
    expect(notHideableReason('edge')).toBeNull()
    expect(LEGAL_WARNING_KINDS.has('coverage')).toBe(false)
  })

  it('checks that a scope has exactly the fields of its kind', () => {
    for (const warning of [missing(MONDAY), coverage(MONDAY), edge(MONDAY, 3)]) {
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
    // The Personalschlüssel has no scope any more (legal).
    expect(isValidRuleScope({ ...ruleScopeFor(edge(MONDAY))!, kind: 'staffing', variant: 'f', groupId: 3 } as never)).toBe(false)
  })

  it('wants numbers exactly for a facility or group rule, at least one missing', () => {
    expect(isValidThreshold('coverage', { found: 1, missing: 1 })).toBe(true)
    expect(isValidThreshold('edge', { found: 0, missing: 2 })).toBe(true)
    expect(isValidThreshold('coverage', { found: null, missing: null })).toBe(false)
    expect(isValidThreshold('coverage', { found: 1, missing: 0 })).toBe(false)
    expect(isValidThreshold('edge', { found: -1, missing: 1 })).toBe(false)
    expect(isValidThreshold('edge', { found: 1.5, missing: 1 })).toBe(false)
    expect(isValidThreshold('missing_entry', { found: null, missing: null })).toBe(true)
    expect(isValidThreshold('missing_entry', { found: 0, missing: 1 })).toBe(false)
  })

  it('tells the same scope', () => {
    expect(sameScope(ruleScopeFor(missing(MONDAY), true)!, ruleScopeFor(missing(NEXT_MONDAY), true)!)).toBe(true)
    expect(sameScope(ruleScopeFor(missing(MONDAY), true)!, ruleScopeFor(missing(MONDAY))!)).toBe(false)
  })

  it('loosens the numbers on an edit, never tightens them', () => {
    expect(looserThreshold({ found: 1, missing: 1 }, { found: 0, missing: 2 })).toEqual({ found: 0, missing: 2 })
    expect(looserThreshold({ found: 0, missing: 2 }, { found: 1, missing: 1 })).toEqual({ found: 0, missing: 2 })
    expect(looserThreshold({ found: 2, missing: 2 }, { found: 1, missing: 1 })).toEqual({ found: 1, missing: 2 })
    expect(looserThreshold({ found: null, missing: null }, { found: null, missing: null })).toEqual({ found: null, missing: null })
  })
})

describe('ruleHides', () => {
  it('hides a person\'s warning of the person on every day, until the last day of the rule', () => {
    const always = ruleFor(missing(MONDAY))
    expect(ruleHides(always, missing(MONDAY))).toBe(true)
    expect(ruleHides(always, missing(TUESDAY))).toBe(true)
    expect(ruleHides(always, missing(MONDAY, 5))).toBe(false)
    expect(ruleHides(always, { type: 'target_gap', date: MONDAY, employeeId: 4, missingMinutes: 30 })).toBe(false)
    const untilTuesday = ruleFor(missing(MONDAY), TUESDAY)
    expect(ruleHides(untilTuesday, missing(TUESDAY))).toBe(true)
    expect(ruleHides(untilTuesday, missing('2026-10-07'))).toBe(false)
  })

  it('hides only on the weekday of a weekday rule', () => {
    const mondays = ruleFor(missing(MONDAY), null, true)
    expect(ruleHides(mondays, missing(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(mondays, missing(TUESDAY))).toBe(false)
    const coverageMondays = ruleFor(coverage(MONDAY))
    expect(ruleHides(coverageMondays, coverage(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(coverageMondays, coverage(TUESDAY))).toBe(false)
    expect(ruleHides(coverageMondays, coverage(NEXT_MONDAY, 8))).toBe(false)
  })

  it('hides an opening or closing warning of the same group (or the facility\'s) only', () => {
    const facility = ruleFor(edge(MONDAY))
    expect(ruleHides(facility, edge(NEXT_MONDAY))).toBe(true)
    expect(ruleHides(facility, edge(NEXT_MONDAY, 3))).toBe(false)
    expect(ruleHides(facility, { ...edge(NEXT_MONDAY), edge: 'closing' } as Warning)).toBe(false)
    expect(ruleHides(ruleFor(edge(MONDAY, 3)), edge(NEXT_MONDAY, 3))).toBe(true)
  })

  it('shows a Pflichtdienst warning again once it is worse than when hidden: 1 of 2 hidden, 0 of 2 shown', () => {
    const oneOfTwo = ruleFor(coverage(MONDAY, 7, 1, 2))
    expect(oneOfTwo).toMatchObject({ found: 1, missing: 1 })
    expect(ruleHides(oneOfTwo, coverage(NEXT_MONDAY, 7, 1, 2))).toBe(true)
    // Nobody there: worse.
    expect(ruleHides(oneOfTwo, coverage(NEXT_MONDAY, 7, 0, 2))).toBe(false)
    expect(worseThanRule(oneOfTwo, coverage(NEXT_MONDAY, 7, 0, 2))).toBe(true)
    // The Pflichtdienst asks for 3 now: 1 of 3, two missing – worse.
    expect(ruleHides(oneOfTwo, coverage(NEXT_MONDAY, 7, 1, 3))).toBe(false)
    // Better than then: still hidden (2 of 3 – one missing, two there).
    expect(ruleHides(oneOfTwo, coverage(NEXT_MONDAY, 7, 2, 3))).toBe(true)
    // Fewer there although no more missing (the Pflichtdienst asks for 1 now, nobody there): worse.
    expect(ruleHides(oneOfTwo, coverage(NEXT_MONDAY, 7, 0, 1))).toBe(false)
  })

  it('does the same for the staff at opening or closing, and never hides a facility warning without numbers', () => {
    const oneOfTwo = ruleFor(edge(MONDAY, 3, 1, 2))
    expect(ruleHides(oneOfTwo, edge(NEXT_MONDAY, 3, 1, 2))).toBe(true)
    expect(ruleHides(oneOfTwo, edge(NEXT_MONDAY, 3, 0, 2))).toBe(false)
    expect(ruleHides({ ...oneOfTwo, found: null, missing: null }, edge(NEXT_MONDAY, 3, 1, 2))).toBe(false)
  })

  it('never hides a legal hint, even with a rule of that kind in the database', () => {
    const forged = { ...ruleFor(missing(MONDAY)), kind: 'max_hours' } as unknown as WarningRule
    expect(ruleHides(forged, { type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 })).toBe(false)
    const staffingRule = { ...ruleFor(edge(MONDAY, 3)), kind: 'staffing' } as unknown as WarningRule
    expect(ruleHides(staffingRule, staffing(NEXT_MONDAY, 420, 480))).toBe(false)
    expect(ruleMatches(staffingRule, staffing(NEXT_MONDAY, 420, 480))).toBe(false)
  })
})

describe('applyWarningRules', () => {
  it('splits the warnings into the shown ones (in their order) and the hidden ones with their rule', () => {
    const mondays = { ...ruleFor(missing(MONDAY), null, true), id: 1 }
    const facility = { ...ruleFor(edge(MONDAY)), id: 2 }
    const warnings = [missing(MONDAY), edge(MONDAY), missing(TUESDAY), edge(TUESDAY), missing(MONDAY, 5)]
    const { shown, hidden, worse } = applyWarningRules(warnings, [mondays, facility])
    expect(shown).toEqual([missing(TUESDAY), edge(TUESDAY), missing(MONDAY, 5)])
    expect(hidden).toEqual([{ warning: missing(MONDAY), rule: mondays }, { warning: edge(MONDAY), rule: facility }])
    expect(worse).toEqual([])
    expect(applyWarningRules(warnings, []).hidden).toHaveLength(0)
  })

  it('names the shown warnings a rule in force is about but that got worse („trotz Regel angezeigt“), not those after its end', () => {
    const rule = { ...ruleFor(coverage(MONDAY, 7, 1, 2), NEXT_MONDAY), id: 3 }
    const worseOne = coverage(NEXT_MONDAY, 7, 0, 2)
    const afterEnd = coverage('2026-10-19', 7, 0, 2)
    const same = coverage(MONDAY, 7, 1, 2)
    const { shown, hidden, worse } = applyWarningRules([same, worseOne, afterEnd], [rule])
    expect(hidden).toEqual([{ warning: same, rule }])
    expect(shown).toEqual([worseOne, afterEnd])
    expect(worse).toEqual([{ warning: worseOne, rule }])
  })
})

describe('ruleToEdit („Immer ausblenden…“ again)', () => {
  it('finds the rule the warning is about – also one that ended or that it is worse than – and none on another weekday', () => {
    const ended = { ...ruleFor(missing(MONDAY), '2026-10-01'), id: 1 }
    expect(ruleToEdit([ended], missing(MONDAY))).toBe(ended)
    const oneOfTwo = { ...ruleFor(coverage(MONDAY, 7, 1, 2)), id: 2 }
    expect(ruleToEdit([ended, oneOfTwo], coverage(NEXT_MONDAY, 7, 0, 2))).toBe(oneOfTwo)
    const mondays = { ...ruleFor(missing(MONDAY, 5), null, true), id: 3 }
    expect(ruleToEdit([mondays], missing(TUESDAY, 5))).toBeNull()
    expect(ruleToEdit([mondays], missing(NEXT_MONDAY, 5))).toBe(mondays)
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
    expect(namedScopeFor({ type: 'max_hours', date: MONDAY, employeeId: 4, minutes: 700 }, false, names)).toBeNull()
    expect(namedScopeFor(staffing(MONDAY, 420, 480), false, names)).toBeNull()
  })

  it('adds how bad a facility or group warning may be, and the end', () => {
    const scope = namedScopeFor(missing(MONDAY), true, names)!
    expect(ruleText({ ...scope, found: null, missing: null, until: '2026-12-31' }, date)).toBe('Kein Eintrag – Anna, montags, bis 31.12.2026')
    expect(ruleText({ ...scope, found: null, missing: null, until: null }, date)).toBe('Kein Eintrag – Anna, montags')
    const early = { ...namedScopeFor(coverage(MONDAY, 7, 1, 2), false, names)!, ...thresholdOf(coverage(MONDAY, 7, 1, 2)) }
    expect(ruleLine(early)).toBe('Pflichtdienst Mäuse – Frühdienst, montags, solange nicht schlechter als 1 von 2')
    expect(ruleText({ ...early, until: '2026-12-31' }, date))
      .toBe('Pflichtdienst Mäuse – Frühdienst, montags, solange nicht schlechter als 1 von 2, bis 31.12.2026')
  })
})
