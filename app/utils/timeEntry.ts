import { canBeHomeOffice } from '#shared/domain/balance'
import { secondBreakOf } from '#shared/domain/breaks'
import { parseTime, validateSecondBreak, validateSpan, type BreakSpan, type TimeSpan } from '#shared/domain/time'
import type { CodeDto, EntryDto, EntryInput } from '#shared/types/api'
import { de } from '~/locales/de'

/** What the dialog for a special shift or a code with times holds (times as typed). */
export interface TimeEntryForm {
  start: string
  end: string
  breakStart: string
  breakEnd: string
  /** „2. Pause“ (missing or empty = none). */
  break2Start?: string
  break2End?: string
  note: string
  homeOffice: boolean
  /** „Volle Dauer anrechnen“ (only a Fortbildung with times sends it; missing = no). */
  fullCredit?: boolean
}

/**
 * „Volle Dauer anrechnen“ fits a Fortbildung (with times; the dialog asks for them anyway), whatever the Anrechnung of its
 * code: the tick wins (shared/domain/balance.ts, isFullCreditTraining).
 */
export function allowsFullCredit(code: CodeDto | null): boolean {
  return code?.key === 'training'
}

/** A timed code (Büro, VZ) may stay without times: the whole day („Büro (ganzer Tag)“). Never a special shift. */
export function allowsFullDay(code: CodeDto | null): boolean {
  return code?.creditMode === 'timed'
}

/** „Homeoffice – zählt ohne Stempeln“ fits working time only: a special shift or a timed code (Büro, VZ), with or without times. */
export function allowsHomeOffice(code: CodeDto | null): boolean {
  return !code || (code.creditMode === 'timed' && canBeHomeOffice(code.key))
}

/**
 * The typed „2. Pause“ of an entry dialog for the (valid) span: null when both fields are empty, else its times, or the
 * German error (unreadable, half filled, off the grid, outside the span, overlapping the span's own break).
 */
export function secondBreakInput(from: string, to: string, span: TimeSpan): { value: BreakSpan | null } | { error: string } {
  if ([from, to].some(value => value.trim() && parseTime(value) === null)) return { error: de.common.invalidTime }
  if (!from.trim() && !to.trim()) return { value: null }
  const start = parseTime(from)
  const end = parseTime(to)
  if (start === null || end === null) return { error: de.spanErrors.incomplete_second_break }
  const error = validateSecondBreak(span, { start, end })
  return error ? { error: de.spanErrors[error] } : { value: { start, end } }
}

/**
 * What an edit dialog sends as `secondBreak` for the typed „2. Pause“ against the one it opened with: undefined when
 * nothing changed (the breaks stay as they are), null to delete the shown one, else the new times.
 */
export function secondBreakChange(typed: BreakSpan | null, loaded: { start: number | null; end: number | null } | null): BreakSpan | null | undefined {
  if (typed === null) return loaded ? null : undefined
  return loaded && loaded.start === typed.start && loaded.end === typed.end ? undefined : typed
}

/**
 * The „2. Pause“ the plan's edit dialog opens with: among the plan's entries of the entry's person and day, the first
 * separate break inside the entry (secondBreakOf, as the server finds it when saving).
 */
export function cellSecondBreak<T extends EntryDto>(planEntries: T[], entry: EntryDto): T | null {
  const day = planEntries.filter(other => other.employeeId === entry.employeeId && other.date === entry.date && other.id !== entry.id)
  return secondBreakOf(day, entry)
}

/**
 * The entry the dialog sends, or the German error to show. A timed code with empty „Von“ and „Bis“ is the whole day and
 * goes without times (and without breaks); a break needs times. A typed „2. Pause“ goes along as `secondBreak`.
 */
export function timeEntryInput(form: TimeEntryForm, code: CodeDto | null): { entry: EntryInput } | { error: string } {
  const break2Start = form.break2Start ?? ''
  const break2End = form.break2End ?? ''
  if ([form.start, form.end, form.breakStart, form.breakEnd, break2Start, break2End].some(value => value.trim() && parseTime(value) === null)) {
    return { error: de.common.invalidTime }
  }
  const note = form.note.trim() || null
  const homeOffice = allowsHomeOffice(code) && form.homeOffice
  if (code && allowsFullDay(code) && !form.start.trim() && !form.end.trim()) {
    if ([form.breakStart, form.breakEnd, break2Start, break2End].some(value => value.trim())) return { error: de.modal.fullDayNoBreak }
    return { entry: { kind: 'code', codeId: code.id, note, homeOffice } }
  }
  const start = parseTime(form.start)
  const end = parseTime(form.end)
  if (start === null || end === null) return { error: de.spanErrors.missing_times }
  const breakStart = form.breakStart.trim() ? parseTime(form.breakStart) : null
  const breakEnd = form.breakEnd.trim() ? parseTime(form.breakEnd) : null
  const span = { start, end, breakStart, breakEnd }
  const spanError = validateSpan(span)
  if (spanError) return { error: de.spanErrors[spanError] }
  const second = secondBreakInput(break2Start, break2End, span)
  if ('error' in second) return second
  const secondBreak = second.value ? { secondBreak: second.value } : {}
  const fullCredit = allowsFullCredit(code) && form.fullCredit === true
  return {
    entry: code
      ? { kind: 'code', codeId: code.id, start, end, breakStart, breakEnd, ...secondBreak, note, homeOffice, ...(fullCredit ? { fullCredit } : {}) }
      : { kind: 'special', start, end, breakStart, breakEnd, ...secondBreak, note, homeOffice },
  }
}
