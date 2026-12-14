import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { downloadBackupName, MIN_BACKUP_PASSWORD_LENGTH, nightlyBackupName } from '../../shared/domain/backupEncryption'

/**
 * The pages of „Sicherungen verschlüsselt“ (source checks; the server refuses on its own, tests/api/backupRoutes.test.ts):
 * the download stays disabled without a Sicherungs-Passwort, the layout shows the Träger the banner until one is set,
 * and the Sicherungs-Passwort fields are no password fields a browser could save as the login password.
 */
const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')
const section = source('app/components/settings/BackupSection.vue')
const layout = source('app/layouts/default.vue')

describe('the tab „Datensicherung“', () => {
  it('links the download only with a password; without one the button is disabled and says why', () => {
    expect(section).toMatch(/<a\n?\s+v-if="status\?\.passwordSet" href="\/api\/backup" download/)
    expect(section).toContain('<UButton v-else icon="i-lucide-download" :label="t.download" disabled')
    expect(section).toContain('status?.passwordSet ? t.downloadHint : t.downloadDisabled')
    expect(de.backupEncryption.downloadDisabled).toContain('Sicherungs-Passwort')
  })

  it('asks for the box „sicher aufgeschrieben“ and the own login password, with the exact wording', () => {
    expect(de.backupEncryption.writtenDown).toBe('Ich habe das Passwort sicher aufgeschrieben (z. B. im Tresor). Ohne dieses Passwort kann niemand eine Sicherung wiederherstellen.')
    expect(section.match(/<UCheckbox v-model="form\.writtenDown"/g)).toHaveLength(3)
    expect(section.match(/v-model="form\.currentPassword" type="password" autocomplete="current-password"/g)).toHaveLength(3)
    expect(de.backupEncryption.forgotten).toBe('Neues Sicherungs-Passwort festlegen (altes vergessen)')
    expect(de.backupEncryption.checkOk('05.10.2026')).toBe('Das Passwort stimmt, die Sicherung vom 05.10.2026 ist lesbar.')
  })

  it('never makes a Sicherungs-Passwort field a password field (no browser saves it as the login password)', () => {
    for (const model of ['form.password', 'form.passwordRepeat', 'form.oldPassword', 'form.earlierPassword']) {
      for (const line of section.split('\n').filter(text => text.includes(`v-model="${model}"`))) {
        expect(line, line).toContain('v-bind="SECRET_INPUT"')
        expect(line, line).not.toContain('type="password"')
      }
    }
    expect(section).toContain("type: 'text', autocomplete: 'off'")
    expect(section).toContain('minlength: MIN_BACKUP_PASSWORD_LENGTH')
    expect(MIN_BACKUP_PASSWORD_LENGTH).toBe(12)
  })

  it('shares the status with the layout\'s banner, which leaves the tab itself alone', () => {
    expect(section).toContain("useFetch<BackupStatusDto>('/api/backup/status', { key: 'backup-status', watch: false })")
    expect(layout).toContain("key: 'backup-status', watch: false, immediate: signedIn.value && can('backup.download')")
    expect(layout).toContain("backupStatus.value?.passwordSet === false")
    expect(layout).toContain("!(route.path === PRIVACY_PATH && route.query.tab === 'backup')")
    expect(layout).toContain(':title="de.backupEncryption.missingTitle"')
    expect(de.backupEncryption.missingTitle).toBe('Bitte lege ein Sicherungs-Passwort fest')
  })
})

describe('the background jobs on the tab', () => {
  it('polls the status every 2 seconds while a job runs, as background requests (no activity for the idle sign-out)', () => {
    expect(section).toContain("$fetch<BackupStatusDto>('/api/backup/status', { headers: BACKGROUND_HEADERS })")
    expect(section).toContain('if (runs) timer = setInterval(poll, 2000)')
    expect(section).toContain('onBeforeUnmount(stopPolling)')
  })

  it('shows the progress, the result, the files left with an earlier password („Umstellung fortsetzen“) and the nightly problems', () => {
    const t = de.backupEncryption
    expect(t.jobRunning(t.jobs.change, 3, 14)).toBe('Sicherungen auf das neue Passwort umstellen … 3 von 14')
    expect(section).toContain('t.jobRunning(t.jobs[job.kind], job.done, job.total)')
    expect(section).toContain('data-testid="backup-resume"')
    expect(section).toContain("send('/api/backup/resume', 'POST', { password: form.earlierPassword })")
    expect(section).toContain('v-if="status?.problems.length"')
    expect(t.skipped(2)).toContain('beschädigt oder mit einem früheren Passwort verschlüsselt')
    // „vergessen“ claims a fresh backup only when the job made one (no claim without nightly backups).
    expect(t.forgottenDone).not.toContain('Nachtsicherung')
    expect(section).toContain('result?.created ? t.createdNow')
    expect(t.forgottenError('ENOSPC')).toContain('Es wurde nichts gelöscht')
    // A broken setup (worker missing, temporary folder set wrong) is shown to the Träger, for the operator.
    expect(section).toContain('v-for="problem in status?.setup ?? []"')
    expect(t.setupWorkerMissing).toContain('Betreiber')
    expect(t.jobError(t.jobs.check, t.reasons.timeout!)).toBe('Abgebrochen: Passwort prüfen (hat zu lange gedauert und wurde gestoppt). Bitte sag dem Betreiber Bescheid.')
  })
})

describe('the file names', () => {
  it('names nightly and downloaded backups by the day', () => {
    expect(nightlyBackupName('2026-10-05', true)).toBe('app-2026-10-05.sicherung')
    expect(nightlyBackupName('2026-10-05', false)).toBe('app-2026-10-05.db')
    expect(downloadBackupName('2026-10-05')).toBe('dienstplan-2026-10-05.sicherung')
  })
})
