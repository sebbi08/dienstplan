import { and, eq, inArray, or } from 'drizzle-orm'
import type { PermissionKey } from '../../shared/domain/permissions'
import { STAFF_ROLES, isManager, isStaffRole } from '../../shared/domain/roles'
import { VISIBILITY_KEYS, type VisibilityDto } from '../../shared/domain/visibility'
import type { Role } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, users } from '../db/schema'
import { accountsRights, rolePermissions } from './permissions'

/**
 * For the badges „Nur Leitung und Träger“: which rights nobody but the leaders has in the facility. A right counts as
 * someone else's when the settings of the role Gruppenleitung or Mitarbeiter hold it (also at the tablet, where a person
 * without an account has the Mitarbeiter's) or an active account of the facility has it by an exception. The answer
 * names no one, and tells nothing to a viewer who is neither Leitung nor Träger (empty: „Nur mit Berechtigung“).
 */
export function getVisibility(db: Db, viewer: { role: Role }, facilityId: number): VisibilityDto {
  if (!isManager(viewer.role)) return {}
  // A Leitung belongs to its own facility, Gruppenleitung and Mitarbeiter to their employee's.
  const accounts = db.select({ id: users.id, role: users.role }).from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(and(eq(users.active, true), or(
      and(eq(users.role, 'admin'), eq(users.facilityId, facilityId)),
      and(inArray(users.role, [...STAFF_ROLES]), eq(employees.facilityId, facilityId)),
    ))).all()
  const rights = accountsRights(db, accounts.map(account => ({ ...account, facilityId })))
  const held = (staff: boolean) => new Set<PermissionKey>([
    ...(staff ? STAFF_ROLES : ['admin'] as const).flatMap(role => [...rolePermissions(db, role)]),
    ...accounts.filter(account => isStaffRole(account.role) === staff).flatMap(account => [...rights.get(account.id)!.permissions]),
  ])
  const byStaff = held(true)
  const byLeitung = held(false)
  const answer: VisibilityDto = {}
  for (const key of VISIBILITY_KEYS) {
    if (!byStaff.has(key)) answer[key] = byLeitung.has(key) ? 'leaders' : 'provider'
  }
  return answer
}
