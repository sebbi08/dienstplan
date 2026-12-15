import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, terminalUnlocks } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { addEmergencyContact } from '../../server/services/emergencyContacts'
import { setEmployeeEmergencyConsent } from '../../server/services/staffEmergencyConsent'
import { tabletUnlockStatus, unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { SessionUser, TabletStaffEmergencyOpenDto } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Notfallkontakte Team“ from the tablet's start page (POST terminal/staff-emergency-contacts): name and PIN, no unlock.
 * Called as Nitro would (see tests/api/tabletOtherPerson.test.ts): the auto-imported helpers are stubbed, the guards real.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let route: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  route = (await import('../../server/api/terminal/staff-emergency-contacts.post')).default as Handler
})

function call(user: SessionUser, body: unknown) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, body }
  return route(event as unknown as H3Event) as Promise<TabletStaffEmergencyOpenDto>
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
    return null
  }
  catch (error) {
    // A ServiceError (the handler wrapper is stubbed) or an h3 error.
    const caught = error as { code?: string; data?: { code?: string } }
    return caught.code ?? caught.data?.code ?? 'error'
  }
}

describe('„Notfallkontakte Team“ from the tablet\'s start page', () => {
  let anna: number
  let berta: number
  let tablet: SessionUser
  let leitung: SessionUser
  const log = () => db.select({ action: accessLog.action, actor: accessLog.actorName, detail: accessLog.detail }).from(accessLog).all()

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, anna, '111111')
    setPin(db, 1, berta, '222222')
    tablet = addUser(db, 'tablet', 'terminal')
    leitung = addUser(db, 'leitung', 'admin')
    addEmergencyContact(db, leitung, 1, anna, { name: 'Anton', relation: 'Ehemann', phone: '0171 111', phone2: '', note: 'geheim' })
    setEmployeeEmergencyConsent(db, leitung, 1, anna, { consent: true, date: '2026-01-02' })
  })

  it('answers the list with name and PIN, logs who opened it, and unlocks nothing', async () => {
    const answer = await call(tablet, { employeeId: berta, pin: '222222' })
    expect(answer.contacts.map(row => row.name)).toEqual(['Anna'])
    expect(JSON.stringify(answer)).not.toContain('geheim')
    expect(answer.closeAfterSeconds).toBe(120)
    expect(db.select().from(terminalUnlocks).all()).toEqual([])
    expect(log()).toEqual([
      { action: 'list.staffList', actor: 'Berta', detail: 'Notfallkontakte Team geöffnet (Name und PIN)' },
    ])
    // Every opening is written (no merging within minutes), and never as „aufgeschlossen“.
    await call(tablet, { employeeId: berta, pin: '222222' })
    expect(log().map(row => row.action)).toEqual(['list.staffList', 'list.staffList'])
  })

  it('refuses a wrong PIN (logged) and a request without PIN, with no list', async () => {
    expect(await codeOf(call(tablet, { employeeId: berta, pin: '999999' }))).toBe('pin_invalid')
    expect(log().map(row => [row.action, row.detail])).toEqual([['access.tabletUnlockFailed', 'Notfallkontakte Team, falsche PIN']])
    expect(await codeOf(call(tablet, { employeeId: berta }))).not.toBeNull()
    expect(log()).toHaveLength(1)
  })

  it('refuses an account that is no tablet, and a person of another facility', async () => {
    expect(await codeOf(call(leitung, { employeeId: berta, pin: '222222' }))).not.toBeNull()
    const hort = addFacility(db, 'Hort')
    const fremde = addEmployee(db, 'Fremde', { facilityId: hort })
    setPin(db, hort, fremde, '333333')
    expect(await codeOf(call(tablet, { employeeId: fremde, pin: '333333' }))).toBe('employee_not_found')
    expect(log()).toEqual([])
  })

  it('ends an unlock of someone else left on the start page, not the person\'s own', async () => {
    const terminal = { id: tablet.id, facilityId: 1 }
    const token = unlockChildren(db, terminal, anna, '111111').token
    await call(tablet, { employeeId: anna, pin: '111111' })
    expect(tabletUnlockStatus(db, terminal, token).unlocked).toBe(true)
    await call(tablet, { employeeId: berta, pin: '222222' })
    expect(tabletUnlockStatus(db, terminal, token).unlocked).toBe(false)
  })
})
