import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { downloadBackupName } from '../../shared/domain/backupEncryption'
import { todayIso } from '../../shared/domain/dates'
import { ServiceError } from '../lib/errors'
import { backupTempFolder, createEncryptedBackup } from '../services/backup'
import { backupRecipient } from '../services/backupEncryption'
import { logAccess } from '../services/accessLog'

/**
 * „Datenbank herunterladen“: the whole database, encrypted with the Sicherungs-Passwort (`dienstplan-JJJJ-MM-TT.sicherung`);
 * 403 backup_password_missing until one is set. The file holds everything, including contract data and password hashes:
 * Träger only. Made in the data volume's temporary folder (backupTempFolder; what a crash leaves there is removed at
 * every start) and streamed from there, never held in memory; removed when the answer is sent.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const db = useDb()
  const recipient = backupRecipient(db)
  if (!recipient) throw new ServiceError(403, 'backup_password_missing')
  // Waits for the start's clean-up of the folder; refused when the folder is set wrong (the tab says so).
  const dir = await backupTempFolder()
  const file = join(dir, `download-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}.sicherung`)
  let size: number
  try {
    await createEncryptedBackup(useSqlite(), file, recipient)
    size = (await stat(file)).size
    // Written after the copy was taken: the backup holds the log up to this download, not its own line.
    logAccess(db, user, { action: 'list.backup' })
  }
  catch (error) {
    await rm(file, { force: true })
    throw error
  }
  setResponseHeaders(event, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(size),
    'Content-Disposition': `attachment; filename="${downloadBackupName(todayIso())}"`,
  })
  const stream = createReadStream(file)
  stream.on('close', () => void rm(file, { force: true }))
  // A download cancelled in the browser: the file is closed (and so removed) all the same.
  event.node?.res?.once('close', () => stream.destroy())
  return stream
})
