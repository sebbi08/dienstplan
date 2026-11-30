import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { countChipClass, countChipGroups } from '../../app/utils/countChips'

const counts = { present: 12, notYet: 3, absent: 0, gone: 0 }
const meals = [{ name: 'Mittagessen', time: 750, count: 10 }, { name: 'Frühstück', time: 480, count: 0 }, { name: 'Snack', time: 900, count: 8 }]
const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('count chips', () => {
  it('lists Da, Noch nicht da, Abwesend, then the meals by time', () => {
    const groups = countChipGroups(counts, meals)
    expect(groups.attendance.map(chip => [chip.label, chip.value])).toEqual([['Da', 12], ['Noch nicht da', 3], ['Abwesend', 0]])
    expect(groups.meals.map(chip => [chip.label, chip.value])).toEqual([['Frühstück', 0], ['Mittagessen', 10], ['Snack', 8]])
    expect(groups.attendance.map(chip => chip.tone)).toEqual(['present', 'notYet', 'absent'])
    expect(groups.meals.every(chip => chip.tone === 'meal' && chip.hint === null)).toBe(true)
  })

  it('shows Abgeholt only once a child was picked up, unless asked to always', () => {
    expect(countChipGroups({ ...counts, gone: 4 }, []).attendance.map(chip => chip.label)).toEqual(['Da', 'Noch nicht da', 'Abwesend', 'Abgeholt'])
    expect(countChipGroups(counts, [], { alwaysShowGone: true }).attendance.at(-1)).toMatchObject({ label: 'Abgeholt', value: 0, dim: true })
  })

  it('dims a 0, in grey whatever its colour, and names every chip for a screen reader', () => {
    const groups = countChipGroups(counts, meals)
    expect(groups.attendance.map(chip => chip.dim)).toEqual([false, false, true])
    expect(groups.meals.map(chip => chip.dim)).toEqual([true, false, false])
    expect(groups.attendance.map(chip => chip.ariaLabel)).toEqual(['Da: 12', 'Noch nicht da: 3', 'Abwesend: 0'])
    expect(groups.meals[1]!.ariaLabel).toBe('Mittagessen: 10')
    const absent = groups.attendance[2]!
    expect(countChipClass(absent)).toBe(countChipClass({ tone: 'present', dim: true }))
    expect(countChipClass(absent)).toContain('text-gray-500')
    expect(countChipClass({ tone: 'absent', dim: false })).toContain('amber')
    expect(countChipClass({ tone: 'present', dim: false })).toContain('green')
    expect(countChipClass({ tone: 'gone', dim: false })).toContain('sky')
  })

  it('gives the meals their time when asked (Kinder heute)', () => {
    const chip = countChipGroups(counts, meals, { withTimes: true }).meals[1]!
    expect(chip).toMatchObject({ hint: '12:30 Uhr', ariaLabel: 'Mittagessen 12:30 Uhr: 10' })
  })

  it('has no meal chips on a day without meals, and leaves the given counts as they are', () => {
    const groups = countChipGroups({ present: 1, notYet: 0, absent: 0, gone: 0 }, [])
    expect(groups.meals).toEqual([])
    expect(groups.attendance.map(chip => chip.value)).toEqual([1, 0, 0])
  })

  it('is the one display of the attendance summary line and of „Kinder heute“', () => {
    const tab = source('app/components/children/AttendanceTab.vue')
    expect(tab).toContain('<ChildrenCountChips v-if="summaryChips" :groups="summaryChips"')
    expect(tab).toMatch(/:aria-expanded="summaryOpen" aria-controls="attendance-summary-details" @click="toggleSummary"/)
    const today = source('app/pages/children/today.vue')
    expect(today).toContain('<ChildrenCountChips')
    expect(today).toContain('size="lg"')
  })
})
