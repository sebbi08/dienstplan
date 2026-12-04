import type { MyRequirementsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { plannedText } from '~/utils/eventRequirements'
import { formatDate } from '~/utils/format'

/**
 * "alle 24 Monate" for a recurring kind of mandatory appointment, "einmalig" for one that is needed once (null), and
 * "der zweite nach 12 Monaten, dann alle 36 Monate" for one with a first interval (Betriebsarzt).
 */
export function intervalText(intervalMonths: number | null, firstIntervalMonths: number | null = null): string {
  if (intervalMonths === null) return de.requirements.once
  return firstIntervalMonths === null ? de.requirements.every(intervalMonths) : de.requirements.everyAfterFirst(firstIntervalMonths, intervalMonths)
}

type MyKind = MyRequirementsDto['kinds'][number]

/** The kinds „fällig“ for the person (what the start page counts), in the facility's order: the red box on top. */
export function myDueKinds(kinds: readonly MyKind[]): MyKind[] {
  return kinds.filter(kind => kind.due)
}

/**
 * A line of the box „Fällig“: „Betriebsarzt – seit 01.01.2026 fällig“, „Erste-Hilfe-Kurs – noch nie, geplant am
 * 15.12.2026“ (with the appointment planned for the person in the calendar, as in the employee list).
 */
export function myDueLine(kind: MyKind): string {
  const r = de.requirements
  const state = kind.lastDate === null || kind.dueOn === null ? r.myNever : r.myDueSince(formatDate(kind.dueOn))
  return [`${kind.type.name} – ${state}`, ...(kind.planned ? [plannedText(kind.planned)] : [])].join(', ')
}

/** „Nächster Termin“ of a kind: the appointment planned in the calendar, else the due date, „jetzt fällig“ or „–“. */
export function myNextText(kind: MyKind): string {
  if (kind.planned) return plannedText(kind.planned)
  if (kind.dueOn) return formatDate(kind.dueOn)
  return kind.due ? de.requirements.myDueNow : de.requirements.none
}
