import { backupPasswordCheckSchema } from '../../schemas'
import { backupFolder, checkBackupPassword } from '../../services/backupEncryption'

/** „Passwort prüfen“: whether the Sicherungs-Passwort opens the newest nightly backup (wrong tries counted and locked). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const { password } = await readValidatedBody(event, backupPasswordCheckSchema.parse)
  return checkBackupPassword(useDb(), user, backupFolder(), password)
})
