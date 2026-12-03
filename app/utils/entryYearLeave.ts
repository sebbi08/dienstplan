import type { EntryYearLeave } from '#shared/domain/entryYearLeave'
import { de } from '~/locales/de'
import { formatNumber } from '~/utils/format'

/**
 * The line under „Urlaubstage pro Jahr“ when creating someone during the year: the pro rata days with how they come
 * about, or the statutory minimum when that is more; null when the entry year simply has the yearly value.
 */
export function entryYearLeaveText(leave: EntryYearLeave): string | null {
  if (leave.basis === 'full') return null
  const days = formatNumber(leave.days)
  if (leave.basis === 'statutory') return de.employees.entryYearStatutory(leave.year, days, formatNumber(leave.proRata))
  return de.employees.entryYearProRata(leave.year, days, leave.months, formatNumber(leave.perYear))
}
