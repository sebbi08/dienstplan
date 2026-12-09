// The label texts are imported relative so a test can load this file.
import type { DayHours, OpeningHours } from '#shared/domain/openingHours'
import { WEEKDAY_BITS } from '#shared/domain/openingHours'
import { formatTime, parseTime } from '#shared/domain/time'
import { de } from '../locales/de'

/** One weekday in the settings form: typed times (empty = not entered) or closed; `careUntil` „Betreuung nur bis“. */
export interface DayForm { open: string; close: string; closed: boolean; careUntil: string }

/**
 * The opening hours of the facility or of one group as the form edits them; `careFrom`/`careTo` the period of the care
 * times as ISO dates ('' = open-ended).
 */
export interface HoursForm { days: DayForm[]; minAtOpening: number; minAtClosing: number; careFrom: string; careTo: string }

const WEEKDAY_COUNT = 5

/** The form for saved hours; null (nothing saved) gives an empty form with the default minimum counts. */
export function toHoursForm(hours: OpeningHours | null): HoursForm {
  return {
    days: Array.from({ length: WEEKDAY_COUNT }, (_, index) => {
      const day = hours?.days[index]
      return {
        open: day?.open == null ? '' : formatTime(day.open),
        close: day?.close == null ? '' : formatTime(day.close),
        closed: day?.closed ?? false,
        careUntil: day?.careUntil == null ? '' : formatTime(day.careUntil),
      }
    }),
    minAtOpening: hours?.minAtOpening ?? 1,
    minAtClosing: hours?.minAtClosing ?? 1,
    careFrom: hours?.careFrom ?? '',
    careTo: hours?.careTo ?? '',
  }
}

/** Whether any weekday of the form has a „Betreuung nur bis“ typed (only then the period is shown and sent). */
export function hasCareTimes(form: HoursForm): boolean {
  return form.days.some(day => !day.closed && day.careUntil.trim() !== '')
}

/** Whether the typed period lies before `today` („abgelaufen“) or after it („gilt noch nicht“); null = applies or none typed. */
export function carePeriodState(form: HoursForm, today: string): 'expired' | 'notYet' | null {
  if (form.careTo && form.careTo < today) return 'expired'
  if (form.careFrom && form.careFrom > today) return 'notYet'
  return null
}

/** „Betreuung bis entfernen“: clears every care time and the period (saved with the next „Speichern“). */
export function clearCare(form: HoursForm): void {
  for (const day of form.days) day.careUntil = ''
  form.careFrom = ''
  form.careTo = ''
}

/**
 * The form to show after the data was (re)loaded. `storedJson` is what the form was last built from (undefined: never synced).
 * A form never synced or without edits takes the fresh values; one with unsaved edits keeps them unless it was just saved.
 */
export function nextForm(current: HoursForm | undefined, storedJson: string | undefined, fresh: HoursForm, justSaved: boolean): HoursForm {
  const untouched = current === undefined || storedJson === undefined || JSON.stringify(current) === storedJson
  return untouched || justSaved ? fresh : current
}

/** A minimum count as a number: an emptied field gives '' and becomes 0, which the server rejects as opening_min_invalid. */
function count(value: unknown): number {
  return typeof value === 'number' ? value : Number(value) || 0
}

/**
 * The body to save, or null while a typed time is unreadable. A closed day sends no times (and no care time); a care
 * time and the period are sent only when typed (the period only with at least one care time).
 */
export function fromHoursForm(form: HoursForm): OpeningHours | null {
  const days: DayHours[] = []
  for (const day of form.days) {
    if (day.closed) {
      days.push({ open: null, close: null, closed: true })
      continue
    }
    const open = day.open.trim() ? parseTime(day.open) : null
    const close = day.close.trim() ? parseTime(day.close) : null
    const careText = day.careUntil.trim()
    const careUntil = careText ? parseTime(careText) : null
    if ((day.open.trim() && open === null) || (day.close.trim() && close === null) || (careText && careUntil === null)) return null
    days.push({ open, close, closed: false, ...(careUntil === null ? {} : { careUntil }) })
  }
  const hours: OpeningHours = { days, minAtOpening: count(form.minAtOpening), minAtClosing: count(form.minAtClosing) }
  if (days.some(day => day.careUntil != null)) {
    if (form.careFrom) hours.careFrom = form.careFrom
    if (form.careTo) hours.careTo = form.careTo
  }
  return hours
}

/** Whether any weekday of the hours is entered (times or closed). */
export function hasOwnDays(hours: OpeningHours | null): boolean {
  return hours !== null && hours.days.some(day => day.closed || day.open !== null || day.close !== null)
}

/**
 * A day's hours for the plan: "7:00–16:30", "geschlossen", null when not entered. With a „Betreuung nur bis“ (the plan
 * sends it only on days it applies): "7:00–17:00, Betreuung bis 16:30"; `care` 'short' "7:00–17:00, Betr. bis 16:30"
 * for the narrow group column, 'none' only the opening time (the plan header puts the care end on a line of its own).
 */
export function dayHoursText(day: DayHours | null | undefined, care: 'full' | 'short' | 'none' = 'full'): string | null {
  if (!day) return null
  if (day.closed) return de.openingHours.closed
  if (day.open === null || day.close === null) return null
  const hours = `${formatTime(day.open)}–${formatTime(day.close)}`
  const careText = care === 'none' ? null : careUntilText(day, care === 'short')
  return careText === null ? hours : `${hours}, ${careText}`
}

/** The care end of a day: "Betreuung bis 16:30" (`short` "Betr. bis 16:30"); null without one or on a closed day. */
export function careUntilText(day: DayHours | null | undefined, short = false): string | null {
  if (!day || day.closed || day.careUntil == null) return null
  return (short ? de.openingHours.careLineShort : de.openingHours.careLine)(formatTime(day.careUntil))
}

/** The weekdays of a weekday mask: "Mo–Do", "Fr", "Mo, Mi–Fr"; empty for all five weekdays. */
export function weekdaysText(mask: number): string {
  const names = de.weekdaysShort.slice(0, WEEKDAY_COUNT)
  const on = WEEKDAY_BITS.map(bit => (mask & bit) !== 0)
  if (on.every(Boolean)) return ''
  const parts: string[] = []
  for (let from = 0; from < on.length; from++) {
    if (!on[from]) continue
    let to = from
    while (on[to + 1]) to++
    parts.push(to - from >= 2 ? `${names[from]}–${names[to]}` : names.slice(from, to + 1).join(', '))
    from = to
  }
  return parts.join(', ')
}
