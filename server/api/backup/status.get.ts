import { backupFolder, backupStatus } from '../../services/backupEncryption'

/** „Datensicherung“: whether a Sicherungs-Passwort is set and what lies in the backup folder (Träger only, like the download). */
export default defineServiceHandler(async (event) => {
  await requirePermission(event, 'backup.download', { facility: 'none' })
  return backupStatus(useDb(), backupFolder())
})
