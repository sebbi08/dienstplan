import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { MIN_BACKUP_PASSWORD_LENGTH, nightlyBackupName } from '../../shared/domain/backupEncryption'
import type { IsoDate } from '../../shared/domain/types'
import type { BackupCheckDto, BackupPasswordResultDto, BackupStatusDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  BackupCryptoError, DEFAULT_KDF, createRecipient, decryptFile, encryptFile, reencryptFile, unlockRecipient,
  type BackupKdf, type BackupKeyPair, type BackupRecipient, type DeriveSecret,
} from '../lib/backupCrypto.mjs'
import { ServiceError } from '../lib/errors'
import { scryptInPool } from '../lib/password'
import { logAccess } from './accessLog'
import { readSetting, writeSetting } from './appSettings'
import { encryptPlainBackups, exclusiveBackupWork, listNightlyBackups, runDailyBackup } from './backup'
import { LOCK_MINUTES, MAX_FAILED_LOGINS } from './loginAttempts'

/**
 * „Sicherungen verschlüsselt“: the Träger's Sicherungs-Passwort (Mehr → Datenschutz & Löschen → Datensicherung). The
 * server stores only what encrypting needs – the public key, the salt and the scrypt parameters (app_settings
 * `backup_encryption`) – never the password or a key that opens a backup; the file format is server/lib/backupCrypto.mjs.
 * Setting, changing and replacing the password ask for the own login password first (the routes: verifyOwnPassword).
 * Wrong Sicherungs-Passwörter („Passwort prüfen“, the old one at „Passwort ändern“) count like wrong login passwords:
 * MAX_FAILED_LOGINS in a row lock both for LOCK_MINUTES (app_settings `backup_password_lock`; one password, one count).
 */

const SETTING_KEY = 'backup_encryption'
const LOCK_KEY = 'backup_password_lock'

/** scrypt's cost for a new Sicherungs-Passwort (N = 2^17, r = 8, p = 1). Changeable for the tests only. */
export const BACKUP_KDF: BackupKdf = { ...DEFAULT_KDF }

/** The server's backup folder (BACKUP_DIR, /data/backups in the container); null: no nightly backups (development). */
export function backupFolder(): string | null {
  return process.env.BACKUP_DIR || null
}

/** The key in the queue for password-cost work (server/lib/password.ts HEAVY_SCRYPT), off the event loop. */
const derive: DeriveSecret = (password, salt, kdf) => scryptInPool(password, salt, 32, kdf)

interface StoredSetting { publicKey: string; salt: string; kdf: BackupKdf; setAt: string }

function readStored(db: Db): (BackupRecipient & { setAt: string }) | null {
  const raw = readSetting(db, SETTING_KEY)
  if (!raw) return null
  const stored = JSON.parse(raw) as StoredSetting
  return { publicKey: Buffer.from(stored.publicKey, 'base64'), salt: Buffer.from(stored.salt, 'base64'), kdf: stored.kdf, setAt: stored.setAt }
}

function store(db: Db, recipient: BackupRecipient, now: Date): void {
  const value: StoredSetting = {
    publicKey: recipient.publicKey.toString('base64'), salt: recipient.salt.toString('base64'), kdf: recipient.kdf, setAt: now.toISOString(),
  }
  writeSetting(db, SETTING_KEY, JSON.stringify(value))
}

/** The public key the backups are encrypted for; null while no Sicherungs-Passwort is set (backups stay plain). */
export function backupRecipient(db: Db): BackupRecipient | null {
  const stored = readStored(db)
  return stored && { publicKey: stored.publicKey, salt: stored.salt, kdf: stored.kdf }
}

/** 409 backup_password_missing without a Sicherungs-Passwort. */
function storedOrRefuse(db: Db): BackupRecipient {
  const recipient = backupRecipient(db)
  if (!recipient) throw new ServiceError(409, 'backup_password_missing')
  return recipient
}

// ------------------------------------------------------------------------------------------------- wrong tries, lock

interface LockState { failed: number; lockedUntil: string | null }

function lockState(db: Db): LockState {
  const raw = readSetting(db, LOCK_KEY)
  return raw ? JSON.parse(raw) as LockState : { failed: 0, lockedUntil: null }
}

function lockedUntil(db: Db, now: Date): string | null {
  const until = lockState(db).lockedUntil
  return until && until > now.toISOString() ? until : null
}

/** 429 backup_password_locked while the lock after too many wrong tries runs (no key is derived meanwhile). */
function refuseWhileLocked(db: Db, now: Date): void {
  if (lockedUntil(db, now)) throw new ServiceError(429, 'backup_password_locked')
}

/** One wrong Sicherungs-Passwort; the MAX_FAILED_LOGINS-th in a row locks for LOCK_MINUTES. True when it locked now. */
function countWrong(db: Db, now: Date): boolean {
  const failed = lockState(db).failed + 1
  if (failed >= MAX_FAILED_LOGINS) {
    writeSetting(db, LOCK_KEY, JSON.stringify({ failed: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() }))
    return true
  }
  writeSetting(db, LOCK_KEY, JSON.stringify({ failed, lockedUntil: null }))
  return false
}

function clearWrong(db: Db): void {
  writeSetting(db, LOCK_KEY, JSON.stringify({ failed: 0, lockedUntil: null }))
}

/**
 * The key pair of the stored Sicherungs-Passwort, when `password` is it. A wrong one counts (countWrong), is written to
 * the Zugriffsprotokoll („Sicherungs-Passwort geprüft – <where>: falsch“) and refused: 400 wrong_backup_password, 429
 * backup_password_locked for the try that locks.
 */
async function unlockStored(db: Db, user: SessionUser, recipient: BackupRecipient, password: string, where: string, now: Date): Promise<BackupKeyPair> {
  refuseWhileLocked(db, now)
  const keys = await unlockRecipient(password, recipient, { derive })
  if (keys) {
    clearWrong(db)
    return keys
  }
  const lockedNow = countWrong(db, now)
  logAccess(db, user, { action: 'access.backupPasswordChecked', detail: `${where}: falsch${lockedNow ? ', jetzt gesperrt' : ''}`, always: true }, now)
  throw new ServiceError(lockedNow ? 429 : 400, lockedNow ? 'backup_password_locked' : 'wrong_backup_password')
}

// ------------------------------------------------------------------------------------------------------- the flows

export interface NewBackupPasswordInput {
  password: string
  passwordRepeat: string
  /** „Ich habe das Passwort sicher aufgeschrieben …“ */
  writtenDown: boolean
}

function assertNewPassword(input: NewBackupPasswordInput): void {
  if (input.password.length < MIN_BACKUP_PASSWORD_LENGTH) throw new ServiceError(400, 'backup_password_too_short')
  if (input.password !== input.passwordRepeat) throw new ServiceError(400, 'backup_password_mismatch')
  if (!input.writtenDown) throw new ServiceError(400, 'backup_password_not_written_down')
}

const NO_CHANGES: BackupPasswordResultDto = { encrypted: 0, reencrypted: 0, skipped: 0, deleted: 0 }

/** The tab „Datensicherung“: the password's state and the nightly backups on the server. */
export async function backupStatus(db: Db, dir: string | null, now: Date = new Date()): Promise<BackupStatusDto> {
  const stored = readStored(db)
  const backups = dir ? await listNightlyBackups(dir) : []
  return {
    passwordSet: !!stored,
    setAt: stored?.setAt ?? null,
    nightly: !!dir,
    newest: backups.at(-1)?.date ?? null,
    encrypted: backups.filter(backup => backup.encrypted).length,
    plain: backups.filter(backup => !backup.encrypted).length,
    lockedUntil: lockedUntil(db, now),
  }
}

/**
 * „Sicherungs-Passwort festlegen“ (the first one; 409 backup_password_set once there is one): the key is derived and
 * only its public part stored; the plain nightly backups on the server are encrypted with it and deleted.
 */
export async function setBackupPassword(
  db: Db, user: SessionUser, dir: string | null, input: NewBackupPasswordInput, now: Date = new Date(),
): Promise<BackupPasswordResultDto> {
  if (backupRecipient(db)) throw new ServiceError(409, 'backup_password_set')
  assertNewPassword(input)
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  // Set by a second request while this one derived its key.
  if (backupRecipient(db)) throw new ServiceError(409, 'backup_password_set')
  store(db, recipient, now)
  clearWrong(db)
  logAccess(db, user, { action: 'access.backupPasswordSet', always: true }, now)
  if (!dir) return NO_CHANGES
  const encrypted = await exclusiveBackupWork(() => encryptPlainBackups(dir, recipient))
  return { ...NO_CHANGES, encrypted }
}

export interface ChangeBackupPasswordInput extends NewBackupPasswordInput {
  oldPassword: string
}

/**
 * „Sicherungs-Passwort ändern“: needs the old one (checked against the stored public key, counted when wrong). The
 * nightly backups on the server are re-encrypted to the new password (a plain one left over is encrypted); a file the
 * old password does not open (damaged, or from yet another password) is left as it is and counted as skipped.
 * Downloaded files keep the old password.
 */
export async function changeBackupPassword(
  db: Db, user: SessionUser, dir: string | null, input: ChangeBackupPasswordInput, now: Date = new Date(),
): Promise<BackupPasswordResultDto> {
  const current = storedOrRefuse(db)
  refuseWhileLocked(db, now)
  assertNewPassword(input)
  const keys = await unlockStored(db, user, current, input.oldPassword, 'Passwort ändern', now)
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  store(db, recipient, now)
  logAccess(db, user, { action: 'access.backupPasswordChanged', always: true }, now)
  if (!dir) return NO_CHANGES
  return exclusiveBackupWork(async () => {
    const result = { ...NO_CHANGES }
    for (const backup of await listNightlyBackups(dir)) {
      const file = join(dir, backup.name)
      if (!backup.encrypted) {
        await encryptFile(file, join(dir, nightlyBackupName(backup.date, true)), recipient)
        await rm(file)
        result.encrypted++
        continue
      }
      try {
        await reencryptFile(file, file, keys, recipient)
        result.reencrypted++
      }
      catch (error) {
        if (!(error instanceof BackupCryptoError)) throw error
        result.skipped++
      }
    }
    return result
  })
}

export interface ForgottenBackupPasswordInput extends NewBackupPasswordInput {
  /** „Mir ist klar, dass alle bisherigen Sicherungen unbrauchbar werden.“ */
  confirmLoss: boolean
}

/**
 * „Neues Sicherungs-Passwort festlegen (altes vergessen)“: nobody can open the encrypted backups any more, so the
 * nightly ones on the server are deleted (plain ones left over are kept and encrypted) and a fresh encrypted backup is
 * made right away. Downloaded files stay unusable. 400 backup_loss_not_confirmed without the confirmation.
 */
export async function replaceForgottenBackupPassword(
  db: Db, sqlite: Database.Database, user: SessionUser, dir: string | null, input: ForgottenBackupPasswordInput,
  today: IsoDate, now: Date = new Date(),
): Promise<BackupPasswordResultDto> {
  storedOrRefuse(db)
  if (!input.confirmLoss) throw new ServiceError(400, 'backup_loss_not_confirmed')
  assertNewPassword(input)
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  store(db, recipient, now)
  clearWrong(db)
  logAccess(db, user, { action: 'access.backupPasswordReplaced', always: true }, now)
  if (!dir) return NO_CHANGES
  const deleted = await exclusiveBackupWork(async () => {
    let count = 0
    for (const backup of await listNightlyBackups(dir)) {
      if (!backup.encrypted) continue
      await rm(join(dir, backup.name))
      count++
    }
    return count
  })
  const before = (await listNightlyBackups(dir)).filter(backup => !backup.encrypted).length
  await runDailyBackup(sqlite, dir, today, { recipient, force: true })
  return { ...NO_CHANGES, deleted, encrypted: before }
}

/**
 * „Passwort prüfen“: whether `password` is the Sicherungs-Passwort (counted when wrong, as at „Passwort ändern“), and
 * whether the newest encrypted nightly backup opens with it and is intact: it is decrypted next to it
 * (`app-…pruefung.tmp`), checked with PRAGMA integrity_check and deleted again. 422 backup_unreadable (details: date)
 * when it is damaged or encrypted with another password. Written to the Zugriffsprotokoll either way.
 */
export async function checkBackupPassword(
  db: Db, user: SessionUser, dir: string | null, password: string, now: Date = new Date(),
): Promise<BackupCheckDto> {
  const recipient = storedOrRefuse(db)
  const keys = await unlockStored(db, user, recipient, password, 'Passwort prüfen', now)
  const newest = dir ? (await listNightlyBackups(dir)).filter(backup => backup.encrypted).at(-1) : undefined
  if (!dir || !newest) {
    logAccess(db, user, { action: 'access.backupPasswordChecked', detail: 'stimmt (noch keine verschlüsselte Sicherung)', always: true }, now)
    return { date: null }
  }
  const readable = await exclusiveBackupWork(() => readableBackup(join(dir, newest.name), join(dir, `app-${newest.date}.pruefung.tmp`), keys))
  const day = newest.date.split('-').reverse().join('.')
  logAccess(db, user, {
    action: 'access.backupPasswordChecked', detail: `stimmt, Sicherung vom ${day} ${readable ? 'lesbar' : 'nicht lesbar'}`, always: true,
  }, now)
  if (!readable) throw new ServiceError(422, 'backup_unreadable', { date: newest.date })
  return { date: newest.date }
}

/** Decrypts `file` to `temp`, runs PRAGMA integrity_check on it and removes it again; false when any of it fails. */
async function readableBackup(file: string, temp: string, keys: BackupKeyPair): Promise<boolean> {
  try {
    await decryptFile(file, temp, keys)
    const copy = new Database(temp, { fileMustExist: true })
    try {
      return copy.pragma('integrity_check', { simple: true }) === 'ok'
    }
    finally {
      copy.close()
    }
  }
  catch {
    return false
  }
  finally {
    for (const leftover of [temp, `${temp}-wal`, `${temp}-shm`]) await rm(leftover, { force: true })
  }
}
