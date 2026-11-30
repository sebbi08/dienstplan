import { weekday } from '#shared/domain/dates'
import type { EventTrainingResultDto } from '#shared/types/api'
import { de } from '../locales/de'
import { formatDayShort } from './format'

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
