import { eq } from 'drizzle-orm'
import { callOrder, callPersons } from '../../shared/domain/callOrder'
import { shownParents } from '../../shared/domain/childConsents'
import type { ChildPrintSection } from '../../shared/domain/childPrint'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildPrintDto, ChildPrintSchoolDto, ChildRecordDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { careTypes, facilities, groups } from '../db/schema'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { contactDetailsOf } from './childContacts'
import { getChild } from './children'
import { visibleContact } from './contacts'
import { homeGroupOf } from './documentTargets'

/**
 * „Kinderakte drucken“ (docs/BETRIEB.md): one child's important data for the printout, only the chosen `sections`.
 * The record is read exactly as the record page reads it (`getChild`: the facility, the group rights, the tablet
 * switches, the archive only for children.manage – 404 child_not_found otherwise), and only in the office: the tablet
 * prints no child data (403 forbidden). Never on the sheet: documents, parent meetings, observation forms and the dated
 * notes; of a person with a contact ban only the name and the note (always, whatever is chosen), never their numbers.
 * The „künftige Schule“ comes with the name the record shows; its address and numbers only when the viewer sees that
 * contact under „Kontakte“ (so never a contact for the Träger alone to the Leitung).
 */
export function childPrintSheet(
  db: Db, viewer: ChildViewer, id: number, sections: readonly ChildPrintSection[], today: IsoDate, now: Date = new Date(),
): ChildPrintDto {
  if (viewer.onTablet) throw new ServiceError(403, 'forbidden')
  const record = getChild(db, viewer, id, today, now)
  const chosen = (section: ChildPrintSection) => sections.includes(section)
  const facilityName = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, viewer.facilityId)).get()?.name ?? ''
  return {
    facilityName,
    firstName: record.master.firstName,
    lastName: record.master.lastName,
    birthDate: record.master.birthDate,
    status: record.status,
    sections: [...sections],
    contactBans: record.contacts.filter(contact => contact.contactBan).map(contact => ({ name: contact.name, note: contact.contactBanNote })),
    printedAt: now.toISOString(),
    printedBy: viewer.name,
    master: chosen('master') ? masterOf(db, record) : null,
    callList: chosen('contacts') ? callListOf(record) : null,
    contacts: chosen('contacts') ? contactsOf(record) : null,
    health: chosen('health') ? { ...record.health } : null,
    family: chosen('family') ? familyFor(record) : null,
    consents: chosen('consents')
      ? {
          questions: record.consentQuestions.map(question => ({
            text: question.text, area: question.area, hidden: question.hidden, answer: record.consents[question.id] ?? null,
            since: record.consentSince[question.id] ?? null,
            parents: shownParents(question, record.consents[question.id], record.consentParents[question.id]),
          })),
          updatedAt: record.stamps.consents.updatedAt,
        }
      : null,
    notes: chosen('notes') ? record.master.note : null,
    school: chosen('school') ? schoolOf(db, viewer, record) : null,
  }
}

function masterOf(db: Db, record: ChildRecordDto): ChildPrintDto['master'] {
  const { master } = record
  const groupName = master.groupId === null ? null
    : db.select({ name: groups.name }).from(groups).where(eq(groups.id, master.groupId)).get()?.name ?? null
  const careType = master.careTypeId === null ? undefined
    : db.select({ name: careTypes.name, start: careTypes.start, end: careTypes.end, daysPerWeek: careTypes.daysPerWeek })
      .from(careTypes).where(eq(careTypes.id, master.careTypeId)).get()
  return {
    birthDate: master.birthDate,
    familyLanguages: [master.familyLanguage ?? '', master.secondFamilyLanguage ?? ''].filter(Boolean),
    // Absent in the record = not on the sheet (seesRestrictedMaster).
    restricted: master.nationality === undefined ? null : {
      birthPlace: master.birthPlace ?? '', nationalities: [master.nationality, master.secondNationality ?? ''].filter(Boolean),
      denomination: master.denomination ?? '', originCountry: master.originCountry ?? '', livesWith: master.livesWith ?? '',
      registeredOn: master.registeredOn ?? null, careRequest: master.careRequest ?? '',
    },
    address: master.address,
    cityDistrict: master.cityDistrict ?? '',
    groupName,
    admissionStatus: master.admissionStatus,
    entryDate: master.entryDate,
    plannedEntryDate: master.plannedEntryDate,
    careType: careType ?? null,
    keyEducatorName: record.keyEducatorName,
  }
}

/** „Familie“ as the record holds it for the viewer (null: not for them). */
function familyFor(record: ChildRecordDto): ChildPrintDto['family'] {
  if (record.family === null) return null
  const { stamp: _, ...family } = record.family
  return family
}

/** The call list of the box „Wichtig“: whom to call on which number, one after the other. */
const callListOf = (record: ChildRecordDto): ChildPrintDto['callList'] =>
  callOrder(record.contacts).map(({ contact, phone, number }) => ({ name: contact.name, relation: contact.relation, phone, number }))

/** Everyone without a contact ban: by their first place in the call list, then the others. */
const contactsOf = (record: ChildRecordDto): ChildPrintDto['contacts'] => callPersons(record.contacts).map(({ contact, phones }) => ({
  name: contact.name, relation: contact.relation, isGuardian: contact.isGuardian, mayPickUp: contact.mayPickUp,
  phones, email: contact.email, note: contact.note,
  // Absent in the record = not on the sheet.
  details: contact.salutation === undefined ? null : contactDetailsOf(contact as Required<typeof contact>),
}))

function schoolOf(db: Db, viewer: ChildViewer, record: ChildRecordDto): ChildPrintSchoolDto {
  const { master } = record
  const schoolId = master.futureSchoolContactId ?? null
  let futureSchool: ChildPrintSchoolDto['futureSchool'] = null
  if (schoolId !== null && record.futureSchoolName !== null) {
    const seen = visibleContact(db, { role: viewer.role, permissions: viewer.permissions, facilityId: viewer.facilityId, homeGroupId: homeGroupOf(db, viewer.employeeId) }, schoolId)
    futureSchool = {
      name: record.futureSchoolName,
      outOfScope: record.futureSchoolOutOfScope,
      details: seen
        ? { street: seen.street, postalCode: seen.postalCode, city: seen.city, phone: seen.phone, mobile: seen.mobile, email: seen.email }
        : null,
    }
  }
  const match = record.districtMatch
  return {
    schoolStart: master.schoolStartDate ?? record.computedSchoolStart,
    schoolStartManual: master.schoolStartDate !== null,
    futureSchool,
    primarySchool: master.primarySchool,
    schoolDistrict: master.schoolDistrict,
    districtMatch: match === null ? null
      : match.status === 'match' ? { status: 'match', code: match.code, name: match.name }
        : match.status === 'ambiguous' ? { status: 'ambiguous', codes: match.codes } : { status: 'none' },
  }
}
