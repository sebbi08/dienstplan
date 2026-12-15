import type { H3Event } from 'h3'
import { and, eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, formTemplates, templateCategories } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { createChildFormPdf } from '../../server/services/childFormPdfs'
import { createChildForm } from '../../server/services/childForms'
import { uploadTemplate } from '../../server/services/printTemplates'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { createCategory } from '../../server/services/templateCategories'
import { setPin } from '../../server/services/terminal'
import type { AudienceKey } from '../../shared/domain/audience'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addGroup, addUser, asChildViewer, createTestDb, permissionsOf } from '../helpers/fixtures'

/**
 * Bögen printed at the unlocked tablet (approved 2026-12-15): the print pages read the Bogen (GET child-forms/:id?print=1)
 * and a PDF observation's file (GET child-form-pdfs/:id/file?print=1) with the rights of the person who unlocked, and
 * every print goes to the Zugriffsprotokoll with that person as the actor. Called as Nitro would (the auto-imported
 * helpers stubbed, the guards the real ones of server/utils/auth.ts).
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
vi.stubGlobal('setResponseHeaders', () => {})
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

const handlers: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  handlers.form = (await import('../../server/api/child-forms/[formId].get')).default as Handler
  handlers.pdf = (await import('../../server/api/child-form-pdfs/[id]/file.get')).default as Handler
}, 60_000)

function call(name: 'form' | 'pdf', user: SessionUser, id: number, options: { token?: string; query?: Record<string, string>; dest?: string } = {}) {
  const event: FakeEvent = {
    headers: options.dest ? { 'sec-fetch-dest': options.dest } : {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    params: name === 'form' ? { formId: String(id) } : { id: String(id) }, query: options.query ?? {},
  }
  return handlers[name]!(event as unknown as H3Event)
}

async function refusal(run: Promise<unknown>): Promise<string | null> {
  try {
    await run
    return null
  }
  catch (error) {
    const refused = error as { code?: string; data?: { code?: string } }
    return refused.code ?? refused.data?.code ?? 'unknown'
  }
}

const ALL: AudienceKey[] = ['admin', 'group_lead', 'staff', 'tablet']

describe('printing Bögen at the unlocked tablet', () => {
  let tablet: SessionUser
  let leitungUser: SessionUser
  let anna: number
  let berta: number
  let formId: number
  let pdfId: number
  let hiddenFormId: number
  const unlock = (employeeId: number, pin: string) => unlockChildren(db, { id: tablet.id, facilityId: 1 }, employeeId, pin).token
  const log = () => db.select({ action: accessLog.action, actor: accessLog.actorName, device: accessLog.device, detail: accessLog.detail, objectId: accessLog.objectId })
    .from(accessLog).all()

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    const bears = addGroup(db, 1, 'Bären')
    const owls = addGroup(db, 1, 'Eulen')
    anna = addEmployee(db, 'Anna', { groupId: bears })
    berta = addEmployee(db, 'Berta', { groupId: owls })
    setPin(db, 1, anna, '111111')
    setPin(db, 1, berta, '222222')
    tablet = addUser(db, 'tablet', 'terminal')
    leitungUser = addUser(db, 'leitung', 'admin')
    const leitung = asChildViewer(leitungUser)
    const kid = addChild(db, 1, { firstName: 'Lena', groupId: bears, keyEducatorId: anna })
    const owlKid = addChild(db, 1, { firstName: 'Ida', groupId: owls })
    const template = db.select({ id: formTemplates.id }).from(formTemplates)
      .where(and(eq(formTemplates.facilityId, 1), eq(formTemplates.starterKey, 'child_development'))).get()!.id
    const header = { date: '2026-10-15', start: 600, participants: 'Mutter' }
    formId = createChildForm(db, leitung, kid, { templateId: template, ...header })
    hiddenFormId = createChildForm(db, leitung, owlKid, { templateId: template, ...header })
    db.delete(templateCategories).run()
    const actor = { id: leitungUser.id, role: 'admin' as const, permissions: permissionsOf('admin'), facilityId: 1 }
    const category = createCategory(db, actor, { name: 'Beobachtung', audience: ALL })
    const pdfTemplate = uploadTemplate(db, actor, { title: 'Entwicklungsbogen', scope: 'facility', categoryId: category, audience: ALL },
      { data: Buffer.from('%PDF-1.7\nblank'), filename: 'e.pdf' })
    pdfId = createChildFormPdf(db, leitung, kid, { templateId: pdfTemplate, date: '2026-10-15' }, { data: Buffer.from('%PDF-1.7\nfilled') })
  })

  it('prints a Bogen the unlocked person may see, logged as a print by that person at the tablet', async () => {
    const token = unlock(anna, '111111')
    expect(await call('form', tablet, formId, { token, query: { print: '1' } })).toMatchObject({ id: formId })
    expect(log()).toEqual([{ action: 'child.print', actor: 'Anna', device: 'tablet', detail: 'Bogen', objectId: formId }])
    // Every print is written (prints are never merged).
    await call('form', tablet, formId, { token, query: { print: '1' } })
    expect(log()).toHaveLength(2)
  })

  it('refuses the locked tablet and a Bogen the person may not see (the same rules as opening it)', async () => {
    expect(await refusal(call('form', tablet, formId, { query: { print: '1' } }))).toBe('tablet_locked')
    // Berta works with the Eulen only: the Bären's Bogen is not hers, at the tablet as anywhere.
    const token = unlock(berta, '222222')
    expect(await refusal(call('form', tablet, formId, { token, query: { print: '1' } }))).not.toBeNull()
    expect(await call('form', tablet, hiddenFormId, { token, query: { print: '1' } })).toMatchObject({ id: hiddenFormId })
    expect(log().map(row => [row.action, row.actor])).toEqual([['child.print', 'Berta']])
  })

  it('prints a PDF observation for the in-app print page (never as a download), logged as a print', async () => {
    const token = unlock(anna, '111111')
    const file = await call('pdf', tablet, pdfId, { token, query: { print: '1' }, dest: 'empty' })
    expect(Buffer.from(file as Buffer).toString()).toContain('filled')
    expect(log()).toEqual([{ action: 'child.print', actor: 'Anna', device: 'tablet', detail: 'PDF-Beobachtung', objectId: pdfId }])
    // Every print is written (prints are never merged).
    await call('pdf', tablet, pdfId, { token, query: { print: '1' }, dest: 'empty' })
    expect(log().map(row => row.action)).toEqual(['child.print', 'child.print'])
    db.delete(accessLog).run()
    // Opening it in the viewer stays an opening; a download or a page load of the file stays refused at the tablet.
    await call('pdf', tablet, pdfId, { token, dest: 'empty' })
    expect(log().map(row => row.action)).toEqual(['child.formPdf'])
    expect(await refusal(call('pdf', tablet, pdfId, { token, query: { print: '1' }, dest: 'document' }))).toBe('forbidden')
    expect(await refusal(call('pdf', tablet, pdfId, { query: { print: '1' }, dest: 'empty' }))).toBe('tablet_locked')
  })

  it('logs a download in the office as „heruntergeladen“, also when it carries print=1', async () => {
    await call('pdf', leitungUser, pdfId, { query: { print: '1', download: '1' } })
    expect(log().map(row => [row.action, row.detail])).toEqual([['child.formPdf', 'heruntergeladen']])
    await call('pdf', leitungUser, pdfId, { query: { print: '1' }, dest: 'empty' })
    expect(log().map(row => [row.action, row.detail])).toEqual([['child.formPdf', 'heruntergeladen'], ['child.print', 'PDF-Beobachtung']])
  })
})
