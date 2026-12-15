import { can, type PermissionKey } from '../../shared/domain/permissions'
import { ServiceError } from './errors'

/**
 * Sperrvermerk (Art. 18 DSGVO, shared/domain/restriction.ts): only the Träger changes a restricted record and sets or
 * lifts the mark. „Löschen nach Fristen“ (retention.delete) is fixed at the Träger, so it names the Träger here.
 */
export function mayChangeRestricted(permissions: ReadonlySet<PermissionKey>): boolean {
  return can(permissions, 'retention.delete')
}

/** 409 `code` when the record carries a Sperrvermerk and the actor is not the Träger. */
export function assertNotRestricted(
  row: { restrictedOn: string | null }, permissions: ReadonlySet<PermissionKey>, code: 'child_restricted' | 'employee_restricted',
): void {
  if (row.restrictedOn !== null && !mayChangeRestricted(permissions)) throw new ServiceError(409, code)
}

const RECORD_PATH = /^\/api\/(children|employees)\/(\d+)(\/[^?#]*)?(?:[?#].*)?$/

/**
 * Not refused on a restricted record, as legal duties go on: a child's accident report („Unfallbericht“, DGUV;
 * createChildAccident, editing is under /api/child-accidents) and an employee's PIN (set, remove, „PIN freischalten“) –
 * the time tracking goes on by law (§ 16 Abs. 2 ArbZG), so she must be able to stamp at the tablet.
 */
const UNRESTRICTED_PATHS = { children: new Set(['/accidents']), employees: new Set(['/pin', '/pin/unlock']) }

/**
 * The record a changing request (anything but GET/HEAD) under /api/children/:id or /api/employees/:id works on, for
 * server/middleware/restrictions.ts; null for reads, other paths, the Sperrvermerk's own route (…/restriction) and
 * UNRESTRICTED_PATHS.
 */
export function restrictedTarget(method: string, path: string): { kind: 'child' | 'employee'; id: number } | null {
  if (method === 'GET' || method === 'HEAD') return null
  const match = RECORD_PATH.exec(path)
  if (!match) return null
  if (match[3] === '/restriction' || UNRESTRICTED_PATHS[match[1] as 'children' | 'employees'].has(match[3] ?? '')) return null
  return { kind: match[1] === 'children' ? 'child' : 'employee', id: Number(match[2]) }
}
