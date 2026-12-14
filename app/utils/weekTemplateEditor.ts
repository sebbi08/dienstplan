import { canBeHomeOffice, dayCredit, isFullDayTimed, isWorkEntry } from '#shared/domain/balance'
import { weekday as weekdayOf } from '#shared/domain/dates'
import { secondBreakOf } from '#shared/domain/breaks'
import type { IsoDate } from '#shared/domain/types'
import { formatDuration, formatSignedDuration, validateSecondBreak, validateSpan, type BreakSpan } from '#shared/domain/time'
import { describeEntry } from '#shared/domain/describe'
import { dutiesReplacedBy, sameDuty } from '#shared/domain/replaceDuty'
import { isTargetGapCode } from '#shared/domain/warnings'
import { workdayShare, worksOnWeekday } from '#shared/domain/targets'
import {
  isTemplateWeekend, planEntryColor, TEMPLATE_WEEKDAYS, templateCellConflict, templateCoverageWarnings,
} from '#shared/domain/weekTemplates'
import type {
  CodeDto, EntryInput, TemplateDto, TemplateKind, WeekTemplateCoverageDto, WeekTemplateDto, WeekTemplateEntryDto, WeekTemplateEntryInput,
  WeekTemplateApplyResult, WeekTemplateInfo, WeekTemplateStaffDto,
} from '#shared/types/api'
import { de } from '~/locales/de'
import { entryApplyMode } from './applyMode'
import { templateCellMessage } from './errors'
import { formatDayShort } from './format'
import { warningText } from './warnings'

/**
 * The week template editor's rules, pure so a test can load them: the entries live in the page until „Speichern“ sends
 * the whole template. Entering follows the plan (applyToCells): a duty is added next to what a cell holds, a whole
 * Büro/VZ day replaces the cell, a duty replaces a whole day, and every cell keeps the server's rules
 * (templateCellConflict), so what the editor accepts is what the server accepts.
 */

/** One cell of the editor: an employee's weekday (0 = Monday … 6 = Sunday). */
export interface TemplateCell {
  employeeId: number
  weekday: number
}

/** The facility's services (Dienste) and codes, to show and check what is entered. */
export interface TemplateEditorContext {
  templates: TemplateDto[]
  codes: CodeDto[]
}

/** A refusal of the editor: the server's error code and the German text naming the cell. */
export interface TemplateRefusal {
  error: string
  message: string
}

export const templateCellOf = (entry: TemplateCell): string => `${entry.employeeId}|${entry.weekday}`
const inCell = (cell: TemplateCell) => (entry: TemplateCell) => entry.employeeId === cell.employeeId && entry.weekday === cell.weekday

/** By weekday and start (a whole day first), as the server lists a template; entered order otherwise. */
function sorted(entries: WeekTemplateEntryDto[]): WeekTemplateEntryDto[] {
  return [...entries].sort((a, b) => a.weekday - b.weekday || (a.start ?? -1) - (b.start ?? -1))
}

/**
 * The entry the input gives in the cell, shown like a plan chip (as the server resolves it: a shift takes its service's
 * times). `id` is the editor's own (negative for entries not saved yet). Null for a service that does not exist.
 */
export function draftTemplateEntry(
  input: EntryInput & { countsAsStaff?: boolean }, cell: TemplateCell, context: TemplateEditorContext, id: number,
): WeekTemplateEntryDto | null {
  const base = {
    id, employeeId: cell.employeeId, weekday: cell.weekday, date: '', groupId: null, helpFacilityId: null,
    note: input.note?.trim() || null, homeOffice: input.homeOffice ?? false, templateId: null, codeId: null, codeKey: null,
    shortLabel: null, creditMode: 'timed' as const,
  }
  if (input.kind === 'shift') {
    const shift = context.templates.find(candidate => candidate.id === input.templateId)
    if (!shift) return null
    const { start, end, breakStart, breakEnd } = shift
    const countsAsStaff = input.countsAsStaff ?? shift.countsAsStaff
    return {
      ...base, kind: 'shift', templateId: shift.id, start, end, breakStart, breakEnd, countsAsStaff,
      homeOffice: input.homeOffice ?? shift.homeOffice,
      label: describeEntry({ kind: 'shift', start, end }, null, null), shortLabel: shift.shortLabel || null,
      color: planEntryColor({ kind: 'shift', countsAsStaff }, null),
    }
  }
  const start = input.start ?? null
  const end = input.end ?? null
  if (input.kind === 'break') {
    return {
      ...base, kind: 'break', start, end, breakStart: null, breakEnd: null, countsAsStaff: false, homeOffice: false,
      label: describeEntry({ kind: 'break', start, end }, null, null), color: 'red',
    }
  }
  const span = { start, end, breakStart: input.breakStart ?? null, breakEnd: input.breakEnd ?? null }
  if (input.kind === 'special') {
    const countsAsStaff = input.countsAsStaff ?? true
    return {
      ...base, kind: 'special', ...span, countsAsStaff, label: describeEntry({ kind: 'special', start, end }, null, null),
      color: planEntryColor({ kind: 'special', countsAsStaff }, null),
    }
  }
  const code = context.codes.find(candidate => candidate.id === input.codeId)
  if (!code) return null
  return {
    ...base, kind: 'code', ...span, countsAsStaff: true, codeId: code.id, codeKey: code.key, creditMode: code.creditMode,
    label: describeEntry({ kind: 'code', start, end }, code.label, code.creditMode), color: code.color,
  }
}

/** The first cell among `cells` that breaks the server's rules, as a refusal naming it; null when all are fine. */
function refusalOf(
  entries: WeekTemplateEntryDto[], cells: TemplateCell[], names: Map<number, string>, kind: TemplateKind = 'week',
): TemplateRefusal | null {
  for (const cell of cells) {
    const error = templateCellConflict(entries.filter(inCell(cell)))
    if (error) return { error, message: templateCellMessage(error, names.get(cell.employeeId) ?? '', cell.weekday, kind) }
  }
  return null
}

/** The draft with the cell's „2. Pause“ at these times: the shown break changed (and relabelled), or a new break draft. */
function withSecondBreak(
  entries: WeekTemplateEntryDto[], shown: WeekTemplateEntryDto | null, second: BreakSpan, cell: TemplateCell,
  context: TemplateEditorContext, id: number,
): WeekTemplateEntryDto[] {
  if (!shown) return [...entries, draftTemplateEntry({ kind: 'break', start: second.start, end: second.end }, cell, context, id)!]
  const label = describeEntry({ kind: 'break', start: second.start, end: second.end }, null, null)
  return entries.map(entry => (entry === shown ? { ...shown, ...second, label } : entry))
}

/**
 * Enters the input into every cell like the plan does (entryApplyMode): 'replace' (a whole Büro/VZ day) empties the
 * cell first; 'add' keeps it, except that a duty with times replaces a whole day and a shift or Sonderdienst replaces
 * the overlapping ones (dutiesReplacedBy, breaks left without a duty too; the same duty chosen again changes nothing
 * but a differing „2. Pause“). A typed „2. Pause“ takes the place of the replaced duty's one, as on the server.
 * If any cell would break the rules, nothing changes and the refusal names the first such cell.
 */
export function enterIntoTemplateCells(
  entries: WeekTemplateEntryDto[], cells: TemplateCell[], input: EntryInput, context: TemplateEditorContext,
  names: Map<number, string>, kind: TemplateKind = 'week',
): { entries: WeekTemplateEntryDto[] } | TemplateRefusal {
  const mode = entryApplyMode(input, context.codes)
  let next = entries
  let nextId = Math.min(0, ...entries.map(entry => entry.id)) - 1
  for (const cell of cells) {
    const entry = draftTemplateEntry(input, cell, context, nextId--)
    if (!entry) return { error: 'template_not_found', message: templateCellMessage('template_not_found', names.get(cell.employeeId) ?? '', cell.weekday, kind) }
    const addsWork = entry.kind !== 'break' && entry.start !== null
    const isDuty = entry.kind === 'shift' || entry.kind === 'special'
    // The same shift or Sonderdienst chosen again leaves the duty as it is, as in the plan; only a typed „2. Pause“
    // that differs from the duty's shown one is applied (its times changed, or added).
    const held = isDuty ? next.find(other => inCell(cell)(other) && sameDuty(other, entry)) : undefined
    if (held) {
      const shown = secondBreakOf(next.filter(inCell(cell)), held)
      const second = input.secondBreak
      if (second && !(shown && shown.start === second.start && shown.end === second.end)) {
        next = withSecondBreak(next, shown, second, cell, context, nextId--)
      }
      continue
    }
    next = next.filter(other => !inCell(cell)(other) || (mode === 'add' && !(addsWork && isFullDayTimed(other))))
    // A shift or Sonderdienst replaces the overlapping ones of the cell, as in the plan (dutiesReplacedBy), taking over
    // the first replaced one's note and home office unless the input sets its own.
    const current = next.filter(inCell(cell))
    const replaced = dutiesReplacedBy(current, entry)
    const carried = replaced.find(other => other.kind !== 'break')
    // A typed „2. Pause“ takes the place of the replaced duty's one (secondBreakOf), as the server does.
    const oldSecond = input.secondBreak && carried ? secondBreakOf(current, carried) : null
    const gone = oldSecond ? [...replaced, oldSecond] : replaced
    const written = carried
      ? { ...entry, note: entry.note ?? carried.note, homeOffice: input.homeOffice ?? (entry.homeOffice || carried.homeOffice) }
      : entry
    next = [...next.filter(other => !gone.includes(other)), written]
    // „2. Pause“ of the dialog: a separate break of the cell beside the entry, as the server writes it.
    if (input.secondBreak && addsWork) next = withSecondBreak(next, null, input.secondBreak, cell, context, nextId--)
  }
  const refusal = refusalOf(next, cells, names, kind)
  return refusal ?? { entries: sorted(next) }
}

/**
 * The times the entry dialog gives; `homeOffice` only when its mark changed; `secondBreak` only when the „2. Pause“
 * changed (null = delete the shown one, see EntryTimesInput).
 */
export interface TemplateEntryTimes {
  start: number
  end: number
  breakStart: number | null
  breakEnd: number | null
  homeOffice?: boolean
  secondBreak?: BreakSpan | null
}

/**
 * Whether changing a shift-button entry to these times detaches it from its button on that day (a special shift with
 * the times). In the plan only another start or end does; a template stores a button's shift by its service, so a
 * changed break detaches it too (otherwise saving would bring back the service's break).
 */
export function detachesFromButton(entry: WeekTemplateEntryDto, times: TemplateEntryTimes): boolean {
  return entry.kind === 'shift' && (times.start !== entry.start || times.end !== entry.end
    || times.breakStart !== entry.breakStart || times.breakEnd !== entry.breakEnd)
}

/**
 * Changes the times of one timed entry (its chip clicked), like the plan's entry dialog: the span is checked
 * (span_* as the server), a break keeps no break of its own, home office only on working time
 * (home_office_not_allowed), a shift-button entry with other times becomes a special shift of that day
 * (detachesFromButton) keeping whether it counts as staff, and the cell must keep the rules (an overlap or a break
 * without its duty is refused naming the cell). A `secondBreak` changes, adds or deletes the cell's separate break the
 * dialog showed (secondBreakOf, as updateEntryTimes on the server). Nothing changes on a refusal.
 */
export function editTemplateEntry(
  entries: WeekTemplateEntryDto[], id: number, times: TemplateEntryTimes, context: TemplateEditorContext, names: Map<number, string>,
  templateKind: TemplateKind = 'week',
): { entries: WeekTemplateEntryDto[] } | TemplateRefusal {
  const entry = entries.find(candidate => candidate.id === id)
  if (!entry) return { entries }
  const refuse = (error: string): TemplateRefusal =>
    ({ error, message: templateCellMessage(error, names.get(entry.employeeId) ?? '', entry.weekday, templateKind) })
  if (entry.start === null || entry.end === null) return refuse('not_a_timed_entry')
  const isBreak = entry.kind === 'break'
  const span = {
    start: times.start, end: times.end, breakStart: isBreak ? null : times.breakStart, breakEnd: isBreak ? null : times.breakEnd,
  }
  const spanError = validateSpan(span)
  if (spanError) return refuse(`span_${spanError}`)
  const { secondBreak } = times
  if (isBreak && secondBreak !== undefined) return refuse('second_break_not_allowed')
  const secondError = secondBreak ? validateSecondBreak(span, secondBreak) : null
  if (secondError) return refuse(`span_${secondError}`)
  if (times.homeOffice && !(isWorkEntry(entry) && canBeHomeOffice(entry.codeKey))) return refuse('home_office_not_allowed')
  const kind = detachesFromButton(entry, span) ? 'special' : entry.kind
  const code = entry.kind === 'code' ? context.codes.find(candidate => candidate.id === entry.codeId) : undefined
  const changed: WeekTemplateEntryDto = {
    ...entry, ...span, kind, homeOffice: times.homeOffice ?? entry.homeOffice,
    label: describeEntry({ kind, start: span.start, end: span.end }, code?.label ?? null, entry.creditMode),
    ...(kind === entry.kind ? {} : { templateId: null, shortLabel: null, color: planEntryColor({ kind, countsAsStaff: entry.countsAsStaff }, null) }),
  }
  let next = entries.map(candidate => (candidate.id === id ? changed : candidate))
  // „2. Pause“: the cell's separate break the dialog showed (the first inside the old times) is changed, added or deleted.
  if (secondBreak !== undefined) {
    const shown = secondBreakOf(entries.filter(candidate => inCell(entry)(candidate)), entry)
    if (secondBreak === null) next = next.filter(candidate => candidate !== shown)
    else next = withSecondBreak(next, shown, secondBreak, entry, context, Math.min(0, ...entries.map(candidate => candidate.id)) - 1)
  }
  return refusalOf(next, [entry], names, templateKind) ?? { entries: sorted(next) }
}

/** Whether the draft has entries on the weekday for the people shown („Tag übernehmen“ asks before replacing them). */
export function dayHasEntries(entries: WeekTemplateEntryDto[], weekday: number, shown: ReadonlySet<number>): boolean {
  return entries.some(entry => entry.weekday === weekday && shown.has(entry.employeeId))
}

/**
 * „Tag übernehmen“: the weekday of the people shown becomes the compared template's day (their entries there are
 * replaced; other days, and people not shown, stay). The copies get new draft ids and are checked like a manual entry:
 * a service that no longer exists (template_not_found), anything but VZ/Büro among the codes
 * (template_entry_not_allowed) and every cell against the rules (templateCellConflict) refuse the whole day, naming
 * the first such cell. A compared day without entries for the people shown is refused too (template_day_empty).
 */
export function copyTemplateDay(
  entries: WeekTemplateEntryDto[], source: WeekTemplateEntryDto[], weekday: number, shown: ReadonlySet<number>,
  context: TemplateEditorContext, names: Map<number, string>,
): { entries: WeekTemplateEntryDto[] } | TemplateRefusal {
  const copied = source.filter(entry => entry.weekday === weekday && shown.has(entry.employeeId))
  // Nothing there for the people shown: refused rather than emptying the draft's day.
  if (copied.length === 0) return { error: 'template_day_empty', message: de.weekTemplates.editor.compareDayEmpty }
  const refuse = (error: string, entry: TemplateCell): TemplateRefusal =>
    ({ error, message: templateCellMessage(error, names.get(entry.employeeId) ?? '', entry.weekday) })
  for (const entry of copied) {
    if (entry.kind === 'shift' && !context.templates.some(shift => shift.id === entry.templateId)) return refuse('template_not_found', entry)
    if (entry.kind === 'code' && !isTargetGapCode(entry.codeKey)) return refuse('template_entry_not_allowed', entry)
  }
  let nextId = Math.min(0, ...entries.map(entry => entry.id)) - 1
  const kept = entries.filter(entry => entry.weekday !== weekday || !shown.has(entry.employeeId))
  const next = [...kept, ...copied.map(entry => ({ ...entry, id: nextId-- }))]
  const cells = [...new Map(copied.map(entry => [templateCellOf(entry), { employeeId: entry.employeeId, weekday }])).values()]
  return refusalOf(next, cells, names) ?? { entries: sorted(next) }
}

/** How many days (rows) a template of the kind has: Monday to Sunday, or the one day of a Tagesvorlage. */
const dayCountOf = (kind: TemplateKind): number => (kind === 'day' ? 1 : TEMPLATE_WEEKDAYS)

/** The editor's Info 1 / Info 2 per weekday, Monday to Sunday or the one day (empty where the template has none). */
export function templateInfoDraft(infos: WeekTemplateInfo[], kind: TemplateKind = 'week'): { info1: string; info2: string }[] {
  return Array.from({ length: dayCountOf(kind) }, (_, weekday) => {
    const info = infos.find(candidate => candidate.weekday === weekday)
    return { info1: info?.info1 ?? '', info2: info?.info2 ?? '' }
  })
}

/**
 * Enter in an Info field takes the text (leaving the field fires its change) instead of submitting the editor's form,
 * which would save the whole template and leave the editor.
 */
export function takeFieldOnEnter(event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'preventDefault' | 'target'>): void {
  if (event.key !== 'Enter' || event.isComposing) return
  event.preventDefault()
  ;(event.target as { blur?: () => void } | null)?.blur?.()
}

/** What „Speichern“ sends of the infos: the weekdays with any text, trimmed (as the server stores them). */
export function templateInfoInputs(draft: { info1: string; info2: string }[]): WeekTemplateInfo[] {
  return draft.map((day, weekday) => ({ weekday, info1: day.info1.trim(), info2: day.info2.trim() }))
    .filter(day => day.info1 || day.info2)
}

/** After applying a template: the days whose Info 1 / Info 2 kept their own text („Mo 12.10., Di 13.10.“), or null. */
export function infosKeptText(dates: IsoDate[]): string | null {
  return dates.length ? de.weekTemplates.infosKept(dates.map(date => formatDayShort(date, weekdayOf(date))).join(', ')) : null
}

/** How many people's skipped days the result toast of „Vorlage einsetzen“ lists before „… und 3 weitere Personen“. */
export const SKIPPED_PEOPLE_SHOWN = 8

/**
 * The toast after „Vorlage einsetzen“ (a week): how many days were written (and of those replaced), the skipped days
 * one line per person, grouped by reason („Anna: Mi 23.12. (kein Arbeitstag); Mo 21.12., Di 22.12. (abwesend)“; at most
 * SKIPPED_PEOPLE_SHOWN people), a hint to „Dienste ersetzen“ when days were already filled, how many days already were
 * as in the template ('replace'), and the days whose Info 1 / Info 2 kept their own text. A warning when nothing was
 * written or found as in the template.
 */
export function weekTemplateResultToast(result: WeekTemplateApplyResult): { title: string; description?: string; color: 'success' | 'warning' } {
  const t = de.weekTemplates
  const people = [...Map.groupBy(result.skippedDays, day => day.employeeId).values()].map((days) => {
    const byReason = [...Map.groupBy(days, day => day.reason)]
      .map(([reason, list]) => t.skippedDays(list.map(day => formatDayShort(day.date, weekdayOf(day.date))).join(', '), de.dayTemplates.skipReasons[reason]))
    return t.skippedPerson(days[0]!.name, byReason.join('; '))
  })
  const shown = people.slice(0, SKIPPED_PEOPLE_SHOWN)
  const kept = infosKeptText(result.infosKept)
  const lines = [
    ...(people.length ? [t.skippedHeading, ...shown] : []),
    ...(people.length > shown.length ? [t.skippedOthers(people.length - shown.length)] : []),
    ...(result.skippedDays.some(day => day.reason === 'occupied') ? [t.occupiedHint] : []),
    ...(result.unchanged ? [t.unchanged(result.unchanged)] : []),
    ...(kept ? [kept] : []),
  ]
  return {
    title: t.applied(result.filled, result.replaced), ...(lines.length ? { description: lines.join('\n') } : {}),
    color: result.filled > 0 || result.unchanged > 0 ? 'success' : 'warning',
  }
}

const COMPARE_KEY = 'dienstplan.weekTemplateCompare'

/** Whether „Andere Vorlagen anzeigen“ is on on this device (off when storage is unavailable). */
export function readTemplateCompare(): boolean {
  try {
    return localStorage.getItem(COMPARE_KEY) === '1'
  }
  catch {
    return false
  }
}

export function writeTemplateCompare(on: boolean): void {
  try {
    if (on) localStorage.setItem(COMPARE_KEY, '1')
    else localStorage.removeItem(COMPARE_KEY)
  }
  catch {
    // Not remembered; the switch still works on this page.
  }
}

/** „Leeren“: the cells lose all their entries. */
export function clearTemplateCells(entries: WeekTemplateEntryDto[], cells: TemplateCell[]): WeekTemplateEntryDto[] {
  const keys = new Set(cells.map(templateCellOf))
  return entries.filter(entry => !keys.has(templateCellOf(entry)))
}

/** Removes one entry (× on its chip), unless that leaves its cell against the rules (a break without its duty). */
export function removeTemplateEntry(
  entries: WeekTemplateEntryDto[], id: number, names: Map<number, string>, kind: TemplateKind = 'week',
): { entries: WeekTemplateEntryDto[] } | TemplateRefusal {
  const removed = entries.find(entry => entry.id === id)
  if (!removed) return { entries }
  const next = entries.filter(entry => entry.id !== id)
  return refusalOf(next, [removed], names, kind) ?? { entries: next }
}

/**
 * What „Speichern“ sends: each entry of the employees shown as the plan input of its weekday. Shifts and special
 * shifts carry their countsAsStaff, so an entry is saved exactly as it was opened (a changed HK shift, opened as a
 * special shift, keeps not counting as staff).
 */
export function templateEntryInputs(entries: WeekTemplateEntryDto[], shown: ReadonlySet<number>): WeekTemplateEntryInput[] {
  return entries.filter(entry => shown.has(entry.employeeId)).map((entry): WeekTemplateEntryInput => {
    const cell = { employeeId: entry.employeeId, weekday: entry.weekday }
    if (entry.kind === 'break') return { ...cell, kind: 'break', start: entry.start, end: entry.end }
    const extra = { note: entry.note, homeOffice: entry.homeOffice }
    if (entry.kind === 'shift') return { ...cell, kind: 'shift', templateId: entry.templateId, countsAsStaff: entry.countsAsStaff, ...extra }
    const span = { start: entry.start, end: entry.end, breakStart: entry.breakStart, breakEnd: entry.breakEnd }
    return entry.kind === 'code'
      ? { ...cell, kind: 'code', codeId: entry.codeId, ...span, ...extra }
      : { ...cell, kind: 'special', ...span, countsAsStaff: entry.countsAsStaff, ...extra }
  })
}

/** The entries not shown (another group, or no longer in the facility) that „Speichern“ leaves out: whose and how many. */
export function hiddenTemplateEntries(
  entries: WeekTemplateEntryDto[], shown: ReadonlySet<number>, names: Map<number, string>,
): { names: string[]; count: number } {
  const hidden = entries.filter(entry => !shown.has(entry.employeeId))
  const people = [...new Set(hidden.map(entry => entry.employeeId))].map(id => names.get(id) ?? '').filter(Boolean)
  return { names: people, count: hidden.length }
}

/** The columns of the editor: the facility's staff, or the group's members for a group template (as saving a week). */
export function staffInScope(staff: WeekTemplateStaffDto[], groupId: number | null): WeekTemplateStaffDto[] {
  return groupId === null ? staff : staff.filter(person => person.groupId === groupId)
}

/** The daily target of the weekday by the contract (dailyTarget's rule, workdayShare); 0 on a day off. */
export function templateWeekdayTarget(person: WeekTemplateStaffDto, weekday: number): number {
  if (person.weeklyMinutes === null || !worksOnWeekday(person.workdays, weekday)) return 0
  return workdayShare(person.weeklyMinutes, person.workdays)
}

/**
 * The target of a Tagesvorlage's day: it stores no weekday (it is inserted on any date), and the weekly hours are spread
 * evenly, so every working day of the contract has the same target (workdayShare); 0 without contract hours.
 */
export function templateTypicalDayTarget(person: WeekTemplateStaffDto): number {
  return person.weeklyMinutes === null ? 0 : workdayShare(person.weeklyMinutes, person.workdays)
}

/** One day of a person in the template, as the hours account counts it. */
export interface TemplateDayHours {
  /** The working time the day counts with (0 on a day filling skips). */
  minutes: number
  /** The daily target by the contract (0 on a day off). */
  target: number
  /**
   * The contract has this weekday (Monday–Friday) free, in a week template: target 0, „frei“ in an empty cell.
   * Saturday and Sunday are never „frei“: they are filled with their times (templateDayKind 'weekend').
   */
  free: boolean
  /** It has entries, but filling never writes them (a weekday off, or no contract hours): they do not count. */
  skipped: boolean
}

/**
 * The working time of one template day, as the balance counts a day (dayCredit): both breaks off (the entry's and the
 * separate „2. Pause“), overlapping entries once (a VZ inside a duty), a whole Büro/VZ day with the daily target.
 * A weekday off is skipped like filling a week skips it; Saturday and Sunday count with their times (a whole Büro/VZ day
 * there credits its target 0: nothing). A Tagesvorlage's day is a working day with templateTypicalDayTarget. Without
 * contract hours nothing is filled (the person is not employed for the plan).
 */
export function templateDayHours(
  entries: WeekTemplateEntryDto[], person: WeekTemplateStaffDto, weekday: number, kind: TemplateKind = 'week',
): TemplateDayHours {
  const day = entries.filter(inCell({ employeeId: person.id, weekday }))
  const hasContract = person.weeklyMinutes !== null
  const isDay = kind === 'day'
  const target = isDay ? templateTypicalDayTarget(person) : templateWeekdayTarget(person, weekday)
  const free = !isDay && hasContract && !isTemplateWeekend(weekday) && !worksOnWeekday(person.workdays, weekday)
  const filled = hasContract && (isDay || target > 0 || isTemplateWeekend(weekday))
  return { minutes: filled && day.length > 0 ? dayCredit(day, target) : 0, target, free, skipped: !filled && day.length > 0 }
}

/** The working time the template plans for the person in a week: the sum of its days (templateDayHours). */
export function templateWeeklyMinutes(entries: WeekTemplateEntryDto[], person: WeekTemplateStaffDto): number {
  let total = 0
  for (let weekday = 0; weekday < TEMPLATE_WEEKDAYS; weekday++) total += templateDayHours(entries, person, weekday).minutes
  return total
}

/**
 * The weekly target as the hours account adds it up: the sum of the rounded daily targets of the week (19:30 h on 4
 * days = 4 × 293 = 19:32), so a template the account sees as even shows „±0:00“; null without contract hours.
 */
export function templateWeeklyTarget(person: WeekTemplateStaffDto): number | null {
  if (person.weeklyMinutes === null) return null
  let total = 0
  for (let weekday = 0; weekday < TEMPLATE_WEEKDAYS; weekday++) total += templateWeekdayTarget(person, weekday)
  return total
}

/** What the template plans for a person against the contract: a week's hours, or a Tagesvorlage's daily target. */
export interface TemplatePersonHours {
  planned: number
  /** Null without contract hours, or when not planned in a Tagesvorlage (nothing to compare with). */
  target: number | null
  /** A Tagesvorlage without any entry of the person: inserting it never touches them, so no comparison („–“). */
  unplanned: boolean
}

export function templatePersonHours(entries: WeekTemplateEntryDto[], person: WeekTemplateStaffDto, kind: TemplateKind = 'week'): TemplatePersonHours {
  if (kind === 'week') return { planned: templateWeeklyMinutes(entries, person), target: templateWeeklyTarget(person), unplanned: false }
  if (!entries.some(entry => entry.employeeId === person.id && entry.weekday === 0)) return { planned: 0, target: null, unplanned: true }
  const target = person.weeklyMinutes === null ? null : templateTypicalDayTarget(person)
  return { planned: templateDayHours(entries, person, 0, 'day').minutes, target, unplanned: false }
}

/** The row „Gesamt“: the working time of everyone shown. */
export function templateTotalMinutes(entries: WeekTemplateEntryDto[], people: WeekTemplateStaffDto[], kind: TemplateKind = 'week'): number {
  return people.reduce((sum, person) => sum + templatePersonHours(entries, person, kind).planned, 0)
}

/** The line under a person's name, see templateHoursLine. */
export type TemplateHoursLine = ReturnType<typeof templateHoursLine>

/**
 * Everything the editor shows of the hours, from the draft it is given (the page passes its unsaved entries, so every
 * change shows at once): one line per person shown, in their order, and the row „Gesamt“.
 */
export function templateHoursView(
  entries: WeekTemplateEntryDto[], people: WeekTemplateStaffDto[], kind: TemplateKind = 'week',
): { rows: { person: WeekTemplateStaffDto; line: TemplateHoursLine }[]; total: number } {
  const hours = people.map(person => ({ person, hours: templatePersonHours(entries, person, kind) }))
  return {
    rows: hours.map(({ person, hours }) => ({ person, line: templateHoursLine(hours) })),
    total: hours.reduce((sum, row) => sum + row.hours.planned, 0),
  }
}

/**
 * A cell of the grid: „frei“ only in an empty cell of a free weekday (Mon–Fri; a skipped entry there keeps the cell
 * grey without the label), and the working-time line of its tooltip (templateDayTitle).
 */
export function templateCellHours(
  entries: WeekTemplateEntryDto[], person: WeekTemplateStaffDto, weekday: number, kind: TemplateKind = 'week',
): { showsFree: boolean; title: string | null } {
  const day = templateDayHours(entries, person, weekday, kind)
  const hasEntries = entries.some(inCell({ employeeId: person.id, weekday }))
  return { showsFree: day.free && !hasEntries, title: templateDayTitle(day, hasEntries, person.weeklyMinutes !== null) }
}

/** More than this off the target is shown bold. */
const STRONG_DIFFERENCE_MINUTES = 60

/** How a difference to the target looks: more green, less red, exactly even grey; more than one hour off also bold. */
export function hoursDifferenceTone(difference: number): { tone: 'plus' | 'minus' | 'even'; strong: boolean } {
  return { tone: difference > 0 ? 'plus' : difference < 0 ? 'minus' : 'even', strong: Math.abs(difference) > STRONG_DIFFERENCE_MINUTES }
}

/** The line under a person's name: „Arbeitszeit 38:30 h von 39:00 h“ and the difference „(−0:30)“ shown in its colour. */
export function templateHoursLine(hours: TemplatePersonHours): { text: string; difference: string | null; tone: 'plus' | 'minus' | 'even'; strong: boolean } {
  const e = de.weekTemplates.editor
  if (hours.unplanned) return { text: e.notPlanned, difference: null, tone: 'even', strong: false }
  if (hours.target === null) return { text: e.workTime(formatDuration(hours.planned)), difference: null, tone: 'even', strong: false }
  const difference = hours.planned - hours.target
  return {
    text: e.workTimeOf(formatDuration(hours.planned), formatDuration(hours.target)),
    difference: e.workDifference(formatSignedDuration(difference)),
    ...hoursDifferenceTone(difference),
  }
}

/**
 * The working-time line of a cell's tooltip: „Arbeitszeit 7:45 h von 7:48 h“ (without „von“ on a day without target,
 * e.g. Saturday). Null for an empty cell and for a skipped weekday off (its day-off hint says why); without contract
 * hours the hint that nothing counts.
 */
export function templateDayTitle(day: TemplateDayHours, hasEntries: boolean, hasContract: boolean): string | null {
  const e = de.weekTemplates.editor
  if (!hasEntries) return null
  if (!hasContract) return e.noContract
  if (day.skipped) return null
  const worked = formatDuration(day.minutes)
  return day.target > 0 ? e.workTimeOf(worked, formatDuration(day.target)) : e.workTime(worked)
}

/** The days of the editor's grid: Monday to Sunday, or the one row „Tag“ of a Tagesvorlage. */
export function templateWeekdays(kind: TemplateKind = 'week'): string[] {
  return kind === 'day' ? [de.dayTemplates.editor.day] : de.weekdaysLong.slice(0, TEMPLATE_WEEKDAYS)
}

/**
 * How a cell of the grid looks: a working day of the contract; a weekend day off (filled only with what is entered
 * there, a whole Büro/VZ day not); a weekday off (filling a week skips it). A Tagesvorlage's day has no weekday: it is
 * a working day for everyone (inserting it skips whoever does not work on the date chosen).
 */
export function templateDayKind(person: WeekTemplateStaffDto, weekday: number, kind: TemplateKind = 'week'): 'workday' | 'weekend' | 'day_off' {
  if (kind === 'day' || templateWeekdayTarget(person, weekday) > 0) return 'workday'
  return isTemplateWeekend(weekday) ? 'weekend' : 'day_off'
}

/**
 * The coverage warnings of the template, live from the draft: the plan's checks (templateCoverageWarnings, the same
 * implementation as the plan's dayWarnings) over the entries of the people shown (what „Speichern“ keeps), each duty
 * for the person's home group; in the plan's words with the weekday first („Mo: Bären – 6:30 Öffnung: niemand
 * eingeplant“). None while the coverage data is not loaded. A Tagesvorlage (one day, weekday 0) is checked like a
 * Monday and named „Tag“.
 */
export function templateCoverage(
  entries: WeekTemplateEntryDto[], columns: WeekTemplateStaffDto[], groupId: number | null, coverage: WeekTemplateCoverageDto | null,
  kind: TemplateKind = 'week',
): { weekday: number; text: string }[] {
  if (!coverage) return []
  const homeGroups = new Map(columns.map(person => [person.id, person.groupId]))
  const shown = entries.filter(entry => homeGroups.has(entry.employeeId) && entry.weekday < dayCountOf(kind))
  const dayName = (weekday: number) => (kind === 'day' ? de.dayTemplates.editor.day : de.weekdaysShort[weekday]!)
  return templateCoverageWarnings(shown, id => homeGroups.get(id) ?? null, coverage.rules, coverage.hours, groupId)
    .filter(({ weekday }) => weekday < dayCountOf(kind))
    .map(({ weekday, warning }) => ({ weekday, text: de.weekTemplates.editor.coverageLine(dayName(weekday), warningText(warning, new Map())) }))
}

/**
 * The days a template's preview shows: Monday to Friday, Saturday and Sunday too when it has something there; the one
 * day of a Tagesvorlage.
 */
export function previewDayCount(template: Pick<WeekTemplateDto, 'rows'> & { kind?: TemplateKind }): number {
  if (template.kind === 'day') return 1
  return template.rows.some(row => row.days.slice(5).some(Boolean)) ? TEMPLATE_WEEKDAYS : 5
}
