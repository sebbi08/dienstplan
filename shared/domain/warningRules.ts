import { weekday } from './dates'
import type { IsoDate, Minutes } from './types'
import type { Warning } from './warnings'

/**
 * „Immer ausblenden…“: rules of a facility that hide recurring plan warnings for good (server/services/warningRules.ts).
 * A rule names a warning kind and its scope; every field set must match, `until` (inclusive) ends it. Only the kinds
 * below may be hidden; the legal hints (ArbZG, MuSchG, JArbSchG, § 45 SGB V) and the hints that ask for a change in the
 * plan keep only the per-occurrence „Zur Kenntnis genommen“.
 */

/** Kinds about one person: „für Anna“, optionally only on one weekday. */
export const PERSON_RULE_KINDS = [
  'missing_entry', 'target_gap', 'open_record', 'missing_record', 'record_without_plan', 'record_on_absence',
] as const
/** Kinds about the facility or a group: always on one weekday, with the group and the time window the warning has. */
export const DAY_RULE_KINDS = ['coverage', 'edge', 'staffing'] as const
export type PersonRuleKind = typeof PERSON_RULE_KINDS[number]
export type DayRuleKind = typeof DAY_RULE_KINDS[number]
export type WarningRuleKind = PersonRuleKind | DayRuleKind
export const WARNING_RULE_KINDS: readonly WarningRuleKind[] = [...PERSON_RULE_KINDS, ...DAY_RULE_KINDS]

/**
 * The legal hints: Arbeitszeitgesetz (§§ 3–5, also the stamped break and the stamped values), Mutterschutz (also its
 * neutral form „Arbeitszeitgrenze überschritten“), Jugendarbeitsschutz (also the missing birth year or birthday) and the
 * Kinderkrankentage (§ 45 SGB V). No rule hides them; the server refuses such a rule (warning_rule_legal).
 */
export const LEGAL_WARNING_KINDS: ReadonlySet<string> = new Set([
  'max_hours', 'max_hours_recorded', 'short_rest', 'short_rest_recorded', 'long_stretch', 'break_rule',
  'maternity', 'work_limit', 'youth', 'youth_birth_year', 'youth_birthday', 'child_sick_days',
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
 * hours) and `weekday`. `staffing`: `groupId`, `variant` f (Fachkräfte) / a (all staff), the window [from, to) – a gap
 * inside it is hidden – and `weekday`. Unused fields are null.
 */
export interface WarningRuleScope {
  kind: WarningRuleKind
  employeeId: number | null
  /** 0 = Monday … 6 = Sunday (shared/domain/dates.ts weekday). */
  weekday: number | null
  groupId: number | null
  coverageRuleId: number | null
  variant: string | null
  from: Minutes | null
  to: Minutes | null
}

export interface WarningRule extends WarningRuleScope {
  /** The last day the rule hides warnings (inclusive); null = no end. */
  until: IsoDate | null
}

const EMPTY = { employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null, from: null, to: null }

/**
 * The scope of a rule for this warning: a person kind for the person (with `onWeekday` only on the warning's weekday),
 * a facility or group kind on the warning's weekday with its group and window; null when the kind cannot be hidden.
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
    case 'staffing':
      return {
        ...EMPTY, kind: 'staffing', groupId: warning.groupId, variant: warning.fachkraft ? 'f' : 'a', from: warning.from, to: warning.to,
        weekday: day,
      }
    default:
      return null
  }
}

/** Whether the scope has exactly the fields its kind needs (and no others), with valid values. */
export function isValidRuleScope(scope: WarningRuleScope): boolean {
  const unset = (...values: unknown[]) => values.every(value => value === null)
  const validWeekday = scope.weekday === null || (Number.isInteger(scope.weekday) && scope.weekday >= 0 && scope.weekday <= 6)
  if (!validWeekday) return false
  if (isPersonRuleKind(scope.kind)) {
    return scope.employeeId !== null && unset(scope.groupId, scope.coverageRuleId, scope.variant, scope.from, scope.to)
  }
  if (scope.weekday === null) return false
  switch (scope.kind) {
    case 'coverage':
      return scope.coverageRuleId !== null && unset(scope.employeeId, scope.groupId, scope.variant, scope.from, scope.to)
    case 'edge':
      return (scope.variant === 'opening' || scope.variant === 'closing') && unset(scope.employeeId, scope.coverageRuleId, scope.from, scope.to)
    case 'staffing':
      return scope.groupId !== null && (scope.variant === 'f' || scope.variant === 'a') && unset(scope.employeeId, scope.coverageRuleId)
        && scope.from !== null && scope.to !== null && scope.from >= 0 && scope.from < scope.to && scope.to <= 24 * 60
    default:
      return false
  }
}

/** Whether two scopes are the same rule (a second „Immer ausblenden“ of it only changes its end). */
export function sameScope(a: WarningRuleScope, b: WarningRuleScope): boolean {
  return a.kind === b.kind && a.employeeId === b.employeeId && a.weekday === b.weekday && a.groupId === b.groupId
    && a.coverageRuleId === b.coverageRuleId && a.variant === b.variant && a.from === b.from && a.to === b.to
}

/** Whether the rule hides the warning: its kind, its end, its weekday and the scope of the kind. Never a legal hint. */
export function ruleHides(rule: WarningRule, warning: Warning): boolean {
  if (rule.kind !== warning.type || !isRuleKind(warning.type)) return false
  if (rule.until !== null && warning.date > rule.until) return false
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
    case 'staffing':
      return rule.groupId === warning.groupId && rule.variant === (warning.fachkraft ? 'f' : 'a')
        && rule.from !== null && rule.to !== null && warning.from >= rule.from && warning.to <= rule.to
    default:
      return false
  }
}

/** A warning hidden by a rule, with the (first) rule that hides it. */
export interface HiddenWarning<R extends WarningRule = WarningRule> {
  warning: Warning
  rule: R
}

/** The warnings the rules leave (in their order) and those they hide, each with its rule. */
export function applyWarningRules<R extends WarningRule>(
  warnings: readonly Warning[], rules: readonly R[],
): { shown: Warning[]; hidden: HiddenWarning<R>[] } {
  const shown: Warning[] = []
  const hidden: HiddenWarning<R>[] = []
  for (const warning of warnings) {
    const rule = rules.find(candidate => ruleHides(candidate, warning))
    if (rule) hidden.push({ warning, rule })
    else shown.push(warning)
  }
  return { shown, hidden }
}
