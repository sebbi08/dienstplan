import { isChildPagePath, isPlanEditorView, isPlanPagePath } from '~/utils/routeAccess'
import { TABLET_START_PATH } from '~/utils/tabletBack'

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
