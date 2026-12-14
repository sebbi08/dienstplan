import { todayIso } from '../../../shared/domain/dates'
import { backupPasswordForgottenSchema } from '../../schemas'
import { prepareOwnPassword, verifyOwnPassword } from '../../services/auth'
import { backupFolder, backupStatus, replaceForgottenBackupPassword } from '../../services/backupEncryption'

/**
 * „Neues Sicherungs-Passwort festlegen (altes vergessen)“: the own login password; the encrypted nightly backups are
 * handled in the background: a fresh backup first, then those the new password opens kept, the rest deleted.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const body = await readValidatedBody(event, backupPasswordForgottenSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  verifyOwnPassword(db, user.id, body.currentPassword)
  await replaceForgottenBackupPassword(db, useSqlite(), user, backupFolder(), body, todayIso())
  return backupStatus(db, backupFolder())
})
