import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, hygieneSessions, hygieneTasks, hygieneTicks, terminalUnlocks } from '../../server/db/schema'
import { tabletUnlockStatus, unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { HygieneTabletDto, SessionUser } from '../../shared/types/api'
import type { SecureSessionData } from '../../shared/types/auth'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Hygieneplan“ from the tablet's start page (terminal/hygiene/*): name and PIN, no unlock, the person kept in the
 * session's server-only part. Called as Nitro would (see tests/api/tabletEmergencyRoute.test.ts): the auto-imported
 * helpers are stubbed, the guards real.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async (event: FakeEvent, data: { secure?: SecureSessionData }) => {
  event.session = { ...event.session, ...data, secure: { ...event.session.secure, ...data.secure } }
})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: SecureSessionData }
  body?: unknown
  params?: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('hygieneSession', auth.hygieneSession)
  vi.stubGlobal('storeHygieneSession', auth.storeHygieneSession)
  routes.open = (await import('../../server/api/terminal/hygiene/open.post')).default as Handler
  routes.view = (await import('../../server/api/terminal/hygiene/index.get')).default as Handler
  routes.tick = (await import('../../server/api/terminal/hygiene/tick.post')).default as Handler
  routes.undo = (await import('../../server/api/terminal/hygiene/ticks/[id].delete')).default as Handler
  routes.lock = (await import('../../server/api/terminal/hygiene/lock.post')).default as Handler
})

/** The sessions of the browsers (tests look at them and put an old copy back). */
const sessions = new WeakMap<object, FakeEvent['session']>()
const session = (call: object) => sessions.get(call)!
const restore = (call: object, copy: FakeEvent['session']) => Object.assign(session(call), copy)

/** One browser of the tablet: the session carries over from call to call. */
function browser(user: SessionUser) {
  const session: FakeEvent['session'] = { user: { id: user.id }, loggedInAt: new Date().toISOString() }
  const call = async <T>(name: string, input: { body?: unknown; params?: unknown } = {}): Promise<T> => {
    const event: FakeEvent = { headers: {}, context: {}, session, ...input }
    try {
      return await routes[name]!(event as unknown as H3Event) as T
    }
    finally {
      Object.assign(session, event.session)
    }
  }
  sessions.set(call, session)
  return call
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
    return null
  }
  catch (error) {
    const caught = error as { code?: string; data?: { code?: string } }
    return caught.code ?? caught.data?.code ?? 'error'
  }
}

describe('„Hygieneplan“ from the tablet\'s start page', () => {
  let anna: number
  let berta: number
  let tablet: SessionUser
  let leitung: SessionUser
  const log = () => db.select({ action: accessLog.action, actor: accessLog.actorName, detail: accessLog.detail }).from(accessLog).all()
  const taskId = (text: string) => db.select().from(hygieneTasks).all().find(task => task.text === text && task.facilityId === 1)!.id

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    setPin(db, 1, anna, '111111')
    setPin(db, 1, berta, '222222')
    tablet = addUser(db, 'tablet', 'terminal')
    leitung = addUser(db, 'leitung', 'admin')
  })

  it('opens with name and PIN, logs the opening only, ticks as that person and closes again', async () => {
    const call = browser(tablet)
    expect(await codeOf(call('view'))).toBe('hygiene_locked')
    const opened = await call<HygieneTabletDto>('open', { body: { employeeId: berta, pin: '222222' } })
    expect(opened.name).toBe('Berta')
    expect(db.select().from(terminalUnlocks).all()).toEqual([])
    const ticked = await call<HygieneTabletDto>('tick', { body: { taskId: taskId('Türgriffe desinfizieren') } })
    const tick = ticked.areas[0]!.tasks.find(task => task.text === 'Türgriffe desinfizieren')!.ticks[0]!
    expect(tick).toMatchObject({ name: 'Berta', canUndo: true })
    expect(db.select({ employeeId: hygieneTicks.employeeId, text: hygieneTicks.taskText }).from(hygieneTicks).all())
      .toEqual([{ employeeId: berta, text: 'Türgriffe desinfizieren' }])
    await call('undo', { params: { id: String(tick.id) } })
    // Taken back: kept with who and when, shown nowhere.
    expect(db.select({ removedBy: hygieneTicks.removedByEmployeeId }).from(hygieneTicks).all()).toEqual([{ removedBy: berta }])
    expect((await call<HygieneTabletDto>('view')).areas[0]!.tasks.find(task => task.text === 'Türgriffe desinfizieren')!.ticks).toEqual([])
    expect(log()).toEqual([{ action: 'access.tabletOpen', actor: 'Berta', detail: 'Hygieneplan geöffnet (Name und PIN)' }])
    // A copy of the session from before closing (written back by a request running at the same time) stays closed.
    const stale = structuredClone(session(call))
    await call('lock')
    expect(await codeOf(call('view'))).toBe('hygiene_locked')
    expect(db.select().from(hygieneSessions).all()).toEqual([])
    restore(call, stale)
    expect(await codeOf(call('view'))).toBe('hygiene_locked')
    expect(await codeOf(call('tick', { body: { taskId: taskId('Geländer desinfizieren') } }))).toBe('hygiene_locked')
  })

  it('refuses a wrong PIN (logged) and keeps the plan closed', async () => {
    const call = browser(tablet)
    expect(await codeOf(call('open', { body: { employeeId: berta, pin: '999999' } }))).toBe('pin_invalid')
    expect(log().map(row => [row.action, row.detail])).toEqual([['access.tabletUnlockFailed', 'Hygieneplan, falsche PIN']])
    expect(await codeOf(call('view'))).toBe('hygiene_locked')
  })

  it('refuses an account that is no tablet, and a person of another facility', async () => {
    expect(await codeOf(browser(leitung)('open', { body: { employeeId: berta, pin: '222222' } }))).not.toBeNull()
    expect(await codeOf(browser(leitung)('view'))).not.toBeNull()
    const hort = addFacility(db, 'Hort')
    const fremde = addEmployee(db, 'Fremde', { facilityId: hort })
    setPin(db, hort, fremde, '333333')
    expect(await codeOf(browser(tablet)('open', { body: { employeeId: fremde, pin: '333333' } }))).toBe('employee_not_found')
    expect(log()).toEqual([])
  })

  it('ends an unlock of someone else left on the start page', async () => {
    const terminal = { id: tablet.id, facilityId: 1 }
    const token = unlockChildren(db, terminal, anna, '111111').token
    await browser(tablet)('open', { body: { employeeId: berta, pin: '222222' } })
    expect(tabletUnlockStatus(db, terminal, token).unlocked).toBe(false)
  })
})
