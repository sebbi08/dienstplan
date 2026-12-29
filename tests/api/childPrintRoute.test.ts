import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { childContacts, children, employees } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { addContact } from '../../server/services/childContacts'
import { setReadAccess } from '../../server/services/groupReadAccess'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { ChildPrintDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'

/**
 * „Kinderakte drucken“ (GET /api/children/:id/print), called as Nitro would (the auto-imported helpers stubbed, the
 * guards the real ones of server/utils/auth.ts): who reads the record with the own account in the office gets the
 * sheet; a Mitarbeiter account, a person with „Nur Kinderzahlen“ and the tablet (also unlocked by the Leitung) never; a
 * child of another facility is 404.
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
// As h3 does: a query the schema refuses is 400 „Validation Error“ with the schema's issues as data.
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => {
  try {
    return parse(event.query)
  }
  catch (error) {
    throw Object.assign(new Error('Validation Error'), { statusCode: 400, statusMessage: 'Validation Error', data: error })
  }
})
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  query: Record<string, string>
}
type Handler = (event: H3Event) => Promise<unknown>

let handler: Handler
/** The record itself (GET /api/children/:id): the printout must follow its read rights exactly. */
let recordHandler: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  handler = (await import('../../server/api/children/[id]/print.get')).default as Handler
  recordHandler = (await import('../../server/api/children/[id].get')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, id: number, options: { token?: string; sections?: string } = {}): H3Event {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    params: { id: String(id) }, query: options.sections === undefined ? {} : { sections: options.sections },
  }
  return event as unknown as H3Event
}
function call(user: SessionUser, id: number, options: { token?: string; sections?: string } = {}) {
  return handler(eventOf(user, id, options)) as Promise<ChildPrintDto>
}
const readRecord = (user: SessionUser, id: number) => recordHandler(eventOf(user, id))

async function refusal(run: () => Promise<unknown>): Promise<{ status?: number; code: string } | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return { status: refused.statusCode, code: refused.code ?? refused.data?.code ?? 'unknown' }
  }
}

describe('GET /api/children/:id/print', () => {
  let leitung: SessionUser
  let tablet: SessionUser
  let childId: number
  const unlock = (employeeId: number, pin: string) => unlockChildren(db, { id: tablet.id, facilityId: 1 }, employeeId, pin).token

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne' })
    addContact(db, asChildViewer(leitung), 1, childId, {
      name: 'Bernd', relation: 'Vater', phoneHome: '', phoneMobile: '0160 999', phoneWork: '', isGuardian: false, mayPickUp: false,
      emergencyRank: null, contactBan: true, contactBanNote: 'Gerichtsbeschluss', note: '',
    }, '2026-12-01')
  })

  it('gives the Leitung the chosen sections, the contact ban without numbers', async () => {
    const sheet = await call(leitung, childId, { sections: 'contacts,health' })
    expect(sheet).toMatchObject({ firstName: 'Mia', sections: ['contacts', 'health'], master: null, contactBans: [{ name: 'Bernd', note: 'Gerichtsbeschluss' }] })
    expect(sheet.contacts).toEqual([])
    expect(JSON.stringify(sheet)).not.toContain('0160 999')
    expect((await call(leitung, childId)).sections).toEqual(['master', 'contacts', 'health', 'family', 'consents', 'notes', 'school'])
  })

  it('refuses unknown or malformed sections with 400 (invalid_sections)', async () => {
    for (const sections of ['documents', 'master,', 'master;health', 'meetings,master']) {
      const refused = await call(leitung, childId, { sections }).then(() => null, (error: { statusCode?: number; data?: unknown }) => error)
      expect(refused?.statusCode, sections).toBe(400)
      expect(JSON.stringify(refused?.data), sections).toContain('invalid_sections')
    }
  })

  it('prints a child of a group the Gruppenleitung may only read, and refuses a hidden group – exactly as the record', async () => {
    const bears = addGroup(db, 1, 'Bären')
    const foxes = addGroup(db, 1, 'Füchse')
    const owls = addGroup(db, 1, 'Eulen')
    setReadAccess(db, 1, bears, [foxes])
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: bears }))
    const readOnly = addChild(db, 1, { firstName: 'Ben', groupId: foxes })
    const hidden = addChild(db, 1, { firstName: 'Ida', groupId: owls })
    // Read-only group: the record opens (not editable), so the printout too.
    expect(await refusal(() => readRecord(lead, readOnly))).toBeNull()
    expect((await call(lead, readOnly, { sections: 'master' })).master!.groupName).toBe('Füchse')
    // A group it does not see: 404 for the record and for the printout alike.
    expect(await refusal(() => readRecord(lead, hidden))).toEqual({ status: 404, code: 'child_not_found' })
    expect(await refusal(() => call(lead, hidden))).toEqual({ status: 404, code: 'child_not_found' })
  })

  it('refuses a Mitarbeiter account (no record rights with the own account)', async () => {
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    expect(await refusal(() => call(staff, childId))).toEqual({ status: 403, code: 'children_tablet_only' })
  })

  it('refuses a Gruppenleitung with „Nur Kinderzahlen“', async () => {
    const gina = addEmployee(db, 'Gina')
    const lead = addUser(db, 'gina', 'group_lead', gina)
    expect((await call(lead, childId)).firstName).toBe('Mia')
    db.update(employees).set({ countsOnly: true }).where(eq(employees.id, gina)).run()
    expect(await refusal(() => call(lead, childId))).toEqual({ status: 403, code: 'children_tablet_only' })
  })

  it('refuses the tablet, locked and also unlocked by a Leitung', async () => {
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    // An office-only page (guard option `office`): the tablet is refused before any unlock is looked at.
    expect(await refusal(() => call(tablet, childId))).toEqual({ status: 403, code: 'forbidden' })
    expect(await refusal(() => call(tablet, childId, { token: unlock(lea, '111111') }))).toEqual({ status: 403, code: 'forbidden' })
  })

  it('never sends Geburtsort, Staatsangehörigkeit or „Eltern sind“ to a Gruppenleitung or the unlocked tablet', async () => {
    db.update(children).set({ birthPlace: 'GEHEIM-Ort', nationality: 'GEHEIM-Land', parentsStatus: 'widowed', familyLanguage: 'Türkisch', familyNote: 'GEHEIM-Familie', careRequest: 'GEHEIM-Wunsch' })
      .where(eq(children.id, childId)).run()
    db.update(childContacts).set({ address: 'GEHEIM-Weg', occupation: 'GEHEIM-Beruf' }).where(eq(childContacts.childId, childId)).run()
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    expect(JSON.stringify(await readRecord(leitung, childId))).toContain('GEHEIM-Land')
    const answers = [
      await readRecord(lead, childId), await call(lead, childId), await recordHandler(eventOf(tablet, childId, { token: unlock(lea, '111111') })),
    ]
    for (const answer of answers) {
      expect(JSON.stringify(answer)).toContain('Türkisch')
      for (const secret of ['GEHEIM', 'widowed']) expect(JSON.stringify(answer), secret).not.toContain(secret)
    }
  })

  it('answers 404 for a child of another facility', async () => {
    const foreign = addChild(db, addFacility(db, 'Krippe'))
    expect(await refusal(() => call(leitung, foreign))).toEqual({ status: 404, code: 'child_not_found' })
  })
})
