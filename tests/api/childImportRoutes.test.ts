import { Readable } from 'node:stream'
import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, children } from '../../server/db/schema'
import { childImportPreviewSchema, childImportSchema } from '../../server/schemas'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { ChildImportFileDto, ChildImportPreviewDto } from '../../shared/domain/childImport'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'
import { testWorkbook, testXlsx } from '../helpers/xlsx'

/**
 * The routes of „Kinder übernehmen“, called as Nitro would (the auto-imported helpers stubbed, the guards the real ones
 * of server/utils/auth.ts): the upload is read from the request stream (Content-Length first), the preview writes
 * nothing, the import writes one entry in the Zugriffsprotokoll. Leitung and Träger in the office only; a Mitarbeiter
 * account, a Gruppenleitung and the tablet (also unlocked by the Leitung) never.
 */
let db: Db
const checkpoint = vi.fn()
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('useSqlite', () => ({ pragma: checkpoint }))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  query: Record<string, string>
  body?: unknown
  node?: { req: Readable & { headers: Record<string, string> } }
}
type Handler = (event: H3Event) => Promise<unknown>

let parseRoute: Handler
let previewRoute: Handler
let importRoute: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  parseRoute = (await import('../../server/api/children/import/parse.post')).default as Handler
  previewRoute = (await import('../../server/api/children/import/preview.post')).default as Handler
  importRoute = (await import('../../server/api/children/import/index.post')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): H3Event {
  const body = options.body === undefined ? undefined : JSON.parse(JSON.stringify(options.body))
  const event: FakeEvent = {
    headers: { 'content-length': String(JSON.stringify(options.body ?? {}).length), ...options.headers }, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    query: {}, body,
  }
  return event as unknown as H3Event
}

/** An upload as the browser sends it: multipart/form-data with the file, read from the request stream. */
function uploadOf(user: SessionUser, file: Buffer, filename: string, options: { token?: string; length?: string } = {}): H3Event {
  const boundary = 'testboundary42'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    file, Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const headers: Record<string, string> = { 'content-type': `multipart/form-data; boundary=${boundary}` }
  if (options.length !== '') headers['content-length'] = options.length ?? String(body.length)
  const req = Object.assign(Readable.from([body]), { headers })
  const event: FakeEvent = {
    headers, context: {}, query: {}, node: { req },
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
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
    return { status: refused.statusCode, code: refused.data?.code ?? refused.code ?? 'unknown' }
  }
}

const FILE = testXlsx([
  ['Vorname', 'Nachname', 'Geburtsdatum', 'Mutter'],
  ['Mia', 'Sonne', { n: 44319, s: 1 }, 'Anna Sonne'],
  ['Ben', 'Mond', '10.01.2022', ''],
  ['', 'Ohne', '01.01.2021', ''],
])
const TABLE = {
  headings: ['Vorname', 'Nachname', 'Geburtsdatum'], rows: [['Mia', 'Sonne', '2021-05-03'], ['Ben', 'Mond', '2022-01-10']],
  mapping: ['firstName', 'lastName', 'birthDate'],
}

describe('the routes of „Kinder übernehmen“', () => {
  let leitung: SessionUser
  let tablet: SessionUser
  beforeEach(() => {
    db = createTestDb()
    checkpoint.mockClear()
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
  })

  const logged = () => db.select().from(accessLog).all()

  it('reads the upload, previews without writing and imports with one entry in the Zugriffsprotokoll', async () => {
    const read = await parseRoute(uploadOf(leitung, FILE, 'kinder.xlsx')) as ChildImportFileDto
    const file = read.sheets[0]!
    expect(file).toMatchObject({
      headings: ['Vorname', 'Nachname', 'Geburtsdatum', 'Mutter'], lines: [2, 3, 4],
      mapping: ['firstName', 'lastName', 'birthDate', 'contact1.name'],
    })
    const body = { headings: file.headings, rows: file.rows, lines: file.lines, mapping: file.mapping }
    const preview = await previewRoute(eventOf(leitung, { body })) as ChildImportPreviewDto
    expect(preview.rows.map(row => row.status)).toEqual(['ok', 'ok', 'error'])
    // The trial run's pages do not stay in the write-ahead log.
    expect(checkpoint).toHaveBeenCalledWith('wal_checkpoint(TRUNCATE)')
    expect(db.select().from(children).all()).toEqual([])
    expect(logged()).toEqual([])

    expect(await importRoute(eventOf(leitung, { body: { ...body, include: [0, 1] } }))).toMatchObject({ created: 2, planned: 2 })
    expect(db.select().from(children).all().map(row => row.firstName)).toEqual(['Mia', 'Ben'])
    expect(logged()).toEqual([expect.objectContaining({
      action: 'child.import', subjectKind: 'system', subjectId: null, subjectLabel: '', facilityId: 1, actorUserId: leitung.id,
      detail: '2 Kinder angelegt',
    })])
  })

  it('takes a workbook with several sheets: Eltern rows as Bezugspersonen, one entry naming the sheets; the tablet never', async () => {
    const workbook = testWorkbook([
      { name: 'Stammdaten', rows: [['Kind-Nr.', 'Vorname', 'Nachname', 'Geburtsdatum'], [1, 'Mia', 'Sonne', '03.05.2021'], [2, 'Ben', 'Mond', '10.01.2022']] },
      { name: 'Eltern', rows: [['Kind-Nr.', 'Name', 'Telefon'], [1, 'Anna Sonne', '0170 1'], [1, 'Bernd Sonne', '0170 2'], [3, 'Niemand', '0170 3']] },
    ])
    const read = await parseRoute(uploadOf(leitung, workbook, 'kinder.xlsx')) as ChildImportFileDto
    expect(read.sheets.map(sheet => [sheet.name, sheet.mapping])).toEqual([
      ['Stammdaten', ['childNumber', 'firstName', 'lastName', 'birthDate']], ['Eltern', ['childNumber', 'contact1.name', 'contact1.phoneHome']],
    ])
    const body = { sheets: read.sheets.map(({ name, headings, rows, lines, mapping }) => ({ name, headings, rows, lines, mapping })), main: 0 }
    const preview = await previewRoute(eventOf(leitung, { body })) as ChildImportPreviewDto
    expect(preview.rows.map(row => [row.name, row.contacts])).toEqual([['Mia Sonne', 2], ['Ben Mond', 0]])
    expect(preview.skipped).toEqual([{ sheet: 'Eltern', line: 4, kind: 'none', reason: 'Kind-Nummer „3“ steht nicht im Hauptblatt' }])
    expect(await refusal(() => importRoute(eventOf(tablet, { body: { ...body, include: [0] } })))).toEqual({ status: 403, code: 'forbidden' })
    expect(await importRoute(eventOf(leitung, { body: { ...body, include: [0, 1] } }))).toMatchObject({ created: 2, planned: 2 })
    expect(logged()).toEqual([expect.objectContaining({ action: 'child.import', detail: '2 Kinder angelegt aus 2 Tabellenblättern' })])
    // A shape the schema does not know is refused before the service sees it; one table alone (the page before) still goes.
    expect(childImportPreviewSchema.safeParse({ sheets: body.sheets, main: 20 }).success).toBe(false)
    expect(childImportPreviewSchema.safeParse({ sheets: Array(21).fill(body.sheets[0]), main: 0 }).success).toBe(false)
    expect(childImportSchema.safeParse({ ...TABLE, include: [0] }).success).toBe(true)
  })

  it('writes no entry when the import is refused (nothing is created), and folds the write-ahead log all the same', async () => {
    const body = { ...TABLE, rows: [['Mia', 'Sonne', '2021-05-03'], ['', 'Ohne', '2021-01-01']], include: [0, 1] }
    expect(await refusal(() => importRoute(eventOf(leitung, { body })))).toEqual({ status: 409, code: 'child_import_row_failed' })
    expect(db.select().from(children).all()).toEqual([])
    expect(logged()).toEqual([])
    expect(checkpoint).toHaveBeenCalledWith('wal_checkpoint(TRUNCATE)')
  })

  it('lets the Träger import into the facility he works in', async () => {
    const traeger = addUser(db, 'traeger', 'provider')
    expect(await importRoute(eventOf(traeger, { body: { ...TABLE, include: [1] } }))).toMatchObject({ created: 1, planned: 1 })
    expect(logged()).toEqual([expect.objectContaining({ action: 'child.import', detail: '1 Kind angelegt', facilityId: 1 })])
  })

  it('checks the size before reading: no Content-Length 411, too large 413', async () => {
    expect(await refusal(() => parseRoute(uploadOf(leitung, FILE, 'kinder.xlsx', { length: '' })))).toEqual({ status: 411, code: 'length_required' })
    expect(await refusal(() => parseRoute(uploadOf(leitung, FILE, 'kinder.xlsx', { length: String(6 * 1024 * 1024) }))))
      .toEqual({ status: 413, code: 'child_import_file_too_large' })
    const big = { headers: { 'content-length': String(13 * 1024 * 1024) } }
    expect(await refusal(() => previewRoute(eventOf(leitung, { body: TABLE, ...big })))).toEqual({ status: 413, code: 'child_import_too_big' })
    expect(await refusal(() => importRoute(eventOf(leitung, { body: { ...TABLE, include: [0] }, ...big })))).toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('refuses a Mitarbeiter account, a Gruppenleitung and the tablet, locked and unlocked by a Leitung', async () => {
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    const cases: [SessionUser, string | undefined, string][] = [
      [staff, undefined, 'children_tablet_only'], [lead, undefined, 'forbidden'], [tablet, undefined, 'forbidden'], [tablet, token, 'forbidden'],
    ]
    for (const [user, unlock, code] of cases) {
      expect(await refusal(() => parseRoute(uploadOf(user, FILE, 'kinder.xlsx', { token: unlock }))), user.username).toEqual({ status: 403, code })
      expect(await refusal(() => previewRoute(eventOf(user, { body: TABLE, token: unlock }))), user.username).toEqual({ status: 403, code })
      expect(await refusal(() => importRoute(eventOf(user, { body: { ...TABLE, include: [0] }, token: unlock }))), user.username).toEqual({ status: 403, code })
    }
    expect(db.select().from(children).all()).toEqual([])
    expect(logged().filter(row => row.action === 'child.import')).toEqual([])
  })

  it('creates the children in the Leitung\'s own facility only', async () => {
    const other = addFacility(db, 'Krippe')
    const otherLeitung = addUser(db, 'krippe', 'admin', null, other)
    expect(await importRoute(eventOf(otherLeitung, { body: { ...TABLE, include: [0] } }))).toMatchObject({ created: 1, planned: 1 })
    expect(db.select().from(children).all().map(row => row.facilityId)).toEqual([other])
    expect(logged()).toEqual([expect.objectContaining({ action: 'child.import', facilityId: other })])
  })
})
