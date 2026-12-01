import { isPlanEditorView } from '~/utils/routeAccess'

/** The tablet's start page, its one hub (the tiles); „Start“ always goes there. */
export const TABLET_START_PATH = '/terminal'

/**
 * The page before this one inside the app, as the router keeps it in the browser's history entry (`history.state.back`,
 * a path of this app or null). Null when there is none: the first page after opening the home-screen app, a link
 * opened from outside or a new tab. Unlike `history.length` (which counts pages of other sites, too) and the referrer
 * (empty in a home-screen app), this only ever names a page of the app itself.
 */
export function previousAppPath(historyState: unknown): string | null {
  const back = (historyState as { back?: unknown } | null)?.back
  // A path of this app: one leading slash (never „//host“, which would be another site).
  if (typeof back !== 'string' || !back.startsWith('/') || back.startsWith('//')) return null
  return back
}

/**
 * What „Zurück“ at the tablet does: `back` (the previous page of the app, like the browser's back button) or `start`
 * (the start page). The start page when there is no previous page of the app, when that is the login (the tablet is
 * signed in) and while the plan is edited, when the previous page is no page of the editor: leaving the plan editor
 * ends the editing and locks the tablet as before (the start page locks; another month of the editor keeps it).
 */
export function tabletBackAction(options: {
  historyState: unknown
  current: { path: string; query: Record<string, unknown> }
  editingPlan: boolean
}): 'back' | 'start' {
  const previous = previousAppPath(options.historyState)
  if (!previous) return 'start'
  const target = new URL(previous, 'http://app.invalid')
  if (target.pathname === '/login') return 'start'
  if (options.editingPlan && isPlanEditorView(options.current.path, options.current.query)) {
    const query = Object.fromEntries(target.searchParams.entries())
    if (!isPlanEditorView(target.pathname, query)) return 'start'
  }
  return 'back'
}
