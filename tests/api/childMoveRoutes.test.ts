import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { ChildMovePreviewDto, ChildMovesResponse } from '../../shared/domain/childMoves'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „In andere Einrichtung verschieben“ through its routes, called as Nitro would (the auto-imported helpers stubbed, the
 * guards the real ones of server/utils/auth.ts): only the Träger previews and moves (a Leitung 403, the tablet never);
 * the „Verschiebe-Protokoll“ goes to whoever reads the record in the office (old record: like a child who left), never
 * to the tablet, never for a record of another facility.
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
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let move: Handler
let preview: Handler
let moves: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  move = (await import('../../server/api/children/[id]/facility.put')).default as Handler
  preview = (await import('../../server/api/children/[id]/move-preview.get')).default as Handler
  moves = (await import('../../server/api/children/[id]/moves.get')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, id: number, extra: { query?: Record<string, string>; body?: unknown; token?: string } = {}): H3Event {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: extra.token ? { childUnlock: extra.token } : undefined },
    params: { id: String(id) }, query: extra.query ?? {}, body: extra.body,
  }
  return event as unknown as H3Event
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

describe('the routes of „In andere Einrichtung verschieben“', () => {
  let traeger: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser
  let krippe: number
  let childId: number

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    krippe = addFacility(db, 'Krippe')
    traeger = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne' })
  })

  it('lets the Träger preview and move with a selection; the answer names the new record', async () => {
    const shown = await preview(eventOf(traeger, childId, { query: { facilityId: String(krippe) } })) as ChildMovePreviewDto
    expect(shown).toMatchObject({ targetName: 'Krippe', documents: [], forms: [], meetings: [] })
    const answer = await move(eventOf(traeger, childId, {
      body: { facilityId: krippe, selection: { documentIds: [], formIds: [], meetingIds: [], blocks: ['health'] } },
    })) as { ok: boolean; childId: number }
    expect(answer.ok).toBe(true)
    expect(answer.childId).not.toBe(childId)
    // The protocol keeps the Träger's name; the Leitung of the old facility reads it in the archived record.
    const old = await moves(eventOf(leitung, childId)) as ChildMovesResponse
    expect(old.moves).toMatchObject([{ direction: 'out', toFacilityName: 'Krippe', movedByName: 'traeger' }])
    expect(old.viewerName).toBe('leitung')
  })

  it('refuses the Leitung and the tablet the preview and the move (403), and moves nothing then', async () => {
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    const body = { facilityId: krippe }
    for (const user of [leitung, tablet]) {
      expect(await refusal(() => preview(eventOf(user, childId, { query: { facilityId: String(krippe) }, token }))), user.username).toMatchObject({ status: 403 })
      expect(await refusal(() => move(eventOf(user, childId, { body, token }))), user.username).toMatchObject({ status: 403 })
    }
    expect((await moves(eventOf(traeger, childId)) as ChildMovesResponse).moves).toEqual([])
  })

  it('never shows the protocol at the tablet, nor for a record of another facility, nor the archived one to a Gruppenleitung', async () => {
    const mice = addGroup(db, 1, 'Mäuse')
    const inGroup = addChild(db, 1, { groupId: mice })
    await move(eventOf(traeger, inGroup, { body: { facilityId: krippe } }))
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    expect(await refusal(() => moves(eventOf(tablet, inGroup, { token })))).toEqual({ status: 403, code: 'forbidden' })
    const krippeLeitung = addUser(db, 'krippe-leitung', 'admin', null, krippe)
    expect(await refusal(() => moves(eventOf(krippeLeitung, inGroup)))).toEqual({ status: 404, code: 'child_not_found' })
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: mice }))
    expect(await refusal(() => moves(eventOf(lead, inGroup)))).toEqual({ status: 404, code: 'child_not_found' })
  })
})
