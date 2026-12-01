import { weekday } from './dates'
import type { IsoDate } from './types'
import type { Warning } from './warnings'

/**
 * „Immer ausblenden…“: rules of a facility that hide recurring plan warnings for good (server/services/warningRules.ts).
 * A rule names a warning kind and its scope; every field set must match, `until` (inclusive) ends it. A facility or group
 * warning also keeps the numbers it had when it was hidden: it is hidden only while it is no worse. Only the kinds below
 * may be hidden; the legal hints (ArbZG, MuSchG, JArbSchG, Personalschlüssel, § 45 SGB V) and the hints that ask for a
 * change in the plan keep only the per-occurrence „Zur Kenntnis genommen“.
 */

/** Kinds about one person: „für Anna“, optionally only on one weekday. */
export const PERSON_RULE_KINDS = [
  'missing_entry', 'target_gap', 'open_record', 'missing_record', 'record_without_plan', 'record_on_absence',
] as const
/** Kinds about the facility or a group (the facility's own minimums): always on one weekday, with the group they have. */
export const DAY_RULE_KINDS = ['coverage', 'edge'] as const
export type PersonRuleKind = typeof PERSON_RULE_KINDS[number]
export type DayRuleKind = typeof DAY_RULE_KINDS[number]
export type WarningRuleKind = PersonRuleKind | DayRuleKind
export const WARNING_RULE_KINDS: readonly WarningRuleKind[] = [...PERSON_RULE_KINDS, ...DAY_RULE_KINDS]

/**
 * The legal hints: Arbeitszeitgesetz (§§ 3–5, also the stamped break and the stamped values), Mutterschutz (also its
 * neutral form „Arbeitszeitgrenze überschritten“), Jugendarbeitsschutz (also the missing birth year or birthday), the
 * Personalschlüssel (`staffing`: the state's minimum staffing, e.g. KiTaG/KiTaVO BW Mindestpersonalschlüssel, which the
 * operating licence depends on) and the Kinderkrankentage (§ 45 SGB V). No rule hides them; the server refuses such a rule
 * (warning_rule_legal).
 */
export const LEGAL_WARNING_KINDS: ReadonlySet<string> = new Set([
  'max_hours', 'max_hours_recorded', 'short_rest', 'short_rest_recorded', 'long_stretch', 'break_rule',
  'maternity', 'work_limit', 'youth', 'youth_birth_year', 'youth_birthday', 'staffing', 'child_sick_days',
])

export function isRuleKind(kind: string): kind is WarningRuleKind {
  return (WARNING_RULE_KINDS as readonly string[]).includes(kind)
}

export function isPersonRuleKind(kind: string): kind is PersonRuleKind {
  return (PERSON_RULE_KINDS as readonly string[]).includes(kind)
}

/** Why a warning cannot be hidden by a rule: a legal hint, or another kind (a hint that asks for a change); null = it can. */
export function notHideableReason(kind: string): 'legal' | 'other' | null {
  if (LEGAL_WARNING_KINDS.has(kind)) return 'legal'
  return isRuleKind(kind) ? null : 'other'
}

/**
 * What a rule hides. Person kinds: `employeeId`, optionally `weekday`. `coverage`: the Pflichtdienst (`coverageRuleId`,
 * its group and times come with it) and `weekday`. `edge`: `variant` opening/closing, `groupId` (null = the facility's
 * hours) and `weekday`. Unused fields are null.
 */
export interface WarningRuleScope {
  kind: WarningRuleKind
  employeeId: number | null
  /** 0 = Monday … 6 = Sunday (shared/domain/dates.ts weekday). */
  weekday: number | null
  groupId: number | null
  coverageRuleId: number | null
  variant: string | null
}

/**
 * How bad a facility or group warning (Pflichtdienst, Besetzung zur Öffnung/Schließung) may be and still be hidden: at
 * least `found` there and at most `missing` short – the warning's numbers when it was hidden. Null for the person kinds.
 */
export interface WarningRuleThreshold {
  found: number | null
  missing: number | null
}

export interface WarningRule extends WarningRuleScope, WarningRuleThreshold {
  /** The last day the rule hides warnings (inclusive); null = no end. */
  until: IsoDate | null
}

const EMPTY = { employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null }

/**
 * The scope of a rule for this warning: a person kind for the person (with `onWeekday` only on the warning's weekday),
 * a facility or group kind on the warning's weekday with its group; null when the kind cannot be hidden.
 */
export function ruleScopeFor(warning: Warning, onWeekday = false): WarningRuleScope | null {
  const day = weekday(warning.date)
  switch (warning.type) {
    case 'missing_entry':
    case 'target_gap':
    case 'open_record':
    case 'missing_record':
    case 'record_without_plan':
    case 'record_on_absence':
      return { ...EMPTY, kind: warning.type, employeeId: warning.employeeId, weekday: onWeekday ? day : null }
    case 'coverage':
      return { ...EMPTY, kind: 'coverage', coverageRuleId: warning.ruleId, weekday: day }
    case 'edge':
      return { ...EMPTY, kind: 'edge', variant: warning.edge, groupId: warning.groupId ?? null, weekday: day }
    default:
      return null
  }
}

/** The numbers of a warning a rule keeps: found and missing of a Pflichtdienst or opening/closing, else none. */
export function thresholdOf(warning: Warning): WarningRuleThreshold {
  if (warning.type === 'coverage' || warning.type === 'edge') {
    return { found: warning.found, missing: Math.max(0, warning.required - warning.found) }
  }
  return { found: null, missing: null }
}

/** The looser of two thresholds (fewest found, most missing): editing a rule never makes it hide less than before. */
export function looserThreshold(a: WarningRuleThreshold, b: WarningRuleThreshold): WarningRuleThreshold {
  if (a.found === null || a.missing === null) return b
  if (b.found === null || b.missing === null) return a
  return { found: Math.min(a.found, b.found), missing: Math.max(a.missing, b.missing) }
}

/** Whether the scope has exactly the fields its kind needs (and no others), with valid values. */
export function isValidRuleScope(scope: WarningRuleScope): boolean {
  const unset = (...values: unknown[]) => values.every(value => value === null)
  const validWeekday = scope.weekday === null || (Number.isInteger(scope.weekday) && scope.weekday >= 0 && scope.weekday <= 6)
  if (!validWeekday) return false
  if (isPersonRuleKind(scope.kind)) {
    return scope.employeeId !== null && unset(scope.groupId, scope.coverageRuleId, scope.variant)
  }
  if (scope.weekday === null) return false
  switch (scope.kind) {
    case 'coverage':
      return scope.coverageRuleId !== null && unset(scope.employeeId, scope.groupId, scope.variant)
    case 'edge':
      return (scope.variant === 'opening' || scope.variant === 'closing') && unset(scope.employeeId, scope.coverageRuleId)
    default:
      return false
  }
}

/** Whether a kind's threshold is there exactly when it needs one: whole numbers, at least one missing. */
export function isValidThreshold(kind: WarningRuleKind, threshold: WarningRuleThreshold): boolean {
  if (isPersonRuleKind(kind)) return threshold.found === null && threshold.missing === null
  return Number.isInteger(threshold.found) && threshold.found! >= 0 && Number.isInteger(threshold.missing) && threshold.missing! >= 1
}

/** Whether two scopes are the same rule (there is only ever one rule of a scope; a second „Immer ausblenden“ edits it). */
export function sameScope(a: WarningRuleScope, b: WarningRuleScope): boolean {
  return a.kind === b.kind && a.employeeId === b.employeeId && a.weekday === b.weekday && a.groupId === b.groupId
    && a.coverageRuleId === b.coverageRuleId && a.variant === b.variant
}

/**
 * Whether the rule is about this warning: its kind, its weekday and the scope of the kind – not its end, not the numbers.
 * Never a legal hint. „Immer ausblenden…“ at such a warning edits this rule instead of making another.
 */
export function ruleMatches(rule: WarningRuleScope, warning: Warning): boolean {
  if (rule.kind !== warning.type || !isRuleKind(warning.type)) return false
  if (rule.weekday !== null && weekday(warning.date) !== rule.weekday) return false
  switch (warning.type) {
    case 'missing_entry':
    case 'target_gap':
    case 'open_record':
    case 'missing_record':
    case 'record_without_plan':
    case 'record_on_absence':
      return rule.employeeId === warning.employeeId
    case 'coverage':
      return rule.coverageRuleId === warning.ruleId
    case 'edge':
      return rule.variant === warning.edge && rule.groupId === (warning.groupId ?? null)
    default:
      return false
  }
}

/** Whether a facility or group warning is worse than the rule allows: fewer there, or more missing (or no numbers kept). */
export function worseThanRule(rule: WarningRuleThreshold, warning: Warning): boolean {
  const now = thresholdOf(warning)
  if (now.found === null || now.missing === null) return false
  if (rule.found === null || rule.missing === null) return true
  return now.found < rule.found || now.missing > rule.missing
}

/** Whether the rule still applies on the warning's day (its end is inclusive). */
function inForce(rule: WarningRule, warning: Warning): boolean {
  return rule.until === null || warning.date <= rule.until
}

/** Whether the rule hides the warning: about it, in force on its day and the warning no worse than when hidden. */
export function ruleHides(rule: WarningRule, warning: Warning): boolean {
  return ruleMatches(rule, warning) && inForce(rule, warning) && !worseThanRule(rule, warning)
}

/** A warning hidden by a rule (or shown despite one, being worse), with the (first) rule. */
export interface HiddenWarning<R extends WarningRule = WarningRule> {
  warning: Warning
  rule: R
}

/**
 * The warnings the rules leave (in their order), those they hide, each with its rule, and among the shown ones those a
 * rule in force would hide but for being worse than when it was hidden („trotz Regel angezeigt“).
 */
export function applyWarningRules<R extends WarningRule>(
  warnings: readonly Warning[], rules: readonly R[],
): { shown: Warning[]; hidden: HiddenWarning<R>[]; worse: HiddenWarning<R>[] } {
  const shown: Warning[] = []
  const hidden: HiddenWarning<R>[] = []
  const worse: HiddenWarning<R>[] = []
  for (const warning of warnings) {
    const rule = rules.find(candidate => ruleHides(candidate, warning))
    if (rule) {
      hidden.push({ warning, rule })
      continue
    }
    shown.push(warning)
    const outdone = rules.find(candidate => ruleMatches(candidate, warning) && inForce(candidate, warning))
    if (outdone) worse.push({ warning, rule: outdone })
  }
  return { shown, hidden, worse }
}

/**
 * The rule „Immer ausblenden…“ at this warning edits instead of making another: the first rule about it, whatever its end
 * (a rule that ended, or one the warning is worse than); null = the dialog makes a new rule.
 */
export function ruleToEdit<R extends WarningRule>(rules: readonly R[], warning: Warning): R | null {
  return rules.find(rule => ruleMatches(rule, warning)) ?? null
}
