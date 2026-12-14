import { and, asc, count, eq, inArray, isNull, ne, or } from 'drizzle-orm'
import { can } from '../../shared/domain/permissions'
import { mayManagePins } from '../../shared/domain/pin'
import { MANAGER_ROLES, STAFF_ROLES, isManager, isStaffRole, manageableRoles as sharedManageableRoles } from '../../shared/domain/roles'
import { todayIso } from '../../shared/domain/dates'
import type { Role, SessionUser, UserDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, userBundleOverrides, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { hashPassword } from '../lib/password'
import { keepFields } from '../lib/session'
import { normalizeUsername } from '../lib/username'
import { assertPasswordStrength } from './auth'
import { clearTwoFactor, twoFactorDeadline, twoFactorStatusOf } from './twoFactor'

export interface UserInput {
  username: string
  password: string
  role: Role
  employeeId: number | null
}

export interface UserUpdate {
  role: Role
  employeeId: number | null
  active: boolean
  /**
   * The old switch „darf Kinderakten pflegen“: no longer taken here (400 use_rights_api); it is the exception
   * „eintragen und Akten ändern“ of the rights API.
   */
  canEditChildren?: unknown
}

/**
 * The users a viewer manages: Leitung and tablet of the viewer's facility, Gruppenleitung and Mitarbeiter of its
 * employees, and all Träger.
 */
function visibleUsers(db: Db, viewer: SessionUser) {
  const facilityId = viewer.facilityId
  return db.select({ user: users, employeeName: employees.name })
    .from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(or(
      eq(users.role, 'provider'),
      facilityId === null ? undefined : and(inArray(users.role, ['admin', 'terminal']), eq(users.facilityId, facilityId)),
      facilityId === null ? undefined : and(inArray(users.role, [...STAFF_ROLES]), eq(employees.facilityId, facilityId)),
    ))
    .orderBy(asc(users.username))
    .all()
}

export function listUsers(db: Db, viewer: SessionUser): UserDto[] {
  const rows = visibleUsers(db, viewer)
  const deadline = twoFactorDeadline(db)
  const today = todayIso()
  return rows.map(({ user, employeeName }) => ({
    id: user.id, username: user.username, role: user.role, employeeId: user.employeeId,
    employeeName: employeeName ?? null, active: user.active, mustChangePassword: user.mustChangePassword,
    lockedUntil: user.lockedUntil, twoFactor: twoFactorStatusOf(user, deadline, today),
  }))
}

function findUser(db: Db, viewer: SessionUser, id: number): { dto: UserDto; facilityId: number | null } {
  const dto = listUsers(db, viewer).find(candidate => candidate.id === id)
  if (!dto) throw new ServiceError(404, 'user_not_found')
  return { dto, facilityId: db.select({ facilityId: users.facilityId }).from(users).where(eq(users.id, id)).get()!.facilityId }
}

/** The facility a new or changed Leitung or tablet account belongs to: the acting user's. */
function actorFacility(actor: SessionUser): number {
  if (actor.facilityId === null) throw new ServiceError(403, 'no_facility')
  return actor.facilityId
}

/**
 * An account may only be linked to an employee of the acting user's facility; a Gruppenleitung or Mitarbeiter account
 * needs one (400 employee_required), a tablet has none.
 */
function assertEmployeeLink(db: Db, actor: SessionUser, role: Role, employeeId: number | null, userId: number | null): void {
  if (role === 'terminal' && employeeId !== null) throw new ServiceError(400, 'terminal_no_employee')
  if (isStaffRole(role) && employeeId === null) throw new ServiceError(400, 'employee_required')
  if (employeeId === null) return
  if (!db.select().from(employees)
    .where(and(eq(employees.id, employeeId), actor.facilityId === null ? undefined : eq(employees.facilityId, actor.facilityId))).get()) {
    throw new ServiceError(400, 'employee_not_found')
  }
  const linked = db.select().from(users).where(eq(users.employeeId, employeeId)).get()
  if (linked && linked.id !== userId) throw new ServiceError(409, 'employee_taken')
}

function activeProviders(db: Db): number {
  return db.select({ value: count() }).from(users)
    .where(and(eq(users.role, 'provider'), eq(users.active, true))).get()!.value
}

/** Active Leitung accounts of the facility plus all active Träger: whoever can still manage it. */
function activeManagers(db: Db, facilityId: number | null): number {
  const leitung = facilityId === null ? 0 : db.select({ value: count() }).from(users)
    .where(and(eq(users.role, 'admin'), eq(users.facilityId, facilityId), eq(users.active, true))).get()!.value
  return leitung + activeProviders(db)
}

/** The roles whose accounts the actor manages (see the shared `manageableRoles`). */
function manageableRoles(actor: SessionUser): readonly Role[] {
  return sharedManageableRoles(actor.role, key => can(actor.permissions, key))
}

/**
 * Only whoever manages Träger accounts (the Träger) may create, change, appoint or reset Träger accounts (403
 * provider_only); a role outside `manageableRoles` is 403 role_not_manageable.
 */
function assertMayManage(actor: SessionUser, ...roles: Role[]): void {
  if (roles.includes('provider') && !can(actor.permissions, 'users.providerAccounts')) {
    throw new ServiceError(403, 'provider_only')
  }
  const allowed = manageableRoles(actor)
  if (roles.some(role => !allowed.includes(role))) throw new ServiceError(403, 'role_not_manageable')
}

/**
 * Setting, clearing or unlocking an employee's PIN (the key to the tablet, where the person works with the rights of
 * the account linked to the employee). First the facility: an employee of another facility is 404 employee_not_found
 * for everyone (nothing about it is confirmed). Then only the Leitung and the Träger (`mayManagePins`, 403
 * pin_managers_only), and of them only for an employee without account, the actor's own employee, or one whose account
 * the actor manages (`manageableRoles`: a Leitung Gruppenleitung, Mitarbeiter and Leitung accounts, not Träger
 * accounts). Otherwise 403 pin_not_manageable.
 */
export function assertPinManageable(db: Db, actor: SessionUser, facilityId: number, employeeId: number): void {
  if (!db.select({ id: employees.id }).from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()) {
    throw new ServiceError(404, 'employee_not_found')
  }
  if (!mayManagePins(actor.role, key => can(actor.permissions, key))) throw new ServiceError(403, 'pin_managers_only')
  const linked = db.select({ id: users.id, role: users.role }).from(users).where(eq(users.employeeId, employeeId)).get()
  if (!linked || linked.id === actor.id) return
  if (!manageableRoles(actor).includes(linked.role)) throw new ServiceError(403, 'pin_not_manageable')
}

export function createUser(db: Db, actor: SessionUser, input: UserInput): UserDto {
  assertMayManage(actor, input.role)
  const username = normalizeUsername(input.username)
  if (!username) throw new ServiceError(400, 'username_required')
  if (db.select().from(users).where(eq(users.username, username)).get()) {
    throw new ServiceError(409, 'username_taken')
  }
  assertPasswordStrength(input.password)
  assertEmployeeLink(db, actor, input.role, input.employeeId, null)
  // Leitung and tablet belong to the creating user's facility, Gruppenleitung and Mitarbeiter follow their employee, a
  // new Träger starts in the creator's facility.
  const facilityId = isStaffRole(input.role) ? null : input.role === 'provider' ? actor.facilityId : actorFacility(actor)
  // A new account has no transition period for the second step: a Träger or Leitung sets it up at the first sign-in.
  const row = db.insert(users).values({
    username, passwordHash: hashPassword(input.password), role: input.role,
    employeeId: input.employeeId, facilityId, mustChangePassword: input.role !== 'terminal', twoFactorGrace: false,
  }).returning().get()
  return findUser(db, actor, row.id).dto
}

export function updateUser(db: Db, actor: SessionUser, id: number, update: UserUpdate): UserDto {
  if (update.canEditChildren !== undefined) throw new ServiceError(400, 'use_rights_api')
  const { dto: user, facilityId: userFacilityId } = findUser(db, actor, id)
  // Nobody but the Träger changes the own account (role, link, active): no way to raise the own rights.
  if (id === actor.id && !can(actor.permissions, 'users.providerAccounts')) throw new ServiceError(403, 'own_account')
  assertMayManage(actor, user.role, update.role)
  assertEmployeeLink(db, actor, update.role, update.employeeId, id)
  const loses = (roles: Role[]) => roles.includes(user.role) && user.active && (!roles.includes(update.role) || !update.active)
  // Leitung and tablet belong to a facility, Gruppenleitung and Mitarbeiter follow their employee; whoever newly
  // becomes Leitung or tablet joins the acting user's facility.
  const facilityId = isStaffRole(update.role) ? null
    : update.role === 'provider' ? userFacilityId
      : user.role === update.role ? userFacilityId : actorFacility(actor)
  // The checks and the change in one transaction. The account's exceptions stay with it (they are the person's); under
  // another role they apply against that role's settings. One goes: becoming Gruppenleitung, a grant of „eintragen und
  // Akten ändern“ for the own group (the Leitung's exception for a Mitarbeiter) – the role has it, and the Leitung sees
  // no rights of a Gruppenleitung, so it would stick unseen once the Träger turns the role's switch off. A revoke, or a
  // grant for the whole facility (only the Träger sets that, and sees it), stays.
  db.transaction((tx) => {
    if (loses(['provider']) && activeProviders(tx) <= 1) throw new ServiceError(409, 'last_provider')
    if (loses([...MANAGER_ROLES]) && activeManagers(tx, user.role === 'admin' ? userFacilityId : actor.facilityId) <= 1) {
      throw new ServiceError(409, 'last_admin')
    }
    const current = tx.select({ version: users.sessionVersion }).from(users).where(eq(users.id, id)).get()!
    tx.update(users)
      .set({
        role: update.role, employeeId: update.employeeId, active: update.active, facilityId,
        // The tablet cannot reach the password page, so a terminal must never be forced to change it.
        ...(update.role === 'terminal' ? { mustChangePassword: false } : {}),
        // Who becomes Träger or Leitung sets the second step up at the next sign-in (no transition period).
        ...(isManager(update.role) && !isManager(user.role) ? { twoFactorGrace: false } : {}),
        // Deactivating ends every session of the account at once (the session version; the check of `active` on every
        // request does too, this also covers a later reactivation).
        ...(user.active && !update.active ? { sessionVersion: current.version + 1, ...keepFields(null) } : {}),
      })
      .where(eq(users.id, id)).run()
    if (update.role === 'group_lead' && user.role !== 'group_lead') {
      tx.delete(userBundleOverrides).where(and(
        eq(userBundleOverrides.userId, id), eq(userBundleOverrides.bundle, 'childrenEdit'),
        eq(userBundleOverrides.effect, 'grant'),
        or(isNull(userBundleOverrides.scope), ne(userBundleOverrides.scope, 'facility')),
      )).run()
    }
  })
  return findUser(db, actor, id).dto
}

/**
 * Sets a new password the account must change at its next sign-in (not the tablet); every session of it ends – of a
 * tablet account too: the tablet signs in again with the new password. The lock after wrong tries ends as well.
 */
export function resetPassword(db: Db, actor: SessionUser, id: number, password: string): void {
  const { dto: user } = findUser(db, actor, id)
  assertMayManage(actor, user.role)
  assertPasswordStrength(password)
  const current = db.select({ version: users.sessionVersion }).from(users).where(eq(users.id, id)).get()!
  db.update(users).set({
    passwordHash: hashPassword(password), mustChangePassword: user.role !== 'terminal', failedLogins: 0, lockedUntil: null,
    codeLockLevel: 0, codeFailedInRound: false, sessionVersion: current.version + 1, ...keepFields(null),
  }).where(eq(users.id, id)).run()
}

/**
 * „Zweiten Anmeldeschritt zurücksetzen“ (lost phone): only the Träger (users.providerAccounts, 403 provider_only) –
 * not the Leitung, although it manages Leitung accounts: whoever resets the step of an account whose password they
 * can reset as well could sign in as that account, so the second step would protect nothing against a Leitung. Only an
 * account the Träger sees (404 user_not_found otherwise) and only when the step is set up (409 two_factor_off). The
 * account sets it up again at its next sign-in, and every session of it ends. Never the own account (409 own_two_factor):
 * the own step goes only through another Träger account or the operator's emergency access.
 */
export function resetTwoFactor(db: Db, actor: SessionUser, id: number): void {
  if (!can(actor.permissions, 'users.providerAccounts')) throw new ServiceError(403, 'provider_only')
  if (id === actor.id) throw new ServiceError(409, 'own_two_factor')
  const { dto: user } = findUser(db, actor, id)
  if (user.twoFactor !== 'on') throw new ServiceError(409, 'two_factor_off')
  clearTwoFactor(db, id)
}
