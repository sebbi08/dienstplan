import type { TabletUnlockStatusDto } from '#shared/types/api'
import { isChildPagePath, isPlanEditorView, isPlanPagePath } from '~/utils/routeAccess'
import { TABLET_START_PATH } from '~/utils/tabletBack'

/**
 * The cookie that remembers a lock the server has not confirmed yet („1“), so it survives a reload or a restart of the
 * home-screen app and the server-side rendering sees it too. Holds no personal data.
 */
export const LOCK_QUEUED_COOKIE = 'tablet-lock-queued'
/** A day: an unconfirmed lock older than that has long run out on the server (at most 30 minutes plus windows). */
const LOCK_QUEUED_MAX_AGE = 24 * 60 * 60

/** The `document.cookie` assignment that sets (or deletes) the marker of a queued lock. */
export function lockQueuedCookie(queued: boolean): string {
  return `${LOCK_QUEUED_COOKIE}=${queued ? '1' : ''}; Path=/; Max-Age=${queued ? LOCK_QUEUED_MAX_AGE : 0}; SameSite=Strict`
}

/** Whether a cookie header (or `document.cookie`) holds the marker of a queued lock. */
export function lockQueuedIn(cookies: string | undefined | null): boolean {
  return (cookies ?? '').split(';').some(part => part.trim() === `${LOCK_QUEUED_COOKIE}=1`)
}

/**
 * The unlock state the tablet takes from the server's answer: while a lock is queued (sent, not confirmed yet) the
 * tablet counts as locked whatever the server still says - the lock wins and is sent again until it is confirmed.
 */
export function adoptUnlockStatus(answer: TabletUnlockStatusDto, lockQueued: boolean): TabletUnlockStatusDto {
  return lockQueued ? { unlocked: false } : answer
}

/**
 * What the start page does with the unlock when it opens (`answer` is the server's status, null without an answer):
 * - `resendLock`: a lock is queued (e.g. „Sperren“ without network, then a reload) - it is sent first and wins;
 * - `lockWhenOnline`: no answer (offline reload) - the tablet shows itself locked and sends a lock once the server is
 *   reachable, quietly, as nobody tapped „Sperren“ (the safe side);
 * - `endEditing`: the server still reports „Dienstplan bearbeiten“ - editing ends when the plan pages are left;
 * - `keep`: the unlock (or none) as the server says, with „Sperren (‹Name›)“ while someone is unlocked.
 */
export function startPageUnlockAction(options: { lockQueued: boolean; answer: TabletUnlockStatusDto | null }):
  'resendLock' | 'lockWhenOnline' | 'endEditing' | 'keep' {
  const { lockQueued, answer } = options
  if (lockQueued) return 'resendLock'
  if (!answer) return 'lockWhenOnline'
  if (answer.unlocked && answer.planEdit?.active) return 'endEditing'
  return 'keep'
}

/**
 * Whether a tap, key or scroll counts as use of the unlocked person and keeps the unlock alive: on the unlocked pages
 * (child pages, plan editor), never on the start page - everybody stamps and signs there, and their use must not keep
 * someone else's unlock alive. The lock time runs from the last use on the unlocked pages.
 */
export const countsAsUnlockUse = (path: string): boolean => path !== TABLET_START_PATH

/**
 * The windows without the automatic lock that apply on this page: none on the start page (the normal lock time runs
 * there, as while the plan is edited), the facility's elsewhere.
 */
export function noLockPeriodsOn<T>(path: string, periods: T[]): T[] {
  return path === TABLET_START_PATH ? [] : periods
}

/**
 * Whether a lock request of the tablet that failed must be sent again: when the server did not answer it (no network,
 * timeout, gateway down), failed on its side (5xx) or asked to wait (429). A refusal (401/403/4xx) is an answer: the
 * tablet session is gone or no tablet's, so there is no unlock left to end.
 */
export function lockNeedsRetry(error: unknown): boolean {
  const status = (error as { status?: unknown; statusCode?: unknown } | null)?.status
    ?? (error as { statusCode?: unknown } | null)?.statusCode
  if (typeof status !== 'number' || status === 0) return true
  return status >= 500 || status === 429
}

type TabletRoute = { path: string; query: Record<string, unknown> }

/**
 * The pages the tablet keeps unlocked: the child pages, the start page and, while the plan is edited, the plan editor.
 * A navigation ends the unlock on the way (useChildRights `lockOnLeave`) when it leaves them for another page: from the
 * child pages or the unlocked start page to e.g. the plan, „Dokumente“ or the notes. Coming back to the start page (also
 * with „Start“ or „← Zurück“) keeps it: the start page shows „Sperren (‹Name›)“ and the lock time runs on there. Leaving
 * the plan editor for anything but another month of it always ends the unlock, also for the start page (the editing ends
 * when the plan pages are left). Into the child pages nothing locks (the middleware asks the server there).
 */
export function navigationLocks(options: { from: TabletRoute; to: TabletRoute; unlocked: boolean; editingPlan: boolean }): boolean {
  const { from, to, unlocked, editingPlan } = options
  if (isChildPagePath(to.path) || (editingPlan && isPlanEditorView(to.path, to.query))) return false
  if (editingPlan && isPlanEditorView(from.path, from.query)) return true
  if (to.path === TABLET_START_PATH) return false
  return isChildPagePath(from.path) || (from.path === TABLET_START_PATH && unlocked)
}

/**
 * Whether the tablet shows the unlock bar (who unlocked it, „Sperren“, the lock time) instead of its header: on the child
 * pages, in the plan editor while it is open, and on the start page while a person has unlocked it.
 */
export function unlockBarShown(options: { path: string; unlocked: boolean; planEditorOpen: boolean }): boolean {
  const { path, unlocked, planEditorOpen } = options
  return isChildPagePath(path) || (planEditorOpen && isPlanPagePath(path)) || (unlocked && path === TABLET_START_PATH)
}
