import type { H3Event } from 'h3'
import type Database from 'better-sqlite3'
import type { Readable } from 'node:stream'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accessLog } from '../../server/db/schema'
import { seedDefaults } from '../../server/db/seed'
import { DEFAULT_KDF } from '../../server/lib/backupCrypto.mjs'
import { BACKUP_KDF, setBackupPassword } from '../../server/services/backupEncryption'
import { uploadDocument } from '../../server/services/childDocuments'
import { addNote } from '../../server/services/childNotes'
import { uploadEmployeeDocument } from '../../server/services/employeeDocuments'
import { todayIso } from '../../shared/domain/dates'
import type { AccessLogPageDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addUser, asChildViewer, documentTypeId } from '../helpers/fixtures'

/**
 * The Zugriffsprotokoll through its routes and through representative hooked routes, called as Nitro would (the
 * auto-imported helpers stubbed, the guards the real ones of server/utils/auth.ts): only the Träger reads it (the Leitung
 * gets 403); opening a child record, downloading a confidential document (flagged, its title never stored), the Excel
 * file of the log, the backup download and a change of the rights each write an entry.
 */
let db: Db
let sqlite: Database.Database
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('useSqlite', () => sqlite)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('setResponseHeaders', (event: FakeEvent, headers: Record<string, string>) => Object.assign(event.responseHeaders, headers))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
  responseHeaders: Record<string, string>
}
type Handler = (event: H3Event) => Promise<unknown>

const handlers: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission', 'requireChildPermission', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  const routes = {
    log: 'access-log/index.get', csv: 'access-log/csv.get', child: 'children/[id].get', file: 'child-documents/[id]/file.get',
    backup: 'backup.get', roleRights: 'rights/roles/[role].put',
    employeeDocDelete: 'employee-documents/[id].delete', employeeDocPut: 'employee-documents/[id].put',
  }
  for (const [key, route] of Object.entries(routes)) handlers[key] = (await import(`../../server/api/${route}`)).default as Handler
}, 60_000)

function call(name: string, user: SessionUser, options: Partial<Pick<FakeEvent, 'params' | 'query' | 'body'>> = {}) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() },
    params: {}, query: {}, body: undefined, responseHeaders: {}, ...options,
  }
  return { event, result: handlers[name]!(event as unknown as H3Event) }
}

async function status(run: Promise<unknown>): Promise<number | null> {
  try {
    await run
    return null
  }
  catch (error) {
    return (error as { statusCode?: number }).statusCode ?? 0
  }
}

const entries = () => db.select().from(accessLog).all()

describe('the Zugriffsprotokoll routes', () => {
  let provider: SessionUser
  let leitung: SessionUser
  let child: number

  beforeEach(() => {
    ({ db, sqlite } = createDb(':memory:'))
    migrateDb(db, 'server/db/migrations')
    seedDefaults(db)
    provider = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lena Leitung'))
    child = addChild(db, 1, { firstName: 'Mia', lastName: 'Müller' })
  })

  it('opens the log to the Träger only (the Leitung and a Mitarbeiter get 403)', async () => {
    expect(await status(call('log', leitung).result)).toBe(403)
    expect(await status(call('csv', leitung).result)).toBe(403)
    const staff = addUser(db, 'staff', 'observer', addEmployee(db, 'Sam Staff'))
    expect(await status(call('log', staff).result)).toBe(403)
    const view = await call('log', provider).result as AccessLogPageDto
    expect(view.total).toBe(0)
    // Reading a page is not itself logged; the printout is.
    expect(entries()).toEqual([])
    const printed = await call('log', provider, { query: { print: '1' } }).result as AccessLogPageDto
    expect(printed.page).toBe(1)
    expect(entries().map(row => [row.action, row.actorName])).toEqual([['list.accessLog', 'traeger']])
    expect(entries()[0]!.detail).toMatch(/^Ausdruck, /)
  })

  it('writes opening a child record, once within 10 minutes', async () => {
    await call('child', leitung, { params: { id: String(child) } }).result
    await call('child', leitung, { params: { id: String(child) } }).result
    expect(entries().map(row => [row.action, row.actorName, row.device, row.subjectKind, row.subjectId, row.subjectLabel])).toEqual([
      ['child.open', 'Lena Leitung', 'office', 'child', child, 'Mia Müller'],
    ])
  })

  it('writes reading a confidential note of someone else with the record, once within 10 minutes, never its text', async () => {
    const author = asChildViewer(addUser(db, 'anna', 'group_lead', addEmployee(db, 'Anna Autorin')))
    const secret = addNote(db, author, child, { date: '2026-10-19', text: 'Verdacht auf Kindeswohlgefährdung', educatorEmployeeId: null, confidential: true })
    addNote(db, author, child, { date: '2026-10-19', text: 'Hat gut gegessen', educatorEmployeeId: null })
    await call('child', leitung, { params: { id: String(child) } }).result
    await call('child', leitung, { params: { id: String(child) } }).result
    // The author reads the own note without an entry; whoever may not read it gets no entry either.
    await call('child', author, { params: { id: String(child) } }).result
    const staff = addUser(db, 'sam', 'group_lead', addEmployee(db, 'Sam Staff'))
    await call('child', staff, { params: { id: String(child) } }).result
    expect(entries().filter(row => row.action === 'child.note').map(row => [row.actorName, row.subjectLabel, row.objectId, row.detail])).toEqual([
      ['Lena Leitung', 'Mia Müller', secret, 'vertraulich'],
    ])
    expect(JSON.stringify(entries())).not.toContain('Verdacht')
  })

  it('writes downloading a confidential document as such, never its title', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('Inhalt des Gutachtens')])
    const id = uploadDocument(db, asChildViewer(leitung), 1, child, {
      typeId: documentTypeId(db, 1, 'Ärztliches Attest'), title: 'Gutachten Jugendamt', documentDate: '2026-09-01', confidential: true,
    }, { data: pdf, filename: 'gutachten.pdf' }, todayIso())
    const { event, result } = call('file', leitung, { params: { id: String(id) }, query: { download: '1' } })
    await result
    expect(event.responseHeaders['Content-Disposition']).toMatch(/^attachment/)
    expect(entries().map(row => [row.action, row.subjectLabel, row.objectId, row.detail])).toEqual([
      ['child.document', 'Mia Müller', id, 'Ärztliches Attest, vertraulich, heruntergeladen'],
    ])
    const stored = JSON.stringify(entries())
    expect(stored).not.toContain('Gutachten')
    expect(stored).not.toContain('Inhalt')
  })

  it('answers the Excel file of the filtered log and writes that it was exported', async () => {
    await call('child', leitung, { params: { id: String(child) } }).result
    const { event, result } = call('csv', provider, { query: { group: 'children' } })
    const body = await result as string
    expect(event.responseHeaders['Content-Type']).toMatch(/text\/csv/)
    expect(body).toContain('Kind: Mia Müller')
    const last = entries().at(-1)!
    expect([last.action, last.actorName, last.detail]).toEqual(['list.accessLog', 'traeger', expect.stringMatching(/^Excel-Datei, .* Art Kinderakten$/)])
  })

  it('writes the download of the backup (after the copy was taken)', async () => {
    // The download needs a Sicherungs-Passwort (server/services/backupEncryption.ts); a cheap key for the test.
    BACKUP_KDF.logN = 12
    await setBackupPassword(db, provider, null, { password: 'Tresor-Passwort-2026', passwordRepeat: 'Tresor-Passwort-2026', writtenDown: true })
    BACKUP_KDF.logN = DEFAULT_KDF.logN
    const { result } = call('backup', provider)
    const stream = await result as Readable
    for await (const _ of stream) { /* read to the end */ }
    expect(entries().map(row => [row.action, row.actorName, row.subjectKind])).toEqual([
      ['access.backupPasswordSet', 'traeger', 'system'], ['list.backup', 'traeger', 'system'],
    ])
  })

  it('writes nothing for a refused request (no right, no such record)', async () => {
    const staff = addUser(db, 'staff', 'observer', addEmployee(db, 'Sam Staff'))
    expect(await status(call('child', staff, { params: { id: String(child) } }).result)).toBe(403)
    expect(await status(call('child', leitung, { params: { id: '9999' } }).result)).toBe(404)
    expect(await status(call('file', leitung, { params: { id: '9999' }, query: {} }).result)).toBe(404)
    expect(await status(call('employeeDocDelete', leitung, { params: { id: '9999' } }).result)).toBe(404)
    expect(entries()).toEqual([])
  })

  it('writes two deletions of documents of the same person, and an edit followed by a deletion, as separate entries', async () => {
    const anna = addEmployee(db, 'Anna Akte')
    const upload = (title: string) => uploadEmployeeDocument(db, provider, 1, anna, {
      folder: 'qualifications', title, documentDate: '2026-09-01', note: '',
    }, { data: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(title)]), filename: 'scan.pdf' })
    const [first, second, third] = [upload('Erste Hilfe'), upload('Kinderschutz'), upload('Brandschutz')]
    await call('employeeDocDelete', provider, { params: { id: String(first) } }).result
    await call('employeeDocDelete', provider, { params: { id: String(second) } }).result
    await call('employeeDocPut', provider, {
      params: { id: String(third) }, body: { folder: 'qualifications', title: 'Brandschutz 2026', documentDate: '2026-09-02', note: '' },
    }).result
    await call('employeeDocDelete', provider, { params: { id: String(third) } }).result
    expect(entries().map(row => [row.subjectLabel, row.objectId, row.detail])).toEqual([
      ['Anna Akte', first, 'Dokument gelöscht'], ['Anna Akte', second, 'Dokument gelöscht'],
      ['Anna Akte', third, 'Dokument geändert'], ['Anna Akte', third, 'Dokument gelöscht'],
    ])
    expect(JSON.stringify(entries())).not.toMatch(/Erste Hilfe|Kinderschutz|Brandschutz/)
  })

  it('writes a change of the rights of a role', async () => {
    await call('roleRights', provider, { params: { role: 'admin' }, body: { bundles: [] } }).result
    expect(entries().map(row => [row.action, row.actorName, row.detail])).toEqual([['access.rights', 'traeger', 'Rolle Leitung']])
  })
})
