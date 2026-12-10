import { INTERNAL_QUERY } from '#shared/domain/calendarEvents'
import { formatTime } from '#shared/domain/time'
import type { EntryDto, ReleaseDto, TemplateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDateTime } from '~/utils/format'

/**
 * The plan's printout (print view and PDF) on A4 landscape: the columns have fixed widths there, so a plan's width is
 * known beforehand. A plan wider than the page is scaled down to the page width, at most to PRINT_MIN_ZOOM so it stays
 * readable; a plan that would need more is split into parts by its columns (each part on its own pages, the date column
 * repeated, the Info columns in the last part), and all parts get the same scale.
 */

/** „Stunden mitdrucken“ in the print view's query (`&hours=1`; also passed on to the plan route and the PDF). */
export const PRINT_HOURS_QUERY = 'hours'
/**
 * „Dienste als Kürzel“ in the print view's query (`&short=1`; chosen each time, also for the PDF; the plan route does
 * not need it – only the print view shows the cells differently, see `printedShift`).
 */
export const PRINT_SHORT_QUERY = 'short'

/**
 * The print view's choices for the PDF page („PDF herunterladen“): `?group=…&internal=1&hours=1&short=1`, each only when
 * chosen, always in this order – PDF_PATH (server/utils/pdf.ts) accepts no other.
 */
export function printSearch(choice: { group: number | null; internal: boolean; hours: boolean; short?: boolean }): string {
  const query = new URLSearchParams({
    ...(choice.group ? { group: String(choice.group) } : {}), ...(choice.internal ? { [INTERNAL_QUERY]: '1' } : {}),
    ...(choice.hours ? { [PRINT_HOURS_QUERY]: '1' } : {}), ...(choice.short ? { [PRINT_SHORT_QUERY]: '1' } : {}),
  })
  return query.size ? `?${query}` : ''
}

/** A Dienst as „Dienste als Kürzel“ needs it: its Kürzel (trimmed), times and standard break. */
export type PrintableTemplate = Pick<TemplateDto, 'id' | 'shortLabel' | 'start' | 'end' | 'breakStart' | 'breakEnd'>

/**
 * The plan's Dienste that may print as their Kürzel, by id (built once per plan): those with a Kürzel that no other
 * Dienst of the plan has too – two Dienste both called „F“ would make the printout ambiguous, so they keep their times.
 */
export function printableShifts(templates: readonly PrintableTemplate[]): ReadonlyMap<number, PrintableTemplate> {
  const count = new Map<string, number>()
  for (const template of templates) {
    const key = template.shortLabel.trim()
    if (key !== '') count.set(key, (count.get(key) ?? 0) + 1)
  }
  return new Map(templates.filter(template => count.get(template.shortLabel.trim()) === 1).map(template => [template.id, template]))
}

/**
 * A shift printed as its Dienst's Kürzel („Dienste als Kürzel“): only an entry of kind 'shift' made from one of the
 * plan's printable Dienste (`printableShifts`: in `plan.templates`, so the legend at the bottom explains it, with a
 * unique Kürzel), whose start and end are still the Dienst's times and whose standard break was not removed for the
 * day. Times changed, the break removed, a Dienst without (unique) Kürzel, one of another facility (a help-out) or no
 * Dienst at all (times typed by hand, special shifts): null – the times are printed as without the option.
 * `showBreak`: the break line under it only when the entry's break is not the Dienst's own (another break, or one where
 * the Dienst has none); the standard break is in the legend (`printLegendItem`).
 */
export function printedShift(
  entry: Pick<EntryDto, 'kind' | 'templateId' | 'start' | 'end' | 'breakStart' | 'breakEnd'>,
  printable: ReadonlyMap<number, PrintableTemplate>,
): { shortLabel: string; showBreak: boolean } | null {
  if (entry.kind !== 'shift' || entry.templateId === null) return null
  const template = printable.get(entry.templateId)
  if (!template || entry.start !== template.start || entry.end !== template.end) return null
  const hasBreak = entry.breakStart !== null && entry.breakEnd !== null
  // A standard break taken away that day would be invisible behind the Kürzel.
  if (!hasBreak && template.breakStart !== null && template.breakEnd !== null) return null
  return { shortLabel: template.shortLabel.trim(), showBreak: hasBreak && (entry.breakStart !== template.breakStart || entry.breakEnd !== template.breakEnd) }
}

/**
 * A Dienst in the legend under the printed plan: „F = Frühdienst 7:00–15:00“; with „Dienste als Kürzel“ also its
 * standard break („…, Pause 12:00–12:30“), which the Kürzel then stands for.
 */
export function printLegendItem(template: Pick<TemplateDto, 'shortLabel' | 'label' | 'start' | 'end' | 'breakStart' | 'breakEnd'>, withBreak: boolean): string {
  const text = `${template.shortLabel} = ${template.label} ${formatTime(template.start)}–${formatTime(template.end)}`
  if (!withBreak || template.breakStart === null || template.breakEnd === null) return text
  return `${text}, ${de.plan.breakEntry(`${formatTime(template.breakStart)}–${formatTime(template.breakEnd)}`)}`
}

/** The page's content width in CSS px: A4 landscape (297 mm) minus 2 × 8 mm margin (app/assets/css/main.css), 96 px per inch. */
export const PRINT_PAGE_WIDTH = 1062
/**
 * The printed columns' widths in CSS px (the print view's root font is 10 px). The date column (also the KW rows' and the
 * totals' labels) only as wide as a date („Mo 01.12.“) or the day's hours („07:00–17:00“) need: longer texts there wrap or
 * are cut with „…“. A group's „anwesend“ column fits its count and its hours („7:15–16:45“) on one line; longer hours wrap
 * inside it, never into Info 1.
 */
export const PRINT_WIDTHS = { date: 60, employee: 76, attendance: 44, info: 110 } as const
/** Smaller than this the text gets hard to read: such a plan is split instead. */
export const PRINT_MIN_ZOOM = 0.8

export type PrintColumnKind = 'employee' | 'attendance'

/** A part of the printout: the columns from…to (exclusive) of the plan, with the Info columns or not. */
export interface PrintPart { from: number; to: number; withInfo: boolean; width: number }

export interface PrintLayout { parts: PrintPart[]; zoom: number }

/** The plan's columns as PlanGrid lays them out (planBlocks): each block's people, then its group's „anwesend“ column. */
export function planColumnKinds(blocks: readonly { employees: readonly unknown[]; groupId: number | null }[]): PrintColumnKind[] {
  return blocks.flatMap(block => [
    ...block.employees.map(() => 'employee' as const),
    ...(block.groupId !== null ? ['attendance' as const] : []),
  ])
}

function width(kinds: readonly PrintColumnKind[], withInfo: boolean): number {
  return PRINT_WIDTHS.date + kinds.reduce((sum, kind) => sum + PRINT_WIDTHS[kind], 0) + (withInfo ? 2 * PRINT_WIDTHS.info : 0)
}

/**
 * Splits the columns into the fewest parts that fit the page at PRINT_MIN_ZOOM, cutting near equal widths and never
 * before a group's „anwesend“ column (it stays with its group's last person). Every part gets the zoom of the widest.
 */
export function printLayout(kinds: readonly PrintColumnKind[]): PrintLayout {
  const max = PRINT_PAGE_WIDTH / PRINT_MIN_ZOOM
  const total = width(kinds, true)
  let parts: PrintPart[] = [{ from: 0, to: kinds.length, withInfo: true, width: total }]
  for (let count = 2; count <= kinds.length && parts.some(part => part.width > max); count += 1) {
    parts = split(kinds, count)
  }
  const widest = Math.max(...parts.map(part => part.width))
  return { parts, zoom: Math.min(1, PRINT_PAGE_WIDTH / widest) }
}

function split(kinds: readonly PrintColumnKind[], count: number): PrintPart[] {
  const columnsWidth = kinds.reduce((sum, kind) => sum + PRINT_WIDTHS[kind], 0) + 2 * PRINT_WIDTHS.info
  const parts: PrintPart[] = []
  let from = 0
  let used = 0
  for (let part = 1; part < count; part += 1) {
    const target = (columnsWidth * part) / count
    let to = from
    // Up to the cut nearest the target width.
    while (to < kinds.length && Math.abs(used + PRINT_WIDTHS[kinds[to]!] - target) <= Math.abs(used - target)) {
      used += PRINT_WIDTHS[kinds[to]!]
      to += 1
    }
    while (to < kinds.length && kinds[to] === 'attendance') {
      used += PRINT_WIDTHS.attendance
      to += 1
    }
    if (to === from && to < kinds.length) {
      used += PRINT_WIDTHS[kinds[to]!]
      to += 1
    }
    parts.push({ from, to, withInfo: false, width: width(kinds.slice(from, to), false) })
    from = to
  }
  parts.push({ from, to: kinds.length, withInfo: true, width: width(kinds.slice(from), true) })
  return parts.filter(part => part.to > part.from || part.withInfo)
}

/** A note beside a printed part's heading; `strong` ones (draft, internal appointments, hours) stand out in orange. */
export interface PrintHeadingNote { text: string; strong: boolean }

/**
 * The notes every printed part carries (someone may take just one part's pages): „Teil 1 von 2“ when the plan is printed
 * in parts, who released the plan and when, „Entwurf …“ while it is not (wholly) released (only the Leitung's view knows),
 * „enthält interne Termine“ with „Interne Termine mitdrucken“, and „mit Stunden – nicht aushängen“ with „Stunden
 * mitdrucken“.
 */
export function printHeadingNotes(input: {
  release: Pick<ReleaseDto, 'releasedAt' | 'releasedBy' | 'pendingCount'>
  /** The Leitung's view of the plan (plan.admin): only then is the draft state known. */
  admin: boolean
  internal: boolean
  /** „Stunden mitdrucken“ (a plan editor's printout with the hours). */
  hours?: boolean
  /** 1-based. */
  part: number
  parts: number
}): PrintHeadingNote[] {
  const { release } = input
  const notes: PrintHeadingNote[] = []
  if (input.parts > 1) notes.push({ text: de.plan.printPart(input.part, input.parts), strong: false })
  if (release.releasedAt) notes.push({ text: de.plan.releasedAt(formatDateTime(release.releasedAt), release.releasedBy ?? ''), strong: false })
  if (input.admin && (!release.releasedAt || release.pendingCount > 0)) {
    notes.push({ text: release.releasedAt ? de.plan.printDraftNote(release.pendingCount) : de.plan.draft, strong: true })
  }
  if (input.internal) notes.push({ text: de.calendar.printInternalNote, strong: true })
  if (input.hours) notes.push({ text: de.plan.printHoursNote, strong: true })
  return notes
}
