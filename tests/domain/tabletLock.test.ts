import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  adoptUnlockStatus, countsAsUnlockUse, LOCK_QUEUED_COOKIE, lockNeedsRetry, lockQueuedCookie, lockQueuedIn, navigationLocks,
  noLockPeriodsOn, startPageUnlockAction, unlockBarShown,
} from '../../app/utils/tabletLock'
import { isPlanEditorView } from '../../app/utils/routeAccess'
import {
  berlinInstant, PLAN_EDIT_MAX_LOCK_MINUTES, PLAN_EDIT_MAX_MINUTES, planEditEndsAt, unlockDeadline, unlockLockMinutes,
} from '../../shared/domain/tablet'
import type { TabletUnlockStatusDto } from '../../shared/types/api'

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

  it('keeps the unlock between the record and a Bogen\'s printout, and from the printout back to the start page', () => {
    for (const print of ['/print/children/forms/3', '/print/children/forms/compare/3/4', '/print/children/form-pdfs/5']) {
      expect(navigationLocks({ from: route('/children/7'), to: route(print), unlocked: true, editingPlan: false }), print).toBe(false)
      expect(navigationLocks({ from: route(print), to: route('/children/7'), unlocked: true, editingPlan: false }), print).toBe(false)
      expect(navigationLocks({ from: route(print), to: route('/terminal'), unlocked: true, editingPlan: false }), print).toBe(false)
      // Elsewhere it locks, as from the record.
      expect(navigationLocks({ from: route(print), to: route('/notes'), unlocked: true, editingPlan: false }), print).toBe(true)
    }
    // The whole record's printout is no page of the tablet: going there locks (and the middleware sends it home).
    expect(navigationLocks({ from: route('/children/7'), to: route('/print/children/record/7'), unlocked: true, editingPlan: false })).toBe(true)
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
    // The start page no longer locks by itself when it is opened (see startPageUnlockAction below).
    expect(appSource('pages/terminal.vue')).not.toContain('if (next !== \'children\') lock()')
    expect(appSource('middleware/auth.global.ts'))
      .toContain('navigationLocks({ from, to, unlocked: unlock.value?.unlocked === true, editingPlan: editingPlan.value })')
  })
})

const anna: TabletUnlockStatusDto = {
  unlocked: true, employeeId: 7, name: 'Anna', lockMinutes: 2, countsOnly: false, noLockPeriods: [], planEdit: null,
  rights: { canEdit: true, isManager: true, canMoveFacility: false, showWaitlist: true, showFutureContracts: true },
}

describe('a lock the server has not confirmed yet', () => {
  it('wins over the server\'s answer: the tablet counts as locked while it is queued', () => {
    expect(adoptUnlockStatus(anna, true)).toEqual({ unlocked: false })
    expect(adoptUnlockStatus(anna, false)).toBe(anna)
    expect(adoptUnlockStatus({ unlocked: false }, false)).toEqual({ unlocked: false })
    // So the start page shows neither the bar with „Sperren (Anna)“ nor „Weiter als Anna“.
    const shown = adoptUnlockStatus(anna, true)
    expect(unlockBarShown({ path: '/terminal', unlocked: shown.unlocked, planEditorOpen: false })).toBe(false)
  })

  it('is sent first when the start page opens with it queued (also after a reload), before the unlock is shown', () => {
    expect(startPageUnlockAction({ lockQueued: true, answer: anna })).toBe('resendLock')
    expect(startPageUnlockAction({ lockQueued: true, answer: null })).toBe('resendLock')
    expect(startPageUnlockAction({ lockQueued: false, answer: anna })).toBe('keep')
    expect(startPageUnlockAction({ lockQueued: false, answer: { unlocked: false } })).toBe('keep')
  })

  it('opens the start page without an answer (offline reload) as locked and locks once the server is reachable', () => {
    expect(startPageUnlockAction({ lockQueued: false, answer: null })).toBe('lockWhenOnline')
  })

  it('ends an editing of the plan the server still reports when the start page opens', () => {
    const planEdit = { active: true, canRelease: false, seesPersonal: false, seesSickness: false, endsAt: null }
    expect(startPageUnlockAction({ lockQueued: false, answer: { ...anna, planEdit } as TabletUnlockStatusDto })).toBe('endEditing')
    const offered = { ...anna, planEdit: { ...planEdit, active: false } } as TabletUnlockStatusDto
    expect(startPageUnlockAction({ lockQueued: false, answer: offered })).toBe('keep')
  })

  it('is remembered in a cookie without personal data that survives a reload or a restart of the app', () => {
    const set = lockQueuedCookie(true)
    expect(set).toMatch(new RegExp(`^${LOCK_QUEUED_COOKIE}=1; Path=/; Max-Age=86400; SameSite=Strict$`))
    expect(lockQueuedCookie(false)).toMatch(new RegExp(`^${LOCK_QUEUED_COOKIE}=; Path=/; Max-Age=0;`))
    expect(lockQueuedIn(`other=x; ${LOCK_QUEUED_COOKIE}=1`)).toBe(true)
    expect(lockQueuedIn(`${LOCK_QUEUED_COOKIE}=`)).toBe(false)
    expect(lockQueuedIn(`${LOCK_QUEUED_COOKIE}=10`)).toBe(false)
    expect(lockQueuedIn(undefined)).toBe(false)
    expect(lockQueuedIn('')).toBe(false)
  })
})

describe('use on the start page', () => {
  const lockMs = 2 * 60_000
  // A window „Keine automatische Sperre“ 07:00–09:00 Berlin time.
  const day = '2026-12-01'
  const windows = [{ from: berlinInstant(day, 7 * 60), until: berlinInstant(day, 9 * 60) }]
  const lastChildPageUse = berlinInstant(day, 7 * 60 + 30)

  it('does not count: taps, keys and scrolls there never keep the unlock alive, on the unlocked pages they do', () => {
    expect(countsAsUnlockUse('/terminal')).toBe(false)
    expect(countsAsUnlockUse('/children')).toBe(true)
    expect(countsAsUnlockUse('/children/7')).toBe(true)
    expect(countsAsUnlockUse('/children/today')).toBe(true)
    expect(countsAsUnlockUse('/plan/2026/12')).toBe(true)
  })

  it('runs the normal lock time from the last use on the unlocked pages, even inside a window without the lock', () => {
    // On a child page the window holds the unlock until its end (and the lock time after it).
    expect(unlockDeadline(lastChildPageUse, lockMs, noLockPeriodsOn('/children/7', windows))).toBe(windows[0]!.until + lockMs)
    // On the start page the window does not apply.
    expect(unlockDeadline(lastChildPageUse, lockMs, noLockPeriodsOn('/terminal', windows))).toBe(lastChildPageUse + lockMs)
  })
})
