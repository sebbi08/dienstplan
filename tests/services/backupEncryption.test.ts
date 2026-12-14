import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accessLog, appSettings } from '../../server/db/schema'
import { seedDefaults } from '../../server/db/seed'
import { DEFAULT_KDF, decryptFile, keysForFile } from '../../server/lib/backupCrypto.mjs'
import { ServiceError } from '../../server/lib/errors'
import { scryptStats } from '../../server/lib/password'
import { runDailyBackup } from '../../server/services/backup'
import {
  BACKUP_KDF, backupRecipient, backupStatus, changeBackupPassword, checkBackupPassword, replaceForgottenBackupPassword,
  setBackupPassword,
} from '../../server/services/backupEncryption'
import type { SessionUser } from '../../shared/types/api'
import { addUser } from '../helpers/fixtures'

/**
 * The Sicherungs-Passwort (server/services/backupEncryption.ts): set once (the plain nightly backups get encrypted),
 * changed with the old one (re-encrypted), replaced when forgotten (the old ones deleted, a fresh one made), checked
 * („Passwort prüfen“ opens the newest backup) – wrong tries locked like the sign-in, everything in the Zugriffsprotokoll.
 */
const PASSWORD = 'Tresor-Passwort-2026'
const NEW_PASSWORD = 'Neues-Tresor-Passwort-27'
const NOW = new Date('2026-10-05T10:00:00Z')
const input = (password = PASSWORD) => ({ password, passwordRepeat: password, writtenDown: true })

let db: Db
let sqlite: Database.Database
let dir: string
let backups: string
let traeger: SessionUser

beforeEach(() => {
  BACKUP_KDF.logN = 12
  dir = mkdtempSync(join(tmpdir(), 'dienstplan-sicherung-'))
  ;({ db, sqlite } = createDb(join(dir, 'source', 'app.db')))
  migrateDb(db, 'server/db/migrations')
  seedDefaults(db)
  traeger = addUser(db, 'traeger', 'provider')
  backups = join(dir, 'backups')
})

afterEach(() => {
  BACKUP_KDF.logN = DEFAULT_KDF.logN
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

const logged = () => db.select().from(accessLog).all().map(row => [row.action, row.detail])

describe('the Sicherungs-Passwort', () => {
  it('is not set at first: the backups stay plain, the status says so', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-04', { recipient: backupRecipient(db) })
    expect(await backupStatus(db, backups, NOW)).toEqual({
      passwordSet: false, setAt: null, nightly: true, newest: '2026-10-04', encrypted: 0, plain: 1, lockedUntil: null,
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

  it('stores only the public key, salt and cost – never the password – and encrypts the plain backups', async () => {
    await runDailyBackup(sqlite, backups, '2026-10-03')
    await runDailyBackup(sqlite, backups, '2026-10-04')
    const result = await setBackupPassword(db, traeger, backups, input(), NOW)
    expect(result).toEqual({ encrypted: 2, reencrypted: 0, skipped: 0, deleted: 0 })
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-03.sicherung', 'app-2026-10-04.sicherung'])
    const stored = db.select().from(appSettings).all().find(row => row.key === 'backup_encryption')!
    expect(Object.keys(JSON.parse(stored.value)).sort()).toEqual(['kdf', 'publicKey', 'salt', 'setAt'])
    expect(stored.value).not.toContain(PASSWORD)
    expect(JSON.parse(stored.value).kdf).toEqual({ logN: 12, r: 8, p: 1 })
    // The password alone opens them.
    await decryptFile(join(backups, 'app-2026-10-04.sicherung'), join(dir, 'out.db'), await keysForFile(join(backups, 'app-2026-10-04.sicherung'), PASSWORD))
    expect(existsSync(join(dir, 'out.db'))).toBe(true)
    expect(await backupStatus(db, backups, NOW)).toMatchObject({ passwordSet: true, setAt: NOW.toISOString(), encrypted: 2, plain: 0 })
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
  }, 30_000)

  it('changes with the old password: the nightly backups are re-encrypted, the old password opens none of them', async () => {
    await setBackupPassword(db, traeger, backups, input(), NOW)
    await runDailyBackup(sqlite, backups, '2026-10-04', { recipient: backupRecipient(db) })
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: 'falsches-Passwort-1' }, NOW)))
      .toEqual([400, 'wrong_backup_password'])
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input('kurz'), oldPassword: PASSWORD }, NOW)))
      .toEqual([400, 'backup_password_too_short'])
    const result = await changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW)
    expect(result).toEqual({ encrypted: 0, reencrypted: 2, skipped: 0, deleted: 0 })
    for (const name of ['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung']) {
      await expect(keysForFile(join(backups, name), PASSWORD)).rejects.toMatchObject({ code: 'wrong_password' })
      await expect(keysForFile(join(backups, name), NEW_PASSWORD)).resolves.toBeTruthy()
    }
    expect(readdirSync(backups)).toHaveLength(2)
    expect(logged()).toEqual([
      ['access.backupPasswordSet', ''],
      ['access.backupPasswordChecked', 'Passwort ändern: falsch'],
      ['access.backupPasswordChanged', ''],
    ])
  })

  it('leaves a damaged backup as it is when changing, and says so', async () => {
    await setBackupPassword(db, traeger, backups, input(), NOW)
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    writeFileSync(join(backups, 'app-2026-10-04.sicherung'), readFileSync(join(backups, 'app-2026-10-05.sicherung')).subarray(0, 500))
    const result = await changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW)
    expect(result).toEqual({ encrypted: 0, reencrypted: 1, skipped: 1, deleted: 0 })
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
  })

  it('checks the password by opening the newest backup („Passwort prüfen“)', async () => {
    expect(await codeOf(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))).toEqual([409, 'backup_password_missing'])
    await setBackupPassword(db, traeger, backups, input(), NOW)
    expect(await checkBackupPassword(db, traeger, backups, PASSWORD, NOW)).toEqual({ date: null })
    await runDailyBackup(sqlite, backups, '2026-10-04', { recipient: backupRecipient(db) })
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    expect(await checkBackupPassword(db, traeger, backups, PASSWORD, NOW)).toEqual({ date: '2026-10-05' })
    expect(await codeOf(checkBackupPassword(db, traeger, backups, 'falsches-Passwort-1', NOW))).toEqual([400, 'wrong_backup_password'])
    // Nothing decrypted is left lying around.
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
    expect(logged().slice(1)).toEqual([
      ['access.backupPasswordChecked', 'stimmt (noch keine verschlüsselte Sicherung)'],
      ['access.backupPasswordChecked', 'stimmt, Sicherung vom 05.10.2026 lesbar'],
      ['access.backupPasswordChecked', 'Passwort prüfen: falsch'],
    ])
  })

  it('says when the newest backup cannot be read (damaged)', async () => {
    await setBackupPassword(db, traeger, backups, input(), NOW)
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    const file = join(backups, 'app-2026-10-05.sicherung')
    const bytes = readFileSync(file)
    bytes[bytes.length - 100] = bytes[bytes.length - 100]! ^ 1
    writeFileSync(file, bytes)
    const failure = await checkBackupPassword(db, traeger, backups, PASSWORD, NOW).catch(error => error as ServiceError)
    expect(failure).toMatchObject({ statusCode: 422, code: 'backup_unreadable', details: { date: '2026-10-05' } })
    expect(readdirSync(backups)).toEqual(['app-2026-10-05.sicherung'])
    expect(logged().at(-1)).toEqual(['access.backupPasswordChecked', 'stimmt, Sicherung vom 05.10.2026 nicht lesbar'])
  })

  it('locks „Passwort prüfen“ and „Passwort ändern“ after 5 wrong tries for 15 minutes, even for the right one', async () => {
    await setBackupPassword(db, traeger, backups, input(), NOW)
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await codeOf(checkBackupPassword(db, traeger, backups, `falsch-${attempt}-abcdefgh`, NOW))).toEqual([400, 'wrong_backup_password'])
    }
    expect(await codeOf(checkBackupPassword(db, traeger, backups, 'falsch-5-abcdefgh', NOW))).toEqual([429, 'backup_password_locked'])
    expect(logged().at(-1)).toEqual(['access.backupPasswordChecked', 'Passwort prüfen: falsch, jetzt gesperrt'])
    expect(await codeOf(checkBackupPassword(db, traeger, backups, PASSWORD, NOW))).toEqual([429, 'backup_password_locked'])
    expect(await codeOf(changeBackupPassword(db, traeger, backups, { ...input(NEW_PASSWORD), oldPassword: PASSWORD }, NOW)))
      .toEqual([429, 'backup_password_locked'])
    const later = new Date(NOW.getTime() + 14 * 60_000)
    expect((await backupStatus(db, backups, later)).lockedUntil).toBe(new Date(NOW.getTime() + 15 * 60_000).toISOString())
    const after = new Date(NOW.getTime() + 16 * 60_000)
    expect(await checkBackupPassword(db, traeger, backups, PASSWORD, after)).toEqual({ date: null })
    expect((await backupStatus(db, backups, after)).lockedUntil).toBeNull()
    // The right one started the count anew: four wrong ones do not lock.
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await codeOf(checkBackupPassword(db, traeger, backups, `falsch-${attempt}-abcdefgh`, after))).toEqual([400, 'wrong_backup_password'])
    }
  })

  it('replaces a forgotten password: the encrypted backups are deleted, a fresh one is made at once', async () => {
    expect(await codeOf(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(), confirmLoss: true }, '2026-10-05', NOW)))
      .toEqual([409, 'backup_password_missing'])
    await setBackupPassword(db, traeger, backups, input(), NOW)
    await runDailyBackup(sqlite, backups, '2026-10-04', { recipient: backupRecipient(db) })
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient: backupRecipient(db) })
    expect(await codeOf(replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: false }, '2026-10-05', NOW)))
      .toEqual([400, 'backup_loss_not_confirmed'])
    const result = await replaceForgottenBackupPassword(db, sqlite, traeger, backups, { ...input(NEW_PASSWORD), confirmLoss: true }, '2026-10-05', NOW)
    expect(result).toEqual({ encrypted: 0, reencrypted: 0, skipped: 0, deleted: 2 })
    expect(readdirSync(backups)).toEqual(['app-2026-10-05.sicherung'])
    await expect(keysForFile(join(backups, 'app-2026-10-05.sicherung'), NEW_PASSWORD)).resolves.toBeTruthy()
    expect(await checkBackupPassword(db, traeger, backups, NEW_PASSWORD, NOW)).toEqual({ date: '2026-10-05' })
    expect(logged().map(([action]) => action)).toContain('access.backupPasswordReplaced')
  })
})
