import { weekday } from '#shared/domain/dates'
import type { EventTrainingResultDto } from '#shared/types/api'
import { de } from '../locales/de'
import { formatDayShort } from './format'

/** „3 Tage eingetragen · 1 entfernt“: what saving the appointment did to the plan. */
export function trainingSummary(result: EventTrainingResultDto): string {
  return de.eventTraining.counts(result.added, result.changed, result.removed)
}

/** One line per person and reason that got no Fortbildung: „Anna: Di 10.12., Mi 11.12. – Urlaub“; overlaps first. */
export function trainingSkippedLines(result: EventTrainingResultDto): { text: string; conflict: boolean }[] {
  return [...result.skipped]
    .sort((a, b) => Number(b.reason === 'conflict') - Number(a.reason === 'conflict') || a.name.localeCompare(b.name, 'de'))
    .map(item => ({
      text: de.eventTraining.skippedLine(
        item.name, de.eventTraining.reasons[item.reason], item.dates.map(date => formatDayShort(date, weekday(date))).join(', '),
      ),
      conflict: item.reason === 'conflict',
    }))
}

/** After saving: the dialog with the days left out, only when there are any (otherwise a toast with the summary is enough). */
export function needsTrainingDialog(result: EventTrainingResultDto | null): result is EventTrainingResultDto {
  return result !== null && result.skipped.length > 0
}
