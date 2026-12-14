import type { DayTemplateApplyResult } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * How long the result toast of „Vorlage einsetzen“ / „Tagesvorlage einsetzen“ stays: 6 seconds, 2.5 more per line of
 * its description, at most 30 seconds (it can still be closed any time).
 */
export function resultToastDuration(description?: string): number {
  const lines = description ? description.split('\n').length : 0
  return Math.min(30_000, 6_000 + lines * 2_500)
}

/** Keeps the description's line breaks (Nuxt UI shows it as plain text). */
export const RESULT_TOAST_UI = { description: 'whitespace-pre-line' }

/**
 * The toast after „Tagesvorlage einsetzen“: how many people were filled, whom it skipped and why („Anna (abwesend)“),
 * with a hint to „Dienste ersetzen“ when someone's day was already filled, how many already had the template's duties
 * ('replace'), and whether Info 1 / Info 2 kept their own text. A warning when nobody was filled or left as in the
 * template.
 */
export function dayTemplateResultToast(result: DayTemplateApplyResult): { title: string; description?: string; color: 'success' | 'warning' } {
  const t = de.dayTemplates
  const lines = [
    ...(result.skipped.length
      ? [t.skipped(result.skipped.map(item => t.skippedPerson(item.name, t.skipReasons[item.reason])).join(', '))]
      : []),
    ...(result.skipped.some(item => item.reason === 'occupied') ? [t.occupiedHint] : []),
    ...(result.unchanged ? [t.unchanged(result.unchanged)] : []),
    ...(result.infosKept ? [t.infoKept] : []),
  ]
  return {
    title: t.applied(result.filled), ...(lines.length ? { description: lines.join('\n') } : {}),
    color: result.filled > 0 || result.unchanged > 0 ? 'success' : 'warning',
  }
}
