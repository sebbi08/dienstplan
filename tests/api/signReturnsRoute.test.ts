import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { users } from '../../server/db/schema'
import type { SessionUser, SignRequestListDto } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * POST /api/sign-requests/returns-seen, GET /api/sign-requests and GET /api/sign-requests/overdue-count called as Nitro
 * would (the auto-imported helpers stubbed, the guards the real ones of server/utils/auth.ts): only senders
 * (signRequests.manage), never the tablet; the list carries the time it was read, marking sets the seen time of the own
 * account only, up to that time; the counts come in one answer.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
// requireUser writes the activity time into the session (at most once a minute).
vi.stubGlobal('setUserSession', async (event: FakeEvent, data: object) => Object.assign(event.session as object, data))
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))
// As h3's readValidatedBody: a body the schema refuses is a 400.
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => {
  try {
    return parse(event.body)
  }
  catch {
    throw Object.assign(new Error('Validation Error'), { statusCode: 400, data: { code: 'validation' } })
  }
})

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  body?: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let seen: Handler
let counts: Handler
let list: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  vi.stubGlobal('withHomeGroup', async <T>(_event: unknown, user: T) => ({ ...user, homeGroupId: null }))
  seen = (await import('../../server/api/sign-requests/returns-seen.post')).default as Handler
  counts = (await import('../../server/api/sign-requests/overdue-count.get')).default as Handler
  list = (await import('../../server/api/sign-requests/index.get')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, body?: unknown) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, body }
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
  const LISTED = '2026-06-01T10:00:00.000Z'
  const seenOf = (id: number) => db.select({ v: users.signReturnsSeenAt }).from(users).where(eq(users.id, id)).get()!.v

  beforeEach(() => {
    db = createTestDb()
  })

  it('marks the own account only, up to the time sent, for Leitung and Träger; refuses Mitarbeiter and the tablet', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const traeger = addUser(db, 'traeger', 'provider')
    const mitarbeiter = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const tablet = addUser(db, 'tablet', 'terminal')
    for (const user of [leitung, traeger, mitarbeiter, tablet]) db.update(users).set({ signReturnsSeenAt: OLD }).where(eq(users.id, user.id)).run()
    expect(await call(seen, leitung, { seenAt: LISTED })).toEqual({ ok: true })
    expect(seenOf(leitung.id)).toBe(LISTED)
    expect([seenOf(traeger.id), seenOf(mitarbeiter.id), seenOf(tablet.id)]).toEqual([OLD, OLD, OLD])
    expect(await refusal(() => call(seen, mitarbeiter, { seenAt: LISTED }))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call(seen, tablet, { seenAt: LISTED }))).toEqual([403, 'forbidden'])
    expect(seenOf(mitarbeiter.id)).toBe(OLD)
    // With an offset it is stored as UTC, like every other time.
    expect(await call(seen, traeger, { seenAt: '2026-06-01T12:00:00+02:00' })).toEqual({ ok: true })
    expect(seenOf(traeger.id)).toBe(LISTED)
  })

  it('refuses a missing or garbled time with 400 and changes nothing', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    db.update(users).set({ signReturnsSeenAt: OLD }).where(eq(users.id, leitung.id)).run()
    for (const body of [undefined, {}, { seenAt: 'gestern' }, { seenAt: '2026-06-01' }, { seenAt: 5 }]) {
      expect(await refusal(() => call(seen, leitung, body)), JSON.stringify(body)).toEqual([400, 'validation'])
    }
    expect(seenOf(leitung.id)).toBe(OLD)
  })

  it('sends the time the list was read with the list', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const before = new Date().toISOString()
    const answer = await call(list, leitung) as SignRequestListDto
    expect(answer.requests).toEqual([])
    expect(answer.listedAt >= before && answer.listedAt <= new Date().toISOString()).toBe(true)
    expect(await refusal(() => call(list, addUser(db, 'tablet', 'terminal')))).toEqual([403, 'forbidden'])
  })

  it('answers the overdue and the returned counts in one fetch', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    expect(await call(counts, leitung)).toEqual({ overdue: 0, signReturned: 0, signDeclined: 0 })
    expect(await refusal(() => call(counts, addUser(db, 'tablet', 'terminal')))).toEqual([403, 'forbidden'])
  })
})
