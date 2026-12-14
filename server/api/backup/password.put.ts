import { backupPasswordChangeSchema } from '../../schemas'
import { prepareOwnPassword, verifyOwnPassword } from '../../services/auth'
import { backupFolder, backupStatus, changeBackupPassword } from '../../services/backupEncryption'

/**
 * „Sicherungs-Passwort ändern“: the own login password, then the old Sicherungs-Passwort; the nightly backups are
 * re-encrypted to the new one in the background (the answer is the status with the job).
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const body = await readValidatedBody(event, backupPasswordChangeSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  verifyOwnPassword(db, user.id, body.currentPassword)
  await changeBackupPassword(db, user, backupFolder(), body)
  return backupStatus(db, backupFolder())
})
