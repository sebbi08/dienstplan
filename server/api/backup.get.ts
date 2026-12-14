import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadBackupName } from '../../shared/domain/backupEncryption'
import { todayIso } from '../../shared/domain/dates'
import { ServiceError } from '../lib/errors'
import { createEncryptedBackup } from '../services/backup'
import { backupRecipient } from '../services/backupEncryption'
import { logAccess } from '../services/accessLog'

/**
 * „Datenbank herunterladen“: the whole database, encrypted with the Sicherungs-Passwort (`dienstplan-JJJJ-MM-TT.sicherung`);
 * 403 backup_password_missing until one is set. The file holds everything, including contract data and password hashes:
 * Träger only. It is streamed from a temporary file (removed when the answer is sent), never held in memory.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const db = useDb()
  const recipient = backupRecipient(db)
  if (!recipient) throw new ServiceError(403, 'backup_password_missing')
  const file = join(tmpdir(), `dienstplan-${Date.now()}-${process.pid}.sicherung`)
  try {
    await createEncryptedBackup(useSqlite(), file, recipient)
  }
  catch (error) {
    await rm(file, { force: true })
    throw error
  }
  // Written after the copy was taken: the backup holds the log up to this download, not its own line.
  logAccess(db, user, { action: 'list.backup' })
  setResponseHeaders(event, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String((await stat(file)).size),
    'Content-Disposition': `attachment; filename="${downloadBackupName(todayIso())}"`,
  })
  const stream = createReadStream(file)
  stream.on('close', () => void rm(file, { force: true }))
  // A download cancelled in the browser: the file is closed (and so removed) all the same.
  event.node?.res?.once('close', () => stream.destroy())
  return stream
})
