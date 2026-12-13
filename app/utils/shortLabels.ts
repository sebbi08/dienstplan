import type { EntryDto, TemplateDto } from '#shared/types/api'
import { printLegendItem } from './planPrint'

/**
 * „Dienste als Kürzel“: a shift shown as its Dienst's Kürzel instead of its times – on the plan page (remembered per
 * device, `readShortLabels`) and in the printout (chosen per print, `&short=1`, see planPrint.ts). One rule for both.
 */

/** A Dienst as „Dienste als Kürzel“ needs it: its Kürzel (trimmed), times and standard break. */
export type ShortLabelTemplate = Pick<TemplateDto, 'id' | 'shortLabel' | 'start' | 'end' | 'breakStart' | 'breakEnd'>

/** The Kürzel shown for a shift, and whether its break line still shows (a break other than the Dienst's own). */
export interface ShiftShortLabel { shortLabel: string; showBreak: boolean }

/**
 * The plan's Dienste that may show as their Kürzel, by id (built once per plan): those with a Kürzel that no other
 * Dienst of the plan has too – two Dienste both called „F“ would be ambiguous, so they keep their times.
 */
export function shortLabelTemplates(templates: readonly ShortLabelTemplate[]): ReadonlyMap<number, ShortLabelTemplate> {
  const count = new Map<string, number>()
  for (const template of templates) {
    const key = template.shortLabel.trim()
    if (key !== '') count.set(key, (count.get(key) ?? 0) + 1)
  }
  return new Map(templates.filter(template => count.get(template.shortLabel.trim()) === 1).map(template => [template.id, template]))
}

/**
 * A shift as its Dienst's Kürzel: only an entry of kind 'shift' made from one of the plan's Dienste with a unique Kürzel
 * (`shortLabelTemplates`: in `plan.templates`, so the print legend explains it), whose start and end are still the
 * Dienst's times and whose standard break was not removed for the day. Times changed, the break removed, a Dienst
 * without (unique) Kürzel, one of another facility (a help-out) or no Dienst at all (times typed by hand, special
 * shifts): null – the times are shown as without the option. Decided from the entry itself, so a change of its times
 * shows the times at once. `showBreak`: the break line under it only when the entry's break is not the Dienst's own
 * (another break, or one where the Dienst has none).
 */
export function shiftShortLabel(
  entry: Pick<EntryDto, 'kind' | 'templateId' | 'start' | 'end' | 'breakStart' | 'breakEnd'>,
  templates: ReadonlyMap<number, ShortLabelTemplate>,
): ShiftShortLabel | null {
  if (entry.kind !== 'shift' || entry.templateId === null) return null
  const template = templates.get(entry.templateId)
  if (!template || entry.start !== template.start || entry.end !== template.end) return null
  const hasBreak = entry.breakStart !== null && entry.breakEnd !== null
  // A standard break taken away that day would be invisible behind the Kürzel.
  if (!hasBreak && template.breakStart !== null && template.breakEnd !== null) return null
  return { shortLabel: template.shortLabel.trim(), showBreak: hasBreak && (entry.breakStart !== template.breakStart || entry.breakEnd !== template.breakEnd) }
}

/**
 * The legend under the plan page while „Dienste als Kürzel“ is on (the times are not visible on touch, where there is
 * no tooltip): every Dienst that can show as its Kürzel, in the plan's order, as in the print legend with its break
 * („F = Frühdienst 7:00–15:00, Pause 12:00–12:30“).
 */
export function shortLabelLegend(templates: readonly TemplateDto[]): string[] {
  const shown = shortLabelTemplates(templates)
  return templates.filter(template => shown.has(template.id)).map(template => printLegendItem(template, true))
}

const SHORT_LABELS_KEY = 'dienstplan.planShortLabels'

/** „Dienste als Kürzel“ on the plan page, remembered per browser (storage may be unavailable or throw: then off). */
export function readShortLabels(): boolean {
  try {
    return localStorage.getItem(SHORT_LABELS_KEY) === '1'
  }
  catch {
    return false
  }
}

export function writeShortLabels(on: boolean): void {
  try {
    if (on) localStorage.setItem(SHORT_LABELS_KEY, '1')
    else localStorage.removeItem(SHORT_LABELS_KEY)
  }
  catch {
    // Not remembered; the switch still works on this page.
  }
}
