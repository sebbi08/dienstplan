import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeDocuments, onboardingSignatures } from '../../server/db/schema'
import type { UploadPart } from '../../server/lib/documentHttp'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { startOnboarding } from '../../server/services/onboarding'
import { createOnboardingTemplate } from '../../server/services/onboardingTemplates'
import { lockSigning, unlockForSigning } from '../../server/services/signUnlock'
import { setPin } from '../../server/services/terminal'
import type { MyOnboardingDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'
import { signatureImage } from '../helpers/signatureImage'

/**
 * The Einarbeitungs-Checkliste at the tablet and with the own account, called as Nitro would (see
 * tests/api/tabletSignStay.test.ts): the auto-imported helpers are stubbed, the guards real.
 */
interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { signUnlock?: string } }
  params: unknown
  body: unknown
  parts: UploadPart[]
}
type Handler = (event: H3Event) => Promise<unknown>
let db: Db
const renderHtmlPdf = vi.fn(async () => Buffer.from('%PDF-1.7 test'))
vi.stubGlobal('renderHtmlPdf', renderHtmlPdf)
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

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('requireUser', auth.requireUser)
  vi.stubGlobal('signUnlockToken', auth.signUnlockToken)
  routes['terminal list'] = (await import('../../server/api/terminal/onboarding/index.get')).default as Handler
  routes['terminal sign'] = (await import('../../server/api/terminal/onboarding/[id]/sign.post')).default as Handler
  routes['terminal explainer'] = (await import('../../server/api/terminal/onboarding/[id]/explainer.put')).default as Handler
  routes['terminal decline'] = (await import('../../server/api/terminal/onboarding/[id]/decline.post')).default as Handler
  routes['my list'] = (await import('../../server/api/my/onboarding/index.get')).default as Handler
  routes['my sign'] = (await import('../../server/api/my/onboarding/[id]/sign.post')).default as Handler
})

describe('Einarbeitungs-Checkliste over the routes', () => {
  let tablet: SessionUser
  let tomsAccount: SessionUser
  let lea: number
  let tom: number
  let token: string | undefined

  function call(name: string, user: SessionUser, options: { id?: number; body?: unknown; parts?: UploadPart[] } = {}) {
    const event: FakeEvent = {
      headers: { 'content-length': '1000' }, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: { signUnlock: token } },
      params: { id: options.id }, body: options.body, parts: options.parts ?? [],
    }
    return routes[name]!(event as unknown as H3Event)
  }
  const parts = (explainerId: number | null, fingerprint: string): UploadPart[] => [
    { name: 'fingerprint', data: Buffer.from(fingerprint) },
    { name: 'file', filename: 'Unterschrift.png', type: 'image/png', data: signatureImage() },
    { name: 'explainerId', data: Buffer.from(explainerId === null ? '' : String(explainerId)) },
  ]
  const terminal = () => ({ id: tablet.id, facilityId: 1 })

  beforeEach(() => {
    db = createTestDb()
    token = undefined
    lea = addEmployee(db, 'Lea Neu')
    tom = addEmployee(db, 'Tom Alt')
    setTimeTrackingFrom(db, 1, '2026-10-01')
    setPin(db, 1, lea, '123456')
    setPin(db, 1, tom, '654321')
    tablet = addUser(db, 'tablet', 'terminal')
    const traeger = addUser(db, 'traeger', 'provider')
    tomsAccount = addUser(db, 'tom', 'observer', tom)
    const template = createOnboardingTemplate(db, traeger, 1, { name: 'Alle', steps: [{ section: '', text: 'Rundgang', hint: '' }], requiredTypeId: null, active: true })
    startOnboarding(db, traeger, 1, lea, { templateId: template })
  })

  it('needs the PIN at the tablet, and shows and signs only what is the person\'s', async () => {
    const locked = { code: 'sign_locked' }
    await expect(call('terminal list', tablet)).rejects.toMatchObject(locked)
    token = unlockForSigning(db, terminal(), lea, '123456')
    const { own } = await call('terminal list', tablet) as MyOnboardingDto
    const { id: step, fingerprint } = own!.steps[0]!
    expect(own!.colleagues).toEqual([{ id: tom, name: 'Tom Alt', noAccess: false }])
    await expect(call('terminal sign', tablet, { id: step, parts: parts(tom, 'alt') })).rejects.toMatchObject({ code: 'onboarding_text_changed' })
    await call('terminal explainer', tablet, { id: step, body: { explainerId: tom } })
    await call('terminal sign', tablet, { id: step, parts: parts(null, fingerprint) })
    await expect(call('terminal decline', tablet, { id: step })).rejects.toMatchObject({ code: 'onboarding_step_not_found' })
    lockSigning(db, tablet.id, token)
    await expect(call('terminal sign', tablet, { id: step, parts: parts(null, fingerprint) })).rejects.toMatchObject(locked)
    // Tom with the own account.
    const answer = await call('my list', tomsAccount) as MyOnboardingDto
    expect(answer).toEqual({ own: null, explained: [{ checklistId: own!.checklistId, employeeName: 'Lea Neu', remarks: false, steps: [{ id: step, kind: 'step', section: '', text: 'Rundgang', hint: '', fingerprint }] }] })
    await call('my sign', tomsAccount, { id: step, parts: parts(null, fingerprint) })
    expect(db.select({ role: onboardingSignatures.role, name: onboardingSignatures.name, via: onboardingSignatures.signedVia }).from(onboardingSignatures).all())
      .toEqual([{ role: 'new', name: 'Lea Neu', via: 'tablet' }, { role: 'explainer', name: 'Tom Alt', via: 'account' }])
    // The last signature files the PDF.
    await vi.waitFor(() => expect(db.select({ employeeId: employeeDocuments.employeeId }).from(employeeDocuments).all()).toEqual([{ employeeId: lea }]))
    expect(renderHtmlPdf).toHaveBeenCalledTimes(1)
  })

  it('refuses an account without a linked employee and the tablet\'s own account on the routes of Meins', async () => {
    const other = addUser(db, 'buero', 'admin')
    await expect(call('my list', other)).rejects.toMatchObject({ code: 'no_employee' })
    await expect(call('my list', tablet)).rejects.toBeTruthy()
  })
})
