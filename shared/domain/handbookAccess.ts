import type { Role } from '../types/api'

/**
 * Who opens the handbook and the staff guide (app/utils/handbook.ts). It hangs on the role, not on a right of the
 * catalog: the handbook (/handbook and its printouts /print/handbook/<chapter>, „alle“ for all of it) is for Träger and
 * Leitung; the staff guide (/my/guide, printed as /print/handbook/mitarbeitende) for every account with a linked
 * employee, and for Träger and Leitung („So sieht es für Mitarbeitende aus“). Never the tablet. The route middleware
 * (app/utils/routeAccess.ts accountRedirect) and the PDF route (server/api/pdf.get.ts) both ask here.
 */

export const HANDBOOK_PATH = '/handbook'
export const STAFF_GUIDE_PATH = '/my/guide'
/** The staff guide's name on the print page (/print/handbook/mitarbeitende). */
export const STAFF_GUIDE_ID = 'mitarbeitende'
const PRINT = /^\/print\/handbook\/([^/?#]+)$/

export interface HandbookViewer {
  role: Role | string
  employeeId: number | null
}

const isManager = (viewer: HandbookViewer) => viewer.role === 'admin' || viewer.role === 'provider'

/**
 * The address as the router matches it: without query and anchor, decoded, lower case, without repeated and trailing
 * slashes – the router opens „/Handbook“, „/handbook/“ or „/print/handbook/ALLE/“ as the same page, so the rule must
 * judge them alike.
 */
export function normalizeHandbookPath(path: string): string {
  let plain = path.split(/[?#]/)[0] ?? ''
  try {
    plain = decodeURIComponent(plain)
  }
  catch { /* a broken escape stays as it is */ }
  return plain.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'
}

/**
 * Whether the viewer may open the page at `path` (any spelling the router accepts), or null when the page is none of
 * the handbook's.
 */
export function handbookPageAccess(rawPath: string, viewer: HandbookViewer): boolean | null {
  const path = normalizeHandbookPath(rawPath)
  const print = PRINT.exec(path)
  const guide = path === STAFF_GUIDE_PATH || (print !== null && print[1] === STAFF_GUIDE_ID)
  if (!guide && path !== HANDBOOK_PATH && print === null) return null
  if (viewer.role === 'terminal') return false
  return guide ? isManager(viewer) || viewer.employeeId !== null : isManager(viewer)
}

/** The kinds of handbook page, as the pages name themselves in their page meta (`handbook`, for app/middleware/handbook.ts). */
export type HandbookPageKind = 'handbook' | 'guide' | 'print'

/**
 * The canonical address of a handbook page from the matched route (whatever spelling was typed): the page guard asks
 * handbookPageAccess with it. The print page by its chapter (lower case, like the page reads it).
 */
export function handbookPagePath(kind: HandbookPageKind, chapter?: unknown): string {
  if (kind === 'handbook') return HANDBOOK_PATH
  if (kind === 'guide') return STAFF_GUIDE_PATH
  return `/print/handbook/${String(Array.isArray(chapter) ? chapter[0] : chapter ?? '').toLowerCase() || 'alle'}`
}
