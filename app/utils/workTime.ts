import { parseTime } from '#shared/domain/time'
import { shiftBreakCheck } from '#shared/domain/timeRecords'
import { exceedsMaxDaily, plannedWorkMinutes, type LawEntry } from '#shared/domain/workingTimeLaw'

/** The typed times of an entry dialog; `break2Start`/`break2End` = „2. Pause“ (missing or empty = none). */
export interface WorkTimeInput { start: string; end: string; breakStart: string; breakEnd: string; break2Start?: string; break2End?: string }

/** Empty = no time; undefined = typed but not a valid time. */
const optionalTime = (value: string | undefined) => (value?.trim() ? parseTime(value) ?? undefined : null)

/** A typed break: null = none, undefined = unreadable or half filled. */
function typedBreak(from: string | undefined, to: string | undefined): { start: number; end: number } | null | undefined {
  const start = optionalTime(from)
  const end = optionalTime(to)
  if (start === undefined || end === undefined || (start === null) !== (end === null)) return undefined
  return start === null || end === null ? null : { start, end }
}

/**
 * What is wrong with the typed „2. Pause“ while start, end and both breaks are readable (the live line shows it instead
 * of the numbers): outside the times or ending before it starts, or overlapping the first break. Null while it fits,
 * is empty, or the times are not complete yet. (The 5-minute grid is the time field's own hint.)
 */
export function secondBreakProblem(input: WorkTimeInput): 'second_break_outside' | 'breaks_overlap' | null {
  const start = parseTime(input.start)
  const end = parseTime(input.end)
  const first = typedBreak(input.breakStart, input.breakEnd)
  const second = typedBreak(input.break2Start, input.break2End)
  if (start === null || end === null || end <= start || first === undefined || !second) return null
  if (second.end <= second.start || second.start < start || second.end > end) return 'second_break_outside'
  return first && second.start < first.end && first.start < second.end ? 'breaks_overlap' : null
}

/**
 * Presence, working time and the legal break (§ 4 ArbZG, via shiftBreakCheck: both breaks together, each part of at
 * least 15 minutes) of the times typed so far, in minutes; null while start/end are missing or unreadable, end is not
 * after start, a break is unreadable or half filled, or the second break does not fit (secondBreakProblem).
 */
export function workTime(input: WorkTimeInput): { present: number; worked: number; required: number; ok: boolean } | null {
  const start = parseTime(input.start)
  const end = parseTime(input.end)
  const first = typedBreak(input.breakStart, input.breakEnd)
  const second = typedBreak(input.break2Start, input.break2End)
  if (start === null || end === null || end <= start || first === undefined || second === undefined) return null
  // A second break outside the times or overlapping the first would count wrongly; the dialog names the problem.
  if (secondBreakProblem(input)) return null
  const check = shiftBreakCheck(
    { start, end, breakStart: first?.start ?? null, breakEnd: first?.end ?? null }, second ? [second] : [],
  )
  return { present: end - start, ...check }
}

/**
 * § 3 ArbZG in the entry dialogs: the typed times as an entry of the given kind (with its second break), together with
 * the other entries of its day, are more than 10 hours of work (as plannedWorkMinutes counts them). With several cells,
 * one cell exceeding is enough; `days` holds each cell's other entries. False while the times are incomplete or
 * unreadable.
 */
export function exceedsMaxDailyWith(
  input: WorkTimeInput, kind: Pick<LawEntry, 'kind' | 'creditMode' | 'codeKey' | 'homeOffice'>, days: LawEntry[][],
): boolean {
  if (workTime(input) === null) return false
  const breakStart = optionalTime(input.breakStart) ?? null
  const breakEnd = optionalTime(input.breakEnd) ?? null
  const start = parseTime(input.start)
  const end = parseTime(input.end)
  const typed: LawEntry[] = [{ ...kind, start, end, breakStart, breakEnd }]
  const second = typedBreak(input.break2Start, input.break2End)
  if (second) typed.push({ kind: 'break', creditMode: 'none', codeKey: null, start: second.start, end: second.end, breakStart: null, breakEnd: null })
  return days.some(entries => exceedsMaxDaily(plannedWorkMinutes([...entries, ...typed])))
}
