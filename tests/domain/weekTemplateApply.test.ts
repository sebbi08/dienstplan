import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { WeekTemplateApplyResult } from '../../shared/types/api'
import { SKIPPED_PEOPLE_SHOWN, weekTemplateResultToast } from '../../app/utils/weekTemplateEditor'

const result = (values: Partial<WeekTemplateApplyResult>): WeekTemplateApplyResult =>
  ({ filled: 0, replaced: 0, skipped: values.skippedDays?.length ?? 0, skippedDays: [], infosKept: [], ...values })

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
    expect(lines).toHaveLength(SKIPPED_PEOPLE_SHOWN + 2)
    expect(lines[1]).toBe('P1: Mo 12.10. (schon belegt)')
    expect(lines.at(-1)).toBe('… und 2 weitere Personen')
  })

  it('offers „Nur leere Felder füllen“ (default) and „Dienste ersetzen“ in the dialog and sends the choice', () => {
    const modal = readFileSync(join(process.cwd(), 'app', 'components', 'plan', 'PlanWeekTemplateModal.vue'), 'utf8')
    expect(modal).toContain('const applyMode = ref<DayTemplateApplyMode>(\'fill\')')
    expect(modal).toContain('<URadioGroup v-model="applyMode" :items="modeItems" />')
    expect(modal).toContain('body: { weekStart: props.weekStart, mode: applyMode.value }')
    expect(modal).toContain('weekTemplateResultToast(result)')
  })
})
