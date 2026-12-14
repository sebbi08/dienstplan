import type { H3Event } from 'h3'
import type Database from 'better-sqlite3'
import type { Readable } from 'node:stream'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accessLog } from '../../server/db/schema'
import { seedDefaults } from '../../server/db/seed'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addUser } from '../helpers/fixtures'
import { collect, unzip } from '../helpers/unzip'

/**
 * The routes of the „Datenauskunft“ (server/api/retention/export*.get.ts), called as Nitro would (helpers stubbed, the
 * real guards of server/utils/auth.ts): only the Träger (the Leitung and a Mitarbeiter get 403); the ZIP comes as a
 * stream with no-store and a UTF-8 file name; each download writes „Datenexport erstellt“ into the Zugriffsprotokoll; a
 * request another site made (Sec-Fetch-Site) is refused before anything is logged.
 */
let db: Db
let sqlite: Database.Database
const renderHtmlPdf = vi.fn(async (html: string) => Buffer.from(`%PDF-1.7\n${html}`))
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('useSqlite', () => sqlite)
vi.stubGlobal('renderHtmlPdf', renderHtmlPdf)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
// requireUser writes the activity time into the session (at most once a minute).
vi.stubGlobal('setUserSession', async (event: FakeEvent, data: object) => Object.assign(event.session as object, data))
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('setResponseHeaders', (event: FakeEvent, headers: Record<string, string>) => Object.assign(event.responseHeaders, headers))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  query: Record<string, string>
  responseHeaders: Record<string, string>
}
type Handler = (event: H3Event) => Promise<unknown>

const handlers: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  handlers.export = (await import('../../server/api/retention/export.get')).default as Handler
  handlers.people = (await import('../../server/api/retention/export-people.get')).default as Handler
}, 60_000)

function call(name: string, user: SessionUser, query: Record<string, string> = {}, headers: Record<string, string | undefined> = {}) {
  const event: FakeEvent = {
    // The page's own fetch sends x-data-export: 1 with the ZIP request; a test may leave it out (undefined).
    headers: Object.fromEntries(Object.entries({ ...(name === 'export' ? { 'x-data-export': '1' } : {}), ...headers }).filter(([, value]) => value !== undefined)) as Record<string, string>,
    context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, query, responseHeaders: {},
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

describe('the Datenauskunft routes', () => {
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
    renderHtmlPdf.mockClear()
  })

  it('is the Träger\'s only (the Leitung and a Mitarbeiter get 403, nothing is logged)', async () => {
    const staff = addUser(db, 'staff', 'observer', addEmployee(db, 'Sam Staff'))
    for (const user of [leitung, staff]) {
      expect(await status(call('export', user, { kind: 'child', id: String(child) }).result)).toBe(403)
      expect(await status(call('people', user).result)).toBe(403)
    }
    expect(renderHtmlPdf).not.toHaveBeenCalled()
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('streams the ZIP with no-store and logs „Datenexport erstellt“', async () => {
    const { event, result } = call('export', provider, { kind: 'child', id: String(child) })
    const stream = await result as Readable
    expect(event.responseHeaders).toMatchObject({
      'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    })
    expect(event.responseHeaders['Content-Disposition']).toMatch(
      /^attachment; filename="Datenauskunft-Mia-M_ller-\d{4}-\d{2}-\d{2}\.zip"; filename\*=UTF-8''Datenauskunft-Mia-M%C3%BCller-/,
    )
    const files = unzip(await collect(stream))
    expect(files.get('Übersicht.pdf')!.toString()).toContain('Kind: Mia Müller')
    expect(files.has('Daten/datenauskunft.json')).toBe(true)
    const logged = db.select().from(accessLog).all()
    expect(logged.map(row => [row.action, row.actorName, row.subjectKind, row.subjectId])).toEqual([['child.export', 'traeger', 'child', child]])
  })

  it('refuses a request another site made, before anything is read or logged', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const { event, result } = call('export', provider, { kind: 'child', id: String(child) }, { 'sec-fetch-site': site })
      expect(await status(result)).toBe(403)
      expect(event.responseHeaders).toEqual({})
      // The list has no side effect and is fetched while the page renders on the server, with the request's headers.
      expect(await status(call('people', provider, {}, { 'sec-fetch-site': site }).result)).toBeNull()
    }
    expect(renderHtmlPdf).not.toHaveBeenCalled()
    expect(db.select().from(accessLog).all()).toEqual([])
    // The app's own page (same-origin) and the address bar (none) pass.
    for (const site of ['same-origin', 'none']) {
      expect(await status(call('export', provider, { kind: 'child', id: String(child) }, { 'sec-fetch-site': site }).result)).toBeNull()
    }
    expect(db.select().from(accessLog).all()).toHaveLength(2)
  })

  it('gives the ZIP only to the app\'s own page (the header its fetch sends), before anything is logged', async () => {
    for (const value of [undefined, '0', 'yes']) {
      expect(await status(call('export', provider, { kind: 'child', id: String(child) }, { 'x-data-export': value }).result)).toBe(403)
    }
    expect(renderHtmlPdf).not.toHaveBeenCalled()
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('escapes the UTF-8 file name fully (RFC 8187)', async () => {
    const other = addChild(db, 1, { firstName: 'Liam', lastName: 'O\'Brien (Jr.)' })
    const { event, result } = call('export', provider, { kind: 'child', id: String(other) })
    await result
    expect(event.responseHeaders['Content-Disposition']).toMatch(/filename\*=UTF-8''Datenauskunft-Liam-O%27Brien-%28Jr\.%29-\d{4}/)
  })

  it('answers 404 for an unknown person and refuses a bad query (h3 makes it a 400)', async () => {
    expect(await status(call('export', provider, { kind: 'employee', id: '999' }).result)).toBe(404)
    expect(await status(call('export', provider, { kind: 'group', id: '1' }).result)).not.toBeNull()
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('lists the children, the employees, the applicants and the Infogespräche of every facility', async () => {
    const people = await call('people', provider).result as Record<'children' | 'employees' | 'applicants' | 'infoVisits', { name: string; kind: string }[]>
    expect(people.children.map(person => person.name)).toEqual(['Müller, Mia'])
    expect(people.employees.map(person => [person.kind, person.name])).toEqual([['employee', 'Lena Leitung'], ['user', 'traeger']])
    expect(people.applicants).toEqual([])
    expect(people.infoVisits).toEqual([])
  })
})
