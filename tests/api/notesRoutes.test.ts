import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { createNote } from '../../server/services/facilityNotes'
import { saveBundleOverride, saveRoleBundle } from '../../server/services/permissions'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { NotesDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The notes routes called as Nitro would (the auto-imported helpers stubbed, the guards the real ones of
 * server/utils/auth.ts), since „Notizen: lesen“ is a switch (2026-12-03): an account of a role without it, or with it
 * taken away as an exception, is refused (403 forbidden) for reading and writing; the tablet still reads the notes, also
 * while such a person has unlocked it.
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
let create: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireUser', auth.requireUser)
  vi.stubGlobal('requirePermission', auth.requirePermission)
  list = (await import('../../server/api/notes/index.get')).default as Handler
  create = (await import('../../server/api/notes/index.post')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, request: { token?: string; body?: unknown } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: request.token ? { childUnlock: request.token } : undefined },
    query: {},
    body: request.body,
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

const texts = async (user: SessionUser, token?: string) => ((await call(list, user, { token })) as NotesDto).current.map(note => note.text)

describe('the notes routes with „Notizen: lesen“ as a switch', () => {
  let anna: number
  let annaUser: SessionUser
  let lead: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    annaUser = addUser(db, 'anna', 'observer', anna)
    lead = addUser(db, 'gl', 'group_lead', addEmployee(db, 'Gerda'))
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    createNote(db, leitung as SessionUser & { facilityId: number }, { groupId: null, validUntil: null, text: 'Elternabend', audience: ['admin', 'group_lead', 'staff', 'tablet'] })
  })

  it('let every role read by default', async () => {
    for (const user of [annaUser, lead, leitung, tablet]) expect(await texts(user), user.username).toEqual(['Elternabend'])
  })

  it('refuse reading and writing (403) when the role has it switched off; the Leitung and the tablet keep reading', async () => {
    saveRoleBundle(db, 'observer', 'notesView', false)
    saveRoleBundle(db, 'group_lead', 'notesView', false)
    saveRoleBundle(db, 'group_lead', 'notesWrite', false)
    expect(await refusal(() => call(list, annaUser))).toEqual([403, 'forbidden'])
    expect(await refusal(() => call(list, lead))).toEqual([403, 'forbidden'])
    const body = { groupId: null, validUntil: null, text: 'Neu', audience: ['admin', 'group_lead', 'staff', 'tablet'] }
    expect(await refusal(() => call(create, lead, { body }))).toEqual([403, 'forbidden'])
    expect(await texts(leitung)).toEqual(['Elternabend'])
    expect(await texts(tablet)).toEqual(['Elternabend'])
    // Unlocked by Anna (whose role cannot read the notes), the tablet still shows them: it reads with its own access.
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, anna, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, anna, '111111').token
    expect(await texts(tablet, token)).toEqual(['Elternabend'])
  })

  it('refuse one person whose reading was taken away as an exception', async () => {
    saveBundleOverride(db, leitung.id, 'notesView', 'revoke')
    expect(await refusal(() => call(list, leitung))).toEqual([403, 'forbidden'])
    expect(await texts(annaUser)).toEqual(['Elternabend'])
  })
})
