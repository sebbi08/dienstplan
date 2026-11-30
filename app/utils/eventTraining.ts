import { weekday } from '#shared/domain/dates'
import type { CalendarEventSaveDto, CalendarEventSaveResultDto, EventTrainingResultDto } from '#shared/types/api'
import { de } from '../locales/de'
import { formatDayShort } from './format'

type Ask = (message: string, options: { confirmLabel: string; danger: boolean }) => Promise<boolean>

/**
 * Saves the appointment (new: `eventId` null). When its Fortbildung would go into an already released month (a new one
 * reaching into the past, or „im Dienstplan eintragen“ ticked for the first time), the server refuses it (409
 * event_training_released with the months and the number of entries): asked with `ask`, then sent again with
 * `confirmReleased`. Cancelled: null, nothing is saved.
 */
export async function saveCalendarEvent(eventId: number | null, value: CalendarEventSaveDto, ask: Ask): Promise<CalendarEventSaveResultDto | null> {
  const send = (body: CalendarEventSaveDto) => (eventId
    ? $fetch<CalendarEventSaveResultDto>(`/api/calendar-events/${eventId}`, { method: 'PUT', body })
    : $fetch<CalendarEventSaveResultDto>('/api/calendar-events', { method: 'POST', body }))
  try {
    return await send(value)
  }
  catch (failure) {
    const data = (failure as { data?: { data?: { code?: string; details?: { months?: string[]; entries?: number } } } } | null)?.data?.data
    if (data?.code !== 'event_training_released') throw failure
    const months = (data.details?.months ?? []).map(month => `${de.months[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`)
    if (!await ask(de.eventTraining.releasedConfirm(months, data.details?.entries ?? 0), { confirmLabel: de.common.save, danger: false })) return null
    return await send({ ...value, confirmReleased: true })
  }
}

/** „3 Tage eingetragen · 1 entfernt“: what saving the appointment did to the plan. */
export function trainingSummary(result: EventTrainingResultDto): string {
  return de.eventTraining.counts(result.added, result.changed, result.removed)
}

const dayList = (dates: string[]) => dates.map(date => formatDayShort(date, weekday(date))).join(', ')

/** One line per person and reason that got no Fortbildung: „Anna: Di 10.12., Mi 11.12. – Urlaub“; overlaps first. */
export function trainingSkippedLines(result: EventTrainingResultDto): { text: string; conflict: boolean }[] {
  return [...result.skipped]
    .sort((a, b) => Number(b.reason === 'conflict') - Number(a.reason === 'conflict') || a.name.localeCompare(b.name, 'de'))
    .map(item => ({
      text: de.eventTraining.skippedLine(item.name, de.eventTraining.reasons[item.reason], dayList(item.dates)),
      conflict: item.reason === 'conflict',
    }))
}

/** One line per person whose Fortbildung went on days without a daily target (credited nothing without „Ganze Dauer“). */
export function trainingDaysOffLines(result: EventTrainingResultDto): string[] {
  return [...(result.daysOff ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map(item => de.eventTraining.daysOffLine(item.name, dayList(item.dates)))
}

/**
 * After saving: the dialog with the days left out or the days off without hours, only when there are any (otherwise a
 * toast with the summary is enough).
 */
export function needsTrainingDialog(result: EventTrainingResultDto | null): result is EventTrainingResultDto {
  return result !== null && (result.skipped.length > 0 || (result.daysOff ?? []).length > 0)
}
