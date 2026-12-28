import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { vacationStampDays } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { applyToCells } from '../../server/services/entries'
import { createRecord } from '../../server/services/timeTracking'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, codeId, createTestDb } from '../helpers/fixtures'

/**
 * The routes of „Urlaubstag zurückgeben“, „Rückgabe zurücknehmen“ and „Zur Kenntnis genommen“ called as Nitro would
 * (the auto-imported helpers stubbed, the real guards of server/utils/auth.ts): who may, the own day, another facility.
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
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let giveBack: Handler
let undo: Handler
let acknowledge: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  giveBack = (await import('../../server/api/time-records/vacation-stamps/return.post')).default as Handler
  undo = (await import('../../server/api/time-records/vacation-stamps/return.delete')).default as Handler
  acknowledge = (await import('../../server/api/time-records/vacation-stamps/acknowledge.post')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, employeeId: number, date: string) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    query: { employeeId: String(employeeId), date }, body: { employeeId, date },
  }
  return handler(event as unknown as H3Event)
}

/** Status and code of a refused call (null when it went through). */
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

const DAY = '2026-12-08'
const NOW = new Date('2026-12-09T10:00:00Z')

describe('the routes of a day stamped on Urlaub', () => {
  let leitung: SessionUser
  let provider: SessionUser
  let anna: number
  let lena: number
  let lenaAccount: SessionUser
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    provider = addUser(db, 'traeger', 'provider')
    anna = addEmployee(db, 'Anna')
    lena = addEmployee(db, 'Lena')
    lenaAccount = addUser(db, 'lena', 'admin', lena)
    setTimeTrackingFrom(db, 1, '2026-12-01')
    for (const employeeId of [anna, lena]) {
      applyToCells(db, provider, 1, [{ employeeId, date: DAY }], 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })
      createRecord(db, leitung, 1, { employeeId, date: DAY, start: 480, end: 675 }, NOW)
    }
  })
  const kinds = () => db.select({ employeeId: vacationStampDays.employeeId, kind: vacationStampDays.kind }).from(vacationStampDays).all()

  it('lets the Leitung give the day back, undo it and acknowledge it', async () => {
    expect(await call(giveBack, leitung, anna, DAY)).toEqual({ ok: true })
    expect(kinds()).toEqual([{ employeeId: anna, kind: 'returned' }])
    expect(await call(undo, leitung, anna, DAY)).toEqual({ ok: true })
    expect(kinds()).toEqual([])
    expect(await refusal(() => call(undo, leitung, anna, DAY))).toEqual([404, 'vacation_return_not_found'])
    expect(await call(acknowledge, leitung, anna, DAY)).toEqual({ ok: true })
    expect(kinds()).toEqual([{ employeeId: anna, kind: 'acknowledged' }])
  })

  it('refuses a Gruppenleitung and an observer', async () => {
    const groupLead = addUser(db, 'tina', 'group_lead', addEmployee(db, 'Tina'))
    const observer = addUser(db, 'beob', 'observer')
    for (const user of [groupLead, observer]) {
      expect(await refusal(() => call(giveBack, user, anna, DAY))).toEqual([403, 'forbidden'])
      expect(await refusal(() => call(acknowledge, user, anna, DAY))).toEqual([403, 'forbidden'])
    }
    expect(kinds()).toEqual([])
  })

  it('never lets anyone but the Träger handle the own day', async () => {
    expect(await refusal(() => call(giveBack, lenaAccount, lena, DAY))).toEqual([403, 'own_account'])
    expect(await refusal(() => call(acknowledge, lenaAccount, lena, DAY))).toEqual([403, 'own_account'])
    expect(await call(giveBack, provider, lena, DAY)).toEqual({ ok: true })
    expect(await refusal(() => call(undo, lenaAccount, lena, DAY))).toEqual([403, 'own_account'])
  })

  it('refuses a person of another facility', async () => {
    const krippe = addFacility(db, 'Krippe')
    const carl = addEmployee(db, 'Carl', { facilityId: krippe })
    expect(await refusal(() => call(giveBack, leitung, carl, DAY))).toEqual([404, 'employee_not_found'])
    expect(await refusal(() => call(acknowledge, leitung, carl, DAY))).toEqual([404, 'employee_not_found'])
  })

  it('refuses a day without the hint, and a broken date', async () => {
    expect(await refusal(() => call(giveBack, leitung, anna, '2026-12-07'))).toEqual([400, 'vacation_stamp_none'])
    expect(await refusal(() => call(giveBack, leitung, anna, '2026-13-01'))).not.toBeNull()
  })
})
