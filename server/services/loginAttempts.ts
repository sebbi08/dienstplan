import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { users } from '../db/schema'

export const MAX_FAILED_LOGINS = 5
export const LOCK_MINUTES = 15
/**
 * A lock caused by a wrong code of the second step lasts longer each time in a row: 15 minutes, 1 hour, then 24 hours
 * for every further round. Whoever guesses codes already knows the password, so the rounds must not repeat forever
 * (with 5 tries per 15 minutes a 6-digit code would fall within months). A complete sign-in starts at 15 minutes again.
 */
export const CODE_LOCK_MINUTES = [15, 60, 24 * 60] as const

type UserRow = typeof users.$inferSelect

/** Whether the account's lock after too many failed tries still runs. */
export function isLocked(user: Pick<UserRow, 'lockedUntil'>, now: Date): boolean {
  return !!user.lockedUntil && user.lockedUntil > now.toISOString()
}

/** The code of a refusal while locked: how long the lock still runs decides the text (15 minutes, an hour, a day). */
export function lockCode(user: Pick<UserRow, 'lockedUntil'>, now: Date): 'login_locked' | 'login_locked_hour' | 'login_locked_day' {
  const left = user.lockedUntil ? Date.parse(user.lockedUntil) - now.getTime() : 0
  if (left > CODE_LOCK_MINUTES[1] * 60_000) return 'login_locked_day'
  if (left > LOCK_MINUTES * 60_000) return 'login_locked_hour'
  return 'login_locked'
}

/**
 * One failed try – a wrong password, or a wrong code of the second step (`code`): the MAX_FAILED_LOGINS-th in a row
 * locks the account ('lockedNow'), for LOCK_MINUTES – or, when a wrong code is among the round's tries
 * (code_failed_in_round), for the next step of CODE_LOCK_MINUTES. It does not matter which try locks: a round of four
 * wrong codes ended with a wrong password locks as long as five wrong codes. Password and code count together, so
 * knowing the password gives no more tries at the code (the right password alone does not start the count anew when a
 * code follows, see login). Wrong passwords alone never lock for longer: anyone who knows a user name could otherwise
 * keep the person out for a day.
 */
export function countFailure(db: Db, user: Pick<UserRow, 'id'>, now: Date, options: { code?: boolean } = {}): 'invalid' | 'lockedNow' {
  const current = db.select({
    failedLogins: users.failedLogins, codeLockLevel: users.codeLockLevel, codeFailedInRound: users.codeFailedInRound,
  }).from(users).where(eq(users.id, user.id)).get()
  const failed = (current?.failedLogins ?? 0) + 1
  const codeInRound = !!options.code || !!current?.codeFailedInRound
  if (failed >= MAX_FAILED_LOGINS) {
    const level = codeInRound ? (current?.codeLockLevel ?? 0) + 1 : current?.codeLockLevel ?? 0
    const minutes = codeInRound ? CODE_LOCK_MINUTES[Math.min(level, CODE_LOCK_MINUTES.length) - 1]! : LOCK_MINUTES
    const lockedUntil = new Date(now.getTime() + minutes * 60_000).toISOString()
    db.update(users).set({ failedLogins: 0, lockedUntil, codeLockLevel: level, codeFailedInRound: false })
      .where(eq(users.id, user.id)).run()
    return 'lockedNow'
  }
  db.update(users).set({ failedLogins: failed, codeFailedInRound: codeInRound }).where(eq(users.id, user.id)).run()
  return 'invalid'
}

/** A complete success (password, and the code where one is asked): the count starts anew, a lock ends. */
export function clearFailures(db: Db, userId: number): void {
  db.update(users).set({ failedLogins: 0, lockedUntil: null, codeLockLevel: 0, codeFailedInRound: false }).where(eq(users.id, userId)).run()
}
