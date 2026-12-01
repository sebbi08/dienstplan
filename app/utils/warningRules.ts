// „Immer ausblenden…“: the texts of rules that hide recurring plan warnings. The texts are imported relative so a test can
// load this file.
import { isPersonRuleKind, ruleScopeFor, type WarningRule, type WarningRuleScope, type WarningRuleThreshold } from '#shared/domain/warningRules'
import type { Warning } from '#shared/domain/warnings'
import { de } from '../locales/de'

/** A scope with the names it shows: the person, the group, the Pflichtdienst's label. */
export type NamedScope = WarningRuleScope & { employeeName: string | null; groupName: string | null; coverageLabel: string | null }

const t = de.warningRules

/**
 * What a rule hides, as one line: „Kein Eintrag – Anna“, „Kein Eintrag – Anna, montags“, „Pflichtdienst Mäuse – Frühdienst,
 * montags“, „Besetzung zur Öffnung (Einrichtung), montags“.
 */
export function ruleScopeText(scope: NamedScope): string {
  const day = scope.weekday === null ? '' : `, ${t.weekdays[scope.weekday] ?? '?'}`
  if (isPersonRuleKind(scope.kind)) return `${t.kinds[scope.kind]} – ${scope.employeeName ?? '?'}${day}`
  switch (scope.kind) {
    case 'coverage':
      return `${t.kinds.coverage} ${scope.groupName ? `${scope.groupName} – ` : ''}${scope.coverageLabel ?? '?'}${day}`
    case 'edge':
      return `${t.kinds.edge} ${t.edge[scope.variant === 'closing' ? 'closing' : 'opening']} (${scope.groupName ?? t.facilityHours})${day}`
  }
}

/**
 * The scope with how bad the warning may be, worded as the rule checks it: „…, montags, solange höchstens 1 fehlt und
 * mindestens 1 da ist“ (person rules: the scope).
 */
export function ruleLine(rule: NamedScope & WarningRuleThreshold): string {
  if (rule.found === null || rule.missing === null) return ruleScopeText(rule)
  return `${ruleScopeText(rule)}, ${t.threshold(rule.found, rule.missing)}`
}

/** The rule's line with its end: „…, bis 31.12.2026“ (nothing more without an end). */
export function ruleText(rule: NamedScope & Pick<WarningRule, 'until' | 'found' | 'missing'>, formatDate: (iso: string) => string): string {
  return rule.until === null ? ruleLine(rule) : `${ruleLine(rule)}, ${t.until(formatDate(rule.until))}`
}

/** The scope a warning offers, named from the warning itself and the plan's names (null: the kind cannot be hidden). */
export function namedScopeFor(warning: Warning, onWeekday: boolean, names: ReadonlyMap<number, string>): NamedScope | null {
  const scope = ruleScopeFor(warning, onWeekday)
  if (!scope) return null
  return {
    ...scope,
    employeeName: scope.employeeId === null ? null : names.get(scope.employeeId) ?? '?',
    groupName: 'groupName' in warning ? warning.groupName ?? null : null,
    coverageLabel: warning.type === 'coverage' ? warning.label : null,
  }
}
