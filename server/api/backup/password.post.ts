import { backupPasswordSetSchema } from '../../schemas'
import { prepareOwnPassword, verifyOwnPassword } from '../../services/auth'
import { backupFolder, backupStatus, setBackupPassword } from '../../services/backupEncryption'

/**
 * „Sicherungs-Passwort festlegen“ (the first one): the own login password first (counted like a sign-in), then the
 * service stores the public key; a background job encrypts the plain nightly backups (the answer: the status).
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const body = await readValidatedBody(event, backupPasswordSetSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  verifyOwnPassword(db, user.id, body.currentPassword)
  await setBackupPassword(db, user, backupFolder(), body)
  return backupStatus(db, backupFolder())
})
