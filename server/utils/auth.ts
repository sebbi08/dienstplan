import type { H3Event } from 'h3'
import { PAGE_FACILITY_HEADER, SETTINGS_FACILITY_HEADER } from '../../shared/domain/pageFacility'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import { PLAN_EDITOR_QUERY } from '../../shared/domain/tablet'
import type { SessionPayloadUser, SessionUser } from '../../shared/types/api'
import { getActiveUser, sessionPayload } from '../services/auth'
import { facilityExists } from '../services/facilities'
import { resolveChildViewer, tabletPlanEditor, tabletPlanReader } from '../services/tabletUnlock'
import { asChildPermission, type ChildActor, type ChildActorKey, type ChildViewer } from '../lib/childViewer'
import { assertPageFacility, requestFacility } from '../lib/pageFacility'
import { BACKGROUND_HEADER } from '../../shared/domain/loginSecurity'
import { USER_SESSION_DAYS, USER_SESSION_SECONDS, activityDue, sessionEnd } from '../lib/session'
import { clientAddress, countLoginFailure, loginAttemptAllowed } from '../lib/loginRateLimit'

export { USER_SESSION_DAYS }

/** A user who works in a facility (every manager and tablet that passed the guards). */
export type FacilityUser = SessionUser & { facilityId: number }

function httpError(statusCode: number, code: string) {
  return createError({ statusCode, statusMessage: code, data: { code } })
}

function hasFacility(user: SessionUser): user is FacilityUser {
  return user.facilityId !== null
}

/** A Träger's page loaded for another facility than the active one gets 409 `facility_changed` (see pageFacility.ts). */
function checkPageFacility(event: H3Event, user: SessionUser): void {
  assertPageFacility(user, getHeader(event, PAGE_FACILITY_HEADER))
}

/**
 * The user as this request works with them: checked against the stale-page rule with the active facility, and for the
 * Träger on the settings pages with the facility they edit there instead (see pageFacility.ts). The session stays as it
 * is; the request remembers the real active facility, so a second guard in the same route checks against it again.
 */
function withRequestFacility<T extends FacilityUser>(event: H3Event, user: T): T {
  const active: number = event.context.activeFacilityId ?? user.facilityId
  const facilityId = requestFacility({ ...user, facilityId: active }, {
    page: getHeader(event, PAGE_FACILITY_HEADER), settings: getHeader(event, SETTINGS_FACILITY_HEADER),
  }, id => facilityExists(useDb(), id))
  if (facilityId !== active) event.context.activeFacilityId = active
  return facilityId === user.facilityId ? user : { ...user, facilityId }
}

/**
 * The facility the user works in (for the Träger on the settings pages: the one they edit there); 403 `no_facility`
 * without one, 409 `facility_changed` from a stale Träger page.
 */
export function requireFacility(event: H3Event, user: SessionUser): number {
  if (!hasFacility(user)) throw httpError(403, 'no_facility')
  return withRequestFacility(event, user).facilityId
}

/**
 * Loads the current user fresh from the database with their permissions, so role, flag and permission changes and
 * deactivation apply immediately. On its own only for the fixed routes: the own data (`my/*`, bound to the employee
 * link), the password, the second sign-in step, the notifications, the leave module state and the print page.
 *
 * The session ends with 401 (cookie cleared) when it is older than 30 days (session_expired), when the account's session
 * version rose since the sign-in (session_revoked: password changed or reset, second step reset, deactivated, „Auf allen
 * anderen Geräten abmelden“), or when an account that sees child or personnel records has made no request for an hour
 * (session_idle). A request of the person writes the activity time into the session, at most once a minute; a request
 * the page makes by itself (header BACKGROUND_HEADER) does not. A forced password change comes first (403
 * password_change_required), then a second step that must be set up (403 two_factor_setup_required): only the pages
 * that do it pass (`allowPasswordChange`, `allowTwoFactorSetup`).
 */
export async function requireUser(
  event: H3Event, options: { allowPasswordChange?: boolean; allowTwoFactorSetup?: boolean; allowTerminal?: boolean } = {},
): Promise<SessionUser> {
  const session = await requireUserSession(event)
  const user = getActiveUser(useDb(), session.user.id)
  const now = new Date()
  const ended = user ? sessionEnd(user, session, now) : 'session_expired'
  if (!user || ended) {
    await clearUserSession(event)
    throw httpError(401, ended ?? 'session_expired')
  }
  const update: { lastActiveAt?: string; sessionVersion?: number } = {}
  // A session from before the activity was stored starts counting at its first request, a background one too: otherwise
  // a page left open that only reloads by itself would never become idle.
  const background = getHeader(event, BACKGROUND_HEADER) === '1' && !!session.lastActiveAt
  if (activityDue(user, session, now) && !background) update.lastActiveAt = now.toISOString()
  // The kept session (keptSession) came back with its older cookie within SESSION_KEEP_SECONDS: it gets the current
  // version again (sessionEnd let no other session with another version through).
  if ((session.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) update.sessionVersion = user.sessionVersion ?? 0
  if (update.lastActiveAt || update.sessionVersion !== undefined) {
    await setUserSession(event, update, user.role === 'terminal' ? {} : { maxAge: USER_SESSION_SECONDS })
  }
  if (user.mustChangePassword && !options.allowPasswordChange) throw httpError(403, 'password_change_required')
  if (user.twoFactor === 'required' && !options.allowTwoFactorSetup) throw httpError(403, 'two_factor_setup_required')
  // The shared tablet may only stamp and see the general plan.
  if (user.role === 'terminal' && !options.allowTerminal) throw httpError(403, 'forbidden')
  return user
}

/**
 * Loading a page in the browser (server/middleware/pageActivity.ts) is activity of the person as well: the API requests
 * made while the page renders on the server cannot write the session cookie of the page's answer, so the page request
 * itself does – at most once a minute, and only while the session is still valid. An ended one is never revived: its
 * cookie is cleared and the reason noted for the page (event.context.sessionEnded).
 */
export async function notePageActivity(event: H3Event): Promise<void> {
  const session = await getUserSession(event)
  if (!session.user) return
  const user = getActiveUser(useDb(), session.user.id)
  const now = new Date()
  const ended = user ? sessionEnd(user, session, now) : 'session_expired'
  if (!user || ended) {
    // The page goes to the login page, which says why (app/middleware/auth.global.ts reads it during the rendering).
    event.context.sessionEnded = ended ?? 'session_expired'
    await clearUserSession(event)
    return
  }
  if (!activityDue(user, session, now)) return
  await setUserSession(event, { lastActiveAt: now.toISOString() }, user.role === 'terminal' ? {} : { maxAge: USER_SESSION_SECONDS })
}

/**
 * The client's address for the sign-in's limit of failures per address (server/lib/loginRateLimit.ts): 429
 * login_rate_limited after LOGIN_RATE_MAX failures in a minute, before the password is checked. X-Forwarded-For counts
 * only behind NUXT_TRUSTED_PROXY_HOPS proxies (clientAddress). Returns the address (for loginFailed).
 */
export function loginAddress(event: H3Event): string {
  const hops = Number(useRuntimeConfig(event).trustedProxyHops) || 0
  const address = clientAddress(event.node?.req?.socket?.remoteAddress, event.node?.req?.headers['x-forwarded-for'], hops)
  if (!loginAttemptAllowed(address)) throw httpError(429, 'login_rate_limited')
  return address
}

/** A failed sign-in (password or code) counts against the address; a successful one never does. */
export function loginFailed(address: string): void {
  countLoginFailure(address)
}

/** The id of the request's session (h3 session id), for bumpSessionVersion's kept session; null without one. */
export async function ownSessionId(event: H3Event): Promise<string | null> {
  return (await getUserSession(event)).id || null
}

export interface PermissionOptions {
  /**
   * The facility's tablet gets in as well, without a permission of its own (the tablet role is fixed, not in the
   * catalog): the general plan, the team meetings, the print templates.
   */
  allowTerminal?: boolean
  /**
   * The plan editor's routes („Dienstplan bearbeiten“ at the tablet): the facility's tablet gets in while the person who
   * unlocked it edits the plan there and their own account holds `key` in the tablet's facility (re-checked on every
   * request, see tabletPlanEditor: 403 tablet_locked without a valid unlock, 403 forbidden otherwise). The route then
   * works as that account, in the tablet's facility; the tablet's own rights stay as they are.
   */
  tabletPlanEdit?: boolean
  /**
   * The facility the route works in. `request` (default): the active one, for the Träger on the settings pages the one
   * they edit there (403 no_facility without one, 409 facility_changed from a stale page, 404 facility_not_found).
   * `active`: always the active one (the header's facility switcher, the print templates). `none`: no facility at all
   * (routes that name their facility or work across every facility; 403 no_facility never comes).
   */
  facility?: 'request' | 'active' | 'none'
}

/**
 * The signed-in user with the permission `key` (403 forbidden otherwise; the tablet gets in only with `allowTerminal`,
 * and then without a permission), working in the facility `options.facility` names.
 */
export async function requirePermission(
  event: H3Event, key: PermissionKey, options: PermissionOptions & { facility: 'none' },
): Promise<SessionUser>
export async function requirePermission(
  event: H3Event, key: PermissionKey, options?: PermissionOptions & { facility?: 'request' | 'active' },
): Promise<FacilityUser>
export async function requirePermission(
  event: H3Event, key: PermissionKey, options: PermissionOptions = {},
): Promise<SessionUser> {
  const user = await requireUser(event, { allowTerminal: options.allowTerminal || options.tabletPlanEdit })
  if (user.role === 'terminal' && options.tabletPlanEdit && !options.allowTerminal) {
    const editor = await planEditorAt(event, user)
    if (!can(editor.permissions, key)) throw httpError(403, 'forbidden')
    return editor
  }
  if (user.role !== 'terminal' && !can(user.permissions, key)) throw httpError(403, 'forbidden')
  const facility = options.facility ?? 'request'
  if (facility === 'none') return user
  if (!hasFacility(user)) throw httpError(403, 'no_facility')
  if (facility === 'active') {
    checkPageFacility(event, user)
    return user
  }
  return withRequestFacility(event, user)
}

/** The account editing the plan at this tablet, in the tablet's facility (see tabletPlanEditor; 403 otherwise). */
async function planEditorAt(event: H3Event, tablet: SessionUser): Promise<FacilityUser> {
  if (!hasFacility(tablet)) throw httpError(403, 'no_facility')
  const editor = tabletPlanEditor(useDb(), { id: tablet.id, facilityId: tablet.facilityId }, await childUnlockToken(event))
  return { ...editor, facilityId: tablet.facilityId }
}

/**
 * Who reads the month plan: the user as given, except the facility's tablet when the plan editor's view asks for it
 * (the query `?editor=1`, sent only while a person edits the plan there) and the tablet's unlock is valid and editing –
 * then that person's account (the draft and what their rights show; the request counts as use). Everything else at the
 * tablet – the „Dienstplan“ tile, the printout, an editing unlock that ran out or ended – reads the released plan as
 * the tablet and leaves the unlock as it is: the cookie alone never opens the editor's data.
 */
export async function planReader(event: H3Event, user: FacilityUser): Promise<FacilityUser> {
  if (user.role !== 'terminal' || getQuery(event)[PLAN_EDITOR_QUERY] !== '1') return user
  const editor = tabletPlanReader(useDb(), { id: user.id, facilityId: user.facilityId }, await childUnlockToken(event))
  return editor ? { ...editor, facilityId: user.facilityId } : user
}

/** The shared tablet, which stamps for the employees of its own facility. */
export async function requireTerminal(event: H3Event): Promise<FacilityUser> {
  const user = await requireUser(event, { allowTerminal: true })
  if (user.role !== 'terminal') throw httpError(403, 'forbidden')
  if (!hasFacility(user)) throw httpError(403, 'no_facility')
  return user
}

/** The tablet's unlock token, kept in the server-only part of the session (never sent to the browser). */
export async function childUnlockToken(event: H3Event): Promise<string | undefined> {
  return (await getUserSession(event)).secure?.childUnlock
}

/** Remembers the tablet's unlock token in the server-only part of the session. */
export async function storeChildUnlockToken(event: H3Event, token: string): Promise<void> {
  await setUserSession(event, { secure: { childUnlock: token } })
}

/** The tablet's sign-only unlock token (Zu unterschreiben), server-only like the child records' one. */
export async function signUnlockToken(event: H3Event): Promise<string | undefined> {
  return (await getUserSession(event)).secure?.signUnlock
}

/** Remembers the tablet's sign-only unlock token in the server-only part of the session. */
export async function storeSignUnlockToken(event: H3Event, token: string): Promise<void> {
  const secure = (await getUserSession(event)).secure
  await setUserSession(event, { secure: { ...secure, signUnlock: token } })
}

/** The tablet's „Hygieneplan“ session (who entered the PIN, since when), server-only; false or missing: none. */
export async function hygieneSession(event: H3Event): Promise<{ employeeId: number; since: string } | false | undefined> {
  return (await getUserSession(event)).secure?.hygiene
}

/** Remembers who opened the tablet's „Hygieneplan“ (false: closed), in the session's server-only part. */
export async function storeHygieneSession(event: H3Event, value: { employeeId: number; since: string } | false): Promise<void> {
  const secure = (await getUserSession(event)).secure
  await setUserSession(event, { secure: { ...secure, hygiene: value } })
}

/**
 * Whoever looks at child records (see `resolveChildViewer`) with the permission `key`: an account with
 * children.ownAccount (Träger and Leitung), or the person who unlocked the facility's tablet, with that person's
 * permissions. Any other account gets 403 children_tablet_only, a locked tablet 403 tablet_locked, a viewer without the
 * key 403 forbidden; children.edit and children.manage also need an account (403 forbidden for a person without one).
 * `office`: a page for the own account only (the record's printout, the „Bezugserzieher“ overview): the tablet gets 403
 * forbidden, locked or unlocked, before any unlock is looked at (scripts/route-access-snapshot.mjs models it).
 */
export interface ChildPermissionOptions {
  office?: boolean
}
export async function requireChildPermission(event: H3Event, key: ChildActorKey, options?: ChildPermissionOptions): Promise<ChildActor>
export async function requireChildPermission(event: H3Event, key: PermissionKey, options?: ChildPermissionOptions): Promise<ChildViewer>
export async function requireChildPermission(
  event: H3Event, key: PermissionKey, options: ChildPermissionOptions = {},
): Promise<ChildViewer> {
  const user = await requireUser(event, { allowTerminal: !options.office })
  const token = await childUnlockToken(event)
  // The tablet has one facility; only an office account's page can be stale, and only the Träger's settings pages (care
  // and document types) name another facility.
  const reader = can(user.permissions, 'children.ownAccount') && hasFacility(user) ? withRequestFacility(event, user) : user
  return asChildPermission(resolveChildViewer(useDb(), reader, token), key)
}

/**
 * Every field of the session, empty. replaceUserSession does not start from an empty session in h3 1.15: after
 * clearing, its update reads the cookie the browser sent once more and merges into it, and the h3 session id stays the
 * one of that cookie. So a new session names every field (an empty one disappears from the sealed cookie). The id that
 * stays is harmless: it is the same browser's, and the kept session (server/lib/session.ts keptSession) accepts it only
 * with exactly the version before the current one and only for SESSION_KEEP_SECONDS after the browser raised it itself
 * – a sign-in in between carries the current version anyway.
 */
export const SIGNED_OUT_SESSION = {
  user: undefined, loggedInAt: undefined, lastActiveAt: undefined, sessionVersion: undefined, secure: undefined,
} as const

/**
 * Starts the session of a signed-in account (password, and the code where the second step is set up): the user as the
 * cookie stores it, the sign-in time (30-day limit), the activity time (idle logout) and the account's session version
 * („Auf allen anderen Geräten abmelden“); nothing of an earlier session stays (no waiting sign-in, no tablet unlock, see
 * SIGNED_OUT_SESSION). The tablet keeps the long default cookie lifetime; everyone else expires after USER_SESSION_DAYS.
 */
export async function startUserSession(event: H3Event, user: SessionUser): Promise<SessionPayloadUser> {
  const config = user.role === 'terminal' ? {} : { maxAge: USER_SESSION_SECONDS }
  const payload = sessionPayload(user)
  const now = new Date().toISOString()
  await replaceUserSession(event, {
    ...SIGNED_OUT_SESSION, user: payload, loggedInAt: now, lastActiveAt: now, sessionVersion: user.sessionVersion ?? 0,
  }, config)
  return payload
}

/**
 * Gives the current session the account's new session version (after the own password change and „Auf allen anderen
 * Geräten abmelden“): the other sessions end, this one goes on. setUserSession merges, so the sign-in time stays; the
 * tablet never gets here (requireUser refuses it), so the cookie keeps the normal 30-day lifetime.
 */
export async function keepOwnSession(event: H3Event, sessionVersion: number, user?: SessionPayloadUser): Promise<void> {
  await setUserSession(event, { ...(user ? { user } : {}), sessionVersion, lastActiveAt: new Date().toISOString() }, { maxAge: USER_SESSION_SECONDS })
}
