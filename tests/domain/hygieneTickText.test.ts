import { describe, expect, it } from 'vitest'
import { hygieneCanBackfill, hygieneTickText } from '../../app/utils/hygiene'
import type { HygieneMonthDto, HygieneMonthRowDto } from '../../shared/types/api'

describe('hygieneTickText', () => {
  it('names who, when and the task; one entered in the office also who entered it and when, one taken back who and when', () => {
    const tick = { id: 1, short: 'AP', name: 'Anna Probe', doneAt: 580, taskText: 'Türgriffe desinfizieren', entered: null }
    expect(hygieneTickText(tick)).toBe('Anna Probe, 9:40 – Türgriffe desinfizieren')
    expect(hygieneTickText({ ...tick, doneAt: null, entered: { by: 'Lea Leitung', on: '2026-12-18' } }))
      .toBe('Anna Probe – Türgriffe desinfizieren – nachgetragen von Lea Leitung am 18.12.2026')
    expect(hygieneTickText({ ...tick, removed: { by: 'Lea Leitung', on: '2026-12-19' } }))
      .toBe('Anna Probe, 9:40 – Türgriffe desinfizieren – zurückgenommen von Lea Leitung am 19.12.2026')
  })
})

describe('hygieneCanBackfill', () => {
  const month = { backfill: { from: '2024-12-01', to: '2026-12-17' } } as HygieneMonthDto
  const row = (frequency: HygieneMonthRowDto['frequency'], extra: Partial<HygieneMonthRowDto> = {}): HygieneMonthRowDto => ({
    taskId: 1, text: 'x', frequency, archived: false, cells: {}, removed: {}, open: [], done: [], ...extra,
  })
  const tick = { id: 1, short: 'AP', name: 'Anna Probe', doneAt: 580, taskText: 'x', entered: null }

  it('offers days up to today that the Löschfrist keeps, for a task still in the plan', () => {
    expect(hygieneCanBackfill(month, row('daily'), '2026-12-17')).toBe(true)
    expect(hygieneCanBackfill(month, row('daily'), '2026-12-18')).toBe(false)
    expect(hygieneCanBackfill(month, row('daily'), '2024-11-30')).toBe(false)
    expect(hygieneCanBackfill(month, row('daily', { archived: true }), '2026-12-10')).toBe(false)
  })

  it('not where it is done: the day of a daily task, the period of a weekly one; „nach Bedarf“ always', () => {
    expect(hygieneCanBackfill(month, row('daily', { cells: { '2026-12-10': [tick] } }), '2026-12-10')).toBe(false)
    const weekly = row('weekly', { done: [{ from: '2026-12-07', to: '2026-12-13' }] })
    expect(hygieneCanBackfill(month, weekly, '2026-12-08')).toBe(false)
    expect(hygieneCanBackfill(month, weekly, '2026-12-14')).toBe(true)
    expect(hygieneCanBackfill(month, row('asNeeded', { cells: { '2026-12-10': [tick] } }), '2026-12-10')).toBe(true)
  })
})
