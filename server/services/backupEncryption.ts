import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { MIN_BACKUP_PASSWORD_LENGTH, nightlyBackupName } from '../../shared/domain/backupEncryption'
import type { IsoDate } from '../../shared/domain/types'
import type { BackupStatusDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  DEFAULT_KDF, createRecipient, readBackupHeader, sameKey, unlockRecipient,
  type BackupKdf, type BackupKeyPair, type BackupRecipient, type DeriveSecret,
} from '../lib/backupCrypto.mjs'
import { ServiceError } from '../lib/errors'
import { scryptInPool } from '../lib/password'
import { logAccess } from './accessLog'
import { readSetting, writeSetting } from './appSettings'
import {
  backupRecipientKey, backupTempFolder, createEncryptedBackup, listNightlyBackups, nightlyProblems, rotateBackups, unsafeBackupTempDir,
  type NightlyBackup,
} from './backup'
import { backupWorkerFile, currentBackupJob, refuseWhileJobRuns, runInWorker, startBackupJob, type WorkerStep } from './backupJobs'
import { CODE_LOCK_MINUTES, MAX_FAILED_LOGINS } from './loginAttempts'

/**
 * „Sicherungen verschlüsselt“: the Träger's Sicherungs-Passwort (Mehr → Datenschutz & Löschen → Datensicherung). The
 * server stores only what encrypting needs – the public key, the salt and the scrypt parameters (app_settings
 * `backup_encryption`) – never the password or a key that opens a backup; the file format is server/lib/backupCrypto.mjs.
 * Setting, changing and replacing the password ask for the own login password first (the routes: verifyOwnPassword).
 * The requests check the passwords and store the new key; the work on the files runs afterwards as a background job
 * (server/services/backupJobs.ts) whose progress the tab polls.
 *
 * Wrong Sicherungs-Passwörter („Passwort prüfen“, the old one at „Passwort ändern“, „Umstellung fortsetzen“) count like
 * wrong codes of the second sign-in step: MAX_FAILED_LOGINS in a row lock all three, for 15 minutes, then 1 hour, then
 * 24 hours (CODE_LOCK_MINUTES); the right password starts anew. One count for the installation's one password
 * (app_settings `backup_password_lock`). A try is reserved before its key is derived, so parallel requests cannot get
 * more than MAX_FAILED_LOGINS evaluated.
 */

const SETTING_KEY = 'backup_encryption'
const LOCK_KEY = 'backup_password_lock'
/** „Umstellung fortsetzen“ tries the password on at most this many earlier keys (each costs a derivation). */
const MAX_OTHER_KEYS = 8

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

/**
 * Stores the new key – only if the stored one is still `expected` (the one the request checked) and no job runs: two
 * changes at once (two tabs, two Träger) must not leave a key that does not fit the files. 409
 * backup_password_changed_meanwhile / backup_job_running otherwise. Synchronous, so nothing comes in between.
 */
function commitKey(db: Db, expected: BackupRecipient | null, recipient: BackupRecipient, now: Date): void {
  refuseWhileJobRuns()
  const stored = backupRecipient(db)
  const same = expected ? !!stored && sameKey(stored.publicKey, expected.publicKey) : !stored
  if (!same) throw new ServiceError(409, expected ? 'backup_password_changed_meanwhile' : 'backup_password_set')
  store(db, recipient, now)
}

// ------------------------------------------------------------------------------------------------- wrong tries, lock

interface LockState { failed: number; lockedUntil: string | null; level: number }
/** Tries whose key is being derived right now (reserved, not yet counted). */
let inFlight = 0

function lockState(db: Db): LockState {
  const raw = readSetting(db, LOCK_KEY)
  const state = raw ? JSON.parse(raw) as Partial<LockState> : {}
  return { failed: state.failed ?? 0, lockedUntil: state.lockedUntil ?? null, level: state.level ?? 0 }
}

function lockedUntil(db: Db, now: Date): string | null {
  const until = lockState(db).lockedUntil
  return until && until > now.toISOString() ? until : null
}

/** One wrong Sicherungs-Passwort; the MAX_FAILED_LOGINS-th in a row locks, longer each round. True when it locked now. */
function countWrong(db: Db, now: Date): boolean {
  const state = lockState(db)
  const failed = state.failed + 1
  if (failed >= MAX_FAILED_LOGINS) {
    const level = state.level + 1
    const minutes = CODE_LOCK_MINUTES[Math.min(level, CODE_LOCK_MINUTES.length) - 1]!
    writeSetting(db, LOCK_KEY, JSON.stringify({ failed: 0, lockedUntil: new Date(now.getTime() + minutes * 60_000).toISOString(), level }))
    return true
  }
  writeSetting(db, LOCK_KEY, JSON.stringify({ ...state, failed, lockedUntil: null }))
  return false
}

function clearWrong(db: Db): void {
  writeSetting(db, LOCK_KEY, JSON.stringify({ failed: 0, lockedUntil: null, level: 0 }))
}

/**
 * A guess at a Sicherungs-Passwort: refused (429 backup_password_locked) while the lock runs or while the tries counted
 * and running reach MAX_FAILED_LOGINS; reserved before `attempt` derives its key. A result is right (the count starts
 * anew); null is wrong: counted, written to the Zugriffsprotokoll („Sicherungs-Passwort geprüft – <where>: falsch“) and
 * refused with 400 wrong_backup_password – 429 backup_password_locked for the try that locks.
 */
async function guess<T>(db: Db, user: SessionUser, where: string, now: Date, attempt: () => Promise<T | null>): Promise<T> {
  if (lockedUntil(db, now) || lockState(db).failed + inFlight >= MAX_FAILED_LOGINS) {
    throw new ServiceError(429, 'backup_password_locked')
  }
  inFlight++
  let value: T | null
  try {
    value = await attempt()
  }
  finally {
    inFlight--
  }
  if (value) {
    clearWrong(db)
    return value
  }
  const lockedNow = countWrong(db, now)
  logAccess(db, user, { action: 'access.backupPasswordChecked', detail: `${where}: falsch${lockedNow ? ', jetzt gesperrt' : ''}`, always: true }, now)
  throw new ServiceError(lockedNow ? 429 : 400, lockedNow ? 'backup_password_locked' : 'wrong_backup_password')
}

// ------------------------------------------------------------------------------------------------------- the files

/**
 * Plain backups: deleted when the same day keeps an encrypted one under the current key (`keptDays`: made later, so the
 * newer state – one backup per day); otherwise encrypted, replacing an encrypted one of that day under another key (the
 * same day, then opened by the current password).
 */
function plainSteps(dir: string, backups: NightlyBackup[], keptDays: ReadonlySet<IsoDate>): WorkerStep[] {
  return backups.filter(backup => !backup.encrypted).map(backup => (keptDays.has(backup.date)
    ? { kind: 'delete', file: join(dir, backup.name) }
    : { kind: 'encrypt', input: join(dir, backup.name), output: join(dir, nightlyBackupName(backup.date, true)) }))
}

const dayOf = (backups: NightlyBackup[], dir: string, file: string): IsoDate => backups.find(backup => join(dir, backup.name) === file)!.date

/** The encrypted backups grouped by the key they were made for (a damaged header: `null`). */
async function byKey(dir: string, backups: NightlyBackup[]): Promise<Map<string, { recipient: BackupRecipient | null; files: string[] }>> {
  const groups = new Map<string, { recipient: BackupRecipient | null; files: string[] }>()
  for (const backup of backups.filter(item => item.encrypted)) {
    const file = join(dir, backup.name)
    let recipient: BackupRecipient | null = null
    try {
      recipient = (await readBackupHeader(file)).recipient
    }
    catch { /* damaged: nobody can open it */ }
    const id = recipient ? recipient.publicKey.toString('hex') : 'damaged'
    const group = groups.get(id) ?? { recipient, files: [] }
    group.files.push(file)
    groups.set(id, group)
  }
  return groups
}

/** Runs the steps in the worker and counts what went through, by kind. */
async function runSteps(steps: WorkerStep[], options: Parameters<typeof runInWorker>[1]) {
  const { failedSteps } = await runInWorker(steps, options)
  const ok = (kind: WorkerStep['kind']) => steps.filter((step, index) => step.kind === kind && !failedSteps.has(index)).length
  return { encrypted: ok('encrypt'), reencrypted: ok('reencrypt'), deleted: ok('delete'), failed: failedSteps.size }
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

/**
 * The tab „Datensicherung“: the password's state, the nightly backups on the server (reading each encrypted one's
 * header: which do not open with the current password), the job and the problems of the last nightly run.
 */
export async function backupStatus(db: Db, dir: string | null, now: Date = new Date()): Promise<BackupStatusDto> {
  const stored = readStored(db)
  const backups = dir ? await listNightlyBackups(dir) : []
  let otherKey = 0
  for (const backup of backups.filter(item => item.encrypted)) {
    const key = await backupRecipientKey(join(dir!, backup.name))
    if (!stored || !key || !sameKey(key, stored.publicKey)) otherKey++
  }
  return {
    passwordSet: !!stored,
    setAt: stored?.setAt ?? null,
    nightly: !!dir,
    newest: backups.at(-1)?.date ?? null,
    encrypted: backups.filter(backup => backup.encrypted).length,
    plain: backups.filter(backup => !backup.encrypted).length,
    otherKey,
    lockedUntil: lockedUntil(db, now),
    job: currentBackupJob(),
    problems: [...nightlyProblems],
    setup: [
      ...(backupWorkerFile() ? [] : ['worker_missing' as const]),
      ...(unsafeBackupTempDir() ? ['temp_dir_unsafe' as const] : []),
    ],
  }
}

/**
 * „Sicherungs-Passwort festlegen“ (the first one; 409 backup_password_set once there is one): the key is derived and
 * only its public part stored; a job encrypts the plain nightly backups and deletes them.
 */
export async function setBackupPassword(
  db: Db, user: SessionUser, dir: string | null, input: NewBackupPasswordInput, now: Date = new Date(),
): Promise<void> {
  refuseWhileJobRuns()
  if (backupRecipient(db)) throw new ServiceError(409, 'backup_password_set')
  assertNewPassword(input)
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  commitKey(db, null, recipient, now)
  clearWrong(db)
  logAccess(db, user, { action: 'access.backupPasswordSet', always: true }, now)
  if (!dir) return
  startBackupJob('encrypt', async (progress) => {
    // A fresh key: no encrypted backup is under it yet.
    const steps = plainSteps(dir, await listNightlyBackups(dir), new Set())
    progress.add(steps.length)
    const done = await runSteps(steps, { recipient, progress })
    return { result: { encrypted: done.encrypted, skipped: done.failed } }
  })
}

export interface ChangeBackupPasswordInput extends NewBackupPasswordInput {
  oldPassword: string
}

/**
 * „Sicherungs-Passwort ändern“: needs the old one (counted when wrong). The new key is stored; a job re-encrypts the
 * nightly backups made with the old one (a plain one left over is encrypted). Backups of another key (an interrupted
 * change, a restored database – docs/BETRIEB.md § 6) are tried with the old and the new password and taken along if one
 * opens them. A file neither opens (damaged, or from yet another password) is left as it is and counted as skipped –
 * the tab shows it under „Umstellung fortsetzen“. Downloaded files keep the old password.
 */
export async function changeBackupPassword(
  db: Db, user: SessionUser, dir: string | null, input: ChangeBackupPasswordInput, now: Date = new Date(),
): Promise<void> {
  const current = storedOrRefuse(db)
  refuseWhileJobRuns()
  assertNewPassword(input)
  const oldKeys = await guess(db, user, 'Passwort ändern', now, () => unlockRecipient(input.oldPassword, current, { derive }))
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  commitKey(db, current, recipient, now)
  logAccess(db, user, { action: 'access.backupPasswordChanged', always: true }, now)
  if (!dir) return
  const passwords = [input.oldPassword, input.password]
  startBackupJob('change', async (progress) => {
    const backups = await listNightlyBackups(dir)
    const steps: WorkerStep[] = []
    const keys: BackupKeyPair[] = [oldKeys]
    const keptDays = new Set<IsoDate>()
    let skipped = 0
    let tried = 0
    for (const group of (await byKey(dir, backups)).values()) {
      let opened: BackupKeyPair | null = null
      if (group.recipient && sameKey(group.recipient.publicKey, current.publicKey)) opened = oldKeys
      else if (group.recipient && tried++ < MAX_OTHER_KEYS) {
        for (const password of passwords) opened ??= await unlockRecipient(password, group.recipient, { derive })
        if (opened) keys.push(opened)
      }
      if (opened) {
        for (const file of group.files) {
          steps.push({ kind: 'reencrypt', file, key: keys.indexOf(opened) })
          keptDays.add(dayOf(backups, dir, file))
        }
      }
      else skipped += group.files.length
    }
    // The derivations are done: the typed passwords are not needed any more.
    passwords.length = 0
    steps.push(...plainSteps(dir, backups, keptDays))
    progress.add(steps.length)
    const done = await runSteps(steps, { keys, recipient, progress })
    return { result: { encrypted: done.encrypted, reencrypted: done.reencrypted, deleted: done.deleted, skipped: skipped + done.failed } }
  })
}

export interface ForgottenBackupPasswordInput extends NewBackupPasswordInput {
  /** „Mir ist klar, dass alle bisherigen Sicherungen unbrauchbar werden.“ */
  confirmLoss: boolean
}

/**
 * „Neues Sicherungs-Passwort festlegen (altes vergessen)“. The new key is stored; then, in one job of the backup
 * folder's queue and in this order:
 * 1. a fresh encrypted backup with the new password – if that fails, the job stops and nothing is deleted;
 * 2. the old encrypted backups the new password opens (it may be one that was valid before, e.g. after restoring an
 *    older database) are re-encrypted and kept; only those it does not open are deleted;
 * 3. plain backups are encrypted.
 * Downloaded files of another password stay unusable. 400 backup_loss_not_confirmed without the confirmation.
 */
export async function replaceForgottenBackupPassword(
  db: Db, sqlite: Database.Database, user: SessionUser, dir: string | null, input: ForgottenBackupPasswordInput,
  today: IsoDate, now: Date = new Date(),
): Promise<void> {
  const current = storedOrRefuse(db)
  refuseWhileJobRuns()
  if (!input.confirmLoss) throw new ServiceError(400, 'backup_loss_not_confirmed')
  assertNewPassword(input)
  const { recipient } = await createRecipient(input.password, { kdf: BACKUP_KDF, derive })
  commitKey(db, current, recipient, now)
  clearWrong(db)
  logAccess(db, user, { action: 'access.backupPasswordReplaced', always: true }, now)
  if (!dir) return
  const passwords = [input.password]
  startBackupJob('forgotten', async (progress) => {
    await mkdir(dir, { recursive: true })
    const fresh = join(dir, nightlyBackupName(today, true))
    await createEncryptedBackup(sqlite, fresh, recipient)
    const backups = (await listNightlyBackups(dir)).filter(backup => join(dir, backup.name) !== fresh)
    const steps: WorkerStep[] = []
    const keys: BackupKeyPair[] = []
    // The days that keep an encrypted backup: today's fresh one and those the new password opens.
    const keptDays = new Set<IsoDate>([today])
    for (const group of (await byKey(dir, backups)).values()) {
      const opened = group.recipient ? await unlockRecipient(passwords[0]!, group.recipient, { derive }) : null
      if (opened) {
        keys.push(opened)
        for (const file of group.files) {
          steps.push({ kind: 'reencrypt', file, key: keys.length - 1 })
          keptDays.add(dayOf(backups, dir, file))
        }
      }
      else for (const file of group.files) steps.push({ kind: 'delete', file })
    }
    // The derivations are done: the typed password is not needed any more.
    passwords.length = 0
    steps.push(...plainSteps(dir, backups, keptDays))
    progress.add(steps.length)
    const done = await runSteps(steps, { keys, recipient, progress })
    await rotateBackups(dir)
    return { result: { created: true, encrypted: done.encrypted, reencrypted: done.reencrypted, deleted: done.deleted, skipped: done.failed } }
  })
}

/**
 * „Passwort prüfen“: whether `password` is the Sicherungs-Passwort (counted when wrong). If so, a job decrypts the
 * newest nightly backup made for it into the temporary folder, checks it with PRAGMA integrity_check (in the worker
 * thread) and deletes the copy; the tab shows the result. Written to the Zugriffsprotokoll when the job is done.
 */
export async function checkBackupPassword(
  db: Db, user: SessionUser, dir: string | null, password: string, now: Date = new Date(),
): Promise<void> {
  const recipient = storedOrRefuse(db)
  refuseWhileJobRuns()
  const keys = await guess(db, user, 'Passwort prüfen', now, () => unlockRecipient(password, recipient, { derive }))
  startBackupJob('check', async (progress) => {
    // The newest backup made for the stored key: after a restore the newer ones may be under the password that was
    // valid before (docs/BETRIEB.md § 6); they are no proof against this one.
    let newest: NightlyBackup | undefined
    for (const backup of dir ? (await listNightlyBackups(dir)).filter(item => item.encrypted).reverse() : []) {
      const key = await backupRecipientKey(join(dir!, backup.name))
      if (key && sameKey(key, recipient.publicKey)) {
        newest = backup
        break
      }
    }
    if (!dir || !newest) return { check: { date: null, readable: true } }
    const temp = await backupTempFolder()
    progress.add(1)
    const { checks } = await runInWorker(
      [{ kind: 'check', file: join(dir, newest.name), temp: join(temp, `pruefung-${Date.now()}-${process.pid}.db`), key: 0 }],
      { keys: [keys], progress },
    )
    return { check: { date: newest.date, readable: checks[0]?.readable === true } }
  }, (finished) => {
    const check = finished.check
    const detail = !check
      ? 'stimmt, Prüfung abgebrochen'
      : !check.date
          ? 'stimmt (noch keine Sicherung mit diesem Passwort)'
          : `stimmt, Sicherung vom ${check.date.split('-').reverse().join('.')} ${check.readable ? 'lesbar' : 'nicht lesbar'}`
    logAccess(db, user, { action: 'access.backupPasswordChecked', detail, always: true })
  })
}

/**
 * „Umstellung fortsetzen“: encrypted nightly backups the current password does not open (an interrupted change, a
 * restored database) are re-encrypted to it with the earlier password they were made with (counted when it opens none
 * of them). 409 backup_nothing_to_resume when there are none.
 */
export async function resumeBackupReencryption(
  db: Db, user: SessionUser, dir: string | null, password: string, now: Date = new Date(),
): Promise<void> {
  const recipient = storedOrRefuse(db)
  refuseWhileJobRuns()
  const groups = dir
    ? [...(await byKey(dir, await listNightlyBackups(dir))).values()]
        .filter(group => group.recipient && !sameKey(group.recipient.publicKey, recipient.publicKey))
    : []
  if (!dir || !groups.length) throw new ServiceError(409, 'backup_nothing_to_resume')
  const opened = await guess(db, user, 'Umstellung fortsetzen', now, async () => {
    const found: Array<{ files: string[]; keys: BackupKeyPair }> = []
    for (const group of groups.slice(0, MAX_OTHER_KEYS)) {
      const keys = await unlockRecipient(password, group.recipient!, { derive })
      if (keys) found.push({ files: group.files, keys })
    }
    return found.length ? found : null
  })
  const skipped = groups.reduce((sum, group) => sum + group.files.length, 0) - opened.reduce((sum, group) => sum + group.files.length, 0)
  startBackupJob('resume', async (progress) => {
    const steps: WorkerStep[] = opened.flatMap((group, key) => group.files.map(file => ({ kind: 'reencrypt' as const, file, key })))
    progress.add(steps.length)
    const done = await runSteps(steps, { keys: opened.map(group => group.keys), recipient, progress })
    return { result: { reencrypted: done.reencrypted, skipped: skipped + done.failed } }
  })
}
