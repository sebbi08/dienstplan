import type { IsoDate } from './types'

/**
 * „Sicherungen verschlüsselt“: once the Träger has set a Sicherungs-Passwort (Mehr → Datenschutz & Löschen →
 * Datensicherung), the nightly backups and the download are encrypted with it (server/lib/backupCrypto.mjs). The server
 * keeps only a public key: without the password nobody – the server included – can open a backup.
 */

/** The Sicherungs-Passwort needs at least this many characters (as a new login password). */
export const MIN_BACKUP_PASSWORD_LENGTH = 12

/** The file ending of an encrypted backup. */
export const BACKUP_FILE_EXTENSION = '.sicherung'

/** The nightly backup of a day: `app-JJJJ-MM-TT.sicherung`, before a password is set `app-JJJJ-MM-TT.db`. */
export function nightlyBackupName(date: IsoDate, encrypted: boolean): string {
  return `app-${date}${encrypted ? BACKUP_FILE_EXTENSION : '.db'}`
}

/** The downloaded backup: `dienstplan-JJJJ-MM-TT.sicherung` (only encrypted). */
export function downloadBackupName(date: IsoDate): string {
  return `dienstplan-${date}${BACKUP_FILE_EXTENSION}`
}
