import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { WeekTemplateApplyResult } from '../../shared/types/api'
import { dayTemplateResultToast, RESULT_TOAST_UI, resultToastDuration } from '../../app/utils/dayTemplates'
import { SKIPPED_PEOPLE_SHOWN, weekTemplateResultToast } from '../../app/utils/weekTemplateEditor'

const result = (values: Partial<WeekTemplateApplyResult>): WeekTemplateApplyResult =>
  ({ filled: 0, replaced: 0, unchanged: 0, skipped: values.skippedDays?.length ?? 0, skippedDays: [], infosKept: [], ...values })

describe('the result of „Vorlage einsetzen“', () => {
  it('says how many days were written and replaced, and lists the skipped days by person and reason', () => {
    expect(weekTemplateResultToast(result({
      filled: 12, replaced: 5,
      skippedDays: [
        { employeeId: 1, name: 'Anna', date: '2026-10-12', reason: 'absent' },
        { employeeId: 1, name: 'Anna', date: '2026-10-13', reason: 'absent' },
        { employeeId: 1, name: 'Anna', date: '2026-10-14', reason: 'doctor_overlap' },
        { employeeId: 2, name: 'Ben', date: '2026-10-16', reason: 'day_off' },
      ],
      infosKept: ['2026-10-12'],
    }))).toEqual({
      title: '12 Tage eingetragen, davon 5 mit ersetzten Diensten',
      description: [
        'Übersprungen:',
        'Anna: Mo 12.10., Di 13.10. (abwesend); Mi 14.10. (Arzttermin in der Zeit)',
        'Ben: Fr 16.10. (kein Arbeitstag)',
        'Info nicht übernommen (schon etwas eingetragen): Mo 12.10.',
      ].join('\n'),
      color: 'success',
    })
  })

  it('keeps the fill message short, warns when nothing was written and shortens a long list', () => {
    expect(weekTemplateResultToast(result({ filled: 1 }))).toEqual({ title: '1 Tag eingetragen', color: 'success' })
    const many = Array.from({ length: SKIPPED_PEOPLE_SHOWN + 2 }, (_, index) => ({
      employeeId: index + 1, name: `P${index + 1}`, date: '2026-10-12', reason: 'occupied' as const,
    }))
    const toast = weekTemplateResultToast(result({ skippedDays: many }))
    expect(toast.title).toBe('0 Tage eingetragen')
    expect(toast.color).toBe('warning')
    const lines = toast.description!.split('\n')
    expect(lines).toHaveLength(SKIPPED_PEOPLE_SHOWN + 3)
    expect(lines[1]).toBe('P1: Mo 12.10. (schon belegt)')
    expect(lines.at(-2)).toBe('… und 2 weitere Personen')
    // Days already filled: how to overwrite them.
    expect(lines.at(-1)).toBe('Schon belegte Tage überschreiben: „Dienste ersetzen“ wählen.')
    // The longer the list, the longer it stays (at most 30 seconds).
    expect(resultToastDuration(undefined)).toBe(6_000)
    expect(resultToastDuration('a\nb\nc')).toBe(13_500)
    expect(resultToastDuration(Array.from({ length: 40 }, () => 'x').join('\n'))).toBe(30_000)
  })

  it('counts the days a replace found already as in the template', () => {
    expect(weekTemplateResultToast(result({ unchanged: 5 }))).toEqual({
      title: '0 Tage eingetragen', description: '5 Tage waren schon wie in der Vorlage (unverändert).', color: 'success',
    })
    expect(dayTemplateResultToast({ filled: 0, unchanged: 1, infosKept: false, skipped: [{ employeeId: 1, name: 'Anna', reason: 'occupied' }] }))
      .toEqual({
        title: '0 Personen eingetragen',
        description: 'Übersprungen: Anna (schon belegt)\nSchon belegte Felder überschreiben: „Dienste ersetzen“ wählen.\n'
          + '1 Person hatte schon die Dienste der Vorlage (unverändert).',
        color: 'success',
      })
  })

  it('offers „Nur leere Felder füllen“ (default) and „Dienste ersetzen“ in the dialog and sends the choice', () => {
    const modal = readFileSync(join(process.cwd(), 'app', 'components', 'plan', 'PlanWeekTemplateModal.vue'), 'utf8')
    expect(modal).toContain('const applyMode = ref<DayTemplateApplyMode>(\'fill\')')
    expect(modal).toContain('<URadioGroup v-model="applyMode" :items="modeItems" />')
    expect(modal).toContain('body: { weekStart: props.weekStart, mode: applyMode.value }')
    expect(modal).toContain('weekTemplateResultToast(result)')
    // Both result toasts keep their line breaks (Nuxt UI shows the description as plain text) and stay longer when long.
    expect(RESULT_TOAST_UI).toEqual({ description: 'whitespace-pre-line' })
    const day = readFileSync(join(process.cwd(), 'app', 'components', 'plan', 'PlanDayTemplateModal.vue'), 'utf8')
    for (const source of [modal, day]) {
      expect(source).toContain('toast.add({ ...message, duration: resultToastDuration(message.description), ui: RESULT_TOAST_UI })')
    }
  })
})
