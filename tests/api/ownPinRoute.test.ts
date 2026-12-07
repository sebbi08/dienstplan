import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, signUnlocks, terminalUnlocks, users } from '../../server/db/schema'
import { verifyPassword } from '../../server/lib/password'
import { setPin } from '../../server/services/terminal'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, TEST_PASSWORD } from '../helpers/fixtures'

/**
 * „Meine Tablet-PIN“ (GET, PUT and DELETE /api/my/pin) called as Nitro would (the auto-imported helpers stubbed, the guards the
 * real ones of server/utils/auth.ts): only the own account with an employee record, never the tablet, never before the
 * first password change; the office's PIN route stays as it was.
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
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let ownPin: Handler
let pinStatus: Handler
let pinReset: Handler
let officePin: Handler
let officePinDelete: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  ownPin = (await import('../../server/api/my/pin.put')).default as Handler
  pinStatus = (await import('../../server/api/my/pin.get')).default as Handler
  pinReset = (await import('../../server/api/my/pin.delete')).default as Handler
  officePin = (await import('../../server/api/employees/[id]/pin.put')).default as Handler
  officePinDelete = (await import('../../server/api/employees/[id]/pin.delete')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, body: unknown, params: Record<string, string> = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, params, body,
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

const PIN = '284719'
const body = (pin = PIN, overrides: Record<string, unknown> = {}) => ({ currentPassword: TEST_PASSWORD, pin, pinRepeat: pin, ...overrides })

describe('PUT /api/my/pin', () => {
  let anna: number
  let annaUser: SessionUser
  const pinHash = (id: number) => db.select().from(employees).where(eq(employees.id, id)).get()!.pinHash

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    annaUser = addUser(db, 'anna', 'observer', anna)
  })

  it('sets the own PIN and answers without it', async () => {
    expect(await call(ownPin, annaUser, body())).toEqual({ ok: true })
    expect(verifyPassword(PIN, pinHash(anna)!)).toBe(true)
  })

  it('refuses a wrong password (counted), a trivial PIN, 5 and 7 digits and two different entries', async () => {
    expect(await refusal(() => call(ownPin, annaUser, body(PIN, { currentPassword: 'wrong' })))).toEqual([400, 'wrong_password'])
    expect(db.select().from(users).where(eq(users.id, annaUser.id)).get()!.failedLogins).toBe(1)
    expect(await refusal(() => call(ownPin, annaUser, body('123456')))).toEqual([400, 'pin_trivial'])
    expect(await refusal(() => call(ownPin, annaUser, body('12345')))).toEqual([400, 'pin_format'])
    expect(await refusal(() => call(ownPin, annaUser, body('1234567')))).toEqual([400, 'pin_format'])
    expect(await refusal(() => call(ownPin, annaUser, body(PIN, { pinRepeat: '284710' })))).toEqual([400, 'pin_mismatch'])
    expect(await refusal(() => call(ownPin, annaUser, { currentPassword: TEST_PASSWORD, pin: PIN }))).not.toBeNull()
    expect(pinHash(anna)).toBeNull()
  })

  it('answers 429 login_locked once the wrong passwords lock the account', async () => {
    for (let attempt = 1; attempt < 5; attempt++) await refusal(() => call(ownPin, annaUser, body(PIN, { currentPassword: 'wrong' })))
    expect(await refusal(() => call(ownPin, annaUser, body(PIN, { currentPassword: 'wrong' })))).toEqual([429, 'login_locked'])
    expect(await refusal(() => call(ownPin, annaUser, body()))).toEqual([429, 'login_locked'])
  })

  it('refuses the tablet (also with an employee in the body), accounts without employee and a pending password change', async () => {
    const tablet = addUser(db, 'tablet', 'terminal')
    expect(await refusal(() => call(ownPin, tablet, body(PIN, { employeeId: anna })))).toEqual([403, 'forbidden'])
    const provider = addUser(db, 'traeger', 'provider')
    expect(await refusal(() => call(ownPin, provider, body()))).toEqual([403, 'no_employee'])
    db.update(users).set({ mustChangePassword: true }).where(eq(users.id, annaUser.id)).run()
    expect(await refusal(() => call(ownPin, annaUser, body()))).toEqual([403, 'password_change_required'])
    expect(pinHash(anna)).toBeNull()
  })

  it('only ever changes the own PIN, whatever else the body names', async () => {
    const berta = addEmployee(db, 'Berta')
    setPin(db, 1, berta, '135790')
    const before = pinHash(berta)
    expect(await call(ownPin, annaUser, body(PIN, { employeeId: berta }))).toEqual({ ok: true })
    expect(pinHash(berta)).toBe(before)
    expect(verifyPassword(PIN, pinHash(anna)!)).toBe(true)
  })

  it('leaves the office route as it was: the Leitung sets any six digits (also 111111) without a password', async () => {
    const leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea'))
    expect(await call(officePin, leitung, { pin: '111111' }, { id: String(anna) })).toEqual({ ok: true })
    expect(verifyPassword('111111', pinHash(anna)!)).toBe(true)
    expect(await refusal(() => call(officePin, annaUser, { pin: PIN }, { id: String(anna) }))).toEqual([403, 'forbidden'])
  })
})

describe('GET and DELETE /api/my/pin („Meine Tablet-PIN“: status and „PIN zurücksetzen“)', () => {
  let anna: number
  let annaUser: SessionUser
  const pinHash = (id: number) => db.select().from(employees).where(eq(employees.id, id)).get()!.pinHash
  const failedLogins = (id: number) => db.select().from(users).where(eq(users.id, id)).get()!.failedLogins

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    annaUser = addUser(db, 'anna', 'observer', anna)
  })

  it('tells only whether the own PIN is set', async () => {
    expect(await call(pinStatus, annaUser, undefined)).toEqual({ hasPin: false })
    setPin(db, 1, anna, '135790')
    expect(await call(pinStatus, annaUser, undefined)).toEqual({ hasPin: true })
  })

  it('deletes the own PIN after the right password, refuses a wrong one (counted, PIN kept)', async () => {
    setPin(db, 1, anna, '135790')
    expect(await refusal(() => call(pinReset, annaUser, { currentPassword: 'wrong' }))).toEqual([400, 'wrong_password'])
    expect(failedLogins(annaUser.id)).toBe(1)
    expect(pinHash(anna)).not.toBeNull()
    expect(await refusal(() => call(pinReset, annaUser, {}))).not.toBeNull()
    expect(await call(pinReset, annaUser, { currentPassword: TEST_PASSWORD })).toEqual({ ok: true })
    expect(pinHash(anna)).toBeNull()
    expect(failedLogins(annaUser.id)).toBe(0)
  })

  it('answers 429 login_locked once wrong passwords lock the account', async () => {
    setPin(db, 1, anna, '135790')
    for (let attempt = 1; attempt < 5; attempt++) await refusal(() => call(pinReset, annaUser, { currentPassword: 'wrong' }))
    expect(await refusal(() => call(pinReset, annaUser, { currentPassword: 'wrong' }))).toEqual([429, 'login_locked'])
    expect(await refusal(() => call(pinReset, annaUser, { currentPassword: TEST_PASSWORD }))).toEqual([429, 'login_locked'])
    expect(pinHash(anna)).not.toBeNull()
  })

  it('refuses the tablet, accounts without employee and a pending password change', async () => {
    setPin(db, 1, anna, '135790')
    const tablet = addUser(db, 'tablet', 'terminal')
    expect(await refusal(() => call(pinStatus, tablet, undefined))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call(pinReset, tablet, { currentPassword: TEST_PASSWORD, employeeId: anna }))).toEqual([403, 'forbidden'])
    const provider = addUser(db, 'traeger', 'provider')
    expect(await refusal(() => call(pinStatus, provider, undefined))).toEqual([403, 'no_employee'])
    expect(await refusal(() => call(pinReset, provider, { currentPassword: TEST_PASSWORD }))).toEqual([403, 'no_employee'])
    db.update(users).set({ mustChangePassword: true }).where(eq(users.id, annaUser.id)).run()
    expect(await refusal(() => call(pinReset, annaUser, { currentPassword: TEST_PASSWORD }))).toEqual([403, 'password_change_required'])
    expect(pinHash(anna)).not.toBeNull()
  })

  it('only ever deletes the own PIN, whatever else the body names', async () => {
    const berta = addEmployee(db, 'Berta')
    setPin(db, 1, berta, '135790')
    expect(await call(pinReset, annaUser, { currentPassword: TEST_PASSWORD, employeeId: berta })).toEqual({ ok: true })
    expect(pinHash(berta)).not.toBeNull()
  })

  it('the office „PIN entfernen“ works the same way, without a password: PIN, lock and the person’s unlocks gone', async () => {
    const lea = addEmployee(db, 'Lea')
    const leitung = addUser(db, 'leitung', 'admin', lea)
    setPin(db, 1, anna, '135790')
    setPin(db, 1, lea, '284719')
    const tablet = addUser(db, 'tablet', 'terminal')
    const tablet2 = addUser(db, 'tablet2', 'terminal')
    const at = new Date().toISOString()
    db.insert(terminalUnlocks).values({ id: 'a', terminalUserId: tablet.id, facilityId: 1, employeeId: anna, createdAt: at, lastActiveAt: at }).run()
    db.insert(terminalUnlocks).values({ id: 'l', terminalUserId: tablet2.id, facilityId: 1, employeeId: lea, createdAt: at, lastActiveAt: at }).run()
    db.insert(signUnlocks).values({ id: 's', terminalUserId: tablet.id, facilityId: 1, employeeId: anna, createdAt: at, lastActiveAt: at }).run()
    db.update(employees).set({ pinFailed: 3, pinLockLevel: 2 }).where(eq(employees.id, anna)).run()
    expect(await call(officePinDelete, leitung, undefined, { id: String(anna) })).toEqual({ ok: true })
    expect(db.select().from(employees).where(eq(employees.id, anna)).get()).toMatchObject({ pinHash: null, pinFailed: 0, pinLockLevel: 0 })
    expect(db.select().from(terminalUnlocks).all().map(row => row.employeeId)).toEqual([lea])
    expect(db.select().from(signUnlocks).all()).toEqual([])
    expect(failedLogins(leitung.id)).toBe(0)
  })
})
