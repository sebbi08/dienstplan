import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type Database from 'better-sqlite3'
import { nightlyBackupName } from '../../shared/domain/backupEncryption'
import type { IsoDate } from '../../shared/domain/types'
import type { BackupProblemDto } from '../../shared/types/api'
import { encryptFile, readBackupHeader, syncDirectory, syncFile, type BackupRecipient } from '../lib/backupCrypto.mjs'

/** A nightly backup: `app-JJJJ-MM-TT.db` (plain, from before the Sicherungs-Passwort) or `app-JJJJ-MM-TT.sicherung`. */
const NIGHTLY_NAME = /^app-(\d{4}-\d{2}-\d{2})\.(db|sicherung)$/
/** What an interrupted run leaves behind (the server stopped during a backup): removed at the next run. */
const LEFTOVER_NAME = /^app-.*\.(tmp|part)$/

export interface NightlyBackup {
  name: string
  date: IsoDate
  encrypted: boolean
}

/** The nightly backups in `dir`, oldest first (none when the folder does not exist yet). */
export async function listNightlyBackups(dir: string): Promise<NightlyBackup[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return names.flatMap((name) => {
    const match = NIGHTLY_NAME.exec(name)
    return match ? [{ name, date: match[1] as IsoDate, encrypted: match[2] === 'sicherung' }] : []
  }).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
}

/** The public key an encrypted backup was made for (its header), null when the header cannot be read. */
export async function backupRecipientKey(file: string): Promise<Buffer | null> {
  try {
    return (await readBackupHeader(file)).recipient.publicKey
  }
  catch {
    return null
  }
}

/**
 * Temporary copies of the database (the download, „Passwort prüfen“): in the data volume beside the database
 * (`/data/tmp` in the container), not in the system's /tmp; what a crash left there is removed at every start
 * (prepareBackupTemp). BACKUP_TEMP_DIR overrides it.
 */
export function backupTempDir(): string {
  if (process.env.BACKUP_TEMP_DIR) return resolve(process.env.BACKUP_TEMP_DIR)
  if (process.env.DATABASE_PATH) return join(dirname(resolve(process.env.DATABASE_PATH)), 'tmp')
  return join(tmpdir(), 'dienstplan-tmp')
}

/** The names this app gives its temporary copies (with what writing them leaves: .part, .plain.tmp, -wal …). */
const TEMP_NAME = /^(download-[\w.-]+\.sicherung(\.plain\.tmp|\.part)?|pruefung-[\w.-]+\.db(\.part|-wal|-shm|-journal)?)$/

/** `inner` is `outer` or lies inside it (the paths resolved; Windows ignores case). */
function within(inner: string, outer: string): boolean {
  const fold = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
  const rel = relative(fold(outer), fold(inner))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Why the temporary folder must not be used, null when it is fine: it must not be the database's folder or the backup
 * folder, nor contain the database or the backups (a wrong BACKUP_TEMP_DIR, e.g. /data). Shown on the tab.
 */
export function unsafeBackupTempDir(dir: string = backupTempDir()): string | null {
  const database = process.env.DATABASE_PATH ? resolve(process.env.DATABASE_PATH) : null
  const backups = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : null
  // The database's own folder contains it, so this refuses that folder too.
  if (database && within(database, dir)) return `${dir} contains the database`
  if (backups && (within(backups, dir) || within(dir, backups))) return `${dir} is or contains the backup folder, or lies in it`
  return null
}

/**
 * Removes this app's temporary copies a crash may have left (only those names – never the folder itself or anything
 * else in it). Refuses an unsafe folder (unsafeBackupTempDir).
 */
export async function clearBackupTemp(dir: string = backupTempDir()): Promise<void> {
  const unsafe = unsafeBackupTempDir(dir)
  if (unsafe) throw new Error(`Temporary backup folder refused: ${unsafe}`)
  await mkdir(dir, { recursive: true })
  for (const name of await readdir(dir)) if (TEMP_NAME.test(name)) await rm(join(dir, name), { force: true })
}

let tempReady: Promise<void> | null = null

/** At the server's start: the clean-up of the temporary folder, which every later use waits for (backupTempFolder). */
export function prepareBackupTemp(): Promise<void> {
  tempReady = clearBackupTemp()
  tempReady.catch(error => console.error('Temporary backup folder:', error instanceof Error ? error.message : error))
  return tempReady
}

/** The temporary folder, once the start's clean-up is done; refused (an error) when it is unsafe. */
export async function backupTempFolder(): Promise<string> {
  if (tempReady) await tempReady.catch(() => {})
  const dir = backupTempDir()
  const unsafe = unsafeBackupTempDir(dir)
  if (unsafe) throw new Error(`Temporary backup folder refused: ${unsafe}`)
  await mkdir(dir, { recursive: true })
  return dir
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Work on the backup folder, one at a time: the nightly run and the background jobs of the Sicherungs-Passwort
 * (server/services/backupJobs.ts). So no run rotates away or replaces a file another one reads. Never call it from
 * inside its own work (it would wait for itself): use the *Unlocked functions there.
 */
export function exclusiveBackupWork<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work)
  queue = run.catch(() => {})
  return run
}

export async function createBackup(sqlite: Database.Database, file: string): Promise<void> {
  await sqlite.backup(file)
}

/**
 * An encrypted copy of the database in `file`: the plain copy is taken next to it (`<file>.plain.tmp`), encrypted and
 * removed again – also when something fails.
 */
export async function createEncryptedBackup(sqlite: Database.Database, file: string, recipient: BackupRecipient): Promise<void> {
  const plain = `${file}.plain.tmp`
  try {
    await createBackup(sqlite, plain)
    await encryptFile(plain, file, recipient)
  }
  finally {
    await rm(plain, { force: true })
  }
}

/** A plain copy of the database in `file` (before a Sicherungs-Passwort), on the disk before it gets its name. */
async function createPlainBackup(sqlite: Database.Database, file: string): Promise<void> {
  const partial = `${file}.tmp`
  try {
    await createBackup(sqlite, partial)
    await syncFile(partial)
    await rename(partial, file)
    await syncDirectory(dirname(file))
  }
  catch (error) {
    await rm(partial, { force: true })
    throw error
  }
}

/**
 * The plain nightly backups (`app-JJJJ-MM-TT.db`, made before the Sicherungs-Passwort) encrypted to
 * `app-JJJJ-MM-TT.sicherung`, one by one; each plain file is deleted once its encrypted copy is on the disk. A file that
 * fails (unreadable, disk full) is left as it is and reported – the others go on. Deleting does not overwrite: the disk
 * may still hold remnants (docs/BETRIEB.md § 5).
 */
export async function encryptPlainBackups(dir: string, recipient: BackupRecipient): Promise<{ encrypted: number; problems: BackupProblemDto[] }> {
  let encrypted = 0
  const problems: BackupProblemDto[] = []
  const backups = await listNightlyBackups(dir)
  const plainDays = new Set(backups.filter(backup => !backup.encrypted).map(backup => backup.date))
  const keptDays = new Set<IsoDate>()
  for (const backup of backups.filter(item => item.encrypted && plainDays.has(item.date))) {
    const key = await backupRecipientKey(join(dir, backup.name))
    if (key && key.equals(recipient.publicKey)) keptDays.add(backup.date)
  }
  for (const backup of backups) {
    if (backup.encrypted) continue
    try {
      // One backup per day: an encrypted one of the same day under the current key (made later, e.g. the fresh one
      // after „vergessen“, or left by an interrupted encryption) is the newer state and replaces the plain one. One
      // under another key is replaced by the plain one, encrypted – the same day, opened by the current password.
      if (!keptDays.has(backup.date)) await encryptFile(join(dir, backup.name), join(dir, nightlyBackupName(backup.date, true)), recipient)
      await rm(join(dir, backup.name))
      encrypted++
    }
    catch (error) {
      const failure = error as NodeJS.ErrnoException
      problems.push({ name: backup.name, reason: failure.code ?? failure.message })
    }
  }
  return { encrypted, problems }
}

/** Keeps the backups of the newest `keep` days, whatever their name (plain or encrypted), and deletes the older ones. */
export async function rotateBackups(dir: string, keep = 14): Promise<void> {
  const backups = await listNightlyBackups(dir)
  const days = [...new Set(backups.map(backup => backup.date))]
  const kept = new Set(days.slice(Math.max(0, days.length - keep)))
  for (const backup of backups) if (!kept.has(backup.date)) await rm(join(dir, backup.name))
}

export interface DailyBackupOptions {
  /** Days kept (14). */
  keep?: number
  /** The Sicherungs-Passwort's public key: the backup is encrypted. Without one it stays plain (nothing gets lost). */
  recipient?: BackupRecipient | null
  /** A new backup of today even if there is one (after a forgotten password). */
  force?: boolean
}

/** What the last nightly run could not do (plain backups left unencrypted), for the tab „Datensicherung“. */
export const nightlyProblems: BackupProblemDto[] = []

/**
 * Writes the backup of `today` once per day into `dir` – encrypted (`app-<today>.sicherung`) once a Sicherungs-Passwort
 * is set, plain (`app-<today>.db`) before – and deletes all but the newest `keep` days. Today's backup comes first;
 * only then, with a password, are plain backups still lying there encrypted one by one (made before, or left by an
 * interrupted job), so a bad old file never stops the nightly backup (its problem shows on the tab: nightlyProblems).
 * Returns the new file, null when today's backup already existed.
 */
export async function runDailyBackup(
  sqlite: Database.Database, dir: string, today: IsoDate, options: DailyBackupOptions = {},
): Promise<string | null> {
  return exclusiveBackupWork(() => dailyBackupUnlocked(sqlite, dir, today, options))
}

/** runDailyBackup inside work that already holds exclusiveBackupWork. */
async function dailyBackupUnlocked(
  sqlite: Database.Database, dir: string, today: IsoDate, options: DailyBackupOptions = {},
): Promise<string | null> {
  const { keep = 14, recipient = null, force = false } = options
  await mkdir(dir, { recursive: true })
  for (const name of await readdir(dir)) if (LEFTOVER_NAME.test(name)) await rm(join(dir, name), { force: true })
  let file: string | null = null
  if (force || !(await listNightlyBackups(dir)).some(backup => backup.date === today)) {
    file = join(dir, nightlyBackupName(today, !!recipient))
    if (recipient) await createEncryptedBackup(sqlite, file, recipient)
    else await createPlainBackup(sqlite, file)
  }
  const problems = recipient ? (await encryptPlainBackups(dir, recipient)).problems : []
  nightlyProblems.splice(0, nightlyProblems.length, ...problems)
  for (const problem of problems) console.error(`Backup ${problem.name} could not be encrypted: ${problem.reason}`)
  await rotateBackups(dir, keep)
  return file
}
