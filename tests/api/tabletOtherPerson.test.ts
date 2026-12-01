import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { terminalUnlocks } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { tabletUnlockStatus, unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The start page keeps an unlock of the child records („Sperren (‹Name›)“), but whoever uses the tablet next must not
 * inherit it: another person's stamp or unlock for signing ends it at once on the server; the person's own does not.
 * Called as Nitro would (see tests/api/tabletPlanEdit.test.ts): the auto-imported helpers are stubbed, the guards real.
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

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('storeSignUnlockToken', async () => {})
  routes['terminal/stamp.post'] = (await import('../../server/api/terminal/stamp.post')).default as Handler
  routes['terminal/sign-requests/unlock.post'] = (await import('../../server/api/terminal/sign-requests/unlock.post')).default as Handler
})

function call(name: string, user: SessionUser, body: unknown) {
  const event: FakeEvent = { headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, body }
  return routes[name]!(event as unknown as H3Event)
}

describe('another person\'s PIN action at the tablet', () => {
  let anna: number
  let berta: number
  let tablet: SessionUser
  let other: SessionUser
  const terminal = () => ({ id: tablet.id, facilityId: 1 })
  const unlockAnna = () => unlockChildren(db, terminal(), anna, '111111').token
  const stillUnlocked = (token: string) => tabletUnlockStatus(db, terminal(), token).unlocked

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, anna, '111111')
    setPin(db, 1, berta, '222222')
    tablet = addUser(db, 'tablet', 'terminal')
    other = addUser(db, 'tablet2', 'terminal')
  })

  it('ends the unlock when someone else stamps', async () => {
    const token = unlockAnna()
    await call('terminal/stamp.post', tablet, { employeeId: berta, pin: '222222', action: 'in' })
    expect(stillUnlocked(token)).toBe(false)
    expect(db.select().from(terminalUnlocks).all()).toEqual([])
  })

  it('keeps the unlock when the unlocked person stamps, and after a wrong PIN of someone else', async () => {
    const token = unlockAnna()
    await call('terminal/stamp.post', tablet, { employeeId: anna, pin: '111111', action: 'in' })
    expect(stillUnlocked(token)).toBe(true)
    await expect(call('terminal/stamp.post', tablet, { employeeId: berta, pin: '999999', action: 'in' })).rejects.toBeTruthy()
    expect(stillUnlocked(token)).toBe(true)
  })

  it('ends the unlock when someone else unlocks for signing, not when the unlocked person does', async () => {
    const token = unlockAnna()
    await call('terminal/sign-requests/unlock.post', tablet, { employeeId: anna, pin: '111111' })
    expect(stillUnlocked(token)).toBe(true)
    await call('terminal/sign-requests/unlock.post', tablet, { employeeId: berta, pin: '222222' })
    expect(stillUnlocked(token)).toBe(false)
  })

  it('ends only this tablet\'s unlock: a stamp at another tablet account leaves it', async () => {
    const token = unlockAnna()
    await call('terminal/stamp.post', other, { employeeId: berta, pin: '222222', action: 'in' })
    expect(stillUnlocked(token)).toBe(true)
  })

  it('replaces it when someone else unlocks (also a person with „Nur Kinderzahlen“), as before', () => {
    const token = unlockAnna()
    unlockChildren(db, terminal(), berta, '222222')
    expect(stillUnlocked(token)).toBe(false)
  })
})
