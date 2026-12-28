import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { childConsentAnswers } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { listConsentQuestions } from '../../server/services/childConsents'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { SessionUser } from '../../shared/types/api'
import { questionId } from '../helpers/consents'
import { addChild, addEmployee, addGroup, addUser, allowChildEditing, createTestDb } from '../helpers/fixtures'

/**
 * „Mama / Papa“ behind a ja, through the routes as Nitro calls them (the auto-imported helpers stubbed, the guards the
 * real ones of server/utils/auth.ts): the ticks go with the same right as the answers (children.edit; at the tablet the
 * person who unlocked it, with „eintragen und Akten ändern“), and the switch per question with the settings right.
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

let consentsRoute: Handler
let questionRoute: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  consentsRoute = (await import('../../server/api/children/[id]/consents.put')).default as Handler
  questionRoute = (await import('../../server/api/child-consent-questions/[id].put')).default as Handler
}, 60_000)

function call(handler: Handler, user: SessionUser, id: number, body: unknown, token?: string) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: token ? { childUnlock: token } : undefined },
    params: { id: String(id) }, body,
  }
  return handler(event as unknown as H3Event)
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

describe('Mama / Papa through the routes', () => {
  let leitung: SessionUser
  let tablet: SessionUser
  let staff: SessionUser
  let editor: SessionUser
  let staffEmployee: number
  let editorEmployee: number
  let childId: number
  let whatsapp: number
  const ticks = () => db.select({ value: childConsentAnswers.value, mother: childConsentAnswers.mother, father: childConsentAnswers.father })
    .from(childConsentAnswers).where(eq(childConsentAnswers.childId, childId)).all()
  const body = (mother: boolean, father: boolean) => ({ answers: [{ questionId: whatsapp, value: true, mother, father }] })
  const unlock = (employeeId: number, pin: string) => unlockChildren(db, { id: tablet.id, facilityId: 1 }, employeeId, pin).token

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    const bears = addGroup(db, 1, 'Bären')
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    staffEmployee = addEmployee(db, 'Mia', { groupId: bears })
    editorEmployee = addEmployee(db, 'Eva', { groupId: bears })
    staff = addUser(db, 'mia', 'observer', staffEmployee)
    editor = addUser(db, 'eva', 'observer', editorEmployee)
    allowChildEditing(db, editor.id)
    setPin(db, 1, staffEmployee, '111111')
    setPin(db, 1, editorEmployee, '222222')
    childId = addChild(db, 1, { firstName: 'Lena', lastName: 'Sonne', groupId: bears })
    whatsapp = questionId(db, 1, 'whatsappContact')
  })

  it('lets the Leitung set the ticks in the office', async () => {
    expect(await call(consentsRoute, leitung, childId, body(true, false))).toEqual({ ok: true })
    expect(ticks()).toEqual([{ value: true, mother: true, father: false }])
  })

  it('lets the tablet set them when unlocked by a person who may change records, as for the answers', async () => {
    expect(await call(consentsRoute, tablet, childId, body(false, true), unlock(editorEmployee, '222222'))).toEqual({ ok: true })
    expect(ticks()).toEqual([{ value: true, mother: false, father: true }])
  })

  it('refuses the locked tablet, the tablet unlocked without the right and a Mitarbeiter account; nothing is stored', async () => {
    expect(await refusal(() => call(consentsRoute, tablet, childId, body(true, true)))).not.toBeNull()
    expect(await refusal(() => call(consentsRoute, tablet, childId, body(true, true), unlock(staffEmployee, '111111'))))
      .toMatchObject({ status: 403 })
    expect(await refusal(() => call(consentsRoute, staff, childId, body(true, true)))).toEqual({ status: 403, code: 'children_tablet_only' })
    expect(ticks()).toEqual([])
  })

  it('lets only the settings right switch „Mama / Papa auswählen“ of a question', async () => {
    const artwork = listConsentQuestions(db, 1).find(question => question.builtinKey === 'artworkDisplay')!
    const input = { text: artwork.text, short: artwork.short, area: artwork.area, parentsChoice: true }
    expect(await refusal(() => call(questionRoute, staff, artwork.id, input))).toMatchObject({ status: 403 })
    expect(await refusal(() => call(questionRoute, tablet, artwork.id, input, unlock(editorEmployee, '222222')))).toMatchObject({ status: 403 })
    expect(await call(questionRoute, leitung, artwork.id, input)).toMatchObject({ id: artwork.id, parentsChoice: true })
  })
})
