import { eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeDocuments, signRequestRecipients, signUnlocks, templateCategories } from '../../server/db/schema'
import type { UploadPart } from '../../server/lib/documentHttp'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { uploadTemplate, type TemplateActor } from '../../server/services/printTemplates'
import { createSignRequest, type SignSender } from '../../server/services/signRequests'
import { createCategory } from '../../server/services/templateCategories'
import { setPin } from '../../server/services/terminal'
import type { MySignRequestsDto, SessionUser } from '../../shared/types/api'
import { fillablePdf } from '../helpers/fillablePdf'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Zu unterschreiben“ at the tablet: after „Unterschreiben“ or „Nicht unterschreiben“ the sign unlock stays, so the person
 * signs the next request without a new PIN. It ends with „Fertig“ (lock), 3 minutes without use, 10 minutes after the
 * PIN or another person's PIN. Called as Nitro would (see tests/api/tabletOtherPerson.test.ts): the auto-imported
 * helpers are stubbed, the guards real; the multipart body is handed over as parts.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

vi.mock('../../server/lib/documentHttp', async (original) => ({
  ...(await original<typeof import('../../server/lib/documentHttp')>()),
  readUploadParts: async (event: FakeEvent) => event.parts,
}))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { signUnlock?: string } }
  params: unknown
  body: unknown
  parts: UploadPart[]
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('signUnlockToken', auth.signUnlockToken)
  vi.stubGlobal('storeSignUnlockToken', async (event: FakeEvent, token: string) => {
    secure.signUnlock = token
    event.session.secure = secure
  })
  routes.unlock = (await import('../../server/api/terminal/sign-requests/unlock.post')).default as Handler
  routes.list = (await import('../../server/api/terminal/sign-requests/index.get')).default as Handler
  routes.sign = (await import('../../server/api/terminal/sign-requests/[id]/sign.post')).default as Handler
  routes.decline = (await import('../../server/api/terminal/sign-requests/[id]/decline.post')).default as Handler
  routes.lock = (await import('../../server/api/terminal/sign-requests/lock.post')).default as Handler
})

/** The tablet's session (server-only part): the sign unlock token the unlock stored. */
let secure: { signUnlock?: string } = {}
let tablet: SessionUser

function call(name: string, options: { id?: number; body?: unknown; parts?: UploadPart[] } = {}) {
  const event: FakeEvent = {
    headers: { 'content-length': '1000' },
    context: {},
    session: { user: { id: tablet.id }, loggedInAt: new Date().toISOString(), secure },
    params: { id: options.id },
    body: options.body,
    parts: options.parts ?? [],
  }
  return routes[name]!(event as unknown as H3Event)
}
const signedParts = (): UploadPart[] =>
  [{ name: 'file', filename: 'Unterschrieben.pdf', type: 'application/pdf', data: Buffer.concat([fillablePdf(), Buffer.from('% signed\n')]) }]
const open = async () => ((await call('list')) as MySignRequestsDto).requests.map(request => request.recipientId)
const locked = (promise: Promise<unknown>) => expect(promise).rejects.toMatchObject({ code: 'sign_locked' })

const NOW = new Date('2026-11-24T09:00:00.000Z')
const at = (seconds: number) => vi.setSystemTime(new Date(NOW.getTime() + seconds * 1000))

describe('the tablet stays unlocked for signing after each request until „Fertig“', () => {
  let anna: number
  let ben: number
  let requests: number[]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    db = createTestDb()
    secure = {}
    anna = addEmployee(db, 'Anna Probe')
    ben = addEmployee(db, 'Ben Beispiel')
    setTimeTrackingFrom(db, 1, '2026-10-01')
    setPin(db, 1, anna, '123456')
    setPin(db, 1, ben, '654321')
    tablet = addUser(db, 'tablet', 'terminal')
    const admin = addUser(db, 'leitung', 'admin')
    const sender: SignSender = { id: admin.id, role: admin.role, permissions: admin.permissions, facilityId: 1 }
    db.delete(templateCategories).run()
    const actor: TemplateActor = { ...sender }
    const categoryId = createCategory(db, actor, { name: 'Personal', audience: ['admin', 'group_lead', 'staff', 'tablet'] })
    for (const title of ['Belehrung', 'Datenschutz', 'Hygiene']) {
      const templateId = uploadTemplate(db, actor, { title, categoryId, scope: 'facility' }, { data: fillablePdf(), filename: 'b.pdf' }, NOW)
      createSignRequest(db, sender, {
        title, sourceKind: 'template', sourceId: templateId, recipientIds: title === 'Belehrung' ? [anna, ben] : [anna], folder: 'qualifications', dueDate: null, note: '',
      }, null, NOW)
    }
    requests = db.select().from(signRequestRecipients).where(eq(signRequestRecipients.employeeId, anna)).all().map(row => row.id)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('signs and declines one request after the other with one PIN, until „Fertig“ locks', async () => {
    await call('unlock', { body: { employeeId: anna, pin: '123456' } })
    expect(await open()).toEqual(requests)
    at(30)
    await call('sign', { id: requests[0], parts: signedParts() })
    // Still unlocked: the list shows the rest at once.
    expect(await open()).toEqual(requests.slice(1))
    at(60)
    await call('sign', { id: requests[1], parts: signedParts() })
    at(90)
    await call('decline', { id: requests[2], body: { reason: 'Falsche Fassung' } })
    expect(await open()).toEqual([])
    expect(db.select().from(signUnlocks).all()).toHaveLength(1)
    // Both signed copies went into Anna's personnel file; Ben's request of the same title is untouched.
    expect(db.select({ employeeId: employeeDocuments.employeeId }).from(employeeDocuments).all()).toEqual([{ employeeId: anna }, { employeeId: anna }])
    expect(db.select({ status: signRequestRecipients.status }).from(signRequestRecipients).where(eq(signRequestRecipients.employeeId, ben)).all())
      .toEqual([{ status: 'open' }])
    // „Fertig“: locked.
    await call('lock')
    expect(db.select().from(signUnlocks).all()).toEqual([])
    await locked(call('list'))
  })

  it('declining first keeps the unlock as well', async () => {
    await call('unlock', { body: { employeeId: anna, pin: '123456' } })
    await call('decline', { id: requests[0], body: { reason: 'Frage an die Leitung' } })
    await call('sign', { id: requests[1], parts: signedParts() })
    expect(await open()).toEqual([requests[2]])
  })

  it('a sign counts as use: 3 minutes without use after it lock, 10 minutes after the PIN at the latest', async () => {
    await call('unlock', { body: { employeeId: anna, pin: '123456' } })
    at(170)
    await call('sign', { id: requests[0], parts: signedParts() })
    // 4 minutes after the PIN (past the idle time), but only 70 seconds after signing: still open.
    at(240)
    expect(await open()).toEqual(requests.slice(1))
    // 3 minutes and more without use: over.
    at(240 + 181)
    await locked(call('sign', { id: requests[1], parts: signedParts() }))
    expect(db.select().from(signUnlocks).all()).toEqual([])

    // Used all along, still at most 10 minutes after the PIN.
    at(1000)
    await call('unlock', { body: { employeeId: anna, pin: '123456' } })
    for (let second = 1120; second < 1000 + 600; second += 120) {
      at(second)
      await call('list')
    }
    at(1000 + 601)
    await locked(call('decline', { id: requests[1], body: { reason: 'zu spät' } }))
  })

  it('another person\'s PIN still ends it', async () => {
    await call('unlock', { body: { employeeId: anna, pin: '123456' } })
    await call('sign', { id: requests[0], parts: signedParts() })
    const annas = secure.signUnlock
    await call('unlock', { body: { employeeId: ben, pin: '654321' } })
    secure.signUnlock = annas
    await locked(call('sign', { id: requests[1], parts: signedParts() }))
  })
})
