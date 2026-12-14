import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { users } from '../db/schema'

export const MAX_FAILED_LOGINS = 5
export const LOCK_MINUTES = 15

type UserRow = typeof users.$inferSelect

/** Whether the account's lock after too many failed tries still runs. */
export function isLocked(user: Pick<UserRow, 'lockedUntil'>, now: Date): boolean {
  return !!user.lockedUntil && user.lockedUntil > now.toISOString()
}

/**
 * One failed try – a wrong password, or a wrong code of the second step: the MAX_FAILED_LOGINS-th in a row locks the
 * account for LOCK_MINUTES ('lockedNow'). Password and code count together, so knowing the password gives no more tries
 * at the code (the right password alone does not start the count anew when a code follows, see login).
 */
export function countFailure(db: Db, user: Pick<UserRow, 'id'>, now: Date): 'invalid' | 'lockedNow' {
  const current = db.select({ failedLogins: users.failedLogins }).from(users).where(eq(users.id, user.id)).get()
  const failed = (current?.failedLogins ?? 0) + 1
  if (failed >= MAX_FAILED_LOGINS) {
    const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString()
    db.update(users).set({ failedLogins: 0, lockedUntil }).where(eq(users.id, user.id)).run()
    return 'lockedNow'
  }
  db.update(users).set({ failedLogins: failed }).where(eq(users.id, user.id)).run()
  return 'invalid'
}

/** A complete success (password, and the code where one is asked): the count starts anew, a lock ends. */
export function clearFailures(db: Db, userId: number): void {
  db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, userId)).run()
}
