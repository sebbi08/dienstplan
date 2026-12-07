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
 * Whether the viewer may open the page at `path` (without query), or null when the page is none of the handbook's.
 */
export function handbookPageAccess(path: string, viewer: HandbookViewer): boolean | null {
  const print = PRINT.exec(path)
  const guide = path === STAFF_GUIDE_PATH || (print !== null && print[1] === STAFF_GUIDE_ID)
  if (!guide && path !== HANDBOOK_PATH && print === null) return null
  if (viewer.role === 'terminal') return false
  return guide ? isManager(viewer) || viewer.employeeId !== null : isManager(viewer)
}
