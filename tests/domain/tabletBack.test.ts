import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { previousAppPath, TABLET_START_PATH, tabletBackAction } from '../../app/utils/tabletBack'

const source = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')
const childPage = { path: '/children/7', query: {} }
const editor = { path: '/plan/2026/12', query: { editor: '1' } }

describe('„Zurück“ at the tablet', () => {
  it('knows the previous page of the app only from the router\'s history entry', () => {
    expect(previousAppPath({ back: '/children', current: '/children/7', position: 3 })).toBe('/children')
    expect(previousAppPath({ back: '/plan/2026/11?editor=1' })).toBe('/plan/2026/11?editor=1')
    // The first page after opening the home-screen app, a reload of it or a link from outside: no previous page.
    expect(previousAppPath({ back: null, current: '/children/7', position: 0 })).toBeNull()
    expect(previousAppPath(null)).toBeNull()
    expect(previousAppPath(undefined)).toBeNull()
    expect(previousAppPath({})).toBeNull()
    // Never another site.
    expect(previousAppPath({ back: '//example.org/x' })).toBeNull()
    expect(previousAppPath({ back: 'https://example.org/x' })).toBeNull()
    expect(previousAppPath({ back: 3 })).toBeNull()
  })

  it('goes back within the app, to the start page without a previous page or when that is the login', () => {
    expect(tabletBackAction({ historyState: { back: '/children' }, current: childPage, editingPlan: false })).toBe('back')
    expect(tabletBackAction({ historyState: { back: TABLET_START_PATH }, current: { path: '/notes', query: {} }, editingPlan: false })).toBe('back')
    expect(tabletBackAction({ historyState: { back: null }, current: childPage, editingPlan: false })).toBe('start')
    expect(tabletBackAction({ historyState: null, current: { path: '/documents', query: {} }, editingPlan: false })).toBe('start')
    expect(tabletBackAction({ historyState: { back: '/login' }, current: { path: '/notes', query: {} }, editingPlan: false })).toBe('start')
  })

  it('leaves the plan editor only to the start page (editing ends), another month of it stays', () => {
    expect(tabletBackAction({ historyState: { back: '/plan/2026/11?editor=1' }, current: editor, editingPlan: true })).toBe('back')
    expect(tabletBackAction({ historyState: { back: '/children/7' }, current: editor, editingPlan: true })).toBe('start')
    expect(tabletBackAction({ historyState: { back: '/plan/2026/11' }, current: editor, editingPlan: true })).toBe('start')
    // The „Dienstplan“ tile's view (no editing): back as anywhere.
    expect(tabletBackAction({ historyState: { back: '/plan/2026/11' }, current: { path: '/plan/2026/12', query: {} }, editingPlan: false })).toBe('back')
    // Editing already over (locked): the editor's address alone is no editing.
    expect(tabletBackAction({ historyState: { back: '/children/7' }, current: editor, editingPlan: false })).toBe('back')
  })

  it('sits in the tablet\'s header on every page but the start page and in the lock bar, never for other accounts', () => {
    const layout = source('layouts/default.vue')
    expect(layout).toContain('<TerminalTabletNav v-if="tabletNav" />')
    expect(layout).toContain('const tabletNav = computed(() => isTerminal.value && route.path !== TABLET_START_PATH)')
    // The lock bar shows them too, except on the start page (where it shows while a person has unlocked the tablet).
    expect(source('components/terminal/TabletUnlockBar.vue')).toContain('<TerminalTabletNav v-if="!onStartPage" />')
    // The buttons only navigate: no lock of their own.
    const nav = source('components/terminal/TabletNav.vue')
    expect(nav).not.toMatch(/\block\(/)
    expect(nav).toContain('min-h-11')
  })
})
