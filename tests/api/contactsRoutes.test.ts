import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { createContact, listContacts } from '../../server/services/contacts'
import { saveBundleOverride, saveRoleBundle } from '../../server/services/permissions'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { ContactInput, ContactsDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addGroup, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The contacts routes called as Nitro would (the auto-imported helpers stubbed, the guards the real ones of
 * server/utils/auth.ts), since „Kontakte: ansehen“ is a switch (2026-12-04): an account of a role without it, or with it
 * taken away as an exception, is refused (403 forbidden) for the address book and its count for the menu; the tablet
 * still shows the contacts marked for the team, also while such a person has unlocked it.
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
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let list: Handler
let staffCount: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  vi.stubGlobal('withHomeGroup', (await import('../../server/utils/documentReader')).withHomeGroup)
  list = (await import('../../server/api/contacts/index.get')).default as Handler
  staffCount = (await import('../../server/api/contacts/staff-count.get')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, token?: string) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: token ? { childUnlock: token } : undefined },
    query: {},
    body: undefined,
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

const NOW = new Date('2026-12-04T09:00:00.000Z')
const contact = (overrides: Partial<ContactInput>): ContactInput => ({
  organisation: '', person: '', role: '', phone: '', mobile: '', email: '', street: '', postalCode: '', city: '',
  website: '', note: '', audience: ['admin', 'group_lead', 'staff', 'tablet'], ...overrides,
})
const organisations = async (user: SessionUser, token?: string) =>
  ((await call(list, user, token)) as ContactsDto).contacts.map(entry => entry.organisation).sort()

describe('the contacts routes with „Kontakte: ansehen“ as a switch', () => {
  let anna: number
  let annaUser: SessionUser
  let lead: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser

  beforeEach(() => {
    db = createTestDb()
    const baeren = addGroup(db, 1, 'Bären')
    anna = addEmployee(db, 'Anna', { groupId: baeren })
    annaUser = addUser(db, 'anna', 'observer', anna)
    lead = addUser(db, 'gl', 'group_lead', addEmployee(db, 'Gerda'))
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    const actor = { ...leitung, facilityId: 1 }
    const schools = listContacts(db, actor).categories.find(category => category.name === 'Schulen')!.id
    createContact(db, actor, contact({ categoryId: schools, organisation: 'Grundschule Süd' }), NOW)
    createContact(db, actor, contact({ categoryId: schools, organisation: 'Steuerbüro', audience: ['admin'] }), NOW)
    createContact(db, actor, contact({ categoryId: schools, organisation: 'Kita Bären', groupTargets: [{ facilityId: 1, groupIds: [baeren] }] }), NOW)
  })

  it('let every role read by default (the Leitung all of them, the others those for the staff and their group)', async () => {
    expect(await organisations(leitung)).toEqual(['Grundschule Süd', 'Kita Bären', 'Steuerbüro'])
    expect(await organisations(annaUser)).toEqual(['Grundschule Süd', 'Kita Bären'])
    for (const user of [lead, tablet]) expect(await organisations(user), user.username).toEqual(['Grundschule Süd'])
    expect(await call(staffCount, annaUser)).toEqual({ count: 2 })
    expect(await call(staffCount, lead)).toEqual({ count: 1 })
  })

  it('refuse the address book and the count (403) when the role has it switched off; the others and the tablet keep it', async () => {
    saveRoleBundle(db, 'observer', 'contactsView', false)
    saveRoleBundle(db, 'admin', 'contactsView', false)
    saveRoleBundle(db, 'admin', 'contactsManage', false)
    for (const user of [annaUser, leitung]) {
      expect(await refusal(() => call(list, user)), user.username).toEqual([403, 'forbidden'])
      expect(await refusal(() => call(staffCount, user)), user.username).toEqual([403, 'forbidden'])
    }
    expect(await organisations(lead)).toEqual(['Grundschule Süd'])
    expect(await organisations(tablet)).toEqual(['Grundschule Süd'])
    // Unlocked by Anna (whose role cannot see the contacts), the tablet still shows them: it reads with its own access,
    // and adds those for Anna's home group as with every unlock (ruled 2026-12-04, BETRIEB §28, tabletAbilities homeGroup).
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, anna, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, anna, '111111').token
    expect(await organisations(tablet, token)).toEqual(['Grundschule Süd', 'Kita Bären'])
  })

  it('refuse one person whose reading was taken away as an exception', async () => {
    saveBundleOverride(db, lead.id, 'contactsView', 'revoke')
    expect(await refusal(() => call(list, lead))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call(staffCount, lead))).toEqual([403, 'forbidden'])
    expect(await organisations(annaUser)).toEqual(['Grundschule Süd', 'Kita Bären'])
  })
})
