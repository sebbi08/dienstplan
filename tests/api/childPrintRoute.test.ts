import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { addContact } from '../../server/services/childContacts'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { ChildPrintDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'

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
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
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
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  handler = (await import('../../server/api/children/[id]/print.get')).default as Handler
}, 60_000)

function call(user: SessionUser, id: number, options: { token?: string; sections?: string } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    params: { id: String(id) }, query: options.sections === undefined ? {} : { sections: options.sections },
  }
  return handler(event as unknown as H3Event) as Promise<ChildPrintDto>
}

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
    expect((await call(leitung, childId)).sections).toEqual(['master', 'contacts', 'health', 'consents', 'notes', 'school'])
  })

  it('refuses unknown sections', async () => {
    expect(await refusal(() => call(leitung, childId, { sections: 'documents' }))).not.toBeNull()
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
    expect(await refusal(() => call(tablet, childId))).toEqual({ status: 403, code: 'tablet_locked' })
    expect(await refusal(() => call(tablet, childId, { token: unlock(lea, '111111') }))).toEqual({ status: 403, code: 'forbidden' })
  })

  it('answers 404 for a child of another facility', async () => {
    const foreign = addChild(db, addFacility(db, 'Krippe'))
    expect(await refusal(() => call(leitung, foreign))).toEqual({ status: 404, code: 'child_not_found' })
  })
})
