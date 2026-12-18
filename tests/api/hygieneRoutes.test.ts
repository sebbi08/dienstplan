import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { hygieneTasks, hygieneTicks } from '../../server/db/schema'
import { addDays, todayIso } from '../../shared/domain/dates'
import type { HygieneMonthDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The office routes of the „Hygieneplan“ that write ticks, called as Nitro would (the pattern of
 * dayTemplateRoutes.test.ts): „Nachtragen“ (POST hygiene/ticks) and taking back (DELETE hygiene/ticks/<id>), both with
 * „Hygieneplan bearbeiten“ in the active facility only.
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
  routes.backfill = (await import('../../server/api/hygiene/ticks/index.post')).default as Handler
  routes.undo = (await import('../../server/api/hygiene/ticks/[id].delete')).default as Handler
  routes.month = (await import('../../server/api/hygiene/month.get')).default as Handler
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

describe('„Nachtragen“ and taking back in the office', () => {
  let leitung: SessionUser
  let staff: SessionUser
  let anna: number
  let krippe: number
  const today = todayIso()
  const yesterday = addDays(today, -1)
  const taskId = (text: string, facilityId = 1) =>
    db.select().from(hygieneTasks).all().find(task => task.text === text && task.facilityId === facilityId)!.id

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna Probe')
    leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea Leitung'))
    staff = addUser(db, 'anna', 'observer', anna)
    krippe = addFacility(db, 'Krippe')
  })

  it('ticks after the fact for an employee of the facility, naming who entered it, once per period', async () => {
    const body = { taskId: taskId('Türgriffe desinfizieren'), date: yesterday, employeeId: anna, time: '7:30' }
    expect(await call('backfill', leitung, { body })).toEqual({ ok: true })
    expect(db.select().from(hygieneTicks).get()).toMatchObject({
      doneOn: yesterday, doneAt: 450, employeeId: anna, employeeName: 'Anna Probe', employeeShort: 'An',
      enteredByUserId: leitung.id, enteredByName: 'Lea Leitung', removedAt: null,
    })
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, time: null } }))).toEqual([409, 'hygiene_already_done'])
    // Without a time; shown in the month with who entered it and when.
    await call('backfill', leitung, { body: { taskId: taskId('Geländer desinfizieren'), date: yesterday, employeeId: anna } })
    const [year, month] = yesterday.split('-').map(Number)
    const overview = await call('month', leitung, { query: { year: String(year), month: String(month) } }) as HygieneMonthDto
    const row = overview.areas[0]!.rows.find(entry => entry.text === 'Geländer desinfizieren')!
    expect(row.cells[yesterday]).toEqual([{
      id: expect.any(Number), short: 'An', name: 'Anna Probe', doneAt: null, taskText: 'Geländer desinfizieren',
      entered: { by: 'Lea Leitung', on: today },
    }])
    expect(overview.staff.map(person => person.name)).toEqual(['Anna Probe', 'Lea Leitung'])
  })

  it('refuses a future day, another facility\'s task or employee, a removed task and a body without who', async () => {
    const body = { taskId: taskId('Türgriffe desinfizieren'), date: addDays(today, 1), employeeId: anna }
    expect(await refusal(() => call('backfill', leitung, { body }))).toEqual([400, 'hygiene_date_future'])
    // Older than the Löschfrist keeps (2 years after the month by default).
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, date: addDays(today, -3 * 366) } }))).toEqual([400, 'hygiene_date_too_old'])
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, date: yesterday, taskId: taskId('Türgriffe desinfizieren', krippe) } })))
      .toEqual([404, 'hygiene_task_not_found'])
    const stranger = addEmployee(db, 'Cora Krippe', { facilityId: krippe })
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, date: yesterday, employeeId: stranger } })))
      .toEqual([404, 'employee_not_found'])
    db.update(hygieneTasks).set({ archivedAt: new Date().toISOString() }).where(eq(hygieneTasks.id, body.taskId)).run()
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, date: yesterday } }))).toEqual([404, 'hygiene_task_not_found'])
    expect(await refusal(() => call('backfill', leitung, { body: { taskId: body.taskId, date: yesterday } }))).toBe('invalid')
    expect(await refusal(() => call('backfill', leitung, { body: { ...body, date: '2026-02-30' } }))).toBe('invalid')
    expect(db.select().from(hygieneTicks).all()).toEqual([])
  })

  it('needs „Hygieneplan bearbeiten“ for ticking after the fact and for taking back', async () => {
    const body = { taskId: taskId('Türgriffe desinfizieren'), date: yesterday, employeeId: anna }
    expect(await refusal(() => call('backfill', staff, { body }))).toEqual([403, 'forbidden'])
    await call('backfill', leitung, { body })
    const id = db.select().from(hygieneTicks).get()!.id
    expect(await refusal(() => call('undo', staff, { params: { id } }))).toEqual([403, 'forbidden'])
    // Taken back: the row stays with who and when.
    expect(await call('undo', leitung, { params: { id } })).toEqual({ ok: true })
    expect(db.select().from(hygieneTicks).get()).toMatchObject({ removedByUserId: leitung.id, removedByName: 'Lea Leitung' })
    expect(await refusal(() => call('undo', leitung, { params: { id } }))).toEqual([404, 'hygiene_tick_not_found'])
    // Taken back, the day can be ticked again.
    expect(await call('backfill', leitung, { body })).toEqual({ ok: true })
  })
})
