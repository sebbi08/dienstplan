import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, employees, userBundleOverrides } from '../../server/db/schema'
import { getLetterSettings, saveLetterSettings } from '../../server/services/careFees'
import { CERTIFICATE_LETTER } from '../../shared/domain/certificateLetter'
import { originalLetterTemplate } from '../../shared/domain/letterTexts'
import type { CertificateLetterDraftDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The routes of „Führungszeugnis anfordern“, called as Nitro would (the guards the real ones of server/utils/auth.ts):
 * Leitung and Träger by their role, never a Gruppenleitung or a Mitarbeiter with further rights, never the tablet; the
 * person's details follow the viewer's rights; printing writes one entry in the Zugriffsprotokoll and nothing else.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', () => undefined)
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent { context: Record<string, unknown>; session: { user: { id: number }; loggedInAt: string }; params: Record<string, string> }
type Handler = (event: H3Event) => Promise<unknown>

let newRoute: Handler
let draftRoute: Handler
let printRoute: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requirePermission', 'requireUser'] as const) vi.stubGlobal(name, auth[name])
  newRoute = (await import('../../server/api/certificate-letter.get')).default as Handler
  draftRoute = (await import('../../server/api/employees/[id]/certificate-letter.get')).default as Handler
  printRoute = (await import('../../server/api/employees/[id]/certificate-letter.post')).default as Handler
}, 60_000)

const eventOf = (user: SessionUser, id?: number) => ({
  context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, params: id === undefined ? {} : { id: String(id) },
}) as unknown as H3Event

async function refusal(run: () => Promise<unknown>): Promise<{ status?: number; code?: string } | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return { status: refused.statusCode, code: refused.code ?? refused.data?.code }
  }
}

describe('the routes of „Führungszeugnis anfordern“', () => {
  let leitung: SessionUser
  let traeger: SessionUser
  let kim: number
  const override = (user: SessionUser, bundle: string, effect: 'grant' | 'revoke') =>
    db.insert(userBundleOverrides).values({ userId: user.id, bundle, effect, scope: null } as typeof userBundleOverrides.$inferInsert).run()
  const personOf = async (user: SessionUser) => (await draftRoute(eventOf(user, kim)) as CertificateLetterDraftDto).person

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    traeger = addUser(db, 'traeger', 'provider')
    kim = addEmployee(db, 'Kim B.')
    db.update(employees).set({
      firstName: 'Kim', lastName: 'Beispiel', birthYear: 1990, birthday: '02-01', street: 'Hauptstr. 1', postalCode: '12345', city: 'Musterstadt',
      jobKey: 'educator_complex',
    }).where(eq(employees.id, kim)).run()
  })

  it('fills the person from the record for the Träger, without the pay group’s part of the Tätigkeit', async () => {
    expect(await personOf(traeger)).toEqual({ name: 'Kim Beispiel', fullName: true, birthDate: '1990-02-01', address: 'Hauptstr. 1\n12345 Musterstadt', job: 'Erzieher/in' })
    db.update(employees).set({ jobKey: 'other', jobOther: 'Küchenkraft' }).where(eq(employees.id, kim)).run()
    expect((await personOf(traeger))?.job).toBe('Küchenkraft')
    // A birthday without its year is no birth date.
    db.update(employees).set({ birthYear: null, street: null, jobKey: null, jobOther: null }).where(eq(employees.id, kim)).run()
    expect(await personOf(traeger)).toEqual({ name: 'Kim Beispiel', fullName: true, birthDate: '', address: '12345 Musterstadt', job: '' })
  })

  it('leaves out what the viewer may not see: the Tätigkeit without the contract, birth date and address without the personal data', async () => {
    expect(await personOf(leitung)).toMatchObject({ birthDate: '1990-02-01', job: '' })
    override(leitung, 'personal', 'revoke')
    override(leitung, 'contractView', 'grant')
    expect(await personOf(leitung)).toEqual({ name: 'Kim B.', fullName: false, birthDate: '', address: '', job: 'Erzieher/in' })
  })

  it('starts with the facility’s own standard text and letter settings, for a new person without details', async () => {
    const first = await newRoute(eventOf(leitung)) as CertificateLetterDraftDto
    expect(first).toMatchObject({ person: null, template: originalLetterTemplate(CERTIFICATE_LETTER) })
    expect(first.facility).not.toBe('')
    const own = [{ kind: 'address' as const, text: '[Name]' }, { kind: 'confirm' as const, text: 'Wir bestätigen es.' }]
    const { saved: _saved, ...settings } = getLetterSettings(db, 1)
    saveLetterSettings(db, 1, { ...settings, name: 'Kita Neu', place: 'Neustadt', signer: 'Anna', footItems: ['name'], certificateTexts: own }, leitung.id)
    expect(await newRoute(eventOf(leitung))).toMatchObject({ template: own, facility: 'Kita Neu', place: 'Neustadt', signer: 'Anna', layout: { footLines: ['Kita Neu'] } })
    // The Bescheinigung keeps its own.
    expect(getLetterSettings(db, 1).careFeeTexts).toBeNull()
  })

  it('refuses everybody but Leitung and Träger, whatever rights they got, and the tablet', async () => {
    const lead = addUser(db, 'gruppe', 'group_lead', addEmployee(db, 'Gerd Gruppe'))
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia'))
    const tablet = addUser(db, 'tablet', 'terminal')
    for (const user of [lead, staff]) for (const bundle of ['employeesView', 'employeesEdit', 'personal', 'contractView']) override(user, bundle, 'grant')
    // With employees.view they do pass the guard of the employee's page …
    const { requirePermission } = await import('../../server/utils/auth')
    expect(await refusal(() => requirePermission(eventOf(lead, kim), 'employees.view'))).toBeNull()
    // … but not these routes.
    for (const user of [lead, staff, tablet]) {
      for (const run of [() => newRoute(eventOf(user)), () => draftRoute(eventOf(user, kim)), () => printRoute(eventOf(user, kim))]) {
        expect(await refusal(run), user.username).toEqual({ status: 403, code: 'forbidden' })
      }
    }
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('knows only the employees of the facility', async () => {
    const other = addUser(db, 'leitung2', 'admin', null, addFacility(db, 'Andere Kita'))
    for (const route of [draftRoute, printRoute]) expect(await refusal(() => route(eventOf(other, kim)))).toEqual({ status: 404, code: 'employee_not_found' })
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('writes one entry per print, without any content', async () => {
    await draftRoute(eventOf(leitung, kim))
    expect(db.select().from(accessLog).all()).toEqual([])
    expect(await printRoute(eventOf(leitung, kim))).toEqual({ ok: true })
    expect(db.select().from(accessLog).all()).toMatchObject([{ action: 'employee.print', subjectId: kim, detail: 'Führungszeugnis anfordern' }])
  })
})
