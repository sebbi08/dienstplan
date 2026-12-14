import { backupPasswordCheckSchema } from '../../schemas'
import { backupFolder, backupStatus, resumeBackupReencryption } from '../../services/backupEncryption'

/**
 * „Umstellung fortsetzen“: nightly backups still encrypted with an earlier Sicherungs-Passwort are re-encrypted to the
 * current one in the background, with that earlier password (wrong tries counted and locked).
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const { password } = await readValidatedBody(event, backupPasswordCheckSchema.parse)
  const db = useDb()
  await resumeBackupReencryption(db, user, backupFolder(), password)
  return backupStatus(db, backupFolder())
})
