import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog } from '../../server/db/schema'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * Sperrvermerk (Art. 18 DSGVO): PUT /api/children/:id/restriction and /api/employees/:id/restriction called as Nitro
 * would (the auto-imported helpers stubbed, the guards the real ones of server/utils/auth.ts), and the server
 * middleware that refuses every other change of a marked record unless the Träger sends it.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session ?? {})
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  method: string
  path: string
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string } | null
  params: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let childRoute: Handler
let employeeRoute: Handler
let middleware: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  childRoute = (await import('../../server/api/children/[id]/restriction.put')).default as Handler
  employeeRoute = (await import('../../server/api/employees/[id]/restriction.put')).default as Handler
  middleware = (await import('../../server/middleware/restrictions')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser | null, options: { method?: string; path?: string; params?: Record<string, string>; body?: unknown } = {}) {
  const event: FakeEvent = {
    method: options.method ?? 'PUT', path: options.path ?? '/', headers: {}, context: {},
    session: user ? { user: { id: user.id }, loggedInAt: new Date().toISOString() } : null,
    params: options.params ?? {}, body: options.body,
  }
  return handler(event as unknown as H3Event)
}

async function refusal(run: () => Promise<unknown>): Promise<[number, string] | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; data?: { code?: string } }
    return [refused.statusCode ?? 0, refused.data?.code ?? 'unknown']
  }
}

let traeger: SessionUser
let leitung: SessionUser
let childId: number
let employeeId: number

beforeEach(() => {
  db = createTestDb()
  traeger = addUser(db, 'traeger', 'provider')
  leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea Leitung'))
  childId = addChild(db, 1, { lastName: 'Muster', firstName: 'Mia', entryDate: '2025-08-01' })
  employeeId = addEmployee(db, 'Tina Test')
})

const logged = () => db.select({ action: accessLog.action, detail: accessLog.detail, subjectId: accessLog.subjectId }).from(accessLog).all()
  .filter(row => row.action.endsWith('.restrict'))

describe('PUT …/restriction', () => {
  it('lets the Träger set and lift the mark of a child, logged every time', async () => {
    const params = { id: String(childId) }
    expect(await call(childRoute, traeger, { params, body: { restricted: true, reason: 'Prüfung' } }))
      .toEqual({ restriction: { on: expect.any(String), reason: 'Prüfung', by: 'traeger' } })
    // The same reason again changes nothing and logs nothing.
    await call(childRoute, traeger, { params, body: { restricted: true, reason: 'Prüfung' } })
    expect(await call(childRoute, traeger, { params, body: { restricted: false, reason: '' } })).toEqual({ restriction: null })
    expect(logged()).toEqual([
      { action: 'child.restrict', detail: 'gesetzt', subjectId: childId },
      { action: 'child.restrict', detail: 'aufgehoben', subjectId: childId },
    ])
  })

  it('logs the mark of an employee under Personalakten', async () => {
    await call(employeeRoute, traeger, { params: { id: String(employeeId) }, body: { restricted: true, reason: 'Prüfung' } })
    expect(logged()).toEqual([{ action: 'employee.restrict', detail: 'gesetzt', subjectId: employeeId }])
  })

  it('refuses the Leitung', async () => {
    expect(await refusal(() => call(childRoute, leitung, { params: { id: String(childId) }, body: { restricted: true, reason: 'x' } })))
      .toEqual([403, 'forbidden'])
    expect(await refusal(() => call(employeeRoute, leitung, { params: { id: String(employeeId) }, body: { restricted: true, reason: 'x' } })))
      .toEqual([403, 'forbidden'])
    expect(logged()).toEqual([])
  })
})

describe('server/middleware/restrictions.ts', () => {
  const guard = (user: SessionUser | null, method: string, path: string) => refusal(() => call(middleware, user, { method, path }))

  it('lets everything through while no mark is set', async () => {
    expect(await guard(leitung, 'POST', `/api/children/${childId}/leave`)).toBeNull()
    expect(await guard(leitung, 'PUT', `/api/employees/${employeeId}/contract`)).toBeNull()
  })

  it('refuses changes of a marked child or employee to everyone but the Träger, reads pass', async () => {
    await call(childRoute, traeger, { params: { id: String(childId) }, body: { restricted: true, reason: 'Prüfung' } })
    await call(employeeRoute, traeger, { params: { id: String(employeeId) }, body: { restricted: true, reason: 'Prüfung' } })
    expect(await guard(leitung, 'POST', `/api/children/${childId}/leave`)).toEqual([409, 'child_restricted'])
    expect(await guard(leitung, 'DELETE', `/api/children/${childId}`)).toEqual([409, 'child_restricted'])
    expect(await guard(leitung, 'PUT', `/api/employees/${employeeId}/contract`)).toEqual([409, 'employee_restricted'])
    expect(await guard(leitung, 'DELETE', `/api/employees/${employeeId}`)).toEqual([409, 'employee_restricted'])
    expect(await guard(leitung, 'GET', `/api/children/${childId}`)).toBeNull()
    expect(await guard(leitung, 'GET', `/api/employees/${employeeId}`)).toBeNull()
    expect(await guard(traeger, 'POST', `/api/children/${childId}/leave`)).toBeNull()
    expect(await guard(traeger, 'PUT', `/api/employees/${employeeId}/contract`)).toBeNull()
    expect(await guard(leitung, 'PUT', `/api/children/${childId}/restriction`)).toBeNull()
  })

  it('passes a request without a sign-in on to the route (its 401 first): the mark is not given away', async () => {
    await call(childRoute, traeger, { params: { id: String(childId) }, body: { restricted: true, reason: 'Prüfung' } })
    await call(employeeRoute, traeger, { params: { id: String(employeeId) }, body: { restricted: true, reason: 'Prüfung' } })
    expect(await guard(null, 'PUT', `/api/children/${childId}/master`)).toBeNull()
    expect(await guard(null, 'POST', `/api/employees/${employeeId}/pin/unlock`)).toBeNull()
  })

  it('lets the Leitung set and unlock the PIN of a marked employee: she goes on stamping', async () => {
    await call(employeeRoute, traeger, { params: { id: String(employeeId) }, body: { restricted: true, reason: 'Prüfung' } })
    expect(await guard(leitung, 'POST', `/api/employees/${employeeId}/pin/unlock`)).toBeNull()
    expect(await guard(leitung, 'PUT', `/api/employees/${employeeId}/pin`)).toBeNull()
    expect(await guard(leitung, 'DELETE', `/api/employees/${employeeId}/pin`)).toBeNull()
    expect(await guard(leitung, 'PUT', `/api/employees/${employeeId}/stamping`)).toEqual([409, 'employee_restricted'])
  })
})
