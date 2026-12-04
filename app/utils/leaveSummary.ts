import type { IsoDate } from '#shared/domain/types'
import type { LeaveRequestDto, MyLeaveForfeitInfo } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDayMonth } from '~/utils/format'

/**
 * „Mein Urlaub“ in one line instead of the number tiles: „Noch frei: 32 Tage (davon 32 aus 2026, bis 31.03.2027
 * nehmen) · beantragt: 5 Tage“. `available` is the year's „frei verfügbar“, `remaining` the leave that lapses next
 * (the notice on remaining leave, read or not), `requested` the days of the open Urlaub requests (openLeaveDays).
 */
export function leaveShortLine(input: { available: number; remaining: MyLeaveForfeitInfo['remaining']; requested: number }): string {
  const t = de.leave.short
  const parts = [t.free(input.available)]
  if (input.remaining && input.remaining.days > 0) {
    parts[0] += ` ${t.lapses(input.remaining.days, input.remaining.year, formatDate(input.remaining.forfeitDate))}`
  }
  if (input.requested > 0) parts.push(t.requested(input.requested))
  return parts.join(' · ')
}

/** The leave days the open Urlaub requests ask for (Überstundenfrei takes no leave days, decided requests are in the plan). */
export function openLeaveDays(requests: readonly LeaveRequestDto[] | null | undefined): number {
  return (requests ?? []).filter(request => request.status === 'open' && request.kind === 'vacation')
    .reduce((sum, request) => sum + request.workdays, 0)
}

/** Under the coming year's „Übertrag Vorjahr“: „voraussichtlich, verfällt am 31.03.“. */
export function carryForecastLabel(forfeitDate: IsoDate): string {
  return de.leave.short.carryForecast(formatDayMonth(forfeitDate))
}
