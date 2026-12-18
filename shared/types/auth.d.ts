import type { PermissionKey } from '../domain/permissions'
import type { SessionPayloadUser } from './api'

declare module '#auth-utils' {
  interface User extends SessionPayloadUser {}
  interface UserSession {
    /** ISO timestamp of the login; normal accounts expire USER_SESSION_DAYS after it. */
    loggedInAt?: string
    /**
     * ISO timestamp of the person's last request (not the background ones), written at most once a minute; an account
     * that sees child or personnel records is signed out IDLE_LOGOUT_MINUTES after it (server/lib/session.ts).
     */
    lastActiveAt?: string
    /** users.session_version at sign-in; a higher one in the database ends this session (missing counts as 0). */
    sessionVersion?: number
    /**
     * The account's effective permissions, for what the pages show (useCan): added fresh by server/plugins/sessionCheck.ts
     * to every answer of GET /api/_auth/session, never stored in the session cookie (no route puts it there). The
     * tablet has none (its pages follow the terminal role and, for child records, the unlocking person's rights).
     */
    permissions?: PermissionKey[]
  }
  /** Server-only part of the session: never sent to the browser (not in /api/_auth/session, not in the page payload). */
  interface SecureSessionData {
    /** The tablet's token for its child-record unlock (terminal_unlocks.id); the row is the truth, not this value. */
    childUnlock?: string
    /** The tablet's token for its sign-only unlock (sign_unlocks.id, Zu unterschreiben). */
    signUnlock?: string
    /**
     * The tablet's „Hygieneplan“ after name and PIN: the token of its hygiene_sessions row (server/services/hygiene.ts,
     * who and since when live there); false once closed (the session merges values, so closing writes false instead of
     * removing it). Nothing is unlocked by it.
     */
    hygiene?: string | false
    /**
     * The sign-in between the right password and the code of the second step (POST /api/auth/login-code): the account
     * and when the password was right. The session has no user meanwhile (server/api/auth/login.post.ts names it empty),
     * so nothing else opens.
     */
    pendingLogin?: { userId: number; at: string }
  }
}

export {}
