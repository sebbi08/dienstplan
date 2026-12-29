import { weekday } from '#shared/domain/dates'
import type { LetterTextKind, LetterTextProblem } from '#shared/domain/letterTexts'
import type { TemplateKind } from '#shared/types/api'
import { de } from '../locales/de'
import { formatDate, formatDayShort } from './format'

/** The `code` of a failed API call ($fetch error), if any. */
export function errorCode(error: unknown): string | undefined {
  return (error as { data?: { data?: { code?: string } } } | null)?.data?.data?.code
}

/** The German text of an error code; unknown codes (and texts that need values) give the generic text. */
export function errorTextOf(code: string | undefined): string {
  const text = code && code in de.errors ? de.errors[code as keyof typeof de.errors] : undefined
  return typeof text === 'string' ? text : de.errors.generic
}

/** Refusals of a range that name the refused cell (employee and day), with their text for it. */
const CELL_TEXTS: Record<string, (name: string, date: string) => string> = {
  entries_overlap: de.errors.entries_overlap_cell,
  full_day_needs_target: de.errors.full_day_needs_target_cell,
}

/** The cell a refused range names (employee name and day), if the details carry it. */
function refusedCell(error: unknown): { name: string; date: string } | null {
  const details = (error as { data?: { data?: { details?: { name?: unknown; date?: unknown } } } } | null)?.data?.data?.details
  return typeof details?.name === 'string' && typeof details.date === 'string' ? { name: details.name, date: details.date } : null
}

/**
 * The cell of a template a refusal names (employee name and weekday, 0 = Monday; kind 'day' for a Tagesvorlage), if the
 * details carry it.
 */
function refusedTemplateCell(error: unknown): { name: string; weekday: number; kind: TemplateKind } | null {
  const details = (error as { data?: { data?: { details?: { name?: unknown; weekday?: unknown; kind?: unknown } } } } | null)
    ?.data?.data?.details
  return typeof details?.name === 'string' && typeof details.weekday === 'number'
    ? { name: details.name, weekday: details.weekday, kind: details.kind === 'day' ? 'day' : 'week' }
    : null
}

/**
 * A refusal of a week template's cell, which has a weekday (0 = Monday) instead of a date: „Anna, Mittwoch: …“ (the
 * editor's own checks and the server's). A Tagesvorlage's one day is named „Tag“ („Anna, Tag: …“).
 */
export function templateCellMessage(code: string, name: string, weekdayIndex: number, kind: TemplateKind = 'week'): string {
  const day = kind === 'day' ? de.dayTemplates.editor.day : de.weekdaysLong[weekdayIndex] ?? ''
  const cellText = CELL_TEXTS[code]
  return cellText ? cellText(name, day) : `${name}, ${day}: ${errorTextOf(code)}`
}

/** The facility a refusal names (help_out_not_paired: the helpers' home facility), if the details carry it. */
export function refusedFacility(error: unknown): string | null {
  const details = (error as { data?: { data?: { details?: { facility?: unknown } } } } | null)?.data?.data?.details
  return typeof details?.facility === 'string' ? details.facility : null
}

/**
 * A leaving day before the entry (left_on_before_entry): the record's first day, whether that is the move day of a record
 * moved in and whether the child has started, if the details carry them.
 */
function refusedEntry(error: unknown): { date: string; movedIn: boolean; started: boolean } | null {
  const details = (error as { data?: { data?: { details?: { entryDate?: unknown; movedIn?: unknown; started?: unknown } } } } | null)?.data?.data?.details
  return typeof details?.entryDate === 'string'
    ? { date: details.entryDate, movedIn: details.movedIn === true, started: details.started === true }
    : null
}

/** Whether a refusal says the child left already (school_start_reached on a move: `details.archived`). */
function refusedArchived(error: unknown): boolean {
  return (error as { data?: { data?: { details?: { archived?: unknown } } } } | null)?.data?.data?.details?.archived === true
}

/** „Urlaub nur an Schließtagen“: the person, the year and the days still free a refusal names, if the details carry them. */
function closureOnlyRefusal(error: unknown): { name: string; year: number; left: number } | null {
  const details = (error as { data?: { data?: { details?: { name?: unknown; year?: unknown; left?: unknown } } } } | null)?.data?.data?.details
  return typeof details?.name === 'string' && typeof details.year === 'number' && typeof details.left === 'number'
    ? { name: details.name, year: details.year, left: details.left }
    : null
}

/** The text for a letter text that cannot be used (the editor's own check and the server's refusal): names the text and the placeholder. */
export function letterProblemText(problem: LetterTextProblem): string {
  const where = problem.kind ? de.careFees.texts.kinds[problem.kind] : ''
  if (problem.code === 'letter_placeholder_unknown' && problem.name !== undefined) return de.errors.letter_placeholder_unknown_named(problem.name, where)
  const text = errorTextOf(problem.code)
  return where ? `${where}: ${text}` : text
}

/** The text of an Einarbeitungs-Checkliste that is too long, by its label, and its limit, if the details carry them. */
function refusedOnboardingText(error: unknown): { text: string; max: number } | null {
  const details = (error as { data?: { data?: { details?: { text?: unknown; max?: unknown } } } } | null)?.data?.data?.details
  const labels: Record<string, string> = { intro: de.onboarding.head.intro, confirmation: de.onboarding.confirmation, remarks: de.onboarding.head.remarks }
  const text = typeof details?.text === 'string' ? labels[details.text] : undefined
  return text !== undefined && typeof details?.max === 'number' ? { text, max: details.max } : null
}

/** The text and the placeholder a refusal of a letter's or the standard text's texts names. */
function refusedLetterText(code: string | undefined, error: unknown): LetterTextProblem | null {
  if (!code?.startsWith('letter_text') && !code?.startsWith('letter_placeholder')) return null
  const details = (error as { data?: { data?: { details?: { kind?: unknown; placeholder?: unknown } } } } | null)?.data?.data?.details
  if (!details) return null
  const kind = typeof details.kind === 'string' && details.kind in de.careFees.texts.kinds ? details.kind as LetterTextKind : undefined
  return { code: code as LetterTextProblem['code'], kind, name: typeof details.placeholder === 'string' ? details.placeholder : undefined }
}

export function errorMessage(error: unknown): string {
  const code = errorCode(error)
  const letterText = refusedLetterText(code, error)
  if (letterText) return letterProblemText(letterText)
  const longText = code === 'onboarding_text_too_long' ? refusedOnboardingText(error) : null
  if (longText) return de.errors.onboarding_text_too_long_detail(longText.text, longText.max)
  const facility = code === 'help_out_not_paired' ? refusedFacility(error) : null
  if (facility) return de.errors.help_out_not_paired_from(facility)
  const closureOnly = code === 'closure_only_leave' || code === 'closure_only_template' ? closureOnlyRefusal(error) : null
  if (closureOnly && code === 'closure_only_template') return de.errors.closure_only_template_detail(closureOnly.name, closureOnly.year, closureOnly.left)
  if (closureOnly) return de.errors.closure_only_leave_detail(closureOnly.name, closureOnly.year, closureOnly.left)
  const entry = code === 'left_on_before_entry' ? refusedEntry(error) : null
  if (entry?.movedIn) return de.errors.left_on_before_move(formatDate(entry.date))
  if (entry?.started) return de.errors.left_on_before_entry_started(formatDate(entry.date))
  if (entry) return de.errors.left_on_before_entry_date(formatDate(entry.date))
  if (code === 'school_start_reached' && refusedArchived(error)) return de.errors.school_start_reached_archived
  const cellText = code ? CELL_TEXTS[code] : undefined
  const cell = cellText ? refusedCell(error) : null
  if (cellText && cell) return cellText(cell.name, formatDayShort(cell.date, weekday(cell.date)))
  const templateCell = refusedTemplateCell(error)
  if (code && templateCell && de.weekdaysLong[templateCell.weekday]) return templateCellMessage(code, templateCell.name, templateCell.weekday, templateCell.kind)
  return errorTextOf(code)
}
