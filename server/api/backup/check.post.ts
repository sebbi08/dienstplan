import { backupPasswordCheckSchema } from '../../schemas'
import { backupFolder, backupStatus, checkBackupPassword } from '../../services/backupEncryption'

/** „Passwort prüfen“: the password at once (wrong tries counted and locked), the newest nightly backup in the background. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const { password } = await readValidatedBody(event, backupPasswordCheckSchema.parse)
  const db = useDb()
  await checkBackupPassword(db, user, backupFolder(), password)
  return backupStatus(db, backupFolder())
})
