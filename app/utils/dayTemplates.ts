import type { DayTemplateApplyResult } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * The toast after „Tagesvorlage einsetzen“: how many people were filled, whom it skipped and why („Anna (abwesend)“),
 * and whether Info 1 / Info 2 kept their own text. A warning when nobody was filled.
 */
export function dayTemplateResultToast(result: DayTemplateApplyResult): { title: string; description?: string; color: 'success' | 'warning' } {
  const t = de.dayTemplates
  const lines = [
    ...(result.skipped.length
      ? [t.skipped(result.skipped.map(item => t.skippedPerson(item.name, t.skipReasons[item.reason])).join(', '))]
      : []),
    ...(result.infosKept ? [t.infoKept] : []),
  ]
  return {
    title: t.applied(result.filled), ...(lines.length ? { description: lines.join('\n') } : {}),
    color: result.filled > 0 ? 'success' : 'warning',
  }
}
