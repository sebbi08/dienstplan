import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, entries } from '../../server/db/schema'
import { saveBundleOverride } from '../../server/services/permissions'
import { releaseMonth } from '../../server/services/release'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, refreshPermissions, requirementTypeId } from '../helpers/fixtures'

/**
 * The appointment routes with „Ist eine Fortbildung – im Dienstplan eintragen“, called as Nitro would (the pattern of
 * eventRequirementRoutes.test.ts): the plan right is checked by the server on top of calendar.edit and employees.edit.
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
  routes.post = (await import('../../server/api/calendar-events/index.post')).default as Handler
  routes.put = (await import('../../server/api/calendar-events/[id].put')).default as Handler
  routes.delete = (await import('../../server/api/calendar-events/[id].delete')).default as Handler
})

function call(name: string, user: SessionUser, request: { params?: Record<string, number>; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    query: {}, body: request.body,
  }
  return routes[name]!(event as unknown as H3Event)
}

async function status(run: () => Promise<unknown>): Promise<number | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    return (error as { statusCode?: number }).statusCode ?? -1
  }
}

describe('Fortbildung routes', () => {
  let leitung: SessionUser
  let noPlan: SessionUser
  let anna: number
  let body: Record<string, unknown>
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    leitung = addUser(db, 'leitung', 'admin', null, 1)
    // A Leitung who may manage the calendar and enter Pflichttermine, but not edit the plan.
    noPlan = addUser(db, 'ohneplan', 'admin', null, 1)
    saveBundleOverride(db, noPlan.id, 'planEdit', 'revoke')
    saveBundleOverride(db, noPlan.id, 'planRelease', 'revoke')
    noPlan = refreshPermissions(db, noPlan)
    // A Tuesday far ahead: the routes take today's date, and saving changes the plan only from today on.
    body = {
      date: '2036-12-02', endDate: null, start: 540, end: 1020, title: 'Erste Hilfe', visibility: 'employees', groupIds: [],
      employeeIds: [anna], requirementTypeId: requirementTypeId(db, 'first_aid'), planTraining: true, trainingFullCredit: true,
    }
  })

  it('refuse „im Dienstplan eintragen“ without the plan right and answer what went into the plan', async () => {
    expect(noPlan.permissions.has('plan.edit')).toBe(false)
    expect(await status(() => call('post', noPlan, { body }))).toBe(403)
    expect(db.select().from(calendarEvents).all()).toEqual([])
    const saved = await call('post', leitung, { body }) as { ok: true; id: number; planEntries: unknown }
    expect(saved).toEqual({ ok: true, id: saved.id, planEntries: { added: 1, changed: 0, removed: 0, skipped: [], daysOff: [] } })
    expect(db.select({ eventId: entries.calendarEventId, by: entries.updatedBy }).from(entries).all()).toEqual([{ eventId: saved.id, by: leitung.id }])
    // Changing or deleting it needs the right as well; with it the entry follows / goes.
    expect(await status(() => call('put', noPlan, { params: { id: saved.id }, body: { ...body, title: 'Neu' } }))).toBe(403)
    expect(await status(() => call('delete', noPlan, { params: { id: saved.id } }))).toBe(403)
    expect(await call('put', leitung, { params: { id: saved.id }, body: { ...body, start: 480 } }))
      .toEqual({ ok: true, id: saved.id, planEntries: { added: 0, changed: 1, removed: 0, skipped: [], daysOff: [] } })
    await call('delete', leitung, { params: { id: saved.id } })
    expect(db.select().from(entries).all()).toEqual([])
  })

  it('ask before writing into a released month: 409 event_training_released until confirmReleased', async () => {
    releaseMonth(db, leitung, 1, 2036, 12, new Date())
    const refused = await call('post', leitung, { body }).catch((error: unknown) => error) as { statusCode: number; code: string; details: unknown }
    expect([refused.statusCode, refused.code, refused.details]).toEqual([409, 'event_training_released', { months: ['2036-12'], entries: 1 }])
    expect(db.select().from(calendarEvents).all()).toEqual([])
    const saved = await call('post', leitung, { body: { ...body, confirmReleased: true } }) as { planEntries: { added: number } }
    expect(saved.planEntries.added).toBe(1)
  })

  it('keep an ordinary appointment possible without the plan right', async () => {
    const saved = await call('post', noPlan, { body: { ...body, planTraining: false, trainingFullCredit: false } }) as { planEntries: unknown }
    expect(saved.planEntries).toBeNull()
  })
})
