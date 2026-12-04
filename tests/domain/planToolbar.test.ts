import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FREQUENT_CODE_KEYS, OVERLAY_ARM_MS, TOOLBAR_COLLAPSED_KEY, TOOLBAR_FOLDED_ATTRIBUTE, deleteActions, prefoldScript, selectionBadge, foldAfterSelection, foldView, readToolbarCollapsed,
  splitToolbarCodes, toggleFold, writeToolbarCollapsed, type ToolbarFold,
} from '../../app/utils/planToolbar'
import type { CodeKey } from '../../shared/domain/types'
import type { CodeDto } from '../../shared/types/api'

const source = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')

/** The default codes in their sortOrder (as the plan sends them), with a label that differs from the key. */
const KEYS: CodeKey[] = [
  'vacation', 'overtime_off', 'special_leave', 'sick', 'child_sick', 'maternity', 'employment_ban', 'office', 'prep_time',
  'doctor', 'training', 'school', 'other',
]
const code = (key: CodeKey, index: number, label = `Label ${key}`): CodeDto => ({
  id: index + 1, key, label, color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: index + 1,
})
const codes = KEYS.map((key, index) => code(key, index))

function stubStorage(fail = false) {
  const store = new Map<string, string>()
  const guard = <T>(run: () => T) => {
    if (fail) throw new Error('blocked')
    return run()
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => guard(() => store.get(key) ?? null),
    setItem: (key: string, value: string) => guard(() => void store.set(key, value)),
    removeItem: (key: string) => guard(() => void store.delete(key)),
  })
  return store
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the plan toolbar: frequent codes and „Weitere“', () => {
  it('shows Urlaub, Krank, Kind krank, ÜF, Büro, VZ, Arzt and Fortbildung by key, in their existing order', () => {
    expect(FREQUENT_CODE_KEYS).toEqual(['vacation', 'sick', 'child_sick', 'overtime_off', 'office', 'prep_time', 'doctor', 'training'])
    const { visible, more } = splitToolbarCodes(codes)
    expect(visible.map(item => item.key)).toEqual(['vacation', 'overtime_off', 'sick', 'child_sick', 'office', 'prep_time', 'doctor', 'training'])
    expect(more.map(item => item.key)).toEqual(['special_leave', 'maternity', 'employment_ban', 'school', 'other'])
  })

  it('goes by the key, not the label (a renamed code stays where its key belongs)', () => {
    const renamed = [code('school', 0, 'Urlaub'), code('vacation', 1, 'Erholungsurlaub')]
    const { visible, more } = splitToolbarCodes(renamed)
    expect(visible.map(item => item.label)).toEqual(['Erholungsurlaub'])
    expect(more.map(item => item.label)).toEqual(['Urlaub'])
  })

  it('keeps the order it is given and loses no code', () => {
    const reversed = [...codes].reverse()
    const { visible, more } = splitToolbarCodes(reversed)
    expect(visible.map(item => item.key)).toEqual(['training', 'doctor', 'prep_time', 'office', 'child_sick', 'sick', 'overtime_off', 'vacation'])
    expect([...visible, ...more].map(item => item.id).sort((a, b) => a - b)).toEqual(codes.map(item => item.id))
    expect(splitToolbarCodes([])).toEqual({ visible: [], more: [] })
  })

  it('without the sick days right the private codes are missing and the rest still splits', () => {
    const withoutPrivate = codes.filter(item => !['sick', 'child_sick', 'maternity', 'employment_ban'].includes(item.key))
    const { visible, more } = splitToolbarCodes(withoutPrivate)
    expect(visible.map(item => item.key)).toEqual(['vacation', 'overtime_off', 'office', 'prep_time', 'doctor', 'training'])
    expect(more.map(item => item.key)).toEqual(['special_leave', 'school', 'other'])
  })
})

describe('the plan toolbar: „Leiste einklappen“', () => {
  it('is remembered per device and starts expanded', () => {
    const store = stubStorage()
    expect(readToolbarCollapsed()).toBe(false)
    writeToolbarCollapsed(true)
    expect(readToolbarCollapsed()).toBe(true)
    expect([...store.keys()]).toEqual(['dienstplan.planToolbarCollapsed'])
    writeToolbarCollapsed(false)
    expect(readToolbarCollapsed()).toBe(false)
    expect(store.size).toBe(0)
  })

  it('works without storage: expanded, and nothing throws', () => {
    stubStorage(true)
    expect(readToolbarCollapsed()).toBe(false)
    expect(() => writeToolbarCollapsed(true)).not.toThrow()
    vi.stubGlobal('localStorage', undefined)
    expect(readToolbarCollapsed()).toBe(false)
    expect(() => writeToolbarCollapsed(false)).not.toThrow()
  })

  const open: ToolbarFold = { collapsed: false, held: false }
  const shut: ToolbarFold = { collapsed: true, held: false }

  it('folded, a selection shows the buttons over the plan (no layout shift) and they go once the selection is gone', () => {
    expect(foldView(open, 0, true)).toBe('expanded')
    expect(foldView(open, 3, true)).toBe('expanded')
    expect(foldView(shut, 0, true)).toBe('collapsed')
    // Selecting a cell: shown over the plan for this selection, the remembered choice stays „eingeklappt“.
    expect(foldView(shut, 1, true)).toBe('overlay')
    expect(foldAfterSelection(shut)).toEqual(shut)
    expect(foldAfterSelection(open)).toEqual(open)
    expect(foldView(foldAfterSelection(shut), 0, true)).toBe('collapsed')
  })

  it('on phones (no auto) a selection leaves the folded toolbar folded; the chevron still unfolds it', () => {
    expect(foldView(shut, 1, false)).toBe('collapsed')
    expect(foldView(open, 1, false)).toBe('expanded')
    expect(toggleFold(shut, 1, false)).toEqual(open)
  })

  it('the chevron folds and unfolds', () => {
    expect(toggleFold(open, 0, true)).toEqual(shut)
    expect(toggleFold(shut, 0, true)).toEqual(open)
    // Folded by hand while cells are selected: folded while that selection lasts (the remembered choice is folded) …
    expect(toggleFold(open, 2, true)).toEqual({ collapsed: true, held: true })
    const held = toggleFold(shut, 2, true)
    expect(held).toEqual({ collapsed: true, held: true })
    expect(foldView(held, 2, true)).toBe('collapsed')
    // … selecting other cells shows it again, clearing the selection leaves it folded.
    expect(foldView(foldAfterSelection(held), 1, true)).toBe('overlay')
    expect(foldView(foldAfterSelection(held), 0, true)).toBe('collapsed')
    // Unfolded by hand while held: expanded for good.
    expect(toggleFold(held, 2, true)).toEqual(open)
  })

  it('the inline toolbar has „Weitere“, „Löschen“ and the chevron with names for screen readers', () => {
    const toolbar = source('components/plan/PlanToolbar.vue')
    expect(toolbar).toContain('splitToolbarCodes')
    expect(toolbar).toMatch(/<UDropdownMenu[\s\S]*de\.plan\.toolbarExtra/)
    expect(toolbar).toMatch(/<UDropdownMenu[\s\S]*de\.plan\.toolbarDelete/)
    expect(toolbar).toMatch(/:aria-expanded="view !== 'collapsed'"/)
    expect(toolbar).toContain('de.plan.toolbarCollapse')
    expect(toolbar).toContain('de.plan.toolbarExpand')
    // „Löschen ▾“ is named for both ways of deleting, not by „Nur Dienste löschen“'s hint (which says absences stay).
    expect(toolbar).not.toContain('clearDutiesHint : undefined')
    expect(toolbar).toMatch(/:title="clearDuties \? de\.plan\.toolbarDeleteLabel/)
  })

  it('wires the fold: another selection reopens a hand-folded toolbar, the choice is read without a flash', () => {
    const toolbar = source('components/plan/PlanToolbar.vue')
    // The watch must follow the selection's identity, not only its count (another single cell has the same count).
    expect(toolbar).toMatch(/watch\(\(\) => \[props\.selection, props\.selectedCount\]/)
    expect(toolbar).toMatch(/foldAfterSelection\(fold\.value\)/)
    // Read before the first render where that is safe (client navigation), after hydration otherwise; on a full page
    // load a script in the head marks a folded choice before the body paints (see the prefoldScript test), so the plan
    // does not jump; the attribute is dropped once mounted.
    expect(toolbar).toMatch(/import\.meta\.client && !useNuxtApp\(\)\.isHydrating/)
    expect(toolbar).toContain('removeAttribute(TOOLBAR_FOLDED_ATTRIBUTE)')
    // The overlay is absolute (over the plan, below the header row): the plan never moves under the pointer.
    expect(toolbar).toMatch(/view === 'overlay'\s*\?\s*\['[^']*absolute[^']*top-full/)
    expect(source('components/plan/PlanHeader.vue')).toMatch(/class="relative flex flex-wrap/)
  })

  it('the script before hydration reads the same key the toolbar writes and marks <html> for a folded choice', () => {
    const store = stubStorage()
    const attributes = new Map<string, string>()
    vi.stubGlobal('document', { documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) } })
    const run = () => new Function(prefoldScript())()
    run()
    expect(attributes.size).toBe(0)
    writeToolbarCollapsed(true)
    expect([...store.keys()]).toEqual([TOOLBAR_COLLAPSED_KEY])
    run()
    expect([...attributes.keys()]).toEqual([TOOLBAR_FOLDED_ATTRIBUTE])
    // Blocked storage: nothing marked, nothing thrown.
    attributes.clear()
    stubStorage(true)
    expect(run).not.toThrow()
    expect(attributes.size).toBe(0)
    // The component puts exactly this script in the page head (server render only), built from the shared constants.
    const toolbar = source('components/plan/PlanToolbar.vue')
    expect(toolbar).toMatch(/import\.meta\.server[\s\S]*useHead\(\{ script: \[\{ innerHTML: prefoldScript\(\)/)
    expect(toolbar).not.toContain('dienstplan.planToolbarCollapsed')
  })

  it('the overlay ignores the pointer right after it appears, so a double click\'s second click reaches the cell', () => {
    expect(OVERLAY_ARM_MS).toBeGreaterThanOrEqual(500)
    const toolbar = source('components/plan/PlanToolbar.vue')
    expect(toolbar).toMatch(/setTimeout\([\s\S]{0,80}OVERLAY_ARM_MS\)/)
    expect(toolbar).toMatch(/armed \? '' : 'pointer-events-none'/)
    // One row that scrolls sideways (never wraps), so it ends above the first plan row whatever the width.
    expect(toolbar).toMatch(/view === 'overlay'\s*\?\s*\['[^']*flex-nowrap[^']*overflow-x-auto/)
    expect(toolbar).not.toMatch(/view === 'overlay'\s*\?\s*\['[^']*flex-wrap/)
  })

  it('shows the selection in a slot of a fixed width, so the first click never changes the header row', () => {
    expect(selectionBadge(1)).toBe('1')
    expect(selectionBadge(999)).toBe('999')
    expect(selectionBadge(2000)).toBe('999+')
    const toolbar = source('components/plan/PlanToolbar.vue')
    expect(toolbar).toMatch(/class="inline-flex w-10 shrink-0[^"]*" data-selection-slot/)
    // The full text stays the tooltip and what screen readers hear.
    expect(toolbar).toMatch(/:title="de\.plan\.selected\(selectedCount\)"/)
    expect(toolbar).toMatch(/class="sr-only">\{\{ de\.plan\.selected\(selectedCount\) \}\}/)
  })

  it('offers „Nur Dienste löschen“ only where it is handled (the plan opts in; the template editor does not)', () => {
    expect(deleteActions(false)).toEqual(['clear'])
    expect(deleteActions(true)).toEqual(['clear', 'clearDuties'])
    const toolbar = source('components/plan/PlanToolbar.vue')
    expect(toolbar).toMatch(/clearDuties: false/)
    expect(toolbar).toMatch(/deleteActions\(props\.clearDuties\)/)
    expect(toolbar).toMatch(/v-if="clearDuties"[^>]*de\.plan\.clearDuties"/)
    const page = source('pages/plan/[year]/[month].vue')
    expect(page).toMatch(/<PlanToolbar[^>]*\bclear-duties\b[^>]*@clear-duties="onClearDuties"/)
  })
})

