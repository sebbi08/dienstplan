import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { MAX_EMERGENCY_CONTACTS, addEmergencyContact, listEmergencyContacts } from '../../server/services/emergencyContacts'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { EmergencyContactDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The emergency contact routes called as Nitro would: the auto-imported helpers are stubbed, the guards are the real
 * ones of server/utils/auth.ts. The own routes (my/emergency-contacts…) are for an own account only: never the tablet,
 * not even unlocked by the person themselves, and never anybody else's contact.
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
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const OWN_ROUTES = [
  'my/emergency-contacts.get', 'my/emergency-contacts.post', 'my/emergency-contacts/[id].put',
  'my/emergency-contacts/[id].delete', 'my/emergency-contacts/order.post',
] as const
const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireUser', auth.requireUser)
  vi.stubGlobal('requirePermission', auth.requirePermission)
  routes['my/emergency-contacts.get'] = (await import('../../server/api/my/emergency-contacts.get')).default as Handler
  routes['my/emergency-contacts.post'] = (await import('../../server/api/my/emergency-contacts.post')).default as Handler
  routes['my/emergency-contacts/[id].put'] = (await import('../../server/api/my/emergency-contacts/[id].put')).default as Handler
  routes['my/emergency-contacts/[id].delete'] = (await import('../../server/api/my/emergency-contacts/[id].delete')).default as Handler
  routes['my/emergency-contacts/order.post'] = (await import('../../server/api/my/emergency-contacts/order.post')).default as Handler
  routes['employees/[id]/emergency-contacts.post'] = (await import('../../server/api/employees/[id]/emergency-contacts.post')).default as Handler
})

const contact = (name: string) => ({ name, relation: '', phone: '0171 1', phone2: '', note: '' })

function call(name: string, user: SessionUser, request: { token?: string; params?: Record<string, number>; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: request.token ? { childUnlock: request.token } : undefined },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    body: request.body,
  }
  return routes[name]!(event as unknown as H3Event)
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

describe('the own emergency contact routes', () => {
  let anna: number
  let ben: number
  let annaUser: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser
  let bensContact: number

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    ben = addEmployee(db, 'Ben')
    annaUser = addUser(db, 'anna', 'observer', anna)
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    bensContact = addEmergencyContact(db, leitung, 1, ben, contact('Bens Kontakt'))
  })

  it('refuse the tablet (403 forbidden), also unlocked by the person themselves, and change nothing', async () => {
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, anna, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, anna, '111111').token
    const own = addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    const requests = { params: { id: own }, body: contact('X') }
    for (const route of OWN_ROUTES) {
      const body = route === 'my/emergency-contacts/order.post' ? { ids: [own] } : requests.body
      expect(await refusal(() => call(route, tablet, { ...requests, body })), route).toEqual([403, 'forbidden'])
      expect(await refusal(() => call(route, tablet, { ...requests, body, token })), route).toEqual([403, 'forbidden'])
    }
    expect(listEmergencyContacts(db, 1, anna).map(row => row.name)).toEqual(['Max'])
  })

  it('let the employee keep their own, but never touch a colleague\'s contact', async () => {
    const { id } = await call('my/emergency-contacts.post', annaUser, { body: contact(' Max ') }) as { id: number }
    expect((await call('my/emergency-contacts.get', annaUser) as EmergencyContactDto[]).map(row => [row.id, row.name])).toEqual([[id, 'Max']])
    expect(await refusal(() => call('my/emergency-contacts/[id].put', annaUser, { params: { id: bensContact }, body: contact('X') })))
      .toEqual([404, 'emergency_contact_not_found'])
    expect(await refusal(() => call('my/emergency-contacts/[id].delete', annaUser, { params: { id: bensContact } })))
      .toEqual([404, 'emergency_contact_not_found'])
    expect(await refusal(() => call('my/emergency-contacts/order.post', annaUser, { body: { ids: [id, bensContact] } })))
      .toEqual([400, 'invalid_order'])
    expect(await refusal(() => call('my/emergency-contacts/[id].delete', annaUser, { params: { id } }))).toBeNull()
    expect(listEmergencyContacts(db, 1, ben).map(row => row.name)).toEqual(['Bens Kontakt'])
    // An account without a linked employee has no own contacts.
    expect(await refusal(() => call('my/emergency-contacts.post', leitung, { body: contact('X') }))).toEqual([403, 'no_employee'])
  })

  it(`stop at ${MAX_EMERGENCY_CONTACTS} contacts per person, for the employee and for the Leitung`, async () => {
    for (let index = 0; index < MAX_EMERGENCY_CONTACTS; index++) {
      await call('my/emergency-contacts.post', annaUser, { body: contact(`K${index}`) })
    }
    expect(await refusal(() => call('my/emergency-contacts.post', annaUser, { body: contact('Zu viel') })))
      .toEqual([400, 'emergency_contact_limit'])
    expect(await refusal(() => call('employees/[id]/emergency-contacts.post', leitung, { params: { id: anna }, body: contact('Zu viel') })))
      .toEqual([400, 'emergency_contact_limit'])
    expect(listEmergencyContacts(db, 1, anna)).toHaveLength(MAX_EMERGENCY_CONTACTS)
  })

  it('keep facility scoping for the Leitung route', async () => {
    const hort = addFacility(db, 'Hort')
    const hortEmployee = addEmployee(db, 'Hanna', { facilityId: hort })
    expect(await refusal(() => call('employees/[id]/emergency-contacts.post', leitung, { params: { id: hortEmployee }, body: contact('X') })))
      .toEqual([404, 'employee_not_found'])
  })
})
