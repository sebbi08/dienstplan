import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HYGIENE_PLAN, HYGIENE_AREA_NAME_MAX, HYGIENE_FREQUENCIES, HYGIENE_TASK_TEXT_MAX, hygieneOpen, hygienePeriod, hygienePeriodLabel,
  hygienePeriodsBetween, hygieneShort, isHygieneFrequency, normalizeHygieneText,
} from '../../shared/domain/hygiene'

describe('hygiene periods', () => {
  it('are calendar periods: the day, the week Monday to Sunday, the month, the quarter, the half-year', () => {
    // 2026-12-17 is a Thursday.
    expect(hygienePeriod('daily', '2026-12-17')).toEqual({ from: '2026-12-17', to: '2026-12-17' })
    expect(hygienePeriod('weekly', '2026-12-17')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(hygienePeriod('weekly', '2026-12-20')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(hygienePeriod('weekly', '2026-12-21')).toEqual({ from: '2026-12-21', to: '2026-12-27' })
    expect(hygienePeriod('monthly', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(hygienePeriod('quarterly', '2026-05-31')).toEqual({ from: '2026-04-01', to: '2026-06-30' })
    expect(hygienePeriod('quarterly', '2026-12-17')).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(hygienePeriod('halfYearly', '2026-06-30')).toEqual({ from: '2026-01-01', to: '2026-06-30' })
    expect(hygienePeriod('halfYearly', '2026-07-01')).toEqual({ from: '2026-07-01', to: '2026-12-31' })
    expect(hygienePeriod('asNeeded', '2026-12-17')).toBeNull()
  })

  it('lists the periods touching a month whole, a week reaching into the month before', () => {
    const weeks = hygienePeriodsBetween('weekly', '2026-12-01', '2026-12-31')
    expect(weeks[0]).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    expect(weeks.at(-1)).toEqual({ from: '2026-12-28', to: '2027-01-03' })
    expect(weeks).toHaveLength(5)
    expect(hygienePeriodsBetween('monthly', '2026-12-01', '2026-12-31')).toEqual([{ from: '2026-12-01', to: '2026-12-31' }])
    expect(hygienePeriodsBetween('quarterly', '2026-12-01', '2026-12-31')).toEqual([{ from: '2026-10-01', to: '2026-12-31' }])
    expect(hygienePeriodsBetween('daily', '2026-12-01', '2026-12-03')).toHaveLength(3)
    expect(hygienePeriodsBetween('asNeeded', '2026-12-01', '2026-12-31')).toEqual([])
  })

  it('is open once begun and without a tick inside; a period still to come is not', () => {
    const week = { from: '2026-12-14', to: '2026-12-20' }
    expect(hygieneOpen(week, [], '2026-12-14')).toBe(true)
    expect(hygieneOpen(week, ['2026-12-13'], '2026-12-17')).toBe(true)
    expect(hygieneOpen(week, ['2026-12-20'], '2026-12-21')).toBe(false)
    expect(hygieneOpen(week, [], '2026-12-13')).toBe(false)
  })

  it('names the periods like the paper form', () => {
    expect(hygienePeriodLabel('weekly', { from: '2026-12-14', to: '2026-12-20' })).toBe('KW 51')
    expect(hygienePeriodLabel('monthly', { from: '2026-03-01', to: '2026-03-31' })).toBe('März')
    expect(hygienePeriodLabel('quarterly', { from: '2026-10-01', to: '2026-12-31' })).toBe('4. Quartal')
    expect(hygienePeriodLabel('halfYearly', { from: '2026-01-01', to: '2026-06-30' })).toBe('1. Halbjahr')
    expect(hygienePeriodLabel('daily', { from: '2026-01-05', to: '2026-01-05' })).toBe('5.1.')
  })
})

describe('hygiene texts', () => {
  it('takes the own Kürzel, else the initials', () => {
    expect(hygieneShort('Anna Berg', 'AB')).toBe('AB')
    expect(hygieneShort('Anna Berg')).toBe('A.B.')
    expect(hygieneShort('Anna-Lena  berg', '  ')).toBe('A.L.B.')
  })

  it('stores texts trimmed with one space between words', () => {
    expect(normalizeHygieneText('  Türgriffe\n desinfizieren ')).toBe('Türgriffe desinfizieren')
    expect(isHygieneFrequency('weekly')).toBe(true)
    expect(isHygieneFrequency('yearly')).toBe(false)
  })
})

describe('the default plan', () => {
  it('has the Bereiche Gruppe and Küche with the tasks of the paper form', () => {
    expect(DEFAULT_HYGIENE_PLAN.map(area => area.name)).toEqual(['Gruppe', 'Küche'])
    const count = (name: string) => {
      const counts: Record<string, number> = {}
      for (const task of DEFAULT_HYGIENE_PLAN.find(area => area.name === name)!.tasks) counts[task.frequency] = (counts[task.frequency] ?? 0) + 1
      return counts
    }
    expect(count('Gruppe')).toEqual({ daily: 10, weekly: 10, monthly: 2, quarterly: 2 })
    expect(count('Küche')).toEqual({ daily: 10, weekly: 4, monthly: 1, halfYearly: 1, quarterly: 2, asNeeded: 4 })
  })

  it('holds only stored-form texts within the limits and known frequencies', () => {
    for (const area of DEFAULT_HYGIENE_PLAN) {
      expect(area.name.length).toBeLessThanOrEqual(HYGIENE_AREA_NAME_MAX)
      for (const task of area.tasks) {
        expect(normalizeHygieneText(task.text)).toBe(task.text)
        expect(task.text.length).toBeLessThanOrEqual(HYGIENE_TASK_TEXT_MAX)
        expect(HYGIENE_FREQUENCIES).toContain(task.frequency)
      }
    }
  })
})
