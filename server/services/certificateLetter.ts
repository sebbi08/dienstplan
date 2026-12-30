import { eq } from 'drizzle-orm'
import { JOB_TITLES } from '../../shared/domain/accidents'
import { CERTIFICATE_LETTER, mayRequestCertificate } from '../../shared/domain/certificateLetter'
import { isValidIsoDate } from '../../shared/domain/dates'
import { originalLetterTemplate } from '../../shared/domain/letterTexts'
import { can } from '../../shared/domain/permissions'
import type { IsoDate } from '../../shared/domain/types'
import type { CertificateLetterDraftDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, facilities } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { getLetterSettings, letterLayoutOf } from './careFees'
import { assertEmployee } from './employees'

// „Führungszeugnis anfordern“ (shared/domain/certificateLetter.ts): only what the letter starts with. The browser makes
// and prints it; nothing typed there comes back here.

type Requester = Pick<SessionUser, 'role' | 'permissions'>

/** Leitung and Träger by their role: whoever got further rights (a Gruppenleitung, a Mitarbeiter) stays out. */
function assertRequester(user: Requester): void {
  if (!mayRequestCertificate(user.role)) throw new ServiceError(403, 'forbidden')
}

/** The „Tätigkeit“ as the letter words it. */
function jobText(row: { jobKey: string | null; jobOther: string | null }): string {
  if (row.jobKey === 'other') return row.jobOther ?? ''
  // The pay group's addition („… mit besonders schwierigen fachlichen Tätigkeiten“) is nobody's business at the Bürgeramt.
  return JOB_TITLES[row.jobKey === 'educator_complex' ? 'educator' : row.jobKey ?? ''] ?? ''
}

/** Birth date and address only with employees.personal, the Tätigkeit only with employees.contractView ('' otherwise). */
function personOf(db: Db, user: Requester, facilityId: number, employeeId: number): CertificateLetterDraftDto['person'] {
  assertEmployee(db, facilityId, employeeId)
  const row = db.select().from(employees).where(eq(employees.id, employeeId)).get()!
  const personal = can(user.permissions, 'employees.personal')
  const birthDate = `${row.birthYear}-${row.birthday}`
  const cityLine = [row.postalCode, row.city].filter(Boolean).join(' ')
  const fullName = personal && row.firstName && row.lastName ? `${row.firstName} ${row.lastName}` : null
  return {
    name: fullName ?? row.name, fullName: fullName !== null,
    birthDate: personal && isValidIsoDate(birthDate) ? birthDate : '',
    address: personal ? [row.street, cityLine].filter(Boolean).join('\n') : '',
    job: can(user.permissions, 'employees.contractView') ? jobText(row) : '',
  }
}

/** What the letter starts with; `employeeId` null: for a person who is not in the app yet. */
export function certificateLetterDraft(
  db: Db, user: Requester, facilityId: number, employeeId: number | null, today: IsoDate,
): CertificateLetterDraftDto {
  assertRequester(user)
  const person = employeeId === null ? null : personOf(db, user, facilityId, employeeId)
  const settings = getLetterSettings(db, facilityId)
  const facility = settings.name || db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId)).get()?.name
  return {
    template: settings.certificateTexts ?? originalLetterTemplate(CERTIFICATE_LETTER), layout: letterLayoutOf(settings),
    facility: facility ?? '', place: settings.place, signer: settings.signer, letterDate: today, person,
  }
}

/** Whether the viewer may print the letter for this employee (the route then writes the Zugriffsprotokoll). */
export function assertCertificatePrint(db: Db, user: Requester, facilityId: number, employeeId: number): void {
  assertRequester(user)
  assertEmployee(db, facilityId, employeeId)
}
