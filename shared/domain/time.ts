import type { Minutes } from './types'

export interface TimeSpan {
  start: Minutes
  end: Minutes
  breakStart: Minutes | null
  breakEnd: Minutes | null
}

export type SpanError = 'not_on_grid' | 'end_before_start' | 'incomplete_break' | 'break_outside'

/** A second break of a duty („2. Pause“ in the entry dialog; stored as the cell's separate break entry). */
export interface BreakSpan {
  start: Minutes
  end: Minutes
}

export type SecondBreakError = 'not_on_grid' | 'second_break_outside' | 'breaks_overlap'

const pad = (value: number) => String(value).padStart(2, '0')

/** Typed clock time: "8:45", "8.45", "8,45", "845", "0845"; a bare hour ("14") means full hour. */
export function parseTime(value: string): Minutes | null {
  const match = /^(\d{1,2})(?:[:.,]?(\d{2}))?$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2] ?? 0)
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) return null
  return hours * 60 + minutes
}

export function parseDuration(value: string): number | null {
  const match = /^(\d{1,4}):([0-5]\d)$/.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

export function formatTime(minutes: Minutes): string {
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`
}

/** A typed clock time that may be saved: parseable and on the given minute grid (default 5). */
export function isValidTimeInput(value: string, step = 5): boolean {
  const minutes = parseTime(value)
  return minutes !== null && minutes % step === 0
}

export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? '−' : ''
  const abs = Math.abs(minutes)
  return `${sign}${Math.floor(abs / 60)}:${pad(abs % 60)}`
}

export function formatSignedDuration(minutes: number): string {
  if (minutes === 0) return '±0:00'
  return minutes > 0 ? `+${formatDuration(minutes)}` : formatDuration(minutes)
}

export function netMinutes(span: TimeSpan): number {
  const pause = span.breakStart !== null && span.breakEnd !== null ? span.breakEnd - span.breakStart : 0
  return span.end - span.start - pause
}

export function validateSpan(span: TimeSpan): SpanError | null {
  const values = [span.start, span.end, span.breakStart, span.breakEnd]
    .filter((value): value is number => value !== null)
  if (values.some(value => value % 5 !== 0)) return 'not_on_grid'
  if (span.end <= span.start) return 'end_before_start'
  if ((span.breakStart === null) !== (span.breakEnd === null)) return 'incomplete_break'
  if (span.breakStart !== null && span.breakEnd !== null) {
    if (span.breakEnd <= span.breakStart || span.breakStart < span.start || span.breakEnd > span.end) {
      return 'break_outside'
    }
  }
  return null
}

/**
 * The second break of a valid span (validateSpan first): on the 5-minute grid, inside the duty with its end after its
 * start, and not overlapping the duty's own break (touching it is fine).
 */
export function validateSecondBreak(span: TimeSpan, second: BreakSpan): SecondBreakError | null {
  if (second.start % 5 !== 0 || second.end % 5 !== 0) return 'not_on_grid'
  if (second.end <= second.start || second.start < span.start || second.end > span.end) return 'second_break_outside'
  if (span.breakStart !== null && span.breakEnd !== null && second.start < span.breakEnd && span.breakStart < second.end) {
    return 'breaks_overlap'
  }
  return null
}
