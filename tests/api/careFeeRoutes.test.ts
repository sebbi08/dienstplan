import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, childDocuments, children } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { createCareFeeVersion } from '../../server/services/careFees'
import { createCareType } from '../../server/services/careTypes'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type {
  CareFeeBulkListDto, CareFeeBulkPrintedDto, CareFeeDraftDto, CareFeeLetterBatchDto, CareFeeLetterCreatedDto, CareFeeLetterDto, CareFeeLetterListItemDto, SessionUser,
} from '../../shared/types/api'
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
vi.stubGlobal('PDF_NO_BROWSER', 'pdf_no_browser')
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
let bulkListRoute: Handler
let bulkPrintRoute: Handler
let batchRoute: Handler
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
  bulkListRoute = (await import('../../server/api/care-fee-letters/batch/children.get')).default as Handler
  bulkPrintRoute = (await import('../../server/api/care-fee-letters/batch/index.post')).default as Handler
  batchRoute = (await import('../../server/api/care-fee-letters/batch/index.get')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, options: { id?: number; token?: string; cookie?: string; query?: Record<string, string>; body?: unknown } = {}): H3Event {
  const event: FakeEvent = {
    headers: { cookie: options.cookie ?? 'session=abc' }, context: {},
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
    expect(renderPdf).toHaveBeenCalledWith(`/print/children/care-fees/${created.id}`, expect.stringMatching(/^session=abc; letter-rendering=[0-9a-f]{48}$/), { onePage: true })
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
    let token = ''
    renderPdf.mockImplementationOnce(async (path, cookie) => {
      token = cookie!
      await readRoute(eventOf(leitung, { id: Number(path.split('/').at(-1)), cookie }))
      throw new Error('pdf_too_long')
    })
    expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true } })))).toEqual({ status: 400, code: 'care_fee_letter_too_long' })
    expect((await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]).map(letter => letter.id)).toEqual([first.id])
    expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([first.documentId])
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.change' || row.action === 'child.print')).toEqual([])
    // Afterwards an opening counts, also with the cookie of that rendering.
    await readRoute(eventOf(leitung, { id: first.id, cookie: token }))
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.print')).toHaveLength(1)
  })

  it('logs a person who opens the letter while the server renders it', async () => {
    let seen = -1
    renderPdf.mockImplementationOnce(async (path, cookie) => {
      const id = Number(path.split('/').at(-1))
      const prints = () => db.select().from(accessLog).all().filter(row => row.action === 'child.print').length
      await readRoute(eventOf(leitung, { id, cookie }))
      expect(prints()).toBe(0)
      await readRoute(eventOf(leitung, { id }))
      seen = prints()
      return Buffer.from('%PDF-1.7\n')
    })
    await letterRoute(eventOf(leitung, { id: childId, body: letterBody }))
    expect(seen).toBe(1)
  })

  it('replaces a letter only once the new PDF is made and filed; without any Chromium it replaces all the same', async () => {
    const first = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
    const again = () => letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, replace: true } })) as Promise<CareFeeLetterCreatedDto>
    const letters = async () => (await listRoute(eventOf(leitung, { id: childId })) as CareFeeLetterListItemDto[]).map(letter => [letter.id, letter.documentId])
    db.delete(accessLog).run()
    renderPdf.mockRejectedValueOnce(new Error('browser has been closed'))
    expect(await refusal(again)).toEqual({ status: 503, code: 'care_fee_letter_pdf_failed' })
    // Made, but no PDF: it cannot be filed.
    renderPdf.mockResolvedValueOnce(Buffer.from('<html>'))
    expect(await refusal(again)).toEqual({ status: 503, code: 'care_fee_letter_pdf_failed' })
    expect(await letters()).toEqual([[first.id, first.documentId]])
    expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([first.documentId])
    expect(db.select().from(accessLog).all().filter(row => row.action === 'child.change' || row.action === 'child.print')).toEqual([])
    renderPdf.mockRejectedValueOnce(new Error('pdf_no_browser'))
    const second = await again()
    expect(await letters()).toEqual([[second.id, null]])
  })

  it('says so when somebody deleted the letter while it was rendered', async () => {
    renderPdf.mockImplementationOnce(async (path) => {
      await deleteRoute(eventOf(leitung, { id: Number(path.split('/').at(-1)) }))
      return Buffer.from('%PDF-1.7\n%late\n')
    })
    expect(await refusal(() => letterRoute(eventOf(leitung, { id: childId, body: letterBody })))).toEqual({ status: 409, code: 'care_fee_letter_replaced' })
    expect(await listRoute(eventOf(leitung, { id: childId }))).toEqual([])
  })

  it('prints one letter at a time: two people printing the same year at once make one letter, the second is asked', async () => {
    let rendering = 0
    let most = 0
    renderPdf.mockImplementation(async () => {
      most = Math.max(most, ++rendering)
      await new Promise(resolve => setTimeout(resolve, 5))
      rendering--
      return Buffer.from('%PDF-1.7\n')
    })
    try {
      const other = addChild(db, 1, { firstName: 'Ole', lastName: 'Kern', entryDate: '2024-09-01' })
      const [first, second] = await Promise.all([
        letterRoute(eventOf(leitung, { id: childId, body: letterBody })), refusal(() => letterRoute(eventOf(leitung, { id: childId, body: letterBody }))),
        letterRoute(eventOf(leitung, { id: other, body: letterBody })),
      ])
      expect(first).toMatchObject({ id: expect.any(Number) })
      expect(second).toEqual({ status: 409, code: 'care_fee_letter_exists' })
      expect(most).toBe(1)
    }
    finally {
      renderPdf.mockImplementation(async () => Buffer.from('%PDF-1.7\n%letter\n'))
    }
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

  describe('„Bescheinigungen drucken“', () => {
    const bulk = (id: number, more: Record<string, unknown> = {}, user = leitung) =>
      bulkPrintRoute(eventOf(user, { body: { childId: id, year: 2025, letterDate: '2026-01-20', ...more } })) as Promise<CareFeeBulkPrintedDto>
    const list = async (user = leitung) => (await bulkListRoute(eventOf(user, { query: { year: '2025' } })) as CareFeeBulkListDto).children
    const letterOf = async (id: number) => await readRoute(eventOf(leitung, { id })) as CareFeeLetterDto
    const logged = (action: string) => db.select().from(accessLog).all().filter(row => row.action === action)

    it('makes a new letter with the server’s own figures, its PDF copy and one entry in the Zugriffsprotokoll', async () => {
      // Amounts sent along are not read.
      const made = await bulk(childId, { parentTotalCents: 1, content: { parentTotalCents: 1 } })
      expect(made).toEqual({ id: expect.any(Number), documentId: expect.any(Number), created: true })
      expect((await letterOf(made.id)).content).toMatchObject({ parentTotalCents: 610800, letterDate: '2026-01-20' })
      expect((await letterOf(made.id)).texts!.find(line => line.kind === 'dateLine')!.text).toContain('20.01.2026')
      expect(renderPdf).toHaveBeenCalledWith(`/print/children/care-fees/${made.id}`, expect.stringMatching(/^session=abc; letter-rendering=[0-9a-f]{48}$/), { onePage: true })
      expect(db.select().from(childDocuments).all().map(row => [row.childId, row.title, row.documentDate])).toEqual([[childId, 'Betreuungskosten 2025', '2026-01-20']])
      await batchRoute(eventOf(leitung, { query: { ids: String(made.id) } }))
      expect(logged('child.print')).toEqual([expect.objectContaining({ subjectId: childId, objectId: made.id })])
    })

    it('makes nothing twice when repeated, also at the same time', async () => {
      const [first, second] = await Promise.all([bulk(childId), bulk(childId)])
      expect(first.created).toBe(true)
      expect(second).toEqual({ ...first, created: false })
      expect(await bulk(childId)).toEqual({ ...first, created: false })
      expect(renderPdf).toHaveBeenCalledTimes(1)
      expect(db.select().from(childDocuments).all()).toHaveLength(1)
    })

    it('prints a stored letter again unchanged, with its changes by hand', async () => {
      const texts = { head: '', sender: '', foot: '', lines: [{ kind: 'text', text: 'Von Hand' }] }
      const own = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, parentTotalCents: 5, texts } })) as CareFeeLetterCreatedDto
      const before = await letterOf(own.id)
      expect(await bulk(childId)).toEqual({ ...own, created: false })
      expect(await letterOf(own.id)).toEqual(before)
      expect((await list())[0]!.letter).toMatchObject({ id: own.id, content: { parentTotalCents: 5 } })
      expect(logged('child.change')).toEqual([])
    })

    it('replaces only the letter named, once, also when the request is sent again', async () => {
      const own = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, parentTotalCents: 5 } })) as CareFeeLetterCreatedDto
      const made = await bulk(childId, { replaceLetterId: own.id })
      expect(made.created).toBe(true)
      expect((await letterOf(made.id)).content.parentTotalCents).toBe(610800)
      expect(await refusal(() => bulk(childId, { replaceLetterId: own.id }))).toEqual({ status: 409, code: 'care_fee_letter_changed' })
      expect(await bulk(childId)).toEqual({ ...made, created: false })
      expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([made.documentId])
      expect(logged('child.change')).toEqual([expect.objectContaining({ objectId: own.id, detail: 'Betreuungskosten-Bescheinigung 2025 ersetzt' })])
    })

    it('refuses to replace a letter that is no longer the child’s: replaced by hand or deleted since', async () => {
      const ticked = await bulk(childId)
      const texts = { head: '', sender: '', foot: '', lines: [{ kind: 'text', text: 'Von Hand' }] }
      const byHand = await letterRoute(eventOf(leitung, { id: childId, body: { ...letterBody, texts, replace: true } })) as CareFeeLetterCreatedDto
      const before = await letterOf(byHand.id)
      expect(await refusal(() => bulk(childId, { replaceLetterId: ticked.id }))).toEqual({ status: 409, code: 'care_fee_letter_changed' })
      expect(await letterOf(byHand.id)).toEqual(before)
      expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([byHand.documentId])
      await deleteRoute(eventOf(leitung, { id: byHand.id }))
      expect(await refusal(() => bulk(childId, { replaceLetterId: byHand.id }))).toEqual({ status: 409, code: 'care_fee_letter_changed' })
      expect((await list())[0]!.letter).toBeNull()
    })

    it('keeps the old letter of a child whose new PDF failed; the others and a second try go on', async () => {
      const other = addChild(db, 1, { firstName: 'Ole', lastName: 'Kern', entryDate: '2024-09-01' })
      const [mia, ole] = [await bulk(childId), await bulk(other)]
      renderPdf.mockRejectedValueOnce(new Error('browser has been closed'))
      expect(await refusal(() => bulk(childId, { replaceLetterId: mia.id }))).toEqual({ status: 503, code: 'care_fee_letter_pdf_failed' })
      expect((await bulk(other, { replaceLetterId: ole.id })).created).toBe(true)
      expect((await list()).find(child => child.childId === childId)!.letter).toMatchObject({ id: mia.id, documentId: mia.documentId })
      expect(await bulk(childId, { replaceLetterId: mia.id })).toMatchObject({ created: true, documentId: expect.any(Number) })
    })

    it('makes the missing PDF copy of a letter already printed', async () => {
      renderPdf.mockRejectedValueOnce(new Error('no browser'))
      const first = await bulk(childId)
      expect(first).toMatchObject({ documentId: null, created: true })
      expect(await bulk(childId)).toEqual({ id: first.id, documentId: expect.any(Number), created: false })
    })

    it('refuses one child without touching the others: too long, not there in the year, a Sperrvermerk', async () => {
      const other = addChild(db, 1, { firstName: 'Ole', lastName: 'Kern', entryDate: '2024-09-01' })
      const kept = await letterRoute(eventOf(leitung, { id: childId, body: letterBody })) as CareFeeLetterCreatedDto
      renderPdf.mockRejectedValueOnce(new Error('pdf_too_long'))
      expect(await refusal(() => bulk(childId, { replaceLetterId: kept.id }))).toEqual({ status: 400, code: 'care_fee_letter_too_long' })
      expect((await bulk(other)).created).toBe(true)
      expect((await list()).map(child => [child.lastName, child.letter?.id === kept.id])).toEqual([['Kern', false], ['Sonne', true]])
      const late = addChild(db, 1, { lastName: 'Spät', entryDate: '2026-01-01' })
      expect(await refusal(() => bulk(late))).toEqual({ status: 400, code: 'care_fee_not_in_year' })
      db.update(children).set({ restrictedOn: '2026-01-01', restrictedBy: 'Träger' }).run()
      expect(await refusal(() => bulk(childId, { replaceLetterId: kept.id }))).toEqual({ status: 409, code: 'child_restricted' })
      // Printed again it may be; the Träger makes a new one.
      expect(await bulk(childId)).toMatchObject({ id: kept.id, created: false })
      expect((await list()).map(child => child.locked)).toEqual([true, true])
      const traeger = addUser(db, 'traeger', 'provider')
      expect((await list(traeger)).map(child => child.locked)).toEqual([false, false])
      expect(await bulk(childId, { replaceLetterId: kept.id }, traeger)).toMatchObject({ created: true })
    })

    it('gives the letters of the common page sorted by name, each logged; deleted and foreign ones are only counted', async () => {
      const zoe = addChild(db, 1, { firstName: 'Zoe', lastName: 'Ärmel', entryDate: '2024-09-01' })
      const ada = addChild(db, 1, { firstName: 'Ada', lastName: 'Sonne', entryDate: '2024-09-01', leftOn: '2025-06-30' })
      const ids = [(await bulk(childId)).id, (await bulk(zoe)).id, (await bulk(ada)).id]
      const other = addFacility(db, 'Krippe')
      const foreignLeitung = addUser(db, 'leitung2', 'admin', null, other)
      const foreign = await bulk(addChild(db, other, { entryDate: '2024-09-01' }), {}, foreignLeitung)
      db.delete(accessLog).run()
      const batch = await batchRoute(eventOf(leitung, { query: { ids: [...ids, ids[0], foreign.id, 9999].join(',') } })) as CareFeeLetterBatchDto
      expect(batch.letters.map(letter => letter.childId)).toEqual([zoe, ada, childId])
      expect(batch.missing).toBe(2)
      expect(logged('child.print').map(row => row.subjectId)).toEqual([zoe, ada, childId])
      expect(await refusal(() => batchRoute(eventOf(leitung, { query: { ids: String(foreign.id) } })))).toEqual({ status: 404, code: 'care_fee_letter_not_found' })
      expect(await refusal(() => bulk(addChild(db, other)))).toEqual({ status: 404, code: 'child_not_found' })
      for (const bad of ['', 'x', '1,,2', Array.from({ length: 301 }, () => 1).join(',')]) expect(await refusal(() => batchRoute(eventOf(leitung, { query: { ids: bad } }))), bad).not.toBeNull()
    })

    it('is for Leitung and Träger in the office only', async () => {
      const made = await bulk(childId)
      const lea = addEmployee(db, 'Lea')
      addUser(db, 'lea', 'admin', lea)
      setPin(db, 1, lea, '111111')
      const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
      const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
      for (const [user, options] of [[lead, {}], [tablet, {}], [tablet, { token }]] as const) {
        for (const run of [
          () => bulkListRoute(eventOf(user, { ...options, query: { year: '2025' } })), () => batchRoute(eventOf(user, { ...options, query: { ids: String(made.id) } })),
          () => bulkPrintRoute(eventOf(user, { ...options, body: { childId, year: 2025, letterDate: '2026-01-20' } })),
        ]) expect(await refusal(run)).toEqual({ status: 403, code: 'forbidden' })
      }
    })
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
