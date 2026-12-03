import { eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents } from '../../server/db/schema'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Für alle sichtbar“ through the real routes POST / PUT /api/calendar-events (the pattern of eventRequirementRoutes.test.ts):
 * the body goes through calendarEventSchema, so dropping the field there would fail here, not only in the service.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  vi.stubGlobal('requirePermission', (await import('../../server/utils/auth')).requirePermission)
  routes.post = (await import('../../server/api/calendar-events/index.post')).default as Handler
  routes.put = (await import('../../server/api/calendar-events/[id].put')).default as Handler
})

function call(name: string, user: SessionUser, body: unknown, params: Record<string, string> = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, params, body,
  }
  return routes[name]!(event as unknown as H3Event) as Promise<{ id: number }>
}

let leitung: SessionUser
let anna: number
beforeEach(() => {
  db = createTestDb()
  anna = addEmployee(db, 'Anna')
  leitung = addUser(db, 'leitung', 'admin')
})

const body = (changes: Record<string, unknown> = {}) => ({
  date: '2026-10-14', endDate: null, start: null, end: null, title: 'Gespräch', visibility: 'employees', groupIds: [], employeeIds: [anna],
  ...changes,
})
const stored = (id: number) => db.select({ v: calendarEvents.visibleToAll }).from(calendarEvents).where(eq(calendarEvents.id, id)).get()!.v

describe('POST / PUT /api/calendar-events with „Für alle sichtbar“', () => {
  it('saves it, keeps it when a change leaves it out, and takes it off on request', async () => {
    const { id } = await call('post', leitung, body({ visibleToAll: true }))
    expect(stored(id)).toBe(true)
    await call('put', leitung, body({ title: 'Gespräch neu' }), { id: String(id) })
    expect(stored(id)).toBe(true)
    await call('put', leitung, body({ visibleToAll: false }), { id: String(id) })
    expect(stored(id)).toBe(false)
  })

  it('refuses a value that is no yes/no', async () => {
    await expect(call('post', leitung, body({ visibleToAll: 'ja' }))).rejects.toThrow()
  })
})
