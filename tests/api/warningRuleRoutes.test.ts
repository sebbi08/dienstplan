import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { listWarningRules } from '../../server/services/warningRules'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The routes of „Immer ausblenden…“, called as Nitro would (the pattern of eventRequirementRoutes.test.ts): the
 * auto-imported helpers are stubbed, requirePermission is the real guard, the database a real test database.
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
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  vi.stubGlobal('requirePermission', (await import('../../server/utils/auth')).requirePermission)
  routes.list = (await import('../../server/api/plan/warning-rules/index.get')).default as Handler
  routes.create = (await import('../../server/api/plan/warning-rules/index.post')).default as Handler
  routes.remove = (await import('../../server/api/plan/warning-rules/[id].delete')).default as Handler
})

function call(name: string, user: SessionUser, request: { params?: Record<string, number>; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    query: {}, body: request.body,
  }
  return routes[name]!(event as unknown as H3Event)
}

/** The status and code of a refused call (null when it went through). */
async function refusal(run: () => Promise<unknown>): Promise<[number, string | undefined] | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const failed = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return [failed.statusCode ?? -1, failed.data?.code ?? failed.code]
  }
}

const EMPTY = { employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null, from: null, to: null, until: null }

describe('„Immer ausblenden…“ routes', () => {
  let leitung: SessionUser
  let staff: SessionUser
  let hortLeitung: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    leitung = addUser(db, 'leitung', 'admin', null, 1)
    staff = addUser(db, 'anna', 'observer', anna)
    hortLeitung = addUser(db, 'hort', 'admin', null, addFacility(db, 'Hort'))
  })

  it('let whoever may edit the plan make, list and delete rules of the own facility', async () => {
    const created = await call('create', leitung, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna, weekday: 4 } }) as { id: number }
    expect(await call('list', leitung)).toMatchObject([{ id: created.id, kind: 'missing_entry', employeeId: anna, weekday: 4 }])
    expect(await call('list', hortLeitung)).toEqual([])
    expect(await refusal(() => call('remove', hortLeitung, { params: { id: created.id } }))).toEqual([404, 'warning_rule_not_found'])
    expect(await call('remove', leitung, { params: { id: created.id } })).toEqual({ ok: true })
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('refuse staff without the right to edit the plan', async () => {
    expect((await refusal(() => call('create', staff, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna } })))?.[0]).toBe(403)
    expect((await refusal(() => call('list', staff)))?.[0]).toBe(403)
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('refuse a rule for a legal hint and a malformed body', async () => {
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'max_hours', employeeId: anna } }))).toEqual([400, 'warning_rule_legal'])
    // (Nitro answers 400 for a body the schema refuses; here the schema's error itself.)
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna, weekday: 9 } }))).not.toBeNull()
    expect(listWarningRules(db, 1)).toEqual([])
  })
})
