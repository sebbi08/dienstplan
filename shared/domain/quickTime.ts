import {
  parseTime, type BreakSpan, type SecondBreakError, type SpanError, type TimeSpan, validateSecondBreak, validateSpan,
} from './time'

/** Why a typed time span is refused: nothing typed, not „von-bis“, a clock time that does not exist, or a span error. */
export type QuickTimeError = 'empty' | 'format' | 'invalid_time' | Exclude<SpanError, 'incomplete_break'> | SecondBreakError

/** A clock time as parseTime takes it: "7", "730", "0730", "7:30", "7.30", "7,30". */
const TIME = String.raw`(\d{1,2}(?:[:.,]?\d{2})?)`
/** Between two times: "-", "–", "—", the minus sign "−" (U+2212, e.g. from a phone keyboard) or „bis“, with or without spaces. */
const DASH = String.raw`\s*(?:-|–|—|−|bis)\s*`
/** „P“ or „Pause“ and a break's „von-bis“ (" P 11:30-12", ", Pause: 11.30 bis 12"). */
const BREAK = String.raw`(?:\s*[,;]?\s*(?:pause|p)\.?\s*:?\s*${TIME}${DASH}${TIME})`
/** „von-bis“, optionally followed by up to two breaks ("9:45-19 P 10:30-10:45 P 12:15-13"). */
const QUICK_TIME = new RegExp(String.raw`^${TIME}${DASH}${TIME}${BREAK}?${BREAK}?$`, 'i')

/**
 * A special shift's times typed into a plan or template cell: „7:30-14:00“, „730-14“, „7.30–14“, „7 bis 14“, with an
 * optional break „P 11:30-12:00“ / „Pause 11:30-12“ and an optional second one after it („… P 12:15-13“, the dialog's
 * „2. Pause“). Checked like the „Sonderdienst“ dialog (TimeInput, validateSpan, validateSecondBreak): the 5-minute grid,
 * the end after the start, both breaks inside the shift and not overlapping each other.
 */
export function parseQuickTime(text: string): { span: TimeSpan; secondBreak?: BreakSpan } | { error: QuickTimeError } {
  const trimmed = text.trim()
  if (!trimmed) return { error: 'empty' }
  const match = QUICK_TIME.exec(trimmed)
  if (!match) return { error: 'format' }
  // A break left out is undefined; a typed time that does not exist (7:75, 25) is null.
  const times = match.slice(1, 7).map(value => (value === undefined ? undefined : parseTime(value)))
  if (times.includes(null)) return { error: 'invalid_time' }
  const [start, end, breakStart, breakEnd, break2Start, break2End] = times
  const span: TimeSpan = { start: start!, end: end!, breakStart: breakStart ?? null, breakEnd: breakEnd ?? null }
  const error = validateSpan(span)
  // Both break times are typed or none (the pattern), so validateSpan never finds an incomplete break.
  if (error && error !== 'incomplete_break') return { error }
  if (break2Start === undefined || break2End === undefined) return { span }
  const secondBreak = { start: break2Start!, end: break2End! }
  const secondError = validateSecondBreak(span, secondBreak)
  return secondError ? { error: secondError } : { span, secondBreak }
}
