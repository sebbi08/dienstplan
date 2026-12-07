import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setEntitlement } from '../../server/services/employees'
import { todayIso } from '../../shared/domain/dates'
import type { SessionUser, TimePageDto } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The time page's route with its box „Übersicht“, called as Nitro would (the real guards): the Leitung gets the hours
 * and the leave of the month's year; nobody without time.manage gets anything.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  query: Record<string, string>
}
type Handler = (event: H3Event) => Promise<unknown>

let route: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requirePermission', auth.requirePermission)
  route = (await import('../../server/api/time-records/index.get')).default as Handler
})

function call(user: SessionUser, query: Record<string, string>) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, query }
  return route(event as unknown as H3Event)
}

describe('GET /api/time-records with the box „Übersicht“', () => {
  const today = todayIso()
  const year = Number(today.slice(0, 4))
  const month = String(Number(today.slice(5, 7)))
  let anna: number
  let leitung: SessionUser

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna', { validFrom: `${year - 1}-01-01` })
    leitung = addUser(db, 'leitung', 'admin')
    setEntitlement(db, 1, anna, year, { days: 30, carriedOverDays: 2 })
  })

  it('gives the Leitung the sheet with the hours and the leave of the month’s year', async () => {
    const page = await call(leitung, { employeeId: String(anna), year: String(year), month, summary: '1' }) as TimePageDto
    expect(page.days.length).toBeGreaterThan(27)
    expect(typeof page.summary.balance).toBe('number')
    expect(page.summary.monthDelta).not.toBeNull()
    expect(page.summary.leave).toMatchObject({ year, hasEntitlement: true, entitlement: 30, carriedOver: 2, available: 32 })
  })

  it('leaves the box out unless asked for (the printed sheet does not show it)', async () => {
    const sheet = await call(leitung, { employeeId: String(anna), year: String(year), month }) as Partial<TimePageDto>
    expect(sheet.days?.length).toBeGreaterThan(27)
    expect(sheet).not.toHaveProperty('summary')
  })

  it('refuses whoever may not manage times', async () => {
    const own = addUser(db, 'anna', 'observer', anna)
    await expect(call(own, { employeeId: String(anna), year: String(year), month })).rejects.toMatchObject({ statusCode: 403 })
  })
})
