import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, childDocuments } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { createCareFeeVersion } from '../../server/services/careFees'
import { createCareType } from '../../server/services/careTypes'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { CareFeeDraftDto, CareFeeLetterCreatedDto, CareFeeLetterDto, CareFeeLetterListItemDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * The routes of the „Betreuungskosten-Bescheinigung“, called as Nitro would (the auto-imported helpers stubbed, the
 * guards the real ones of server/utils/auth.ts): the computed letter, „Drucken / PDF“ (the print page rendered as the
 * person, the PDF filed in the child's documents, the Zugriffsprotokoll) and the letter for its print page – Leitung and
 * Träger in the office only; a Mitarbeiter account, a Gruppenleitung and the tablet (also unlocked by the Leitung) never;
 * another facility's child 404. The prices (in the facility's card, tests/api/facilityCareRoutes.test.ts) and the letters:
 * settings.facility.
 */
let db: Db
const renderPdf = vi.fn(async (_path: string, _cookie: string | undefined, _options?: { onePage?: boolean }) => Buffer.from('%PDF-1.7\n%letter\n'))
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('renderPdf', renderPdf)
vi.stubGlobal('PDF_TOO_LONG', 'pdf_too_long')
vi.stubGlobal('useSqlite', () => ({ pragma: () => undefined }))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  query: Record<string, string>
  body?: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

let draftRoute: Handler
let letterRoute: Handler
let readRoute: Handler
let settingsRoute: Handler
let letterSettingsRoute: Handler
let listRoute: Handler
let deleteRoute: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  draftRoute = (await import('../../server/api/children/[id]/care-fees.get')).default as Handler
  letterRoute = (await import('../../server/api/children/[id]/care-fee-letters.post')).default as Handler
  readRoute = (await import('../../server/api/care-fee-letters/[id].get')).default as Handler
  settingsRoute = (await import('../../server/api/facilities/[id]/care-fees.get')).default as Handler
  letterSettingsRoute = (await import('../../server/api/letter-settings/index.put')).default as Handler
  listRoute = (await import('../../server/api/children/[id]/care-fee-letters.get')).default as Handler
  deleteRoute = (await import('../../server/api/care-fee-letters/[id].delete')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, options: { id?: number; token?: string; query?: Record<string, string>; body?: unknown } = {}): H3Event {
  const event: FakeEvent = {
    headers: { cookie: 'session=abc' }, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    params: options.id === undefined ? {} : { id: String(options.id) }, query: options.query ?? {}, body: options.body,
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

const letterBody = {
  year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne\nHauptstr. 1',
  salutation: 'Sehr geehrte Familie Sonne,', childWord: 'daughter', parentTotalCents: 610800, monthlyParentCents: 50900,
  mealTotalCents: 0, monthlyMealCents: 10000, mealsIncluded: true, place: 'Musterstadt', signer: 'Anna Leitung',
}

describe('the routes of the Betreuungskosten-Bescheinigung', () => {
  let leitung: SessionUser
  let tablet: SessionUser
  let childId: number

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    renderPdf.mockClear()
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    const careTypeId = createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 }).id
    createCareFeeVersion(db, 1, careTypeId, { validFrom: '2024-09-01', parentFeeCents: 50900, mealFeeCents: 10000, mealsIncluded: true })
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne', entryDate: '2024-09-01', careTypeId })
  })

  it('computes the letter for the Leitung, also for a period changed by hand', async () => {
    const draft = await draftRoute(eventOf(leitung, { id: childId, query: { year: '2025' } })) as CareFeeDraftDto
    expect(draft.content.parentTotalCents).toBe(610800)
    const part = await draftRoute(eventOf(leitung, { id: childId, query: { year: '2025', from: '2025-01-01', to: '2025-06-30' } })) as CareFeeDraftDto
    expect(part.content.parentTotalCents).toBe(6 * 50900)
  })

  it('prints: stores the letter, renders its page as the person and files the PDF in the child’s documents', async () => {
    const created = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    expect(renderPdf).toHaveBeenCalledWith(`/print/children/care-fees/${created.id}`, 'session=abc', { onePage: true })
    expect(created.documentId).toBeGreaterThan(0)
    const doc = db.select().from(childDocuments).where(eq(childDocuments.id, created.documentId!)).get()!
    expect(doc).toMatchObject({ childId, title: 'Betreuungskosten 2025', mimeType: 'application/pdf', uploadedBy: leitung.id })
    const letter = await readRoute(eventOf(leitung, { id: created.id })) as CareFeeLetterDto
    expect(letter.content).toMatchObject({ childFirstName: 'Mia', parentTotalCents: 610800, childWord: 'daughter' })
    // The print and the opening of its page right after: one entry.
    const logged = () => db.select().from(accessLog).all().filter(row => row.action === 'child.print')
    expect(logged()).toEqual([expect.objectContaining({ subjectId: childId, objectId: created.id, detail: 'Betreuungskosten-Bescheinigung 2025' })])
    // Opened again later: logged again.
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    try {
      await readRoute(eventOf(leitung, { id: created.id }))
    }
    finally {
      vi.useRealTimers()
    }
    expect(logged()).toHaveLength(2)
  })

  it('asks before a second letter of the same year and replaces the first with its copy', async () => {
    const first = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: letterBody })))).toEqual({ status: 409, code: 'care_fee_letter_exists' })
    const second = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true } })) as CareFeeLetterCreatedDto
    expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([second.documentId])
    expect(second.documentId).not.toBe(first.documentId)
    const list = await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]
    expect(list.map(letter => letter.id)).toEqual([second.id])
    // The replaced letter and its copy are logged as deleted.
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.change'))
      .toEqual([expect.objectContaining({ subjectId: childId, objectId: first.id, detail: 'Betreuungskosten-Bescheinigung 2025 ersetzt' })])
  })

  it('deletes a letter with its copy for Leitung and Träger only, and logs it', async () => {
    const created = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    expect(await refusal(() => deleteRoute(eventOf(staff, { id: created.id })))).toEqual({ status: 403, code: 'children_tablet_only' })
    expect(await refusal(() => deleteRoute(eventOf(tablet, { id: created.id })))).toEqual({ status: 403, code: 'forbidden' })
    expect(await deleteRoute(eventOf(leitung, { id: created.id }))).toEqual({ ok: true })
    expect(db.select().from(childDocuments).all()).toEqual([])
    expect(await listRoute(eventOf(leitung, { id: childId }))).toEqual([])
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.change'))
      .toEqual([expect.objectContaining({ subjectId: childId, objectId: created.id, detail: 'Betreuungskosten-Bescheinigung 2025 gelöscht' })])
  })

  it('keeps the letter when the PDF copy fails (no Chromium): documentId null', async () => {
    renderPdf.mockRejectedValueOnce(new Error('no browser'))
    const created = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    expect(created.documentId).toBeNull()
    expect((await readRoute(eventOf(leitung, { id: created.id })) as CareFeeLetterDto).year).toBe(2025)
    expect(db.select().from(childDocuments).all()).toEqual([])
  })

  it('refuses a letter that does not fit on one page: nothing is stored, the earlier one stays', async () => {
    const first = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    // The server's own opening of the print page is no printout: nothing in the Zugriffsprotokoll.
    db.delete(accessLog).run()
    renderPdf.mockImplementationOnce(async (path) => {
      await readRoute(eventOf(leitung, { id: Number(path.split('/').at(-1)) }))
      throw new Error('pdf_too_long')
    })
    expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true } })))).toEqual({ status: 400, code: 'care_fee_letter_too_long' })
    expect((await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]).map(letter => letter.id)).toEqual([first.id])
    expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([first.documentId])
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.change' || row.action === 'child.print')).toEqual([])
    // Afterwards an opening counts again.
    await readRoute(eventOf(leitung, { id: first.id }))
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.print')).toHaveLength(1)
  })

  it('says so when somebody else replaced the letter while it was rendered', async () => {
    let other: CareFeeLetterCreatedDto | null = null
    renderPdf.mockImplementationOnce(async () => {
      other = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true } })) as CareFeeLetterCreatedDto
      return Buffer.from('%PDF-1.7\n%late\n')
    })
    expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: letterBody })))).toEqual({ status: 409, code: 'care_fee_letter_replaced' })
    expect((await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]).map(letter => letter.id)).toEqual([other!.id])
  })

  it('keeps the texts changed by hand; refuses too much text before anything is stored', async () => {
    const texts = { head: '', sender: '', foot: 'IBAN', lines: [{ kind: 'subject', text: 'Mein <i>Betreff</i>' }, { kind: 'text', text: 'Absatz\nzwei' }] }
    const created = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, texts } })) as CareFeeLetterCreatedDto
    const letter = await readRoute(eventOf(leitung, { id: created.id })) as CareFeeLetterDto
    expect(letter).toMatchObject({ texts: texts.lines, layout: { headLines: [], footLines: ['IBAN'] } })
    for (const lines of [
      Array.from({ length: 101 }, () => ({ kind: 'text', text: 'x' })), [{ kind: 'text', text: 'x'.repeat(4001) }], [{ kind: 'text', text: { html: 'x' } }],
    ]) expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true, texts: { ...texts, lines } } })))).not.toBeNull()
    expect((await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]).map(entry => entry.id)).toEqual([created.id])
  })

  it('refuses a Mitarbeiter account and a Gruppenleitung', async () => {
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    expect(await refusal(() => draftRoute(eventOf(staff, { id: childId, query: { year: '2025' } })))).toEqual({ status: 403, code: 'children_tablet_only' })
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    for (const run of [
      () => draftRoute(eventOf(lead, { id: childId, query: { year: '2025' } })),
      () => letterRoute(eventOf(lead, { id: childId, body: letterBody })),
    ]) expect(await refusal(run)).toEqual({ status: 403, code: 'forbidden' })
    expect(renderPdf).not.toHaveBeenCalled()
  })

  it('refuses the tablet, locked and also unlocked by a Leitung', async () => {
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    for (const options of [{}, { token }]) {
      expect(await refusal(() => draftRoute(eventOf(tablet, { ...options, id: childId, query: { year: '2025' } })))).toEqual({ status: 403, code: 'forbidden' })
      expect(await refusal(() => letterRoute(eventOf(tablet, { ...options, id: childId, body: letterBody })))).toEqual({ status: 403, code: 'forbidden' })
    }
  })

  it('answers 404 for a child or a letter of another facility', async () => {
    const other = addFacility(db, 'Krippe')
    const foreign = addChild(db, other)
    expect(await refusal(() => draftRoute(eventOf(leitung, { id: foreign, query: { year: '2025' } })))).toEqual({ status: 404, code: 'child_not_found' })
    const created = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    const otherLeitung = addUser(db, 'leitung2', 'admin', null, other)
    expect(await refusal(() => readRoute(eventOf(otherLeitung, { id: created.id })))).toEqual({ status: 404, code: 'care_fee_letter_not_found' })
  })

  it('keeps the prices and the letter settings to Leitung and Träger', async () => {
    expect(await settingsRoute(eventOf(leitung, { id: 1 }))).toMatchObject({ monthMode: 'full' })
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    expect(await refusal(() => settingsRoute(eventOf(staff, { id: 1 })))).toEqual({ status: 403, code: 'forbidden' })
    const body = {
      name: 'Kita', address: '', phone: '', email: '', website: '', bank: '', iban: '', bic: '', extra: '', place: '', signer: '',
      headItems: [], senderItems: [], footItems: ['name'], margins: { top: 50, bottom: 40, left: 25, right: 20 },
    }
    expect(await letterSettingsRoute(eventOf(leitung, { body }))).toMatchObject({ saved: true, footItems: ['name'] })
    expect(await refusal(() => letterSettingsRoute(eventOf(staff, { body })))).toEqual({ status: 403, code: 'forbidden' })
    // The standard text of the Bescheinigung: the same rights; the tablet never.
    const careFeeTexts = [{ kind: 'text', text: 'Beitrag [Jahr]' }]
    expect(await letterSettingsRoute(eventOf(leitung, { body: { ...body, careFeeTexts } }))).toMatchObject({ careFeeTexts: [{ kind: 'address' }, ...careFeeTexts] })
    for (const user of [staff, tablet]) expect(await refusal(() => letterSettingsRoute(eventOf(user, { body: { ...body, careFeeTexts } })))).toMatchObject({ status: 403 })
    expect(await refusal(() => letterSettingsRoute(eventOf(leitung, { body: { ...body, careFeeTexts: [{ kind: 'text', text: '[Jhar]' }] } }))))
      .toEqual({ status: 400, code: 'letter_placeholder_unknown' })
  })
})
