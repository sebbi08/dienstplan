import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { nightlyBackupName } from '../../shared/domain/backupEncryption'
import type { IsoDate } from '../../shared/domain/types'
import { encryptFile, type BackupRecipient } from '../lib/backupCrypto.mjs'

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

let queue: Promise<unknown> = Promise.resolve()

/**
 * Work on the backup folder, one at a time: the nightly run, encrypting the plain backups after the password was set,
 * re-encrypting them after a change, „Passwort prüfen“. So no run rotates away or replaces a file another one reads.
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

/**
 * The plain nightly backups (`app-JJJJ-MM-TT.db`, made before the Sicherungs-Passwort) encrypted to
 * `app-JJJJ-MM-TT.sicherung`; each plain file is deleted once its encrypted copy is complete. Returns how many.
 * Deleting does not overwrite: the disk may still hold remnants (docs/BETRIEB.md § 5).
 */
export async function encryptPlainBackups(dir: string, recipient: BackupRecipient): Promise<number> {
  let count = 0
  for (const backup of await listNightlyBackups(dir)) {
    if (backup.encrypted) continue
    await encryptFile(join(dir, backup.name), join(dir, nightlyBackupName(backup.date, true)), recipient)
    await rm(join(dir, backup.name))
    count++
  }
  return count
}

/** Keeps the backups of the newest `keep` days, whatever their name (plain or encrypted), and deletes the older ones. */
async function rotate(dir: string, keep: number): Promise<void> {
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
  /** A new backup of today even if there is one (after a forgotten password: the old ones are gone). */
  force?: boolean
}

/**
 * Writes the backup of `today` once per day into `dir` – encrypted (`app-<today>.sicherung`) once a Sicherungs-Passwort
 * is set, plain (`app-<today>.db`) before – and deletes all but the newest `keep` days. With a password it first
 * encrypts plain backups still lying there (made before, or left by an interrupted encryption). Returns the new file,
 * null when today's backup already existed.
 */
export async function runDailyBackup(
  sqlite: Database.Database, dir: string, today: IsoDate, options: DailyBackupOptions = {},
): Promise<string | null> {
  const { keep = 14, recipient = null, force = false } = options
  return exclusiveBackupWork(async () => {
    await mkdir(dir, { recursive: true })
    for (const name of await readdir(dir)) if (LEFTOVER_NAME.test(name)) await rm(join(dir, name), { force: true })
    if (recipient) await encryptPlainBackups(dir, recipient)
    if (!force && (await listNightlyBackups(dir)).some(backup => backup.date === today)) return null
    const file = join(dir, nightlyBackupName(today, !!recipient))
    if (recipient) await createEncryptedBackup(sqlite, file, recipient)
    else {
      const partial = `${file}.tmp`
      try {
        await createBackup(sqlite, partial)
        await rename(partial, file)
      }
      catch (error) {
        await rm(partial, { force: true })
        throw error
      }
    }
    await rotate(dir, keep)
    return file
  })
}
