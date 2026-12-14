import type { H3Event } from 'h3'
import type Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accessLog } from '../../server/db/schema'
import { seedDefaults } from '../../server/db/seed'
import { DEFAULT_KDF, decryptFile, keysForFile } from '../../server/lib/backupCrypto.mjs'
import { runDailyBackup } from '../../server/services/backup'
import { BACKUP_KDF, backupRecipient } from '../../server/services/backupEncryption'
import { todayIso } from '../../shared/domain/dates'
import type { BackupStatusDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, TEST_PASSWORD } from '../helpers/fixtures'

/**
 * „Sicherungen verschlüsselt“ through the routes, called as Nitro would (the auto-imported helpers stubbed, the guards
 * the real ones of server/utils/auth.ts): only the Träger (backup.download) reaches them; the download is refused until
 * a Sicherungs-Passwort is set and then streams an encrypted file; setting, changing and replacing ask for the own login
 * password first.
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
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('setResponseHeaders', (event: FakeEvent, headers: Record<string, string>) => Object.assign(event.responseHeaders, headers))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string }
  body: unknown
  responseHeaders: Record<string, string>
}
type Handler = (event: H3Event) => Promise<unknown>

const handlers: Record<string, Handler> = {}
const ROUTES = {
  download: 'backup.get', status: 'backup/status.get', set: 'backup/password.post', change: 'backup/password.put',
  forgotten: 'backup/password-forgotten.post', check: 'backup/check.post',
}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission'] as const) vi.stubGlobal(name, auth[name])
  for (const [key, route] of Object.entries(ROUTES)) handlers[key] = (await import(`../../server/api/${route}`)).default as Handler
}, 60_000)

function call(name: keyof typeof ROUTES, user: SessionUser, body: unknown = undefined) {
  const event: FakeEvent = {
    headers: {}, context: {}, session: { user: { id: user.id }, loggedInAt: new Date().toISOString() }, body, responseHeaders: {},
  }
  return { event, result: handlers[name]!(event as unknown as H3Event) }
}

async function refusal(run: Promise<unknown>): Promise<[number, string] | null> {
  try {
    await run
    return null
  }
  catch (error) {
    // A ServiceError (defineServiceHandler is stubbed) or an h3 error of a guard.
    const failure = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return [failure.statusCode ?? 0, failure.data?.code ?? failure.code ?? '']
  }
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const PASSWORD = 'Tresor-Passwort-2026'
const NEW_PASSWORD = 'Neues-Tresor-Passwort-27'
const newPassword = (password = PASSWORD) => ({ currentPassword: TEST_PASSWORD, password, passwordRepeat: password, writtenDown: true })

let dir: string
let backups: string
const previousBackupDir = process.env.BACKUP_DIR

describe('the routes of the Datensicherung', () => {
  let provider: SessionUser
  let leitung: SessionUser

  beforeEach(() => {
    BACKUP_KDF.logN = 12
    dir = mkdtempSync(join(tmpdir(), 'dienstplan-sicherung-routen-'))
    backups = join(dir, 'backups')
    process.env.BACKUP_DIR = backups
    ;({ db, sqlite } = createDb(join(dir, 'source', 'app.db')))
    migrateDb(db, 'server/db/migrations')
    seedDefaults(db)
    provider = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lena Leitung'))
  })

  afterEach(() => {
    BACKUP_KDF.logN = DEFAULT_KDF.logN
    sqlite.close()
  })

  afterAll(() => {
    if (previousBackupDir === undefined) delete process.env.BACKUP_DIR
    else process.env.BACKUP_DIR = previousBackupDir
  })

  it('lets only the Träger in (the Leitung and a Mitarbeiter get 403)', async () => {
    const staff = addUser(db, 'staff', 'observer', addEmployee(db, 'Sam Staff'))
    for (const user of [leitung, staff]) {
      for (const name of Object.keys(ROUTES) as Array<keyof typeof ROUTES>) {
        expect((await refusal(call(name, user, newPassword()).result))?.[0], `${name} ${user.username}`).toBe(403)
      }
    }
    expect(backupRecipient(db)).toBeNull()
  })

  it('refuses the download until a Sicherungs-Passwort is set, and writes nothing to the log', async () => {
    expect(await refusal(call('download', provider).result)).toEqual([403, 'backup_password_missing'])
    expect(db.select().from(accessLog).all()).toEqual([])
    const status = await call('status', provider).result as BackupStatusDto
    expect(status).toMatchObject({ passwordSet: false, nightly: true })
  })

  it('sets the password after the own login password, then streams an encrypted download that opens with it', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-04')
    expect(await refusal(call('set', provider, { ...newPassword(), currentPassword: 'falsches-Login' }).result)).toEqual([400, 'wrong_password'])
    expect(backupRecipient(db)).toBeNull()
    expect(await call('set', provider, newPassword()).result).toEqual({ encrypted: 1, reencrypted: 0, skipped: 0, deleted: 0 })
    expect(readdirSync(backups)).toEqual(['app-2026-10-04.sicherung'])

    const { event, result } = call('download', provider)
    const stream = await result as Readable
    expect(event.responseHeaders['Content-Disposition']).toBe(`attachment; filename="dienstplan-${todayIso()}.sicherung"`)
    expect(event.responseHeaders['Content-Type']).toBe('application/octet-stream')
    const bytes = await readAll(stream)
    expect(Number(event.responseHeaders['Content-Length'])).toBe(bytes.length)
    expect(bytes.subarray(0, 8).toString('ascii')).toBe('DPSICHER')
    writeFileSync(join(dir, 'download.sicherung'), bytes)
    await decryptFile(join(dir, 'download.sicherung'), join(dir, 'download.db'), await keysForFile(join(dir, 'download.sicherung'), PASSWORD))
    expect(existsSync(join(dir, 'download.db'))).toBe(true)
    // The temporary file is gone once the answer was sent.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(existsSync((stream as unknown as { path: string }).path)).toBe(false)
    expect(db.select().from(accessLog).all().map(row => row.action)).toEqual(['access.backupPasswordSet', 'list.backup'])
  })

  it('changes, checks and replaces the password through the routes', async () => {
    await call('set', provider, newPassword()).result
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    expect(await call('check', provider, { password: PASSWORD }).result).toEqual({ date: '2026-10-05' })
    expect(await refusal(call('check', provider, { password: 'falsches-Passwort' }).result)).toEqual([400, 'wrong_backup_password'])
    expect(await refusal(call('change', provider, { ...newPassword(NEW_PASSWORD), oldPassword: PASSWORD, currentPassword: 'falsch' }).result))
      .toEqual([400, 'wrong_password'])
    expect(await call('change', provider, { ...newPassword(NEW_PASSWORD), oldPassword: PASSWORD }).result)
      .toEqual({ encrypted: 0, reencrypted: 1, skipped: 0, deleted: 0 })
    expect(await call('check', provider, { password: NEW_PASSWORD }).result).toEqual({ date: '2026-10-05' })
    expect(await refusal(call('forgotten', provider, { ...newPassword(PASSWORD), confirmLoss: false }).result)).toEqual([400, 'backup_loss_not_confirmed'])
    expect(await call('forgotten', provider, { ...newPassword(PASSWORD), confirmLoss: true }).result)
      .toMatchObject({ deleted: 1 })
    expect(readdirSync(backups)).toEqual([`app-${todayIso()}.sicherung`])
    expect(await call('check', provider, { password: PASSWORD }).result).toEqual({ date: todayIso() })
    const status = await call('status', provider).result as BackupStatusDto
    expect(status).toMatchObject({ passwordSet: true, encrypted: 1, plain: 0, newest: todayIso() })
  })
})
