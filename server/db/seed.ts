import { count, eq } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { addDays, todayIso } from '../../shared/domain/dates'
import { TWO_FACTOR_GRACE_DAYS } from '../../shared/domain/loginSecurity'
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from '../lib/password'
import { logAccess, userSubject } from '../services/accessLog'
import { normalizeUsername } from '../lib/username'
import { seedPendingStarterTemplates } from '../services/formTemplates'
import { seedPendingHygienePlans } from '../services/hygiene'
import { seedPendingKnowledgeStarters } from '../services/knowledge'
import { clearTwoFactor, TWO_FACTOR_DEADLINE_KEY } from '../services/twoFactor'
import type { Db } from './client'
import { absenceCodes, appSettings, coverageRules, documentTypes, shiftTemplates, users } from './schema'

export const DEFAULT_TEMPLATES: (typeof shiftTemplates.$inferInsert)[] = [
  { shortLabel: 'F1', label: 'Frühdienst', start: 420, end: 795, breakStart: null, breakEnd: null, countsAsStaff: true, sortOrder: 1 },
  { shortLabel: 'F2', label: 'Frühdienst 2', start: 450, end: 945, breakStart: 700, breakEnd: 730, countsAsStaff: true, pairsWithPrepTime: true, sortOrder: 2 },
  { shortLabel: 'M', label: 'Mitteldienst', start: 465, end: 960, breakStart: 700, breakEnd: 730, countsAsStaff: true, pairsWithPrepTime: true, sortOrder: 3 },
  { shortLabel: 'S', label: 'Spätdienst', start: 525, end: 1020, breakStart: 730, breakEnd: 760, countsAsStaff: true, pairsWithPrepTime: true, sortOrder: 4 },
  { shortLabel: 'HK', label: 'Haushaltskraft', start: 660, end: 960, breakStart: null, breakEnd: null, countsAsStaff: false, sortOrder: 5 },
]

export const DEFAULT_CODES: (typeof absenceCodes.$inferInsert)[] = [
  { key: 'vacation', label: 'Urlaub', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 1 },
  // Überstundenfrei: credits nothing, so it is taken from the balance (existing databases: migration 0061_overtime_off).
  { key: 'overtime_off', label: 'ÜF', color: 'violet', creditMode: 'none', requiresTimes: false, sortOrder: 2 },
  { key: 'special_leave', label: 'Sonderurlaub', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 3 },
  { key: 'sick', label: 'Krank', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 4 },
  // Kind krank (§ 45 SGB V): neutral for the hours account like Krank (existing databases: migration 0086_employee_children).
  { key: 'child_sick', label: 'Kind krank', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 5 },
  // Mutterschutz and Beschäftigungsverbot (MuSchG): whole days neutral for the hours account like Krank, booked from the
  // employee's Mutterschutz case (existing databases: migration 0093_maternity_cases).
  { key: 'maternity', label: 'Mutterschutz', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 6 },
  { key: 'employment_ban', label: 'Beschäftigungsverbot', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 7 },
  { key: 'office', label: 'Büro', color: 'yellow', creditMode: 'timed', requiresTimes: true, sortOrder: 8 },
  { key: 'prep_time', label: 'VZ', color: 'green', creditMode: 'timed', requiresTimes: true, sortOrder: 9 },
  // Arzttermin: working time like Büro, but away from the house (existing databases: migration 0073_doctor_code).
  { key: 'doctor', label: 'Arzt', color: 'red', creditMode: 'timed', requiresTimes: true, sortOrder: 10 },
  { key: 'training', label: 'Fortbildung', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 11 },
  { key: 'school', label: 'Schule', color: 'gray', creditMode: 'daily_target', requiresTimes: false, sortOrder: 12 },
  { key: 'other', label: 'sonstiges', color: 'neutral', creditMode: 'none', requiresTimes: false, sortOrder: 13 },
  { key: 'holiday', label: 'Feiertag', color: 'blue', creditMode: 'daily_target', requiresTimes: false, sortOrder: 14 },
  { key: 'closure_day', label: 'Schließtag', color: 'blue', creditMode: 'daily_target', requiresTimes: false, sortOrder: 15 },
]

export const DEFAULT_COVERAGE_RULES: (typeof coverageRules.$inferInsert)[] = [
  { label: 'Spätdienst 8:45–17:00', start: 525, end: 1020, minCount: 2, active: true },
  { label: 'Frühdienst ab 7:00', start: 420, end: null, minCount: 1, active: true },
  { label: 'Frühdienst 2 ab 7:30', start: 450, end: null, minCount: 1, active: true },
]

function isEmpty(db: Db, table: SQLiteTable): boolean {
  return db.select({ value: count() }).from(table).get()!.value === 0
}

/**
 * Document types every facility starts with. Facility 1 and existing facilities get them from the migration
 * 0025_child_records (keep both lists in step), new facilities from createFacility. "Betreuungsvertrag" is the care
 * contract type (existing facilities: migration 0030_school_children); the Impfberatung came with 0104, the receipt of
 * the Datenschutzinformation with 0178.
 */
export const DEFAULT_DOCUMENT_TYPES: Omit<typeof documentTypes.$inferInsert, 'facilityId'>[] = [
  { name: 'Betreuungsvertrag', important: true, required: true, confidentialDefault: true, sortOrder: 0, careContract: true },
  { name: 'Masernnachweis', important: true, required: true, confidentialDefault: false, sortOrder: 1 },
  { name: 'Belehrung Infektionsschutz', important: true, required: true, confidentialDefault: false, sortOrder: 2 },
  { name: 'Datenschutz-Einwilligung', important: true, required: true, confidentialDefault: false, sortOrder: 3 },
  { name: 'Sorgerechtsbeschluss', important: true, required: false, confidentialDefault: true, sortOrder: 4 },
  { name: 'Ärztliches Attest', important: false, required: false, confidentialDefault: true, sortOrder: 5 },
  { name: 'Sonstiges', important: false, required: false, confidentialDefault: false, sortOrder: 6 },
  // § 34 Abs. 10a IfSG: before the first admission the parents prove a medical vaccination counselling. Not „für jedes
  // Kind nötig“: children admitted before need none (existing facilities: migration 0104).
  { name: 'Nachweis ärztliche Impfberatung (§ 34 Abs. 10a IfSG)', important: true, required: false, confidentialDefault: false, sortOrder: 7 },
  // Art. 13 DSGVO: optional proof that the parents received the Datenschutzinformation (the print templates under Mehr →
  // Datenschutz & Löschen → Datenschutzhinweise). Neither important nor required (existing facilities: migration 0178).
  { name: 'Datenschutzinformation erhalten', important: false, required: false, confidentialDefault: false, sortOrder: 8 },
]

/**
 * The print template categories every facility starts with (visible to all, in this order), as copies of its own to
 * change or delete. New facilities get them from createFacility; the first facility of a new installation from the
 * migrations 0063_template_categories (Eltern, Gesundheit, Personal) and 0108_facility_template_categories (the two
 * folders, which every existing facility got as well) – and deliberately not at the start: categories deleted by hand
 * must not come back.
 */
export const DEFAULT_TEMPLATE_CATEGORIES = ['Eingewöhnungsmappe', 'Mitarbeitermappe', 'Eltern', 'Gesundheit', 'Personal']

/** The facility the existing data moved into (created by the migration 0019_facilities). */
export const FIRST_FACILITY_ID = 1

function facilityHasNone(db: Db, table: typeof shiftTemplates | typeof coverageRules, facilityId: number): boolean {
  return db.select({ value: count() }).from(table).where(eq(table.facilityId, facilityId)).get()!.value === 0
}

/**
 * Absence codes are global; shift templates and coverage rules are seeded for the first facility; every facility
 * gets the starter templates it has not been given yet.
 */
export function seedDefaults(db: Db): void {
  if (facilityHasNone(db, shiftTemplates, FIRST_FACILITY_ID)) {
    db.insert(shiftTemplates).values(DEFAULT_TEMPLATES.map(template => ({ ...template, facilityId: FIRST_FACILITY_ID }))).run()
  }
  if (isEmpty(db, absenceCodes)) db.insert(absenceCodes).values(DEFAULT_CODES).run()
  if (facilityHasNone(db, coverageRules, FIRST_FACILITY_ID)) {
    db.insert(coverageRules).values(DEFAULT_COVERAGE_RULES.map(rule => ({ ...rule, facilityId: FIRST_FACILITY_ID }))).run()
  }
  // Every facility gets each starter template once (per key, form_starter_seeds), also a starter new in this version.
  seedPendingStarterTemplates(db)
  // The same for the example categories and links of „Wissen“ (per key, knowledge_starter_seeds).
  seedPendingKnowledgeStarters(db)
  // The Hygieneplan of the paper form for every facility without a Bereich (once: Bereiche are archived, never deleted).
  seedPendingHygienePlans(db)
  ensureTwoFactorDeadline(db)
}

/**
 * The end of the transition period for the second sign-in step (migration 0170): written once, at the first start
 * after the update, TWO_FACTOR_GRACE_DAYS after the app's date (Berlin, todayIso) – never moved afterwards.
 */
export function ensureTwoFactorDeadline(db: Db, today = todayIso()): void {
  db.insert(appSettings).values({ key: TWO_FACTOR_DEADLINE_KEY, value: addDays(today, TWO_FACTOR_GRACE_DAYS) })
    .onConflictDoNothing().run()
}

/**
 * Creates the first account (as Träger) from environment variables when no user exists yet. A password shorter than
 * MIN_PASSWORD_LENGTH stops the start with an error (it would be refused anywhere else in the app).
 */
export function ensureInitialAdmin(db: Db, username: string | undefined, password: string | undefined): boolean {
  const name = normalizeUsername(username ?? '')
  if (!name || !password || !isEmpty(db, users)) return false
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`ADMIN_PASSWORD needs at least ${MIN_PASSWORD_LENGTH} characters (docs/BETRIEB.md, section 2).`)
  }
  db.insert(users).values({
    username: name, passwordHash: hashPassword(password), role: 'provider', mustChangePassword: true, facilityId: FIRST_FACILITY_ID,
    // A new Träger: the second step at the first sign-in (after the password change), no transition period.
    twoFactorGrace: false,
  }).run()
  return true
}

/** app_settings: a scrypt hash of user name and value of the last ADMIN_RESET_PASSWORD applied (never the value). */
export const ADMIN_RESET_KEY = 'admin_reset_applied'

/** The emergency access in the Zugriffsprotokoll: the operator on the server, no account. */
const OPERATOR = { userId: null, name: 'Betreiber (ADMIN_RESET_PASSWORD)', device: 'office' as const, facilityId: null }

/**
 * Emergency access (docs/BETRIEB.md § 7): sets a new password for an existing user, makes them an active Träger
 * (provider) and forces a password change at the next login. It also removes the account's second sign-in step (the
 * last Träger who lost phone and Wiederherstellungs-Codes; nobody else may reset a Träger's step), which the account then
 * sets up again right after the password change, and ends every session of it. Written to the Zugriffsprotokoll.
 *
 * Only once per value: a fingerprint of user name and value is kept (ADMIN_RESET_KEY), and a later start with the same
 * line in .env changes nothing ('unchanged') – a forgotten line must not reset the Träger's password and second step at
 * every restart. 'invalid': nothing changed (no such user, value missing or shorter than MIN_PASSWORD_LENGTH).
 */
export function resetAdminFromEnv(
  db: Db, username: string | undefined, password: string | undefined, now: Date = new Date(),
): 'applied' | 'unchanged' | 'invalid' {
  const name = normalizeUsername(username ?? '')
  if (!name || !password || password.length < MIN_PASSWORD_LENGTH) return 'invalid'
  const user = db.select().from(users).where(eq(users.username, name)).get()
  if (!user) return 'invalid'
  const fingerprint = `${name}\0${password}`
  const applied = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, ADMIN_RESET_KEY)).get()?.value
  if (applied && verifyPassword(fingerprint, applied)) return 'unchanged'
  db.update(users).set({
    passwordHash: hashPassword(password), mustChangePassword: true, failedLogins: 0, codeLockLevel: 0, codeFailedInRound: false,
    lockedUntil: null, active: true, role: 'provider',
  }).where(eq(users.id, user.id)).run()
  clearTwoFactor(db, user.id)
  const value = hashPassword(fingerprint)
  db.insert(appSettings).values({ key: ADMIN_RESET_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } }).run()
  const detail = 'Notfallzugang über den Server (ADMIN_RESET_PASSWORD)'
  logAccess(db, OPERATOR, { action: 'access.passwordReset', subject: userSubject(db, user.id), detail, always: true }, now)
  if (user.totpSecret) logAccess(db, OPERATOR, { action: 'access.twoFactorReset', subject: userSubject(db, user.id), detail, always: true }, now)
  return 'applied'
}
