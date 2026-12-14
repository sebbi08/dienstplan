import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { applyToCells } from '../../server/services/entries'
import { loadEntries } from '../../server/services/queries'
import { createWeekTemplate, saveWeekTemplate } from '../../server/services/weekTemplates'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, templateId } from '../helpers/fixtures'

/**
 * The Tagesvorlagen routes called as Nitro would (the pattern of warningRuleRoutes.test.ts): the auto-imported helpers
 * stubbed, the guards the real ones, a real test database. Saving a plan day and inserting a Tagesvorlage need plan.edit
 * (as the week templates); the body is checked (mode, date) and a week template's id is no Tagesvorlage.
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
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requirePermission', auth.requirePermission)
  vi.stubGlobal('childUnlockToken', auth.childUnlockToken)
  routes.save = (await import('../../server/api/day-templates/index.post')).default as Handler
  routes.apply = (await import('../../server/api/day-templates/[id]/apply.post')).default as Handler
  routes.list = (await import('../../server/api/week-templates/index.get')).default as Handler
}, 60_000)

function call(name: string, user: SessionUser, request: { params?: Record<string, number>; query?: Record<string, string>; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    query: request.query ?? {}, body: request.body,
  }
  return routes[name]!(event as unknown as H3Event)
}

/** The status and code of a refused call (null when it went through; 'invalid' for a body the schema refuses). */
async function refusal(run: () => Promise<unknown>): Promise<[number, string | undefined] | 'invalid' | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    if ((error as Error).name === 'ZodError') return 'invalid'
    const failed = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return [failed.statusCode ?? -1, failed.data?.code ?? failed.code]
  }
}

describe('Tagesvorlagen routes', () => {
  let leitung: SessionUser
  let staff: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
    staff = addUser(db, 'anna', 'observer', anna)
  })

  it('save a plan day and insert it with „Dienste ersetzen“, for the plan editor only', async () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-10-07' }], 'replace', { kind: 'shift', templateId: templateId(db, 'S') })
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-10-14' }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1') })
    expect(await refusal(() => call('save', staff, { body: { name: 'Teamsitzung', date: '2026-10-07' } }))).toEqual([403, 'forbidden'])
    const saved = await call('save', leitung, { body: { name: 'Teamsitzung', date: '2026-10-07' } }) as { id: number; kind: string }
    expect(saved.kind).toBe('day')
    expect(await call('list', leitung, { query: { kind: 'day' } })).toMatchObject([{ id: saved.id, name: 'Teamsitzung', kind: 'day' }])
    expect(await call('list', leitung)).toEqual([])

    const body = { date: '2026-10-14', mode: 'replace' }
    expect(await refusal(() => call('apply', staff, { params: { id: saved.id }, body }))).toEqual([403, 'forbidden'])
    expect(await call('apply', leitung, { params: { id: saved.id }, body })).toEqual({ filled: 1, unchanged: 0, skipped: [], infosKept: false })
    expect(loadEntries(db, { employeeId: anna, from: '2026-10-14', to: '2026-10-14' }).map(entry => entry.shortLabel)).toEqual(['S'])
  })

  it('checks the body and refuses a week template, a missing one and an empty day', async () => {
    const template = createWeekTemplate(db, 1, {
      name: 'Teamsitzung', kind: 'day', groupId: null, entries: [{ employeeId: anna, weekday: 0, kind: 'special', start: 480, end: 960 }],
    })
    expect(await refusal(() => call('apply', leitung, { params: { id: template.id }, body: { date: '2026-10-14', mode: 'all' } }))).toBe('invalid')
    expect(await refusal(() => call('apply', leitung, { params: { id: template.id }, body: { date: '14.10.2026', mode: 'fill' } }))).toBe('invalid')
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-10-05' }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1') })
    const week = saveWeekTemplate(db, 1, { name: 'Woche A', weekStart: '2026-10-05' })
    expect(await refusal(() => call('apply', leitung, { params: { id: week.id }, body: { date: '2026-10-14', mode: 'fill' } })))
      .toEqual([404, 'day_template_not_found'])
    expect(await refusal(() => call('apply', leitung, { params: { id: 999 }, body: { date: '2026-10-14', mode: 'fill' } })))
      .toEqual([404, 'day_template_not_found'])
    expect(await refusal(() => call('save', leitung, { body: { name: 'Leer', date: '2026-10-09' } }))).toEqual([400, 'empty_day'])
    expect(await refusal(() => call('save', leitung, { body: { name: 'X', date: 'gestern' } }))).toBe('invalid')
  })
})
