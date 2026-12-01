import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { coverageRules } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { listWarningRules, saveWarningRule } from '../../server/services/warningRules'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The routes of „Immer ausblenden…“, called as Nitro would (the pattern of eventRequirementRoutes.test.ts and
 * tabletPlanEdit.test.ts): the auto-imported helpers are stubbed, the guards are the real ones, the database a real test
 * database; at the tablet the session carries the unlock token in its server-only part.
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
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requirePermission', auth.requirePermission)
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('childUnlockToken', auth.childUnlockToken)
  vi.stubGlobal('planReader', auth.planReader)
  routes.list = (await import('../../server/api/plan/warning-rules/index.get')).default as Handler
  routes.create = (await import('../../server/api/plan/warning-rules/index.post')).default as Handler
  routes.remove = (await import('../../server/api/plan/warning-rules/[id].delete')).default as Handler
  routes.planEdit = (await import('../../server/api/terminal/plan-edit.post')).default as Handler
})

function call(name: string, user: SessionUser, request: { token?: string; params?: Record<string, number>; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: request.token ? { childUnlock: request.token } : undefined },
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

// Friday 04.12.2026: the day of the warning (Anna has no entry then).
const EMPTY = { id: null, employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null, date: '2026-12-04', until: null }

describe('„Immer ausblenden…“ routes', () => {
  let leitung: SessionUser
  let staff: SessionUser
  let hortLeitung: SessionUser
  let anna: number
  let lena: number
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    lena = addEmployee(db, 'Lena')
    leitung = addUser(db, 'leitung', 'admin', lena, 1)
    staff = addUser(db, 'anna', 'observer', anna)
    hortLeitung = addUser(db, 'hort', 'admin', null, addFacility(db, 'Hort'))
  })

  it('let whoever may edit the plan make, edit, list and delete rules of the own facility', async () => {
    const created = await call('create', leitung, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna, weekday: 4 } }) as { id: number }
    expect(await call('list', leitung)).toMatchObject([{ id: created.id, kind: 'missing_entry', employeeId: anna, weekday: 4 }])
    // The same again without the rule's id: refused, the rule unchanged.
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna, weekday: 4 } })))
      .toEqual([409, 'warning_rule_exists'])
    expect(await call('create', leitung, { body: { ...EMPTY, id: created.id, kind: 'missing_entry', employeeId: anna, weekday: null } }))
      .toEqual({ id: created.id })
    expect(await call('list', leitung)).toMatchObject([{ id: created.id, weekday: null, changedByName: 'Lena' }])
    expect(await call('list', hortLeitung)).toEqual([])
    expect(await refusal(() => call('remove', hortLeitung, { params: { id: created.id } }))).toEqual([404, 'warning_rule_not_found'])
    expect(await call('remove', leitung, { params: { id: created.id } })).toEqual({ ok: true })
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('refuse staff without the right to edit the plan: making, listing and deleting', async () => {
    expect((await refusal(() => call('create', staff, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna } })))?.[0]).toBe(403)
    expect((await refusal(() => call('list', staff)))?.[0]).toBe(403)
    const { id } = saveWarningRule(db, 1, leitung, { ...EMPTY, kind: 'missing_entry', employeeId: anna })
    expect((await refusal(() => call('remove', staff, { params: { id } })))?.[0]).toBe(403)
    expect(listWarningRules(db, 1)).toHaveLength(1)
  })

  it('refuse a rule for a legal hint and a malformed body', async () => {
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'max_hours', employeeId: anna } }))).toEqual([400, 'warning_rule_legal'])
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'staffing', groupId: 1, weekday: 0, found: 1, missing: 1 } })))
      .toEqual([400, 'warning_rule_legal'])
    // (Nitro answers 400 for a body the schema refuses; here the schema's error itself.)
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'missing_entry', employeeId: anna, weekday: 9 } }))).not.toBeNull()
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('let the person editing the plan at the tablet make and delete rules, as their own account; never list them there', async () => {
    const tablet = addUser(db, 'tablet', 'terminal')
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, lena, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lena, '111111').token
    // Unlocked, but not editing the plan yet: nothing.
    expect((await refusal(() => call('create', tablet, { token, body: { ...EMPTY, kind: 'missing_entry', employeeId: anna } })))?.[0]).toBe(403)
    await call('planEdit', tablet, { token })
    const { id } = await call('create', tablet, { token, body: { ...EMPTY, kind: 'missing_entry', employeeId: anna } }) as { id: number }
    expect(listWarningRules(db, 1)).toMatchObject([{ id, createdByName: 'Lena' }])
    expect((await refusal(() => call('list', tablet, { token })))?.[0]).toBe(403)
    expect(await call('remove', tablet, { token, params: { id } })).toEqual({ ok: true })
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('take the numbers from the day\'s warning, not from a hand-made request, and refuse a warning that is not there', async () => {
    // „Frühdienst ab 7:00, 2 benötigt“: nobody on it on Monday 07.12. (0 of 2).
    const ruleId = db.insert(coverageRules).values({ facilityId: 1, label: 'Frühdienst', start: 420, minCount: 2 }).returning().get().id
    const body = { ...EMPTY, kind: 'coverage', coverageRuleId: ruleId, weekday: 0, date: '2026-12-07', found: 0, missing: 1000 }
    const { id } = await call('create', leitung, { body }) as { id: number }
    expect(listWarningRules(db, 1)).toMatchObject([{ id, found: 0, missing: 2 }])
    // Saturday 05.12.: the Pflichtdienst has no warning then (and the weekday is not the rule's either).
    expect(await refusal(() => call('create', leitung, { body: { ...body, weekday: 5, date: '2026-12-05' } })))
      .toEqual([409, 'warning_rule_not_current'])
    // A made-up day for a person without such a warning.
    expect(await refusal(() => call('create', leitung, { body: { ...EMPTY, kind: 'open_record', employeeId: anna } })))
      .toEqual([409, 'warning_rule_not_current'])
    expect(listWarningRules(db, 1)).toHaveLength(1)
  })
})
