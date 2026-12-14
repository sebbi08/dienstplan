import { backupPasswordSetSchema } from '../../schemas'
import { prepareOwnPassword, verifyOwnPassword } from '../../services/auth'
import { backupFolder, setBackupPassword } from '../../services/backupEncryption'

/**
 * „Sicherungs-Passwort festlegen“ (the first one): the own login password first (counted like a sign-in), then the
 * service stores the public key and encrypts the plain nightly backups.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const body = await readValidatedBody(event, backupPasswordSetSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  verifyOwnPassword(db, user.id, body.currentPassword)
  return setBackupPassword(db, user, backupFolder(), body)
})
