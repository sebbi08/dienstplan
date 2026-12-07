import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { childDocuments } from '../../server/db/schema'
import { pendingGroupChange } from '../../server/services/childGroupChanges'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addGroup, addUser, createTestDb, documentTypeId } from '../helpers/fixtures'

/**
 * „Gruppenwechsel planen“ / „ändern“ through their routes, called as Nitro would (the auto-imported helpers stubbed,
 * the guards the real ones of server/utils/auth.ts): the documents chosen per category (`reviewDocumentIds`) pass the
 * request schema and reach the planned change.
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
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let plan: Handler
let update: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser'] as const) vi.stubGlobal(name, auth[name])
  plan = (await import('../../server/api/children/[id]/group-change.post')).default as Handler
  update = (await import('../../server/api/child-group-changes/[id].put')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, id: number, body: unknown): H3Event {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    params: { id: String(id) }, query: {}, body,
  }
  return event as unknown as H3Event
}

const KEEP = { contacts: true, health: true, consents: true, documents: false, careType: true, keyEducator: true }

describe('the routes of „Gruppenwechsel planen“ with documents chosen per category', () => {
  let leitung: SessionUser
  let childId: number
  let mice: number
  let attest: number
  let contract: number

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    const bears = addGroup(db, 1, 'Bären')
    mice = addGroup(db, 1, 'Mäuse')
    childId = addChild(db, 1, { groupId: bears })
    const document = (type: string, title: string) => db.insert(childDocuments).values({
      childId, documentTypeId: documentTypeId(db, 1, type), title, mimeType: 'application/pdf', size: 4, data: Buffer.from('%PDF'),
      uploadedAt: '2026-01-01T00:00:00.000Z',
    }).returning({ id: childDocuments.id }).get().id
    attest = document('Ärztliches Attest', 'Attest Sport')
    contract = document('Betreuungsvertrag', 'Vertrag')
  })

  it('stores the unticked documents of a new change and of a changed one (the schema passes them on)', async () => {
    await plan(eventOf(leitung, childId, { groupId: mice, date: '2099-03-01', keep: KEEP, reviewDocumentIds: [attest] }))
    const planned = pendingGroupChange(db, childId)!
    expect(planned).toMatchObject({ keep: { documents: false }, reviewDocumentIds: [attest] })

    await update(eventOf(leitung, planned.id, { groupId: mice, date: '2099-03-02', keep: KEEP, reviewDocumentIds: [contract, attest] }))
    expect(pendingGroupChange(db, childId)).toMatchObject({ date: '2099-03-02', reviewDocumentIds: [contract, attest] })

    // Without a list the change is one for the whole section, as before.
    await update(eventOf(leitung, planned.id, { groupId: mice, date: '2099-03-02', keep: KEEP }))
    expect(pendingGroupChange(db, childId)).toMatchObject({ keep: { documents: false }, reviewDocumentIds: null })
  })

  it('refuses a list that is not one of ids (400)', async () => {
    const refused = await plan(eventOf(leitung, childId, { groupId: mice, date: '2099-03-01', keep: KEEP, reviewDocumentIds: ['x'] }))
      .then(() => null, (error: unknown) => error)
    expect(refused).toBeTruthy()
    expect(pendingGroupChange(db, childId)).toBeNull()
  })
})
