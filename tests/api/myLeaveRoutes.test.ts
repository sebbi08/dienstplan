import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setEntitlement } from '../../server/services/employees'
import { createLeaveRequest, decideLeaveRequest, setLeaveModule } from '../../server/services/leaveRequests'
import { myOpenItems } from '../../server/services/openItems'
import type { MyLeaveAccountDto, SessionUser } from '../../shared/types/api'
import { todayIso } from '../../shared/domain/dates'
import { addEmployee, addUser, createTestDb, makePlanner } from '../helpers/fixtures'

/**
 * „Mein Urlaub“'s routes called as Nitro would (the auto-imported helpers stubbed, the guards the real ones of
 * server/utils/auth.ts): opening the page marks the own decisions as seen (never the tablet, never another person's),
 * and the own account carries what lapses when for the short line.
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

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireUser', auth.requireUser)
  routes.seen = (await import('../../server/api/my/leave-requests/seen.post')).default as Handler
  routes.leave = (await import('../../server/api/my/leave.get')).default as Handler
})

function call(name: string, user: SessionUser, query: Record<string, string> = {}) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, query }
  return routes[name]!(event as unknown as H3Event)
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

describe('„Mein Urlaub“ routes', () => {
  let anna: number
  let annaUser: SessionUser
  let bertaUser: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser
  const today = todayIso()
  const year = Number(today.slice(0, 4))

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna', { validFrom: `${year - 1}-01-01` })
    annaUser = addUser(db, 'anna', 'observer', anna)
    bertaUser = addUser(db, 'berta', 'observer', addEmployee(db, 'Berta'))
    leitung = makePlanner(db, addUser(db, 'leitung', 'admin'))
    tablet = addUser(db, 'tablet', 'terminal')
    setLeaveModule(db, { enabled: true, plannerIds: [] })
  })

  it('marks only the own decisions as seen when „Mein Urlaub“ is opened; the tablet and accounts without employee are refused', async () => {
    const from = `${year + 1}-02-01`
    const id = createLeaveRequest(db, annaUser, { from, to: from, note: '' }, today)
    decideLeaveRequest(db, leitung, 1, id, { approve: false, note: '', overwrite: false })
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(1)
    expect(await call('seen', bertaUser)).toEqual({ seen: 0 })
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(1)
    expect(await refusal(() => call('seen', tablet))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call('seen', leitung))).toEqual([403, 'no_employee'])
    expect(await call('seen', annaUser)).toEqual({ seen: 1 })
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(0)
  })

  it('answers the own account with what lapses when', async () => {
    setEntitlement(db, 1, anna, year, { days: 30, carriedOverDays: 0 })
    const account = await call('leave', annaUser, { year: String(year) }) as MyLeaveAccountDto
    expect(account.account.available).toBe(30)
    expect(account.carryForfeitDate).toBe(`${year}-03-31`)
    expect('remaining' in account).toBe(true)
  })
})
