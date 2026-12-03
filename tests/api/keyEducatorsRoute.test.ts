import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { KeyEducatorsDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The tab „Bezugserzieher“ (GET /api/children/key-educators), called as Nitro would (the auto-imported helpers stubbed,
 * the guards the real ones of server/utils/auth.ts): whoever sees the children list with the own account gets it, in
 * the groups the list shows; a Mitarbeiter account, a person with „Nur Kinderzahlen“ and the tablet (also unlocked by
 * the Leitung) never; children of another facility are never in it.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
}
type Handler = (event: H3Event) => Promise<unknown>

let handler: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  handler = (await import('../../server/api/children/key-educators.get')).default as Handler
}, 60_000)

function call(user: SessionUser, token?: string) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: token ? { childUnlock: token } : undefined },
  }
  return handler(event as unknown as H3Event) as Promise<KeyEducatorsDto>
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

const childNames = (dto: KeyEducatorsDto) => dto.educators.flatMap(block => [...block.current, ...block.upcoming].map(child => child.lastName))

describe('GET /api/children/key-educators', () => {
  let leitung: SessionUser
  let tablet: SessionUser
  let anna: number
  let bears: number
  let owls: number

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    bears = addGroup(db, 1, 'Bären')
    owls = addGroup(db, 1, 'Eulen')
    anna = addEmployee(db, 'Anna', { groupId: bears })
    addChild(db, 1, { lastName: 'Baer', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Eule', groupId: owls, keyEducatorId: anna })
  })

  it('gives the Leitung every Bezugserzieher of the facility', async () => {
    const dto = await call(leitung)
    expect(dto.educators.map(block => block.name)).toEqual(['Anna'])
    expect(childNames(dto).sort()).toEqual(['Baer', 'Eule'])
  })

  it('gives a Gruppenleitung only the children of her groups, as the list', async () => {
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: owls }))
    expect(childNames(await call(lead))).toEqual(['Eule'])
  })

  it('refuses a Mitarbeiter account (children only at the tablet) and a person with „Nur Kinderzahlen“', async () => {
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia'))
    expect(await refusal(() => call(staff))).toEqual({ status: 403, code: 'children_tablet_only' })
    const gina = addEmployee(db, 'Gina')
    const lead = addUser(db, 'gina', 'group_lead', gina)
    db.update(employees).set({ countsOnly: true }).where(eq(employees.id, gina)).run()
    expect(await refusal(() => call(lead))).toEqual({ status: 403, code: 'children_tablet_only' })
  })

  it('refuses the tablet, locked and also unlocked by a Leitung', async () => {
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    // An office-only page (guard option `office`): the tablet is refused before any unlock is looked at.
    expect(await refusal(() => call(tablet))).toEqual({ status: 403, code: 'forbidden' })
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    expect(await refusal(() => call(tablet, token))).toEqual({ status: 403, code: 'forbidden' })
  })

  it('never lists children of another facility, also for the Leitung there', async () => {
    const krippe = addFacility(db, 'Krippe')
    addChild(db, krippe, { lastName: 'Fremd', keyEducatorId: anna })
    expect(childNames(await call(leitung))).not.toContain('Fremd')
    const other = await call(addUser(db, 'leitung2', 'admin', null, krippe))
    expect(other.educators).toEqual([])
    expect(other.gone.current.map(child => child.lastName)).toEqual(['Fremd'])
  })
})
