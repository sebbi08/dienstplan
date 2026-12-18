import { eq } from 'drizzle-orm'
import {
  checkRetentionSettings, RETENTION_DEFAULTS, RetentionSettingsError, type RetentionSettings,
} from '../../shared/domain/retention'
import type { Db } from '../db/client'
import { retentionSettings } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { facilityExists } from './facilities'

/**
 * The facility's retention periods (shared/domain/retention.ts); the first read stores the defaults for it. 404
 * facility_not_found for a facility that does not exist.
 */
export function getRetentionSettings(db: Db, facilityId: number): RetentionSettings {
  const row = db.select().from(retentionSettings).where(eq(retentionSettings.facilityId, facilityId)).get()
  if (row) {
    const { facilityId: _facilityId, ...settings } = row
    return settings
  }
  if (!facilityExists(db, facilityId)) throw new ServiceError(404, 'facility_not_found')
  db.insert(retentionSettings).values({ facilityId, ...RETENTION_DEFAULTS }).onConflictDoNothing().run()
  return { ...RETENTION_DEFAULTS }
}

/** Settings added after the first ones: a body without them (a page loaded before) keeps what is stored. */
const KEPT_SETTINGS = [
  'bemYears', 'maternityYears', 'payrollOffice', 'infoVisitMonths', 'applicantMonths', 'openApplicantMonths',
  'waitlistMonths', 'attendanceYears', 'staffTimeYears', 'teamMeetingYears', 'groupBookYears', 'hygieneYears',
] as const satisfies readonly (keyof RetentionSettings)[]
type KeptSetting = typeof KEPT_SETTINGS[number]

/**
 * The Träger stores the facility's retention periods: whole years 1–40 (cash 1–30) and the delete mode, otherwise 400
 * retention_settings_invalid and nothing changes (404 facility_not_found). They say from when data may be deleted (by
 * hand); data deleted under the old periods stays deleted. Answers the settings as stored. A body without `bemYears`
 * (a settings page loaded before the BEM existed) keeps the stored BEM years, one without `maternityYears` the stored
 * Mutterschutz years, one without `payrollOffice` the stored „Lohnbüro“ switch, one without `infoVisitMonths` /
 * `applicantMonths` / `openApplicantMonths` the stored months of the info visits and the applicants, one without the
 * periods of 0176 (Vormerkungen, Anwesenheiten, Zeiterfassung, Teamsitzungen, Gruppenbuch) or of 0180 (Hygieneplan) the stored ones.
 */
export function setRetentionSettings(db: Db, facilityId: number, input: unknown): RetentionSettings {
  const stored = getRetentionSettings(db, facilityId)
  const isObject = typeof input === 'object' && input !== null && !Array.isArray(input)
  const raw = isObject ? input as Partial<Record<KeptSetting, unknown>> : null
  const body = raw
    ? { ...raw, ...Object.fromEntries(KEPT_SETTINGS.map(key => [key, raw[key] === undefined ? stored[key] : raw[key]])) }
    : input
  let settings: RetentionSettings
  try {
    settings = checkRetentionSettings(body, stored.paidOvertimeYears)
  }
  catch (error) {
    if (error instanceof RetentionSettingsError) throw new ServiceError(400, error.code)
    throw error
  }
  db.update(retentionSettings).set(settings).where(eq(retentionSettings.facilityId, facilityId)).run()
  return settings
}
