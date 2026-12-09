import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { users } from '../../server/db/schema'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * POST /api/sign-requests/returns-seen and GET /api/sign-requests/overdue-count called as Nitro would (the auto-imported
 * helpers stubbed, the guards the real ones of server/utils/auth.ts): only senders (signRequests.manage), never the
 * tablet; marking sets the seen time of the own account only; the counts come in one answer.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
}
type Handler = (event: H3Event) => Promise<unknown>

let seen: Handler
let counts: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  vi.stubGlobal('withHomeGroup', async <T>(_event: unknown, user: T) => ({ ...user, homeGroupId: null }))
  seen = (await import('../../server/api/sign-requests/returns-seen.post')).default as Handler
  counts = (await import('../../server/api/sign-requests/overdue-count.get')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() } }
  return handler(event as unknown as H3Event)
}

async function refusal(run: () => Promise<unknown>): Promise<[number, string] | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return [refused.statusCode ?? 0, refused.code ?? refused.data?.code ?? 'unknown']
  }
}

describe('the senders\' routes for returned requests to sign', () => {
  const OLD = '2026-01-01T00:00:00.000Z'
  const seenOf = (id: number) => db.select({ v: users.signReturnsSeenAt }).from(users).where(eq(users.id, id)).get()!.v

  beforeEach(() => {
    db = createTestDb()
  })

  it('marks the own account only, for Leitung and Träger; refuses Mitarbeiter and the tablet', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const traeger = addUser(db, 'traeger', 'provider')
    const mitarbeiter = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const tablet = addUser(db, 'tablet', 'terminal')
    for (const user of [leitung, traeger, mitarbeiter, tablet]) db.update(users).set({ signReturnsSeenAt: OLD }).where(eq(users.id, user.id)).run()
    expect(await call(seen, leitung)).toEqual({ ok: true })
    expect(seenOf(leitung.id)! > OLD).toBe(true)
    expect([seenOf(traeger.id), seenOf(mitarbeiter.id), seenOf(tablet.id)]).toEqual([OLD, OLD, OLD])
    expect(await refusal(() => call(seen, mitarbeiter))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call(seen, tablet))).toEqual([403, 'forbidden'])
    expect(seenOf(mitarbeiter.id)).toBe(OLD)
    expect(await call(seen, traeger)).toEqual({ ok: true })
    expect(seenOf(traeger.id)! > OLD).toBe(true)
  })

  it('answers the overdue and the returned counts in one fetch', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    expect(await call(counts, leitung)).toEqual({ count: 0, signReturned: 0, signDeclined: 0 })
    expect(await refusal(() => call(counts, addUser(db, 'tablet', 'terminal')))).toEqual([403, 'forbidden'])
  })
})
