import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accessLog, appSettings } from '../../server/db/schema'
import { seedDefaults } from '../../server/db/seed'
import { DEFAULT_KDF, createRecipient, decryptFile, encryptFile, keysForFile } from '../../server/lib/backupCrypto.mjs'
import { ServiceError } from '../../server/lib/errors'
import { scryptStats } from '../../server/lib/password'
import * as backupService from '../../server/services/backup'
import { runDailyBackup } from '../../server/services/backup'
import {
  BACKUP_KDF, backupRecipient, backupStatus, changeBackupPassword, checkBackupPassword, replaceForgottenBackupPassword,
  resumeBackupReencryption, setBackupPassword,
} from '../../server/services/backupEncryption'
import { BACKUP_WORKER_LIMITS, backupJobFinished, currentBackupJob, resetBackupJobs } from '../../server/services/backupJobs'
import type { SessionUser } from '../../shared/types/api'
import { addUser } from '../helpers/fixtures'

/**
 * The Sicherungs-Passwort (server/services/backupEncryption.ts): set once (the plain nightly backups get encrypted),
 * changed with the old one (re-encrypted), replaced when forgotten (a fresh backup first, then what the new password
 * opens kept, the rest deleted), checked („Passwort prüfen“ opens the newest backup), „Umstellung fortsetzen“ – the
 * file work as background jobs in a worker thread, wrong tries locked like the second sign-in step, everything in the
 * Zugriffsprotokoll.
 */
const PASSWORD = 'Tresor-Passwort-2026'
const NEW_PASSWORD = 'Neues-Tresor-Passwort-27'
const NOW = new Date('2026-10-05T10:00:00Z')
const input = (password = PASSWORD) => ({ password, passwordRepeat: password, writtenDown: true })
const FAST = { logN: 12, r: 8, p: 1 }

let db: Db
let sqlite: Database.Database
let dir: string
let backups: string
let traeger: SessionUser

beforeEach(() => {
  BACKUP_KDF.logN = 12
  resetBackupJobs()
  dir = mkdtempSync(join(tmpdir(), 'dienstplan-sicherung-'))
  process.env.BACKUP_TEMP_DIR = join(dir, 'tmp')
  ;({ db, sqlite } = createDb(join(dir, 'source', 'app.db')))
  migrateDb(db, 'server/db/migrations')
  seedDefaults(db)
  traeger = addUser(db, 'traeger', 'provider')
  backups = join(dir, 'backups')
})

afterEach(async () => {
  await backupJobFinished()
  BACKUP_KDF.logN = DEFAULT_KDF.logN
  delete process.env.BACKUP_TEMP_DIR
  vi.restoreAllMocks()
  sqlite.close()
})

async function codeOf(run: Promise<unknown>): Promise<[number, string] | null> {
  try {
    await run
    return null
  }
  catch (error) {
    if (!(error instanceof ServiceError)) throw error
    return [error.statusCode, error.code]
  }
}

/** Runs a flow and waits for its background job; the finished job. */
async function finished(run: Promise<void>) {
  await run
  await backupJobFinished()
  return currentBackupJob()
}

const logged = () => db.select().from(accessLog).all().map(row => [row.action, row.detail])
const files = () => readdirSync(backups).sort()
const nightly = (day: string) => runDailyBackup(sqlite, backups, day, { recipient: backupRecipient(db) })

describe('the Sicherungs-Passwort', () => {
  it('is not set at first: the backups stay plain, the status says so', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-04', { recipient: backupRecipient(db) })
    expect(await backupStatus(db, backups, NOW)).toEqual({
      passwordSet: false, setAt: null, nightly: true, newest: '2026-10-04', encrypted: 0, plain: 1, otherKey: 0, lockedUntil: null,
      job: null, problems: [], setup: [],
    })
    expect(await backupStatus(db, null, NOW)).toMatchObject({ nightly: false, newest: null })
  })

  it('needs 12 characters, the same twice and „sicher aufgeschrieben“', async () => {
    expect(await codeOf(setBackupPassword(db, traeger, backups, input('kurz-11-Zei'), NOW))).toEqual([400, 'backup_password_too_short'])
    expect(await codeOf(setBackupPassword(db, traeger, backups, { ...input(), passwordRepeat: `${PASSWORD}!` }, NOW)))
      .toEqual([400, 'backup_password_mismatch'])
    expect(await codeOf(setBackupPassword(db, traeger, backups, { ...input(), writtenDown: false }, NOW)))
      .toEqual([400, 'backup_password_not_written_down'])
    expect(backupRecipient(db)).toBeNull()
  })

  it('stores only the public key, salt and cost – never the password – and encrypts the plain backups in the background', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-03')
    await runDailyBackup(sqlite, backups, '2026-10-04')
    await setBackupPassword(db, traeger, backups, input(), NOW)
    // The request answers at once; the job runs on.
    expect(currentBackupJob()).toMatchObject({ kind: 'encrypt', running: true })
    await backupJobFinished()
    expect(currentBackupJob()).toMatchObject({
      kind: 'encrypt', running: false, done: 2, total: 2, error: null, failed: [],
      result: { encrypted: 2, reencrypted: 0, skipped: 0, deleted: 0, created: false },
    })
    expect(files()).toEqual(['app-2026-10-03.sicherung', 'app-2026-10-04.sicherung'])
    const stored = db.select().from(appSettings).all().find(row => row.key === 'backup_encryption')!
    expect(Object.keys(JSON.parse(stored.value)).sort()).toEqual(['kdf', 'publicKey', 'salt', 'setAt'])
    expect(stored.value).not.toContain(PASSWORD)
    expect(JSON.parse(stored.value).kdf).toEqual({ logN: 12, r: 8, p: 1 })
    // The password alone opens them.
    await decryptFile(join(backups, 'app-2026-10-04.sicherung'), join(dir, 'out.db'), await keysForFile(join(backups, 'app-2026-10-04.sicherung'), PASSWORD))
    expect(existsSync(join(dir, 'out.db'))).toBe(true)
    expect(await backupStatus(db, backups, NOW)).toMatchObject({ passwordSet: true, setAt: NOW.toISOString(), encrypted: 2, plain: 0, otherKey: 0 })
    expect(logged()).toEqual([['access.backupPasswordSet', '']])
    // Only once: changing it is its own flow.
    expect(await codeOf(setBackupPassword(db, traeger, backups, input(NEW_PASSWORD), NOW))).toEqual([409, 'backup_password_set'])
  })

  it('derives the key with scrypt N = 2^17 off the event loop (in the queue of the password checks)', async () => {
    BACKUP_KDF.logN = DEFAULT_KDF.logN
    const before = scryptStats.sync
    await setBackupPassword(db, traeger, null, input(), NOW)
    expect(scryptStats.sync).toBe(before)
    expect(JSON.parse(db.select().from(appSettings).all().find(row => row.key === 'backup_encryption')!.value).kdf).toEqual(DEFAULT_KDF)
    // Without a backup folder there is nothing to do in the background.
    expect(currentBackupJob()).toBeNull()
  }, 30_000)

  it('changes with the old password: the nightly backups are re-encrypted, the old password opens none of them', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-04')
    await nightly('2026-10-05')
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: 'falsches-Passwort-1' }, NOW)))
      .toEqual([400, 'wrong_backup_password'])
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input('kurz'), oldPassword: PASSWORD }, NOW)))
      .toEqual([400, 'backup_password_too_short'])
    const job = await finished(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW))
    expect(job).toMatchObject({ kind: 'change', done: 2, total: 2, result: { encrypted: 0, reencrypted: 2, skipped: 0, deleted: 0 } })
    for (const name of ['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung']) {
      await expect(keysForFile(join(backups, name), PASSWORD)).rejects.toMatchObject({ code: 'wrong_password' })
      await expect(keysForFile(join(backups, name), NEW_PASSWORD)).resolves.toBeTruthy()
    }
    expect(files()).toHaveLength(2)
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(0)
    expect(logged()).toEqual([
      ['access.backupPasswordSet', ''],
      ['access.backupPasswordChecked', 'Passwort ändern: falsch'],
      ['access.backupPasswordChanged', ''],
    ])
  })

  it('leaves a damaged backup as it is when changing, and says so', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-05')
    writeFileSync(join(backups, 'app-2026-10-04.sicherung'), readFileSync(join(backups, 'app-2026-10-05.sicherung')).subarray(0, 500))
    const job = await finished(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW))
    expect(job!.result).toMatchObject({ reencrypted: 1, skipped: 1 })
    expect(job!.failed).toEqual([{ name: 'app-2026-10-04.sicherung', reason: 'damaged' }])
    expect(files()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
  })

  it('refuses a second change while the first one runs, and a change against a key changed meanwhile', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-05')
    const change = (password: string) => changeBackupPassword(db, traeger, backups, { ...input(password), oldPassword: PASSWORD }, NOW)
    // Two at once: both check the old password, only one stores its key.
    const results = await Promise.all([codeOf(change(NEW_PASSWORD)), codeOf(change('Drittes-Tresor-Passwort'))])
    expect(results.filter(result => result === null)).toHaveLength(1)
    expect(results.filter(result => result !== null)[0]![0]).toBe(409)
    expect(['backup_job_running', 'backup_password_changed_meanwhile']).toContain(results.find(result => result)![1])
    await backupJobFinished()
    const winner = results[0] === null ? NEW_PASSWORD : 'Drittes-Tresor-Passwort'
    await expect(keysForFile(join(backups, 'app-2026-10-05.sicherung'), winner)).resolves.toBeTruthy()
    expect(logged().filter(([action]) => action === 'access.backupPasswordChanged')).toHaveLength(1)
    // While a job runs: 409 for every other flow.
    await changeBackupPassword(db, traeger, backups, { ...input(PASSWORD), oldPassword: winner }, NOW)
    expect(await codeOf(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))).toEqual([409, 'backup_job_running'])
  })

  it('checks the password in the background: the newest backup is decrypted and checked („Passwort prüfen“)', async () => {
    expect(await codeOf(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))).toEqual([409, 'backup_password_missing'])
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    expect((await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW)))!.check).toEqual({ date: null, readable: true })
    await nightly('2026-10-04')
    await nightly('2026-10-05')
    expect((await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW)))!.check).toEqual({ date: '2026-10-05', readable: true })
    expect(await codeOf(checkBackupPassword(db, traeger, backups, 'falsches-Passwort-1', NOW))).toEqual([400, 'wrong_backup_password'])
    // Nothing decrypted is left lying around.
    expect(files()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
    expect(readdirSync(join(dir, 'tmp'))).toEqual([])
    expect(logged().slice(1)).toEqual([
      ['access.backupPasswordChecked', 'stimmt (noch keine Sicherung mit diesem Passwort)'],
      ['access.backupPasswordChecked', 'stimmt, Sicherung vom 05.10.2026 lesbar'],
      ['access.backupPasswordChecked', 'Passwort prüfen: falsch'],
    ])
  })

  it('keeps the event loop free while the check decrypts and checks the backup (a worker thread)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    // A database of some megabytes, so the check takes a while.
    sqlite.exec('CREATE TABLE ballast (data BLOB)')
    const insert = sqlite.prepare('INSERT INTO ballast VALUES (randomblob(65536))')
    for (let row = 0; row < 300; row++) insert.run()
    await nightly('2026-10-05')
    let ticks = 0
    const timer = setInterval(() => ticks++, 1)
    let longest = 0
    let last = performance.now()
    const watch = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 5)
    await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))
    clearInterval(timer)
    clearInterval(watch)
    expect(currentBackupJob()!.check).toEqual({ date: '2026-10-05', readable: true })
    expect(ticks).toBeGreaterThan(5)
    expect(longest).toBeLessThan(500)
  }, 30_000)

  it('says when the newest backup cannot be read (damaged)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-05')
    const file = join(backups, 'app-2026-10-05.sicherung')
    const bytes = readFileSync(file)
    bytes[bytes.length - 100] = bytes[bytes.length - 100]! ^ 1
    writeFileSync(file, bytes)
    expect((await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW)))!.check).toEqual({ date: '2026-10-05', readable: false })
    expect(files()).toEqual(['app-2026-10-05.sicherung'])
    expect(readdirSync(join(dir, 'tmp'))).toEqual([])
    expect(logged().at(-1)).toEqual(['access.backupPasswordChecked', 'stimmt, Sicherung vom 05.10.2026 nicht lesbar'])
  })

  it('locks „Passwort prüfen“ and „Passwort ändern“ after 5 wrong tries, longer each round; the right one starts anew', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    const wrongRound = async (at: Date) => {
      for (let attempt = 1; attempt <= 4; attempt++) {
        expect(await codeOf(checkBackupPassword(db, traeger, backups, `falsch-${attempt}-abcdefgh`, at))).toEqual([400, 'wrong_backup_password'])
      }
      expect(await codeOf(checkBackupPassword(db, traeger, backups, 'falsch-5-abcdefgh', at))).toEqual([429, 'backup_password_locked'])
    }
    await wrongRound(NOW)
    expect(logged().at(-1)).toEqual(['access.backupPasswordChecked', 'Passwort prüfen: falsch, jetzt gesperrt'])
    expect(await codeOf(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))).toEqual([429, 'backup_password_locked'])
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW)))
      .toEqual([429, 'backup_password_locked'])
    expect((await backupStatus(db, backups, NOW)).lockedUntil).toBe(new Date(NOW.getTime() + 15 * 60_000).toISOString())
    // The second round in a row: 1 hour.
    const second = new Date(NOW.getTime() + 16 * 60_000)
    await wrongRound(second)
    expect((await backupStatus(db, backups, second)).lockedUntil).toBe(new Date(second.getTime() + 60 * 60_000).toISOString())
    const after = new Date(second.getTime() + 61 * 60_000)
    await finished(checkBackupPassword(db, traeger, backups, PASSWORD, after))
    expect((await backupStatus(db, backups, after)).lockedUntil).toBeNull()
    // The right one started the count anew: four wrong ones do not lock, the fifth locks for 15 minutes again.
    await wrongRound(after)
    expect((await backupStatus(db, backups, after)).lockedUntil).toBe(new Date(after.getTime() + 15 * 60_000).toISOString())
  })

  it('evaluates at most 5 of 10 wrong tries sent at once (each reserved before its key is derived)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    const results = await Promise.all(Array.from({ length: 10 }, (_, attempt) =>
      codeOf(checkBackupPassword(db, traeger, backups, `falsch-${attempt}-abcdefgh`, NOW))))
    const evaluated = logged().filter(([, detail]) => detail.startsWith('Passwort prüfen: falsch')).length
    expect(evaluated).toBeLessThanOrEqual(5)
    expect(results.filter(result => result?.[1] === 'backup_password_locked').length).toBeGreaterThanOrEqual(5)
    expect(results.every(result => result !== null)).toBe(true)
  })

  it('replaces a forgotten password: a fresh backup first, the old ones the new password does not open deleted', async () => {
    expect(await codeOf(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(), confirmLoss: true }, '2026-10-05', NOW)))
      .toEqual([409, 'backup_password_missing'])
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-03')
    await nightly('2026-10-04')
    expect(await codeOf(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: false }, '2026-10-05', NOW)))
      .toEqual([400, 'backup_loss_not_confirmed'])
    const job = await finished(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: true }, '2026-10-05', NOW))
    expect(job).toMatchObject({ kind: 'forgotten', error: null, result: { created: true, reencrypted: 0, deleted: 2 } })
    expect(files()).toEqual(['app-2026-10-05.sicherung'])
    await expect(keysForFile(join(backups, 'app-2026-10-05.sicherung'), NEW_PASSWORD)).resolves.toBeTruthy()
    expect((await finished(checkBackupPassword(db, traeger, backups, NEW_PASSWORD, NOW)))!.check).toEqual({ date: '2026-10-05', readable: true })
    expect(logged().map(([action]) => action)).toContain('access.backupPasswordReplaced')
  })

  it('keeps (and re-encrypts) the old backups the new password opens when „vergessen“ is used with a password valid before', async () => {
    // P1 set, 10-03 made and changed to P2, 10-04 made under P2; 10-02 under another P1 key (from a restored database).
    // Then „vergessen“ with P1: 10-02 opens and is kept, the P2 ones are deleted.
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-03')
    await finished(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW))
    const p1 = await createRecipient(PASSWORD, { kdf: FAST })
    await nightly('2026-10-04')
    const plain = join(dir, 'plain.db')
    await sqlite.backup(plain)
    await encryptFile(plain, join(backups, 'app-2026-10-02.sicherung'), p1.recipient)
    const job = await finished(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(), confirmLoss: true }, '2026-10-05', NOW))
    expect(job).toMatchObject({ error: null, result: { created: true, reencrypted: 1, deleted: 2 } })
    expect(files()).toEqual(['app-2026-10-02.sicherung', 'app-2026-10-05.sicherung'])
    for (const name of files()) await expect(keysForFile(join(backups, name), PASSWORD)).resolves.toBeTruthy()
    // All of them under the stored key now.
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(0)
  })

  it('deletes nothing when the fresh backup after „vergessen“ fails', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-03')
    await nightly('2026-10-04')
    vi.spyOn(backupService, 'createEncryptedBackup').mockRejectedValueOnce(Object.assign(new Error('Platte voll'), { code: 'ENOSPC' }))
    const job = await finished(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: true }, '2026-10-05', NOW))
    expect(job).toMatchObject({ kind: 'forgotten', error: 'ENOSPC', result: null })
    expect(files()).toEqual(['app-2026-10-03.sicherung', 'app-2026-10-04.sicherung'])
    // They are now „with an earlier password“: the tab offers „Umstellung fortsetzen“.
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(2)
  })

  it('continues an interrupted change with the earlier password („Umstellung fortsetzen“)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-03')
    await nightly('2026-10-04')
    // A forgotten-flow whose fresh backup failed left both under P1; the stored key is P2's.
    vi.spyOn(backupService, 'createEncryptedBackup').mockRejectedValueOnce(Object.assign(new Error('weg'), { code: 'EIO' }))
    await finished(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: true }, '2026-10-05', NOW))
    expect(await codeOf(resumeBackupReencryption(db, traeger, backups, 'falsches-Passwort-1', NOW))).toEqual([400, 'wrong_backup_password'])
    expect(logged().at(-1)).toEqual(['access.backupPasswordChecked', 'Umstellung fortsetzen: falsch'])
    const job = await finished(resumeBackupReencryption(db, traeger, backups, PASSWORD, NOW))
    expect(job).toMatchObject({ kind: 'resume', done: 2, total: 2, result: { reencrypted: 2, skipped: 0 } })
    for (const name of files()) await expect(keysForFile(join(backups, name), NEW_PASSWORD)).resolves.toBeTruthy()
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(0)
    expect(await codeOf(resumeBackupReencryption(db, traeger, backups, PASSWORD, NOW))).toEqual([409, 'backup_nothing_to_resume'])
  })
  it('takes the nightly backups of the current password along when a restored database brings back an older one', async () => {
    // The restored database knows P1; the nightly backups since were made with P2 (another key).
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    const p2 = await createRecipient(NEW_PASSWORD, { kdf: FAST })
    mkdirSync(backups, { recursive: true })
    for (const day of ['2026-10-03', '2026-10-04']) {
      const plain = join(dir, `${day}.db`)
      await sqlite.backup(plain)
      await encryptFile(plain, join(backups, `app-${day}.sicherung`), p2.recipient)
    }
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(2)
    // „Passwort ändern“ from the one valid at backup time to the current one: the P2 files are taken along.
    const job = await finished(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW))
    expect(job!.result).toMatchObject({ reencrypted: 2, skipped: 0 })
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(0)
    for (const name of files()) await expect(keysForFile(join(backups, name), NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('keeps the backups of the current password when „vergessen“ is used with it (after a restore)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    const p2 = await createRecipient(NEW_PASSWORD, { kdf: FAST })
    mkdirSync(backups, { recursive: true })
    const plain = join(dir, 'plain.db')
    await sqlite.backup(plain)
    await encryptFile(plain, join(backups, 'app-2026-10-04.sicherung'), p2.recipient)
    await nightly('2026-10-03')
    const job = await finished(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: true }, '2026-10-05', NOW))
    expect(job!.result).toMatchObject({ created: true, reencrypted: 1, deleted: 1 })
    expect(files()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
    expect((await backupStatus(db, backups, NOW)).otherKey).toBe(0)
  })
  it('checks the newest backup made for the stored password, not a newer one of another (after a restore)', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-03')
    const p2 = await createRecipient(NEW_PASSWORD, { kdf: FAST })
    const plain = join(dir, 'plain.db')
    await sqlite.backup(plain)
    await encryptFile(plain, join(backups, 'app-2026-10-04.sicherung'), p2.recipient)
    expect((await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW)))!.check).toEqual({ date: '2026-10-03', readable: true })
  })

  it('stops a step that takes too long, reports it, removes the check copy and lets the queue go on', async () => {
    await finished(setBackupPassword(db, traeger, backups, input(), NOW))
    await nightly('2026-10-04')
    const limits = { ...BACKUP_WORKER_LIMITS }
    BACKUP_WORKER_LIMITS.baseMs = 1
    BACKUP_WORKER_LIMITS.perMbMs = 0
    try {
      const job = await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))
      expect(job).toMatchObject({ kind: 'check', error: 'timeout', failed: [{ name: 'app-2026-10-04.sicherung', reason: 'timeout' }] })
    }
    finally {
      Object.assign(BACKUP_WORKER_LIMITS, limits)
    }
    expect(readdirSync(join(dir, 'tmp'))).toEqual([])
    // The queue is free: the nightly backup and the next job run.
    expect(await nightly('2026-10-05')).toBe(join(backups, 'app-2026-10-05.sicherung'))
    expect((await finished(checkBackupPassword(db, traeger, backups, PASSWORD, NOW)))!.check).toEqual({ date: '2026-10-05', readable: true })
  })

  it('says on the tab when the worker is missing, and loses nothing (the files stay as they were)', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-04')
    process.env.BACKUP_WORKER = join(dir, 'gibt-es-nicht.mjs')
    try {
      expect((await backupStatus(db, backups, NOW)).setup).toEqual(['worker_missing'])
      const job = await finished(setBackupPassword(db, traeger, backups, input(), NOW))
      expect(job).toMatchObject({ kind: 'encrypt', error: 'worker_missing' })
      expect(files()).toEqual(['app-2026-10-04.db'])
    }
    finally {
      delete process.env.BACKUP_WORKER
    }
    expect((await backupStatus(db, backups, NOW)).setup).toEqual([])
    // The nightly run encrypts it on its own.
    await nightly('2026-10-05')
    expect(files()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
  })
})
