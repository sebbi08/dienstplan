import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { lockNeedsRetry, navigationLocks, unlockBarShown } from '../../app/utils/tabletLock'
import { isPlanEditorView } from '../../app/utils/routeAccess'
import {
  PLAN_EDIT_MAX_LOCK_MINUTES, PLAN_EDIT_MAX_MINUTES, planEditEndsAt, unlockLockMinutes,
} from '../../shared/domain/tablet'

describe('the tablet\'s lock until the server confirms it', () => {
  it('sends it again without an answer, after a server error or „too many requests“, not after a refusal', () => {
    expect(lockNeedsRetry(new TypeError('Failed to fetch'))).toBe(true)
    expect(lockNeedsRetry({ status: 0 })).toBe(true)
    for (const status of [500, 502, 503, 504, 429]) expect(lockNeedsRetry({ statusCode: status }), String(status)).toBe(true)
    // The server answered: no tablet session (any more), nothing to lock.
    for (const status of [401, 403, 404]) expect(lockNeedsRetry({ statusCode: status }), String(status)).toBe(false)
  })
})

describe('the plan editor\'s view at the tablet', () => {
  it('is a plan page with ?editor=1, never the tile\'s view, the printout or another page', () => {
    expect(isPlanEditorView('/plan/2026/11', { editor: '1' })).toBe(true)
    expect(isPlanEditorView('/plan/2026/11', {})).toBe(false)
    expect(isPlanEditorView('/plan/2026/11', { editor: 'true' })).toBe(false)
    expect(isPlanEditorView('/print/2026/11', { editor: '1' })).toBe(false)
    expect(isPlanEditorView('/children', { editor: '1' })).toBe(false)
  })

  it('locks after the facility\'s lock time, while editing after at most 5 minutes', () => {
    expect(PLAN_EDIT_MAX_LOCK_MINUTES).toBe(5)
    expect(unlockLockMinutes(30, false)).toBe(30)
    expect(unlockLockMinutes(30, true)).toBe(5)
    expect(unlockLockMinutes(2, true)).toBe(2)
  })

  it('ends an editing session 60 minutes after its start at the latest', () => {
    expect(PLAN_EDIT_MAX_MINUTES).toBe(60)
    expect(new Date(planEditEndsAt('2026-11-26T08:00:00.000Z')).toISOString()).toBe('2026-11-26T09:00:00.000Z')
  })
})

const route = (path: string, query: Record<string, unknown> = {}) => ({ path, query })
const appSource = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')

describe('the unlock on the tablet\'s start page', () => {
  it('stays when the tablet goes back to the start page („Start“, „← Zurück“), from the child pages too', () => {
    expect(navigationLocks({ from: route('/children/7'), to: route('/terminal'), unlocked: true, editingPlan: false })).toBe(false)
    expect(navigationLocks({ from: route('/children'), to: route('/terminal'), unlocked: true, editingPlan: false })).toBe(false)
    expect(navigationLocks({ from: route('/children/today'), to: route('/terminal'), unlocked: true, editingPlan: false })).toBe(false)
    // And from the start page into the child pages („Weiter als ‹Name›“).
    expect(navigationLocks({ from: route('/terminal'), to: route('/children'), unlocked: true, editingPlan: false })).toBe(false)
  })

  it('ends when the tablet leaves the child pages or the unlocked start page for another page', () => {
    for (const to of ['/notes', '/documents', '/plan/2026/12', '/print/2026/12', '/team-meetings', '/contacts']) {
      expect(navigationLocks({ from: route('/terminal'), to: route(to), unlocked: true, editingPlan: false }), to).toBe(true)
      expect(navigationLocks({ from: route('/children/7'), to: route(to), unlocked: true, editingPlan: false }), to).toBe(true)
    }
    // Nothing to end on a locked start page.
    expect(navigationLocks({ from: route('/terminal'), to: route('/notes'), unlocked: false, editingPlan: false })).toBe(false)
  })

  it('ends with the editing when the plan editor is left, also for the start page; another month of it stays', () => {
    const editor = route('/plan/2026/12', { editor: '1' })
    expect(navigationLocks({ from: editor, to: route('/terminal'), unlocked: true, editingPlan: true })).toBe(true)
    expect(navigationLocks({ from: editor, to: route('/plan/2026/12'), unlocked: true, editingPlan: true })).toBe(true)
    expect(navigationLocks({ from: editor, to: route('/plan/2027/1', { editor: '1' }), unlocked: true, editingPlan: true })).toBe(false)
    expect(navigationLocks({ from: route('/children/7'), to: editor, unlocked: true, editingPlan: true })).toBe(false)
  })

  it('shows the unlock bar with „Sperren (‹Name›)“ on the start page while unlocked, whose „Sperren“ locks there', () => {
    expect(unlockBarShown({ path: '/terminal', unlocked: true, planEditorOpen: false })).toBe(true)
    expect(unlockBarShown({ path: '/terminal', unlocked: false, planEditorOpen: false })).toBe(false)
    expect(unlockBarShown({ path: '/children/7', unlocked: true, planEditorOpen: false })).toBe(true)
    expect(unlockBarShown({ path: '/notes', unlocked: true, planEditorOpen: false })).toBe(false)
    expect(unlockBarShown({ path: '/plan/2026/12', unlocked: true, planEditorOpen: true })).toBe(true)
    expect(de.terminal.lockAs('Anna')).toBe('Sperren (Anna)')
    expect(appSource('layouts/default.vue')).toContain('unlockBarShown({ path: route.path, unlocked: unlock.value?.unlocked === true')
    const bar = appSource('components/terminal/TabletUnlockBar.vue')
    expect(bar).toContain('onStartPage && status ? de.terminal.lockAs(status.name)')
    // „Sperren“ locks (on every page the bar shows on); on the start page the tablet then stays where it is.
    expect(bar).toMatch(/async function lockByHand\(\) \{[\s\S]*?end\(true\)/)
    expect(bar).toMatch(/if \(sendLock\) \{[\s\S]*?await lock\(\)/)
    // The start page no longer locks by itself; it only ends an editing of the plan left on the server.
    const start = appSource('pages/terminal.vue')
    expect(start).toContain('if (unlock.value?.unlocked && unlock.value.planEdit?.active) void lock()')
    expect(start).not.toContain('if (next !== \'children\') lock()')
    expect(appSource('middleware/auth.global.ts'))
      .toContain('navigationLocks({ from, to, unlocked: unlock.value?.unlocked === true, editingPlan: editingPlan.value })')
  })
})
