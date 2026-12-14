import { todayIso } from '../../shared/domain/dates'
import { checkpointWal, migrateDb } from '../db/client'
import { assertSecretConfigured } from '../lib/secretBox'
import { ensureInitialAdmin, resetAdminFromEnv, seedDefaults } from '../db/seed'
import { prepareBackupTemp, runDailyBackup } from '../services/backup'
import { reportMissingBackupWorker } from '../services/backupJobs'
import { backupRecipient } from '../services/backupEncryption'
import { runDaily } from '../services/dailyRun'
import { runClosureTrainingHeal } from '../services/closureTrainingHeal'
import { backfillFillable } from '../services/fillableBackfill'
import { backfillSnapshots } from '../services/release'

const HOUR_MS = 60 * 60 * 1000

export default defineNitroPlugin(() => {
  // In production never without NUXT_APP_SECRET: the secrets of the second sign-in step are sealed with it.
  assertSecretConfigured()
  const db = useDb()
  migrateDb(db, process.env.MIGRATIONS_DIR || 'server/db/migrations')
  seedDefaults(db)
  const backfilled = backfillSnapshots(db)
  if (backfilled > 0) console.info(`Created release snapshots for ${backfilled} previously released month(s).`)
  // Update 0168: Schließtage whose booking a Fortbildung entered by hand had replaced get it back (once).
  const healed = runClosureTrainingHeal(db, todayIso())
  if (healed) console.info(`Schließtag beside a Fortbildung: ${healed.booked} day(s) booked again, ${healed.linked} linked to their Pflichttermin.`)
  if (ensureInitialAdmin(db, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD)) {
    console.info(`Initial admin "${process.env.ADMIN_USERNAME}" created.`)
  }
  if (process.env.ADMIN_RESET_PASSWORD) {
    const name = process.env.ADMIN_USERNAME
    const reset = resetAdminFromEnv(db, name, process.env.ADMIN_RESET_PASSWORD)
    if (reset === 'applied') {
      console.warn(`Admin password and second sign-in step for "${name}" were reset from ADMIN_RESET_PASSWORD. Remove this variable now.`)
    }
    else if (reset === 'unchanged') {
      console.warn(`ADMIN_RESET_PASSWORD was applied at an earlier start already and is ignored now. Remove this variable.`)
    }
    else {
      console.warn(`ADMIN_RESET_PASSWORD is set but was not applied: user "${name}" does not exist, ADMIN_USERNAME is missing or the password is too short. Remove this variable.`)
    }
  }

  // The daily run (see `runDaily`), tried every hour; it does not depend on the backups being configured. It deletes no
  // records after a retention period (the Träger does that by hand) but the old entries of the Zugriffsprotokoll and the
  // old steps of „Rückgängig“ in the Dienstplan (plan rows, also health codes): after those the WAL is checkpointed, so
  // the names in them do not linger there.
  const dailyRun = () => {
    try {
      const result = runDaily(db, todayIso())
      if (result.accessLogDeleted > 0 || result.undoStepsDeleted > 0) checkpointWal(useSqlite())
    }
    catch (error) {
      console.error('The daily run failed', error)
    }
  }
  dailyRun()
  setInterval(dailyRun, HOUR_MS).unref()

  // Files stored before „Ausfüllen“ existed: judged in the background, a few at a time (see backfillFillable).
  void backfillFillable(db)
    .then(judged => judged > 0 && console.info(`Judged ${judged} stored file(s) for form fields.`))
    .catch(error => console.error('Judging stored files for form fields stopped', error))

  // Temporary copies of the database (download, „Passwort prüfen“) a crash may have left: removed before they are
  // used (they wait for it). And the worker of the backup jobs: missing, it is logged now, not first at a change.
  void prepareBackupTemp()
  reportMissingBackupWorker()

  const backupDir = process.env.BACKUP_DIR
  if (backupDir) {
    // Encrypted once the Träger has set a Sicherungs-Passwort (read at every run), plain before (nothing gets lost).
    const backup = () => Promise.resolve()
      .then(() => runDailyBackup(useSqlite(), backupDir, todayIso(), { recipient: backupRecipient(db) }))
      .then(file => file && console.info(`Backup written: ${file}`))
      .catch(error => console.error('Backup failed', error))
    void backup()
    setInterval(backup, HOUR_MS).unref()
  }
})
