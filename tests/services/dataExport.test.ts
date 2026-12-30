import { eq, getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import * as schema from '../../server/db/schema'
import { childSubject, employeeSubject, logAccess, userSubject } from '../../server/services/accessLog'
import { createDataExport, dataExportPeople, formText, namePattern } from '../../server/services/dataExport'
import { EMPLOYEE_DELETION_ROWS, EMPLOYEE_DELETION_SELECTED_TABLES, warningAckIds } from '../../server/services/employeeDeletion'
import {
  ACTOR_COLUMNS, APPLICANT_AREAS, AREAS_BY_KIND, CHILD_AREAS, CHILD_CASCADE_EXCLUDED, EMPLOYEE_AREAS, EXCLUDED_COLUMNS, INFO_VISIT_AREAS,
  type ExportContext,
} from '../../server/services/dataExportAreas'
import {
  CONFIDENTIAL_FOLDER, DATA_EXPORT_MARK_LABELS, OVERVIEW_MAX_ROWS, SECRET_NOT_SET, SECRET_SET, dataExportColumnLabel, type DataExportKind,
} from '../../shared/domain/dataExport'
import type { CareFeeLetterContent } from '../../shared/domain/careFees'
import { ackKeyEmployeeId } from '../../shared/domain/warningList'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, createTestDb, documentTypeId } from '../helpers/fixtures'
import { collect, unzip } from '../helpers/unzip'

/**
 * „Datenauskunft“ (Art. 15/20 DSGVO, server/services/dataExport.ts): the inventory covers every column of the schema that
 * points at a child, a contact, an employee or an account; a seeded child and a seeded employee get every area and every
 * file; marks, the two exceptions (secrets, data of others), the ZIP read back, CSV and JSON agreeing, and a large
 * record within limits. The route (rights, log entry, headers) is tested in tests/api/dataExportRoute.test.ts.
 */

const {
  twoFactorRecoveryCodes, accessLog, applicantVisitDays, applicantVisits, balanceAdjustments, bemProcesses, bemSteps, calendarEventEmployees, calendarEvents,
  changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths, childAttendanceStays,
  childConsentAnswers, childConsentChanges, childConsentQuestions, childContacts, childDevelopmentDocs, childDocuments, childFormPdfEditors, childFormPdfs,
  childIfsgCases, childMoves, childNotes, childParentMeetings, childPickupAnnouncements, dayNotes, earlySickLeaves, employeeChildren,
  employeeDocuments, employeeEmergencyConsent, employeeEmergencyConsentLog, employeeEmergencyContactLog, employeeEmergencyContacts,
  employeePayroll, employeeRequirements, employees, employeeTrainings, entries, eventTrainingDays, facilityNotes, formAttachments,
  formEditors, formReads, formRevisions, forms, groupBookChanges, groupDayNotes, groupWeekNotes, helpOuts, infoVisits,
  knowledgeConfirmations, knowledgeEntries, leaveEntitlements, leaveExtraDays, leaveForfeitReceipts, leavePlanners, leaveRequests, vacationStampDays,
  longAbsences, maternityCases, mealVersions, meals, notifications, offlineStamps, onboardingChecklists, onboardingLog, onboardingSignatures, onboardingSteps, parentalLeaveBirths, parentalLeaves, planUndoSteps,
  requiredDocumentTypes, requiredInspectionLog, requiredInspections, requirementTypes, signRequestRecipients, signRequests, staffTalkForms,
  staffTalks, teamMeetingParticipants, teamMeetings, timeDayCredits, timeDayNotes, timeRecordChanges, timeRecords, userBundleOverrides, users,
  visitDocuments, warningRules, weekTemplateEntries, weekTemplates, releaseSnapshots, warningAcks, cashBoxes, cashLog,
} = schema

const AT = '2026-10-01T08:00:00.000Z'
const NOW = new Date('2026-12-14T10:00:00.000Z')
const PDF = (text: string) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(text)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('bild')])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('foto')])
const CONTENT = JSON.stringify({ sections: [{ id: 's1', title: 'Allgemein', hint: '', items: [{ id: 'i1', kind: 'text', question: 'Wie geht es?' }] }] })
const answers = (text: string) => JSON.stringify({ i1: text })
/** The fake PDF printer: the HTML behind a PDF header, so the tests read what the Übersicht says. */
const fakePdf = async (html: string) => Buffer.from(`%PDF-1.7 fake\n${html}`, 'utf8')

let db: Db
let provider: SessionUser
let leitung: SessionUser

beforeEach(() => {
  db = createTestDb()
  provider = addUser(db, 'traeger', 'provider')
  leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lena Leitung'))
})

function teamMeeting(text: string, participantId?: number): number {
  const form = db.insert(forms).values({ facilityId: 1, kind: 'team', title: 'Teamsitzung', content: CONTENT, answers: answers(text), createdAt: AT, updatedAt: AT })
    .returning().get()
  const meeting = db.insert(teamMeetings).values({ facilityId: 1, formId: form.id, date: '2026-10-05', createdAt: AT }).returning().get()
  if (participantId) db.insert(teamMeetingParticipants).values({ meetingId: meeting.id, employeeId: participantId, name: 'Anna Beispiel', sortOrder: 0 }).run()
  return meeting.id
}

/** A child with a row in every area of the export (and a second record after a move), plus rows that must stay out. */
function seedChild() {
  const group = addGroup(db, 1, 'Sonnen')
  const educator = addEmployee(db, 'Eva Erzieherin')
  const child = addChild(db, 1, { firstName: 'Mia', lastName: 'Müller', groupId: group })
  const other = addChild(db, 1, { firstName: 'Ben', lastName: 'Bauer', groupId: group })
  const facility2 = addFacility(db, 'Kita Mond')
  const moved = addChild(db, facility2, { firstName: 'Mia', lastName: 'Müller' })
  db.insert(childMoves).values({
    fromChildId: child, toChildId: moved, fromFacilityId: 1, toFacilityId: facility2, fromFacilityName: 'Kindergarten', toFacilityName: 'Kita Mond',
    date: '2026-11-01', childName: 'Mia Müller', birthDate: '2022-03-15', protocol: '{}', createdAt: AT,
  }).run()
  db.insert(schema.childPlannedMoves).values({
    childId: moved, toFacilityId: 1, date: '2027-03-01', choice: '{}', plannedByUserId: provider.id, plannedByName: 'traeger', createdAt: AT,
  }).run()
  const visit = db.insert(infoVisits).values({ facilityId: 1, visitDate: '2025-05-01', familyName: 'Müller', childId: child, createdAt: AT, updatedAt: AT }).returning().get()
  db.insert(visitDocuments).values({ infoVisitId: visit.id, title: 'Anmeldebogen', mimeType: 'application/pdf', size: 10, data: PDF('anmeldung'), uploadedAt: AT }).run()
  const guardian = db.insert(childContacts).values({ childId: child, name: 'Maria Müller', isGuardian: true, mayPickUp: true }).returning().get()
  db.insert(childContacts).values({ childId: child, name: 'Oma Gerda', relation: 'Oma', mayPickUp: true }).run()
  db.insert(childContacts).values({ childId: child, name: 'Max Müller', isGuardian: true, contactBan: true, contactBanNote: 'Gerichtsbeschluss' }).run()
  db.insert(schema.childBankDetails).values({ childId: child, iban: 'DE89370400440532013000', accountHolder: 'Maria Müller', updatedAt: AT, updatedBy: leitung.id }).run()
  const question = db.select().from(childConsentQuestions).where(eq(childConsentQuestions.facilityId, 1)).get()
    ?? db.insert(childConsentQuestions).values({ facilityId: 1, text: 'Fotos aushängen', short: 'Fotos', area: 'Datenschutz' }).returning().get()
  db.insert(childConsentAnswers).values({ childId: child, questionId: question.id, value: true, changedAt: AT, changedByUserId: leitung.id, changedByName: 'Lena Leitung' }).run()
  db.insert(childConsentChanges).values({ childId: child, questionId: question.id, before: null, after: true, changedAt: AT, changedByUserId: leitung.id, changedByName: 'Lena Leitung' }).run()
  db.insert(childIfsgCases).values({ childId: child, facilityId: 1, disease: 'masern', kind: 'sick', reportedOn: '2026-10-02', onsetDate: '2026-10-01', createdAt: AT }).run()
  db.insert(childDocuments).values({
    childId: child, documentTypeId: documentTypeId(db, 1, 'Ärztliches Attest'), title: 'Gutachten Jugendamt', documentDate: '2026-09-01',
    confidential: true, mimeType: 'application/pdf', size: 20, data: PDF('geheimes gutachten'), uploadedAt: AT, uploadedBy: leitung.id,
  }).run()
  db.insert(childDocuments).values({
    childId: moved, documentTypeId: documentTypeId(db, facility2, 'Ärztliches Attest'), title: 'Impfpass', mimeType: 'image/png', size: PNG.length,
    data: PNG, uploadedAt: AT,
  }).run()
  const pdf = db.insert(childFormPdfs).values({ facilityId: 1, childId: child, title: 'Beobachtung', formDate: '2026-09-10', size: 10, data: PDF('beobachtung'), createdAt: AT, updatedAt: AT })
    .returning().get()
  db.insert(childFormPdfEditors).values({ pdfId: pdf.id, employeeId: educator, grantedAt: AT }).run()
  db.insert(childDevelopmentDocs).values({ childId: child, doneOn: '2026-09-15', createdAt: AT }).run()
  db.insert(schema.careFeeLetters).values({
    childId: child, year: 2025, createdAt: AT,
    content: {
      year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Müller', salutation: 'Sehr geehrte Familie Müller,', childWord: 'child',
      childFirstName: 'Lena', childBirthDate: '2021-01-01', parentTotalCents: 100, monthlyParentCents: 100, mealTotalCents: 0, monthlyMealCents: 0, mealsIncluded: true,
      mealsOnTopMonthlyCents: 0, mealsOnTopMonths: '', place: '', signer: '',
    }, layout: { headLines: [] } as never,
  }).run()
  const bogen = db.insert(forms).values({
    facilityId: 1, kind: 'child', title: 'Eingewöhnung', content: CONTENT, answers: answers('Mia lacht viel'), createdAt: AT, updatedAt: AT, childId: child,
  }).returning().get()
  const accident = db.insert(forms).values({
    facilityId: 1, kind: 'accident', title: 'Unfallanzeige', content: CONTENT, answers: answers('Ben hat Mia geschubst'), createdAt: AT, updatedAt: AT, childId: child,
  }).returning().get()
  db.insert(formAttachments).values({ formId: accident.id, fileName: 'knie.jpg', mimeType: 'image/jpeg', size: JPG.length, data: JPG, uploadedAt: AT }).run()
  db.insert(formRevisions).values({ formId: bogen.id, savedAt: AT, answers: answers('Mia lacht') }).run()
  // Mia's own texts naming another child (Ben), a household case, the accident's earlier version.
  db.insert(childNotes).values({ childId: child, date: '2026-10-12', text: 'Mia spielt gern mit Ben', createdAt: AT }).run()
  db.insert(childIfsgCases).values({ childId: child, facilityId: 1, disease: 'masern', kind: 'household', reportedOn: '2026-10-03', onsetDate: '2026-10-02', createdAt: AT }).run()
  db.insert(formRevisions).values({ formId: accident.id, savedAt: AT, answers: answers('Ben hat Mia gestoßen (alt)') }).run()
  // Ben's records naming Mia, and an appointment named after her.
  db.insert(childNotes).values({ childId: other, date: '2026-10-11', text: 'Ben stritt mit Mia', createdAt: AT }).run()
  db.insert(childNotes).values({ childId: other, date: '2026-10-12', text: 'Ben war müde', createdAt: AT }).run()
  db.insert(forms).values({
    facilityId: 1, kind: 'accident', title: 'Unfallanzeige', content: CONTENT, answers: answers('Mia hat Ben gestoßen'), createdAt: AT, updatedAt: AT, childId: other,
  }).run()
  db.insert(childParentMeetings).values({ childId: other, date: '2026-10-10', start: 600, kind: 'other', note: 'Streit mit Mia besprochen', createdAt: AT }).run()
  db.insert(calendarEvents).values({ facilityId: 1, date: '2026-10-30', title: 'Mia feiert Geburtstag', visibility: 'all' }).run()
  db.insert(formEditors).values({ formId: bogen.id, employeeId: educator, grantedAt: AT }).run()
  db.insert(formReads).values({ formId: bogen.id, userId: leitung.id, openedAt: AT }).run()
  db.insert(childParentMeetings).values({ childId: child, date: '2026-10-10', start: 600, kind: 'development', note: 'Vater wirkte belastet', createdAt: AT }).run()
  db.insert(childNotes).values({ childId: child, date: '2026-10-11', text: 'Mia hat heute viel gemalt', createdAt: AT, confidential: true }).run()
  const day = db.insert(childAttendanceDays).values({ childId: child, date: '2026-10-12', groupId: group }).returning().get()
  db.insert(childAttendanceStays).values({ dayId: day.id, arrived: 480, left: 900, pickedUpContactId: guardian.id, pickedUpBy: 'Maria Müller' }).run()
  db.insert(childPickupAnnouncements).values({ dayId: day.id, name: 'Tante Ilse' }).run()
  const meal = db.insert(meals).values({ facilityId: 1 }).returning().get()
  db.insert(mealVersions).values({ mealId: meal.id, name: 'Mittagessen', time: 720 }).run()
  db.insert(childAttendanceMeals).values({ dayId: day.id, mealId: meal.id, value: true }).run()
  db.insert(childAttendanceMonths).values({ childId: child, month: '2026-10', remark: 'oft müde' }).run()
  db.insert(childAttendanceChanges).values({
    childId: child, date: '2026-10-12', field: 'arrived', before: '', after: '08:00', changedAt: AT, changedByUserId: leitung.id, changedByName: 'Lena Leitung',
  }).run()
  db.insert(groupDayNotes).values({ groupId: group, date: '2026-10-12', text: 'Mia und Ben haben gebaut', updatedAt: AT, updatedByName: 'Eva' }).run()
  db.insert(groupDayNotes).values({ groupId: group, date: '2026-10-13', text: 'Ausflug nach Miami-Strand ohne Namen', updatedAt: AT, updatedByName: 'Eva' }).run()
  db.insert(groupWeekNotes).values({ groupId: group, weekStart: '2026-10-12', text: 'Thema Herbst, Mia hilft', updatedAt: AT, updatedByName: 'Eva' }).run()
  db.insert(groupBookChanges).values({ groupId: group, field: 'day', date: '2026-10-12', before: '', after: 'Mia und Ben haben gebaut', changedAt: AT, changedByName: 'Eva' }).run()
  db.insert(facilityNotes).values({ facilityId: 1, text: 'MIA wird heute früher abgeholt', createdAt: AT, createdBy: 'Lena' }).run()
  db.insert(facilityNotes).values({ facilityId: 1, text: 'Elternabend am Freitag', createdAt: AT, createdBy: 'Lena' }).run()
  teamMeeting('Wir besprechen Mia und Ben')
  teamMeeting('Nur Organisatorisches')
  logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, child) }, new Date(AT))
  logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, other) }, new Date(AT))
  return { child, moved, other, group, educator }
}

/** An employee with a row in every area of the export, an account, and rows as a Bearbeiter elsewhere. */
function seedEmployee() {
  const anna = addEmployee(db, 'Anna Beispiel')
  db.update(employees).set({ firstName: 'Anna', lastName: 'Beispiel', pinHash: 'scrypt$pinhash-geheim' }).where(eq(employees.id, anna)).run()
  const account = addUser(db, 'anna', 'observer', anna)
  const facility2 = addFacility(db, 'Kita Mond')
  db.insert(userBundleOverrides).values({ userId: account.id, bundle: 'childrenEdit', effect: 'grant', scope: 'group' }).run()
  db.insert(leavePlanners).values({ userId: account.id }).run()
  // The second sign-in step: the key and a Wiederherstellungs-Code (only „gesetzt“ in the export).
  db.update(users).set({ totpSecret: 'v1:totp-geheim', twoFactorSince: AT }).where(eq(users.id, account.id)).run()
  db.insert(twoFactorRecoveryCodes).values({ userId: account.id, codeHash: 'wiederherstellung-geheim', createdAt: AT }).run()
  const kid = db.insert(employeeChildren).values({ employeeId: anna, firstName: 'Paul', birthDate: '2020-02-02' }).returning().get()
  db.insert(employeeEmergencyContacts).values({ employeeId: anna, name: 'Bert Beispiel', phone: '0123' }).run()
  db.insert(employeeEmergencyContactLog).values({ employeeId: anna, action: 'added', byName: 'Anna Beispiel', at: AT }).run()
  db.insert(employeeEmergencyConsent).values({ employeeId: anna, consent: true, consentAt: AT, consentDate: '2026-10-01', consentBy: 'self', source: 'self' }).run()
  db.insert(employeeEmergencyConsentLog).values({ employeeId: anna, granted: true, source: 'self', by: 'self', at: AT, date: '2026-10-01' }).run()
  db.insert(employeePayroll).values({ employeeId: anna, taxId: '12345678901', iban: 'DE02120300000000202051' }).run()
  db.insert(parentalLeaves).values({ employeeId: anna, childId: kid.id, childBirthDate: '2020-02-02', start: '2020-04-01', end: '2021-01-31', createdAt: AT, updatedAt: AT }).run()
  db.insert(parentalLeaveBirths).values({ employeeId: anna, childBirthDate: '2020-02-02', protectionUntil: '2020-03-29', updatedAt: AT }).run()
  db.insert(entries).values({ employeeId: anna, date: '2026-10-05', kind: 'shift', start: 450, end: 960, updatedAt: AT, updatedBy: leitung.id }).run()
  db.insert(helpOuts).values({ employeeId: anna, facilityId: facility2, year: 2026, month: 10 }).run()
  db.insert(changeLog).values({ facilityId: 1, date: '2026-10-05', employeeId: anna, field: 'entry', before: '', after: 'F', changedAt: AT, changedBy: leitung.id }).run()
  const week = db.insert(weekTemplates).values({ facilityId: 1, name: 'Woche A', updatedAt: AT }).returning().get()
  db.insert(weekTemplateEntries).values({ weekTemplateId: week.id, employeeId: anna, weekday: 0, kind: 'shift', start: 450, end: 960 }).run()
  db.insert(notifications).values({ employeeId: anna, year: 2026, month: 10, createdAt: AT, changes: '[]' }).run()
  db.insert(warningRules).values({ facilityId: 1, kind: 'rest', employeeId: anna, createdAt: AT }).run()
  db.insert(planUndoSteps).values({ userId: account.id, facilityId: 1, origin: 'tablet:abc123', label: '{}', scope: '{}', before: '[]', after: '[]', createdAt: AT }).run()
  db.insert(timeRecords).values({ employeeId: anna, date: '2026-10-05', start: 452, end: 961, source: 'terminal', createdAt: AT }).run()
  db.insert(offlineStamps).values({
    clientId: 'c-1', facilityId: 1, employeeId: anna, action: 'in', stampedAt: AT, date: '2026-10-05', minutes: 452, status: 'recorded', receivedAt: AT,
  }).run()
  db.insert(timeRecordChanges).values({ employeeId: anna, date: '2026-10-05', before: '07:30', after: '07:32', at: AT, actorId: leitung.id }).run()
  db.insert(timeDayNotes).values({ employeeId: anna, date: '2026-10-05', note: 'Arzttermin' }).run()
  db.insert(timeDayCredits).values({ employeeId: anna, date: '2018-11-30', minutes: 480 }).run()
  db.insert(earlySickLeaves).values({ employeeId: anna, date: '2026-10-06', createdAt: AT }).run()
  db.insert(longAbsences).values({ employeeId: anna, reason: 'rehab', start: '2025-01-01', end: '2025-02-01', createdAt: AT, updatedAt: AT }).run()
  db.insert(balanceAdjustments).values({ employeeId: anna, date: '2026-10-01', minutes: -90, reason: 'Korrektur' }).run()
  db.insert(leaveEntitlements).values({ employeeId: anna, year: 2026, days: 30 }).run()
  db.insert(leaveExtraDays).values({ employeeId: anna, year: 2026, days: 1, reason: 'Sommerfest', createdAt: AT }).run()
  db.insert(vacationStampDays).values({ employeeId: anna, date: '2026-08-04', kind: 'acknowledged', userName: 'Leitung', at: AT }).run()
  db.insert(leaveRequests).values({ employeeId: anna, startDate: '2026-12-21', endDate: '2026-12-23', createdAt: AT }).run()
  db.insert(leaveForfeitReceipts).values({ employeeId: anna, year: 2025, days: 2, text: 'Resturlaub verfällt', readAt: AT }).run()
  const event = db.insert(calendarEvents).values({ facilityId: 1, date: '2026-10-20', title: 'Erste Hilfe', visibility: 'employees' }).returning().get()
  db.insert(calendarEventEmployees).values({ eventId: event.id, employeeId: anna }).run()
  db.insert(eventTrainingDays).values({ eventId: event.id, employeeId: anna, date: '2026-10-20' }).run()
  db.insert(employeeTrainings).values({ employeeId: anna, date: '2026-10-20', title: 'Erste Hilfe' }).run()
  const type = db.select().from(requirementTypes).where(eq(requirementTypes.facilityId, 1)).get()!
  db.insert(employeeRequirements).values({ employeeId: anna, typeId: type.id, date: '2026-10-20' }).run()
  const inspection = db.insert(requiredDocumentTypes).values({ facilityId: 1, name: 'Führungszeugnis', folder: 'required', mode: 'inspection' }).returning().get()
  db.insert(requiredInspections).values({ employeeId: anna, typeId: inspection.id, certificateDate: '2026-01-01', noRelevantEntry: true, recordedAt: AT }).run()
  db.insert(requiredInspectionLog).values({ employeeId: anna, typeId: inspection.id, action: 'recorded', actor: 'Lena Leitung', at: AT }).run()
  const entry = db.insert(knowledgeEntries).values({ facilityId: 1, kind: 'text', title: 'Hygieneplan', versionAt: AT, createdAt: AT, updatedAt: AT }).returning().get()
  db.insert(knowledgeConfirmations).values({ entryId: entry.id, employeeId: anna, entryVersion: 1, confirmedAt: AT, via: 'account' }).run()
  db.insert(employeeDocuments).values({ employeeId: anna, folder: 'contract', title: 'Arbeitsvertrag', mimeType: 'application/pdf', size: 10, data: PDF('vertrag'), uploadedAt: AT }).run()
  const request = db.insert(signRequests).values({
    facilityId: 1, createdAt: AT, title: 'Datenschutzerklärung', sourceKind: 'template', fileData: PDF('bitte unterschreiben'), fileSize: 10, fileSha256: 'abc',
    targetFolder: 'contract',
  }).returning().get()
  db.insert(signRequestRecipients).values({ requestId: request.id, employeeId: anna }).run()
  // Einarbeitung: her own checklist, explained by a colleague, and a step she explained to somebody new.
  const ben = db.insert(employees).values({ facilityId: 1, name: 'Ben Neu', shortName: 'BN' }).returning().get().id
  for (const [person, explainer, text] of [[anna, ben, 'Rundgang'], [ben, anna, 'Notfallplan']] as const) {
    const checklist = db.insert(onboardingChecklists).values({ employeeId: person, name: 'Einarbeitung Fachkräfte', startedAt: AT }).returning().get()
    const step = db.insert(onboardingSteps).values({ checklistId: checklist.id, sortOrder: 0, text, hint: 'nur für die neue Person', explainerEmployeeId: explainer }).returning().get()
    db.insert(onboardingSignatures).values([
      { stepId: step.id, role: 'new', employeeId: person, name: person === anna ? 'Anna Beispiel' : 'Ben Neu', signedAt: AT, signedVia: 'account', image: PNG },
      { stepId: step.id, role: 'explainer', employeeId: explainer, name: explainer === anna ? 'Anna Beispiel' : 'Ben Neu', signedAt: AT, signedVia: 'tablet', image: PNG },
    ]).run()
    db.insert(onboardingLog).values({ checklistId: checklist.id, at: AT, action: 'started', actorName: 'Lena Leitung' }).run()
  }
  const talk = db.insert(staffTalks).values({ facilityId: 1, employeeId: anna, date: '2026-10-15', createdAt: AT }).returning().get()
  const talkForm = db.insert(forms).values({ facilityId: 1, kind: 'staff', title: 'Jahresgespräch', content: CONTENT, answers: answers('läuft gut'), createdAt: AT, updatedAt: AT })
    .returning().get()
  db.insert(staffTalkForms).values({ talkId: talk.id, formId: talkForm.id, role: 'assessment' }).run()
  const accident = db.insert(forms).values({ facilityId: 1, kind: 'accident', title: 'Unfallanzeige', content: CONTENT, answers: answers('gestolpert'), createdAt: AT, updatedAt: AT, employeeId: anna })
    .returning().get()
  db.insert(formAttachments).values({ formId: accident.id, fileName: 'befund.pdf', mimeType: 'application/pdf', size: 10, data: PDF('befund'), uploadedAt: AT }).run()
  db.insert(formRevisions).values({ formId: talkForm.id, savedAt: AT, answers: answers('läuft') }).run()
  db.insert(formEditors).values({ formId: talkForm.id, employeeId: anna, grantedAt: AT }).run()
  db.insert(formReads).values({ formId: talkForm.id, userId: account.id, openedAt: AT }).run()
  const bem = db.insert(bemProcesses).values({ employeeId: anna, createdAt: AT, updatedAt: AT }).returning().get()
  db.insert(bemSteps).values({ processId: bem.id, kind: 'note', date: '2026-10-01', text: 'Gespräch angeboten', createdAt: AT, updatedAt: AT }).run()
  db.insert(maternityCases).values({ employeeId: anna, notifiedOn: '2019-08-01', expectedBirth: '2020-02-02', createdAt: AT, updatedAt: AT }).run()
  const applicant = db.insert(applicantVisits).values({ facilityId: 1, name: 'Anna Beispiel', kind: 'bewerbung', status: 'hired', employeeId: anna, createdAt: AT, updatedAt: AT })
    .returning().get()
  db.insert(applicantVisitDays).values({ visitId: applicant.id, date: '2019-01-10' }).run()
  db.insert(visitDocuments).values({ applicantVisitId: applicant.id, title: 'Lebenslauf', mimeType: 'application/pdf', size: 10, data: PDF('lebenslauf'), uploadedAt: AT }).run()
  teamMeeting('Protokoll ohne Bezug', anna)
  teamMeeting('Anna übernimmt den Elternabend')
  teamMeeting('Nichts zu Annabell')
  db.insert(dayNotes).values({ facilityId: 1, date: '2026-10-05', info1: 'Anna Fortbildung', info2: '' }).run()
  db.insert(dayNotes).values({ facilityId: 1, date: '2026-10-06', info1: 'Teamtag', info2: '' }).run()
  // Kept in JSON or keys (as the deletion of the person finds them): a released plan holding Anna and Lena, plan hints
  // about Anna (not about Lena), an undo step of Lena's account holding Anna's cell.
  const lena = leitung.employeeId!
  db.insert(releaseSnapshots).values({
    facilityId: 1, year: 2026, month: 10, releasedAt: AT, releasedBy: leitung.id, data: JSON.stringify({
      employees: [{ id: anna, name: 'Anna Beispiel', shortName: 'AB' }, { id: lena, name: 'Lena Leitung', shortName: 'LL' }],
      entries: [
        { employeeId: anna, date: '2026-10-05', kind: 'shift', start: 450, end: 960, label: 'Frühdienst' },
        { employeeId: lena, date: '2026-10-05', kind: 'shift', start: 600, end: 1080, label: 'Spätdienst geheim' },
      ],
      days: [],
    }),
  }).run()
  // Coverage, staffing and edge hints carry a rule or group number, here equal to Anna's id: not about her.
  for (const key of [
    `short_rest|2026-10-05|${anna}`, `maternity|2026-10-06|${anna}|nightWork`, `short_rest|2026-10-05|${lena}`,
    `coverage|2026-10-07|${anna}`, `staffing|2026-10-07|${anna}|f|420-600`, `edge|2026-10-07|opening|${anna}`,
  ]) {
    db.insert(warningAcks).values({ facilityId: 1, key, date: key.split('|')[1]!, signature: 's', acknowledgedAt: AT, acknowledgedBy: leitung.id, acknowledgedByName: 'Lena Leitung' }).run()
  }
  db.insert(planUndoSteps).values({
    userId: leitung.id, facilityId: 1, origin: 'office', label: '{}', scope: `[{"employeeId":${anna},"date":"2026-10-05"}]`,
    before: '[]', after: '[]', createdAt: AT,
  }).run()
  db.insert(planUndoSteps).values({ userId: leitung.id, facilityId: 1, origin: 'office', label: '{}', scope: `[{"employeeId":${lena},"date":"2026-10-05"}]`, before: '[]', after: '[]', createdAt: AT }).run()
  // Named in shared texts: a change of a plan info line, an appointment; and the own cash book entries.
  db.insert(changeLog).values({ facilityId: 1, date: '2026-10-07', employeeId: null, field: 'info1', before: '', after: 'Anna bei Fortbildung', changedAt: AT, changedBy: leitung.id }).run()
  db.insert(calendarEvents).values({ facilityId: 1, date: '2026-10-21', title: 'Abschied Anna', visibility: 'leaders' }).run()
  const box = db.insert(cashBoxes).values({ facilityId: 1, name: 'Gruppenkasse', kind: 'cash', startYear: 2026, startMonth: 1, createdAt: AT }).returning().get()
  db.insert(cashLog).values({ boxId: box.id, at: AT, actor: 'anna', action: 'entry', detail: 'Bastelmaterial 12,50 €' }).run()
  db.insert(cashLog).values({ boxId: box.id, at: AT, actor: 'leitung', action: 'entry', detail: 'Ausflug' }).run()
  // As a Bearbeiter: a note about a child written at the tablet, and the access log on both sides.
  const child = addChild(db, 1, { firstName: 'Ole', lastName: 'Otto' })
  db.insert(childNotes).values({ childId: child, date: '2026-10-11', text: 'Ole war fröhlich', createdAt: AT, createdByEmployeeId: anna, createdByUserId: account.id }).run()
  logAccess(db, leitung, { action: 'employee.open', subject: employeeSubject(db, anna) }, new Date(AT))
  logAccess(db, account, { action: 'access.login', subject: userSubject(db, account.id) }, new Date(AT))
  logAccess(db, account, { action: 'child.open', subject: childSubject(db, child) }, new Date(AT))
  return { anna, account }
}

interface ExportJson {
  person: { art: string; name: string }
  bereiche: { schluessel: string; titel: string; tabelle: string; csv: string | null; spalten: { schluessel: string; name: string }[]; zeilen: Record<string, unknown>[] }[]
  eigeneBearbeitungen?: { anzahl: { was: string; anzahl: number }[]; zeilen: { was: string; zeitpunkt: string | null; tag: string | null; einrichtung: string | null; betrifft: string | null }[] }
  nichtEnthalten: string[]
  verweise: Record<string, Record<string, string>>
}

async function exportOf(kind: DataExportKind, id: number, render = fakePdf) {
  const file = await createDataExport(db, provider, { kind, id }, render, NOW)
  const zip = await collect(file.chunks)
  const files = unzip(zip)
  const json = JSON.parse(files.get('Daten/datenauskunft.json')!.toString('utf8')) as ExportJson
  const overview = (files.get('Übersicht.pdf') ?? files.get('Übersicht.html'))!.toString('utf8')
  const area = (key: string) => json.bereiche.find(entry => entry.schluessel === key)!
  return { file, zip, files, json, overview, area }
}

/** A minimal semicolon CSV reader (quotes, doubled quotes, line breaks inside quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const body = text.replace(/^﻿/, '')
  for (let index = 0; index < body.length; index++) {
    const char = body[index]!
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') quoted = false
      else field += char
    }
    else if (char === '"') quoted = true
    else if (char === ';') { row.push(field); field = '' }
    else if (char === '\r' && body[index + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; index++ }
    else field += char
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

describe('the inventory of the Datenauskunft', () => {
  const tables = Object.values(schema).filter((value): value is SQLiteTable => {
    try { return typeof getTableName(value as SQLiteTable) === 'string' && !!getTableColumns(value as SQLiteTable) }
    catch { return false }
  })
  const areas = [...CHILD_AREAS, ...EMPLOYEE_AREAS, ...APPLICANT_AREAS, ...INFO_VISIT_AREAS]
  const areaTables = new Set(areas.map(area => getTableName(area.table)))
  /** Tables whose rows are the person's: the roots and every table an area selects by a column (not the name searches only). */
  const owned = new Set(['children', 'employees', 'users', 'child_contacts', ...areaTables])
  for (const area of areas) if (!area.via.length && !areas.some(other => other.table === area.table && other.via.length)) owned.delete(getTableName(area.table))
  /** A column naming a person by its name: child_id, employee_id(s), user_id, contact_id, subject_id, actor_id … */
  const PERSON_NAME = /(^|_)(child|employee|user|contact|subject|actor)_ids?$/

  function covered(table: SQLiteTable, key: string): boolean {
    const name = getTableName(table)
    return areas.some(area => getTableName(area.table) === name && (area.via.includes(key) || key in (area.refs ?? {})))
      || ACTOR_COLUMNS.some(entry => entry.table === table && entry.column === key)
      || EXCLUDED_COLUMNS.some(entry => entry.table === table && entry.column === key && entry.reason.length > 10)
  }

  it('covers every column that points at a child, a contact, an employee, an account or an exported row', () => {
    const missing: string[] = []
    let checked = 0
    for (const table of tables) {
      const columns = getTableColumns(table) as Record<string, { name: string }>
      const byColumn = new Map(Object.entries(columns).map(([key, column]) => [column, key]))
      const pointing = new Set<string>()
      for (const fk of getTableConfig(table).foreignKeys) {
        const reference = fk.reference()
        const target = getTableName(reference.foreignColumns[0]!.table as SQLiteTable)
        const key = byColumn.get(reference.columns[0] as never)
        // A row's own parent table pointing at itself (forms.sourceFormId) counts too: it is a person's row.
        if (key && owned.has(target)) pointing.add(key)
      }
      for (const [key, column] of Object.entries(columns)) if (PERSON_NAME.test(column.name)) pointing.add(key)
      for (const key of pointing) {
        checked++
        if (!covered(table, key)) missing.push(`${getTableName(table)}.${key}`)
      }
    }
    expect(missing).toEqual([])
    // The walk really looked at the schema (well over a hundred such columns today).
    expect(checked).toBeGreaterThan(150)
  })

  it('names every exported column in German, and every area once per kind', () => {
    const unnamed = areas.flatMap(area => Object.entries(getTableColumns(area.table)).filter(([, column]) => column.dataType !== 'buffer').map(([key]) => key)
      .filter(key => !dataExportColumnLabel(getTableName(area.table), key)).map(key => `${getTableName(area.table)}.${key}`))
    expect([...new Set(unnamed)]).toEqual([])
    for (const list of Object.values(AREAS_BY_KIND)) expect(new Set(list.map(area => area.key)).size).toBe(list.length)
  })

  it('lists only real columns in the inventory', () => {
    for (const area of areas) {
      const keys = Object.keys(getTableColumns(area.table))
      for (const key of [...area.via, ...Object.keys(area.refs ?? {}), ...(area.secret ?? []), ...(area.overviewHidden ?? []), ...(area.freeText ?? []).filter(text => !text.startsWith('__')), ...(area.files ? [area.files.blob] : [])]) {
        expect(keys, `${area.key}.${key}`).toContain(key)
      }
    }
    for (const entry of [...ACTOR_COLUMNS, ...EXCLUDED_COLUMNS]) expect(Object.keys(getTableColumns(entry.table))).toContain(entry.column)
  })

  it('names whose record every own edit is about by a real pointer', () => {
    for (const entry of ACTOR_COLUMNS) {
      const name = `${getTableName(entry.table)}.${entry.column}`
      const columns = getTableColumns(entry.table)
      if (entry.about === null) continue
      if (!Array.isArray(entry.about)) {
        expect(Object.keys(columns), name).toContain((entry.about as { key: string }).key)
        continue
      }
      const pointers = getTableConfig(entry.table).foreignKeys.map(fk => fk.reference().columns[0])
      for (const key of entry.about as readonly string[]) {
        if (key === 'self') expect(Object.keys(columns), name).toContain('id')
        else expect(pointers, `${name} → ${key}`).toContain(columns[key as keyof typeof columns])
      }
    }
  })

  it('exports every table the deletion of an employee touches, by the same selection', () => {
    const missing: string[] = []
    for (const { table, column } of EMPLOYEE_DELETION_ROWS) {
      const key = Object.entries(getTableColumns(table)).find(([, entry]) => entry === column)![0]
      const exported = EMPLOYEE_AREAS.some(area => area.table === table && area.via.includes(key))
      const counted = ACTOR_COLUMNS.some(entry => entry.table === table && entry.column === key)
      if (!exported && !counted) missing.push(`${getTableName(table)}.${key}`)
    }
    // Rows selected inside JSON or text keys (release snapshots, warning acks, undo steps) and by joins (talk forms, sign requests).
    for (const table of EMPLOYEE_DELETION_SELECTED_TABLES) {
      if (!EMPLOYEE_AREAS.some(area => area.table === table)) missing.push(getTableName(table))
    }
    expect(missing).toEqual([])
    expect(EMPLOYEE_DELETION_ROWS.length).toBeGreaterThan(30)
  })

  it('exports every table the deletion of a child reaches (ON DELETE CASCADE)', () => {
    const reached = new Set<string>(['children'])
    let frontier = ['children']
    while (frontier.length) {
      const next: string[] = []
      for (const table of tables) {
        const name = getTableName(table)
        if (reached.has(name)) continue
        const cascades = getTableConfig(table).foreignKeys.some((fk) => {
          const target = getTableName(fk.reference().foreignColumns[0]!.table as SQLiteTable)
          return frontier.includes(target) && (fk as unknown as { onDelete?: string }).onDelete === 'cascade'
        })
        if (cascades) {
          reached.add(name)
          next.push(name)
        }
      }
      frontier = next
    }
    const exported = new Set([...CHILD_AREAS.map(area => getTableName(area.table)), ...CHILD_CASCADE_EXCLUDED.map(entry => getTableName(entry.table))])
    expect([...reached].filter(name => !exported.has(name))).toEqual([])
    expect(reached.size).toBeGreaterThan(15)
  })

  it('writes every file column of an exported table as a file', () => {
    const lost = areas.flatMap(area => Object.entries(getTableColumns(area.table))
      .filter(([key, column]) => column.dataType === 'buffer' && area.files?.blob !== key)
      .map(([key]) => `${area.key}: ${getTableName(area.table)}.${key}`))
    expect(lost).toEqual([])
  })

  it('selects the rows of an area by the columns it declares, and says why for every other pointer', () => {
    const contexts = (['child', 'employee', 'applicant', 'infoVisit'] as const).map(kind => ({
      kind, list: AREAS_BY_KIND[kind],
      ctx: {
        db, kind, childIds: kind === 'child' ? [1] : [], employeeId: kind === 'employee' ? 1 : null, userIds: kind === 'employee' ? [1] : [],
        applicantId: kind === 'applicant' ? 1 : null, infoVisitId: kind === 'infoVisit' ? 1 : null, namePattern: /Name/, personName: 'Name', memo: new Map(),
      } satisfies ExportContext,
    }))
    const unused: string[] = []
    for (const { kind, list, ctx } of contexts) {
      for (const area of list) {
        const where = area.where(ctx)
        if (where === null) continue
        const query = db.select().from(area.table).where(where).toSQL().sql
        const columns = getTableColumns(area.table) as Record<string, { name: string }>
        for (const key of area.via) if (!query.includes(`"${columns[key]!.name}"`)) unused.push(`${kind}/${area.key}.${key}`)
      }
    }
    expect(unused).toEqual([])
    for (const area of areas) for (const [key, reason] of Object.entries(area.refs ?? {})) expect(reason.length, `${area.key}.${key}`).toBeGreaterThan(10)
  })
})

describe('the Datenauskunft of a child', () => {
  it('holds every area, every file and the moved record, read back from a valid ZIP', async () => {
    const { child } = seedChild()
    const { files, json, area, file } = await exportOf('child', child)
    expect(file.pdf).toBe(true)
    expect(file.filename).toBe('Datenauskunft-Mia-Müller-2026-12-14.zip')
    expect(json.person).toMatchObject({ art: 'Kind', name: 'Mia Müller' })
    const empty = json.bereiche.filter(entry => entry.zeilen.length === 0).map(entry => entry.schluessel)
    expect(empty).toEqual([])
    // Both records of the child (moved to Kita Mond).
    expect(area('stammdaten').zeilen).toHaveLength(2)
    expect(area('dokumente').zeilen.map(row => row.title)).toEqual(['Gutachten Jugendamt', 'Impfpass'])
    const documents = [...files.keys()].filter(name => name.startsWith('Dokumente/')).sort()
    expect(documents).toEqual([
      'Dokumente/Anhänge von Unfallanzeigen/2026-10-01 Anhang knie.jpg',
      'Dokumente/Ausgefüllte PDF-Formulare (Beobachtungen)/2026-09-10 Beobachtung.pdf',
      'Dokumente/Dokumente der Kinderakte/2026-10-01 Ärztliches Attest Impfpass.png',
      'Dokumente/Unterlagen aus dem Infogespräch/2026-10-01 Infogespräch Anmeldebogen.pdf',
      `Dokumente/${CONFIDENTIAL_FOLDER}/Dokumente der Kinderakte/2026-09-01 Ärztliches Attest Gutachten Jugendamt.pdf`,
    ])
    expect(files.get(`Dokumente/${CONFIDENTIAL_FOLDER}/Dokumente der Kinderakte/2026-09-01 Ärztliches Attest Gutachten Jugendamt.pdf`)!.toString())
      .toBe('%PDF-1.7\ngeheimes gutachten')
    expect(files.get('Dokumente/Dokumente der Kinderakte/2026-10-01 Ärztliches Attest Impfpass.png')).toEqual(PNG)
    // The blobs are files, never values of the data.
    expect(files.get('Daten/datenauskunft.json')!.toString()).not.toContain('geheimes gutachten')
    expect(area('dokumente').zeilen[0]!._datei).toMatch(/^Dokumente\/Vertraulich/)
  })

  it('finds the name in shared texts as a whole word only', async () => {
    const { child } = seedChild()
    const { area } = await exportOf('child', child)
    expect(area('gruppenbuch-tage').zeilen.map(row => row.text)).toEqual(['Mia und Ben haben gebaut'])
    expect(area('gruppenbuch-wochen').zeilen).toHaveLength(1)
    expect(area('gruppenbuch-aenderungen').zeilen).toHaveLength(1)
    expect(area('notizen-einrichtung').zeilen.map(row => row.text)).toEqual(['MIA wird heute früher abgeholt'])
    expect(area('teamsitzungen').zeilen).toHaveLength(1)
    expect(area('teamsitzungen-protokolle').zeilen.map(row => row.__text)).toEqual(['■ Allgemein\nWie geht es?: Wir besprechen Mia und Ben'])
    // The access log about this child only, not about Ben.
    expect(area('zugriffe').zeilen.map(row => row.subjectLabel)).toEqual(['Mia Müller'])
    // Ben's records that name Mia (not his other note), the appointment named after her.
    expect(area('erwaehnt-notizen').zeilen.map(row => row.text)).toEqual(['Ben stritt mit Mia'])
    expect(area('erwaehnt-boegen').zeilen.map(row => row.__text)).toEqual(['■ Allgemein\nWie geht es?: Mia hat Ben gestoßen'])
    expect(area('erwaehnt-elterngespraeche').zeilen.map(row => row.note)).toEqual(['Streit mit Mia besprochen'])
    expect(area('termine-erwaehnt').zeilen.map(row => row.title)).toEqual(['Mia feiert Geburtstag'])
  })

  it('marks a parent\'s own details and the Bankdaten: they are not for the other parent', async () => {
    const { child } = seedChild()
    db.update(schema.childContacts).set({ address: 'Ringweg 3, 69124 Heidelberg' }).where(eq(schema.childContacts.name, 'Maria Müller')).run()
    const { area, overview } = await exportOf('child', child)
    expect(area('kontaktpersonen').zeilen.map(row => row._markierungen)).toEqual([
      [DATA_EXPORT_MARK_LABELS.others], [DATA_EXPORT_MARK_LABELS.others], [DATA_EXPORT_MARK_LABELS.confidential],
    ])
    expect(area('bankdaten').zeilen.map(row => row._markierungen)).toEqual([[DATA_EXPORT_MARK_LABELS.others]])
    expect(overview).toContain('Sie gehören nur diesem Elternteil – vor der Herausgabe an den anderen prüfen.')
  })

  it('marks other people\'s data, confidential entries and the recipients', async () => {
    const { child } = seedChild()
    const { area, overview, files } = await exportOf('child', child)
    const marks = (key: string) => area(key).zeilen.map(row => (row._markierungen as string[] | undefined) ?? [])
    expect(marks('kontaktpersonen')).toEqual([[], [DATA_EXPORT_MARK_LABELS.others], [DATA_EXPORT_MARK_LABELS.confidential]])
    expect(marks('dokumente')).toEqual([[DATA_EXPORT_MARK_LABELS.confidential], []])
    expect(marks('elterngespraeche')).toEqual([[DATA_EXPORT_MARK_LABELS.confidential]])
    expect(marks('boegen')).toEqual([[], [DATA_EXPORT_MARK_LABELS.others]])
    expect(marks('gruppenbuch-tage')).toEqual([[DATA_EXPORT_MARK_LABELS.others]])
    expect(marks('zugriffe')).toEqual([[DATA_EXPORT_MARK_LABELS.recipients]])
    expect(marks('anwesenheit-aenderungen')).toEqual([[DATA_EXPORT_MARK_LABELS.recipients]])
    // Copies of the accident report inherit its mark; a household case; Mia's own note naming Ben.
    expect(marks('bogen-verlauf')).toEqual([[], [DATA_EXPORT_MARK_LABELS.others]])
    expect(marks('bogen-anhaenge')).toEqual([[DATA_EXPORT_MARK_LABELS.others]])
    expect(marks('ifsg')).toEqual([[], [DATA_EXPORT_MARK_LABELS.others]])
    expect(marks('notizen')).toEqual([[DATA_EXPORT_MARK_LABELS.others], [DATA_EXPORT_MARK_LABELS.confidential]])
    // The Übersicht: header, German dates and headings, the marks and the Hinweise with both exceptions.
    expect(overview).toMatch(/^%PDF-1\.7 fake\n<!DOCTYPE html>/)
    expect(overview).toContain('Kind: Mia Müller')
    expect(overview).toContain('geboren am 15.03.2022')
    expect(overview).toContain('Erstellt am 14.12.2026 11:00 von traeger')
    expect(overview).toContain('<h2>Kontaktpersonen</h2>')
    expect(overview).toContain('12.10.2026')
    expect(overview).toContain('08:00')
    expect(overview).toContain(DATA_EXPORT_MARK_LABELS.others)
    expect(overview).toContain(DATA_EXPORT_MARK_LABELS.confidential)
    expect(overview).toContain('<h2>Hinweise</h2>')
    expect(overview).toContain(`Ausnahme 1 – Geheimnisse`)
    expect(overview).toContain(`Ausnahme 2 – Daten anderer Personen`)
    expect(overview).toContain('nicht als gewöhnliche E-Mail')
    expect(overview).not.toContain('Gib sie nur')
    // What the Auskunft leaves out, in plain words and for this kind only (not the tablet or address book of the staff).
    expect(overview).toContain('Was die Auskunft nicht enthält')
    expect(overview).not.toContain('Stempel-Tablets')
    // The CSV of the contacts says it, too.
    const csv = parseCsv(files.get([...files.keys()].find(name => name.includes('Kontaktpersonen'))!)!.toString('utf8'))
    expect(csv[0]).toContain('Hinweis')
    expect(csv.find(row => row[0] === 'Oma Gerda' || row.includes('Oma Gerda'))).toContain(DATA_EXPORT_MARK_LABELS.others)
  })

  it('holds the Geschlecht of the record, in words in the CSV', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Linde' })
    db.update(schema.children).set({ gender: 'girl' }).where(eq(schema.children.id, child)).run()
    const { files, area } = await exportOf('child', child)
    const master = area('stammdaten')
    expect(master.spalten).toContainEqual({ schluessel: 'gender', name: 'Geschlecht' })
    expect(master.zeilen).toHaveLength(1)
    const csv = parseCsv(files.get(master.csv!)!.toString('utf8'))
    expect(csv[1]![csv[0]!.indexOf('Geschlecht')]).toBe('Mädchen')
  })

  it('holds the Krankenkasse and the e-mail address of a Bezugsperson', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Linde' })
    db.update(schema.children).set({ healthInsurance: 'AOK' }).where(eq(schema.children.id, child)).run()
    db.insert(schema.childContacts).values({ childId: child, name: 'Anna Linde', email: 'anna@example.org' }).run()
    const { files } = await exportOf('child', child)
    const csvs = [...files].filter(([name]) => name.endsWith('.csv')).map(([, data]) => parseCsv(data.toString('utf8')))
    const cell = (name: string) => csvs.filter(csv => csv[0]!.includes(name)).map(csv => csv[1]?.[csv[0]!.indexOf(name)])
    expect(cell('Krankenkasse')).toContain('AOK')
    expect(cell('E-Mail')).toContain('anna@example.org')
  })

  it('holds Geburtsort, Staatsangehörigkeiten, Familiensprache and „Eltern sind“, in words in the CSV', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Linde' })
    db.update(schema.children).set({
      birthPlace: 'Mannheim', nationality: 'deutsch', secondNationality: 'türkisch', familyLanguage: 'Türkisch', parentsStatus: 'separated',
      siblingsTotal: 2, parentFromAbroad: true, registeredOn: '2025-02-03', healthNotes: 'Brille',
    }).where(eq(schema.children.id, child)).run()
    const { files, area } = await exportOf('child', child)
    const csv = parseCsv(files.get(area('stammdaten').csv!)!.toString('utf8'))
    const cell = (name: string) => csv[1]![csv[0]!.indexOf(name)]
    expect(['Geburtsort', 'Staatsangehörigkeit', 'zweite Staatsangehörigkeit', 'Familiensprache', 'Eltern sind', 'Anzahl Geschwister', 'Elternteil mit ausländischem Herkunftsland', 'Gesundheitshinweise'].map(cell))
      .toEqual(['Mannheim', 'deutsch', 'türkisch', 'Türkisch', 'getrennt lebend', '2', 'ja', 'Brille'])
  })

  it('holds the final texts of the Betreuungskosten-Bescheinigungen, readable', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Linde' })
    const content: CareFeeLetterContent = {
      year: 2024, from: '2024-01-01', to: '2024-12-31', letterDate: '2025-01-15', address: 'An Familie Linde', salutation: 'Sehr geehrte Familie Linde,',
      childWord: 'child', childFirstName: 'Lea', childBirthDate: '2021-01-01', parentTotalCents: 610800, monthlyParentCents: 50900, mealTotalCents: 0, monthlyMealCents: 0,
      mealsIncluded: true, mealsOnTopMonthlyCents: 0, mealsOnTopMonths: '', place: '', signer: '',
    }
    const letter = { childId: child, createdAt: AT, content, layout: { headLines: [] } as never }
    db.insert(schema.careFeeLetters).values([
      { ...letter, year: 2024 }, { ...letter, year: 2025, texts: [{ kind: 'subject', text: 'Mein Betreff' }, { kind: 'text', text: 'Von Hand\ngeschrieben' }] },
    ]).run()
    const { files, area, overview } = await exportOf('child', child)
    const letters = area('betreuungskosten')
    const csv = parseCsv(files.get(letters.csv!)!.toString('utf8'))
    const column = csv[0]!.indexOf('Text des Briefs')
    expect(csv.slice(1).map(row => row[column])).toEqual([
      // Printed before the texts were stored: its fixed wording.
      expect.stringContaining('Sehr geehrte Familie Linde,\nFür die Betreuung Ihres Kindes Lea, wurden für das\nJahr 2024'), 'Mein Betreff\nVon Hand\ngeschrieben',
    ])
    expect(overview).toContain('Mein Betreff<br>Von Hand<br>geschrieben')
  })

  it('escapes the data in the Übersicht', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: '<script>alert(1)</script>' })
    db.insert(childNotes).values({ childId: child, date: '2026-10-11', text: '<img src=x onerror=alert(1)>', createdAt: AT }).run()
    const { overview } = await exportOf('child', child)
    expect(overview).not.toContain('<script>alert')
    expect(overview).not.toContain('<img src=x')
    expect(overview).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('agrees between JSON and CSV, area by area', async () => {
    const { child } = seedChild()
    const { files, json } = await exportOf('child', child)
    for (const entry of json.bereiche) {
      if (!entry.zeilen.length) {
        expect(entry.csv).toBeNull()
        continue
      }
      const text = files.get(entry.csv!)!.toString('utf8')
      expect(text.startsWith('﻿'), entry.csv!).toBe(true)
      const rows = parseCsv(text)
      expect(rows[0], entry.csv!).toEqual([...entry.spalten.map(column => column.name), 'Hinweis', ...(rows[0]!.at(-1) === 'Datei' ? ['Datei'] : [])])
      expect(rows.length - 1, entry.csv!).toBe(entry.zeilen.length)
      // Ids stay ids in both.
      const id = entry.spalten.findIndex(column => column.schluessel === 'id')
      if (id >= 0) expect(rows.slice(1).map(row => row[id]), entry.csv!).toEqual(entry.zeilen.map(row => String(row.id)))
    }
  })

  it('puts the Übersicht in as HTML when no PDF can be made', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Lustig' })
    const { file, files } = await exportOf('child', child, async () => { throw new Error('no chromium') })
    expect(file.pdf).toBe(false)
    expect(files.has('Übersicht.pdf')).toBe(false)
    expect(files.get('Übersicht.html')!.toString()).toMatch(/^<!DOCTYPE html>/)
  })

  it('writes „Datenexport erstellt“ into the Zugriffsprotokoll every time, the child as subject', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Lustig' })
    await exportOf('child', child)
    await exportOf('child', child)
    const rows = db.select().from(accessLog).where(eq(accessLog.action, 'child.export')).all()
    expect(rows.map(row => [row.actorName, row.subjectKind, row.subjectId, row.subjectLabel])).toEqual([
      ['traeger', 'child', child, 'Lea Lustig'], ['traeger', 'child', child, 'Lea Lustig'],
    ])
    expect(rows[0]!.detail).toMatch(/^Datenauskunft: \d+ Bereiche, 0 Dateien$/)
  })

  it('refuses an unknown person', async () => {
    await expect(createDataExport(db, provider, { kind: 'child', id: 999 }, fakePdf, NOW)).rejects.toMatchObject({ statusCode: 404 })
    await expect(createDataExport(db, provider, { kind: 'employee', id: 999 }, fakePdf, NOW)).rejects.toMatchObject({ statusCode: 404 })
    const tablet = addUser(db, 'tablet', 'terminal')
    await expect(createDataExport(db, provider, { kind: 'user', id: tablet.id }, fakePdf, NOW)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('the Datenauskunft of an employee', () => {
  it('holds every area and every file', async () => {
    const { anna } = seedEmployee()
    const { files, json, area, overview } = await exportOf('employee', anna)
    expect(json.person).toMatchObject({ art: 'Mitarbeiter/in', name: 'Anna Beispiel' })
    expect(json.bereiche.filter(entry => entry.zeilen.length === 0).map(entry => entry.schluessel)).toEqual([])
    expect([...files.keys()].filter(name => name.startsWith('Dokumente/')).sort()).toEqual([
      'Dokumente/Anhänge von Unfallanzeigen/2026-10-01 Anhang befund.pdf',
      'Dokumente/Bewerbungsunterlagen/2026-10-01 Bewerbung Lebenslauf.pdf',
      'Dokumente/Dokumente der Personalakte/2026-10-01 Vertrag und Nachträge Arbeitsvertrag.pdf',
      'Dokumente/Einarbeitung- Unterschriften/2026-10-01 Unterschrift Einarbeitung Anna Beispiel (2).png',
      'Dokumente/Einarbeitung- Unterschriften/2026-10-01 Unterschrift Einarbeitung Anna Beispiel.png',
      'Dokumente/Einarbeitung- Unterschriften/2026-10-01 Unterschrift Einarbeitung Ben Neu.png',
      'Dokumente/Zum Unterschreiben gesendet/2026-10-01 Zum Unterschreiben Datenschutzerklärung.pdf',
    ])
    // Einarbeitung: the own checklist with both signatures; of a colleague's only the step she explained, for whom, and her signature.
    expect(area('einarbeitung').zeilen).toHaveLength(1)
    expect(area('einarbeitung-schritte').zeilen.map(row => row.text)).toEqual(['Rundgang'])
    expect(area('einarbeitung-unterschriften').zeilen.map(row => [row.name, row.role])).toEqual([['Anna Beispiel', 'new'], ['Ben Neu', 'explainer'], ['Anna Beispiel', 'explainer']])
    expect(area('einarbeitung-erklaert').zeilen).toEqual([expect.objectContaining({ text: 'Notfallplan', hint: '', person: 'Ben Neu' })])
    // Team meetings: taken part in, or named in the minutes (not „Annabell“).
    expect(area('teamsitzungen').zeilen).toHaveLength(2)
    expect(area('plan-infos').zeilen.map(row => row.info1)).toEqual(['Anna Fortbildung'])
    // The own accesses (login, a child record opened) and the accesses to the own data.
    expect(area('zugriffe-eigene').zeilen.map(row => row.action)).toEqual(['access.login', 'child.open'])
    expect(area('zugriffe').zeilen.map(row => row.action)).toEqual(['employee.open', 'access.login'])
    // As a Bearbeiter elsewhere: every row with when and whose record, not the record itself; marked as data of others.
    expect(json.eigeneBearbeitungen!.anzahl).toEqual([
      { was: 'Notiz zu einem Kind geschrieben (Konto)', anzahl: 1 }, { was: 'Notiz zu einem Kind geschrieben', anzahl: 1 },
      { was: 'Bogen geöffnet (Konto)', anzahl: 1 }, { was: 'zum Ausfüllen eines Bogens freigeschaltet', anzahl: 1 },
    ])
    expect(json.eigeneBearbeitungen!.zeilen.find(row => row.was === 'Notiz zu einem Kind geschrieben')).toMatchObject({
      zeitpunkt: AT, tag: '11.10.2026', betrifft: 'Ole Otto',
    })
    expect(json.eigeneBearbeitungen!.zeilen.find(row => row.was === 'Bogen geöffnet (Konto)')).toMatchObject({ betrifft: 'Jahresgespräch' })
    expect(files.get('Daten/datenauskunft.json')!.toString()).not.toContain('Ole war fröhlich')
    const own = parseCsv(files.get('Daten/Eigene Bearbeitungen.csv')!.toString('utf8'))
    expect(own[0]).toEqual(['Was', 'Zeitpunkt', 'Tag/Monat', 'Einrichtung', 'betrifft', 'Hinweis'])
    expect(own).toHaveLength(5)
    expect(own.slice(1).every(row => row[5] === DATA_EXPORT_MARK_LABELS.others)).toBe(true)
    expect(overview).toContain('<h2>Eigene Bearbeitungen</h2>')
    expect(overview).toContain('Ole Otto')
  })

  it('says under „betrifft“ whose record it was: the child, the family, the applicant, the employee of a plan hint', async () => {
    const anna = addEmployee(db, 'Anna Beispiel')
    const account = addUser(db, 'anna', 'admin', anna)
    const mentor = addEmployee(db, 'Mona Mentorin')
    const group = addGroup(db, 1, 'Sonnen')
    const child = addChild(db, 1, { firstName: 'Mia', lastName: 'Müller', groupId: group })
    db.update(schema.children).set({ masterUpdatedBy: account.id, masterUpdatedAt: AT }).where(eq(schema.children.id, child)).run()
    db.insert(infoVisits).values({ facilityId: 1, visitDate: '2026-11-02', familyName: 'Neu', guidedByEmployeeId: mentor, createdAt: AT, createdBy: account.id, updatedAt: AT }).run()
    db.insert(applicantVisits).values({ facilityId: 1, name: 'Paula Praktikum', kind: 'praktikum', mentorEmployeeId: mentor, createdAt: AT, createdBy: account.id, updatedAt: AT }).run()
    db.insert(warningAcks).values({ facilityId: 1, key: `short_rest|2026-10-05|${leitung.employeeId}`, date: '2026-10-05', signature: 's', acknowledgedAt: AT, acknowledgedBy: account.id }).run()
    // A coverage and a staffing hint whose rule or group number equals Lena's employee id: about no one.
    for (const key of [`coverage|2026-10-05|${leitung.employeeId}`, `staffing|2026-10-05|${leitung.employeeId}|a|420-600`]) {
      db.insert(warningAcks).values({ facilityId: 1, key, date: '2026-10-05', signature: 's', acknowledgedAt: AT, acknowledgedBy: account.id }).run()
    }
    const { json } = await exportOf('employee', anna)
    const about = Object.fromEntries(json.eigeneBearbeitungen!.zeilen.map(row => [row.was, row.betrifft]))
    expect(about).toMatchObject({
      'Stammdaten einer Kinderakte geändert': 'Mia Müller',
      'Infogespräch angelegt': 'Neu',
      'Bewerbung angelegt': 'Paula Praktikum',
    })
    const hints = json.eigeneBearbeitungen!.zeilen.filter(row => row.was === 'Hinweis im Dienstplan zur Kenntnis genommen').map(row => row.betrifft)
    expect(hints).toHaveLength(3)
    expect(hints.filter(Boolean)).toEqual(['Lena Leitung'])
  })

  it('holds the data kept in JSON or keys: released plans (own part only), plan hints, undo steps of others', async () => {
    const { anna } = seedEmployee()
    const { area, files } = await exportOf('employee', anna)
    const plans = area('dienstplan-freigaben').zeilen
    expect(plans).toHaveLength(1)
    expect(JSON.parse(plans[0]!.data as string)).toEqual({
      employees: [{ id: anna, name: 'Anna Beispiel', shortName: 'AB' }],
      entries: [{ employeeId: anna, date: '2026-10-05', kind: 'shift', start: 450, end: 960, label: 'Frühdienst' }],
    })
    expect(plans[0]!.__shifts).toBe('05.10.2026 Frühdienst 07:30–16:00')
    for (const [name, data] of files) expect(data.toString('utf8'), name).not.toContain('Spätdienst geheim')
    // The same selection the deletion uses: Anna's two hints, not the coverage, staffing or edge hint with her number.
    expect(warningAckIds(db, anna)).toHaveLength(2)
    expect(area('warnungen-kenntnis').zeilen.map(row => row.__warning)).toEqual([
      'Ruhezeit unter 11 Std. geplant (§ 5 ArbZG)', 'Mutterschutz (MuSchG) (nightWork)',
    ])
    // The own step and Lena's step holding Anna's cell; not Lena's other step.
    const steps = area('rueckgaengig').zeilen
    expect(steps).toHaveLength(2)
    expect(steps.every(row => (row._markierungen as string[]).includes(DATA_EXPORT_MARK_LABELS.others))).toBe(true)
    expect(area('plan-infos-aenderungen').zeilen.map(row => row.after)).toEqual(['Anna bei Fortbildung'])
    expect(area('termine-erwaehnt').zeilen.map(row => row.title)).toEqual(['Abschied Anna'])
    expect(area('kasse-protokoll').zeilen.map(row => row.detail)).toEqual(['Bastelmaterial 12,50 €'])
  })

  it('shows secrets only as set or not set, nowhere in the ZIP', async () => {
    const { anna, account } = seedEmployee()
    const { files, area, overview } = await exportOf('employee', anna)
    expect(area('stammdaten').zeilen[0]!.pinHash).toBe(SECRET_SET)
    expect(area('zugaenge').zeilen.map(row => row.passwordHash)).toEqual([SECRET_SET])
    expect(area('zugaenge').zeilen.map(row => [row.totpSecret, row.totpPendingSecret])).toEqual([[SECRET_SET, SECRET_NOT_SET]])
    expect(area('wiederherstellungs-codes').zeilen.map(row => row.codeHash)).toEqual([SECRET_SET])
    expect(area('rueckgaengig').zeilen[0]!.origin).toBe(SECRET_SET)
    const hash = db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, account.id)).get()!.hash
    for (const [name, data] of files) {
      const text = data.toString('utf8')
      expect(text, name).not.toContain(hash)
      expect(text, name).not.toContain('pinhash-geheim')
      expect(text, name).not.toContain('tablet:abc123')
      expect(text, name).not.toContain('totp-geheim')
      expect(text, name).not.toContain('wiederherstellung-geheim')
    }
    expect(overview).toContain('Tablet-PIN')
    // An employee without PIN: „nicht gesetzt“.
    const other = addEmployee(db, 'Otto Ohne')
    const { area: otherArea } = await exportOf('employee', other)
    expect(otherArea('stammdaten').zeilen[0]!.pinHash).toBe(SECRET_NOT_SET)
  })

  it('reads German values: times, durations, weekdays, keys, names behind ids', async () => {
    const { anna } = seedEmployee()
    const { files, json } = await exportOf('employee', anna)
    const csvOf = (title: string) => parseCsv(files.get([...files.keys()].find(name => name.startsWith('Daten/') && name.includes(title))!)!.toString('utf8'))
    const plan = csvOf('Dienstplan-Einträge')
    const column = (rows: string[][], label: string) => rows.slice(1).map(row => row[rows[0]!.indexOf(label)])
    expect(column(plan, 'Beginn')).toEqual(['07:30'])
    expect(column(plan, 'Art')).toEqual(['Dienst'])
    expect(column(plan, 'Datum')).toEqual(['05.10.2026'])
    expect(column(plan, 'geändert von')).toEqual(['Lena Leitung (leitung)'])
    expect(column(csvOf('Wochenstunden'), 'Wochenstunden')).toEqual(['39:00 Std.'])
    expect(column(csvOf('Wochenstunden'), 'Arbeitstage')).toEqual(['Mo, Di, Mi, Do, Fr'])
    // A leading minus is kept from Excel's formulas as text.
    expect(column(csvOf('Stundenkonto'), 'Stunden')).toEqual(["'-1:30 Std."])
    expect(column(csvOf('Termine für die Person'), 'Termin')).toEqual(['Erste Hilfe (20.10.2026)'])
    expect(json.verweise.users).toMatchObject({ [String(leitung.id)]: 'Lena Leitung (leitung)' })
  })

  it('exports an account without an employee', async () => {
    logAccess(db, provider, { action: 'access.login', subject: userSubject(db, provider.id) }, new Date(AT))
    const { json, area } = await exportOf('user', provider.id)
    expect(json.person).toMatchObject({ art: 'Zugang ohne Mitarbeiter-Eintrag', name: 'traeger' })
    expect(area('zugaenge').zeilen.map(row => row.username)).toEqual(['traeger'])
    expect(area('stammdaten').zeilen).toEqual([])
    expect(area('zugriffe').zeilen.map(row => row.action)).toEqual(['access.login'])
    // The export itself is logged on the account.
    const logged = db.select().from(accessLog).where(eq(accessLog.action, 'access.export')).all()
    expect(logged.map(row => [row.subjectKind, row.subjectId])).toEqual([['user', provider.id]])
  })

  it('exports an account linked to an employee as that employee', async () => {
    const { anna, account } = seedEmployee()
    const { json } = await exportOf('user', account.id)
    expect(json.person).toMatchObject({ art: 'Mitarbeiter/in', name: 'Anna Beispiel' })
    const logged = db.select().from(accessLog).where(eq(accessLog.action, 'employee.export')).all()
    expect(logged.map(row => [row.subjectKind, row.subjectId])).toEqual([['employee', anna]])
  })
})

describe('the Datenauskunft of an applicant or a family without a child record', () => {
  it('exports an applicant never hired: the application, its days, documents and forms, logged under Personalakten', async () => {
    const visit = db.insert(applicantVisits).values({ facilityId: 1, name: 'Paula Praktikum', kind: 'praktikum', notes: 'motiviert', createdAt: AT, updatedAt: AT })
      .returning().get()
    db.insert(applicantVisitDays).values({ visitId: visit.id, date: '2026-09-01' }).run()
    db.insert(visitDocuments).values({ applicantVisitId: visit.id, title: 'Lebenslauf', mimeType: 'application/pdf', size: 10, data: PDF('cv'), uploadedAt: AT }).run()
    db.insert(forms).values({ facilityId: 1, kind: 'applicant', title: 'Hospitationsbogen', content: CONTENT, answers: answers('pünktlich'), createdAt: AT, updatedAt: AT, applicantVisitId: visit.id }).run()
    const { json, area, files } = await exportOf('applicant', visit.id)
    expect(json.person).toMatchObject({ art: 'Bewerbung, Hospitation oder Praktikum (nicht eingestellt)', name: 'Paula Praktikum' })
    expect(area('bewerbung').zeilen.map(row => row.notes)).toEqual(['motiviert'])
    expect(area('bewerbung-termine').zeilen).toHaveLength(1)
    expect(area('boegen').zeilen.map(row => row.title)).toEqual(['Hospitationsbogen'])
    expect([...files.keys()].filter(name => name.startsWith('Dokumente/'))).toEqual(['Dokumente/Bewerbungsunterlagen/2026-10-01 Bewerbung Lebenslauf.pdf'])
    expect(files.has('Daten/Eigene Bearbeitungen.csv')).toBe(false)
    const logged = db.select().from(accessLog).where(eq(accessLog.action, 'applicant.export')).all()
    expect(logged.map(row => [row.subjectKind, row.subjectId, row.subjectLabel])).toEqual([['applicant', visit.id, 'Paula Praktikum']])
    // The log entry is part of the next export.
    const { area: next } = await exportOf('applicant', visit.id)
    expect(next('zugriffe').zeilen.map(row => row.action)).toEqual(['applicant.export'])
  })

  it('exports a family of an Infogespräch, marks a note naming another child, logged under Kinderakten', async () => {
    addChild(db, 1, { firstName: 'Ben', lastName: 'Bauer' })
    const visit = db.insert(infoVisits).values({
      facilityId: 1, visitDate: '2026-11-02', familyName: 'Neu', childFirstName: 'Nina', notes: 'Bruder Ben ist schon bei uns', createdAt: AT, updatedAt: AT,
    }).returning().get()
    db.insert(visitDocuments).values({ infoVisitId: visit.id, title: 'Anmeldebogen', mimeType: 'application/pdf', size: 10, data: PDF('a'), uploadedAt: AT }).run()
    const { json, area } = await exportOf('infoVisit', visit.id)
    expect(json.person).toMatchObject({ art: 'Infogespräch (ohne Kinderakte)', name: 'Familie Neu (Nina)' })
    expect(area('infogespraech').zeilen.map(row => row._markierungen)).toEqual([[DATA_EXPORT_MARK_LABELS.others]])
    expect(area('infogespraech-dokumente').zeilen).toHaveLength(1)
    const logged = db.select().from(accessLog).where(eq(accessLog.action, 'child.export')).all()
    expect(logged.map(row => [row.subjectKind, row.subjectId])).toEqual([['infoVisit', visit.id]])
  })

  it('exports a hired applicant or a taken-over visit as the employee or the child', async () => {
    const child = addChild(db, 1, { firstName: 'Lea', lastName: 'Lustig' })
    const visit = db.insert(infoVisits).values({ facilityId: 1, visitDate: '2026-11-02', familyName: 'Lustig', childId: child, createdAt: AT, updatedAt: AT }).returning().get()
    expect((await exportOf('infoVisit', visit.id)).json.person).toMatchObject({ art: 'Kind', name: 'Lea Lustig' })
    const hired = db.insert(applicantVisits).values({ facilityId: 1, name: 'Lena', kind: 'bewerbung', status: 'hired', employeeId: leitung.employeeId!, createdAt: AT, updatedAt: AT })
      .returning().get()
    expect((await exportOf('applicant', hired.id)).json.person).toMatchObject({ art: 'Mitarbeiter/in', name: 'Lena Leitung' })
  })
})

describe('the choice of people', () => {
  it('lists every child record with its status and every employee and account (not the tablet)', () => {
    const { child, moved } = seedChild()
    addChild(db, 1, { firstName: 'Vera', lastName: 'Vormerk', admissionStatus: 'waitlist', entryDate: null })
    addChild(db, 1, { firstName: 'Alma', lastName: 'Alt', leftOn: '2025-07-31' })
    addEmployee(db, 'Gerd Gegangen', { leftOn: '2025-12-31' })
    addUser(db, 'tablet', 'terminal')
    const people = dataExportPeople(db, '2026-12-14')
    const detail = (name: string) => people.children.find(person => person.name === name)?.detail
    expect(people.children.find(person => person.id === child)!.detail).toBe('geb. 15.03.2022 · Kindergarten · in andere Einrichtung verschoben')
    expect(people.children.find(person => person.id === moved)!.detail).toBe('geb. 15.03.2022 · Kita Mond · aktiv')
    expect(detail('Vormerk, Vera')).toMatch(/Vormerkung$/)
    expect(detail('Alt, Alma')).toMatch(/abgemeldet$/)
    expect(people.employees.find(person => person.name === 'Gerd Gegangen')!.detail).toBe('Kindergarten · ausgeschieden')
    expect(people.employees.filter(person => person.kind === 'user').map(person => person.name)).toEqual(['traeger'])
    // Applicants never hired and Infogespräche without a child record, each in their own list.
    expect(people.applicants).toEqual([])
    expect(people.infoVisits).toEqual([])
    const applicant = db.insert(applicantVisits).values({ facilityId: 1, name: 'Paula Praktikum', kind: 'praktikum', createdAt: AT, updatedAt: AT }).returning().get()
    db.insert(applicantVisits).values({ facilityId: 1, name: 'Ernie Eingestellt', kind: 'bewerbung', status: 'hired', employeeId: leitung.employeeId!, createdAt: AT, updatedAt: AT }).run()
    const visit = db.insert(infoVisits).values({ facilityId: 1, visitDate: '2026-11-02', familyName: 'Neu', childFirstName: 'Nina', createdAt: AT, updatedAt: AT }).returning().get()
    const again = dataExportPeople(db, '2026-12-14')
    expect(again.applicants).toEqual([{ kind: 'applicant', id: applicant.id, name: 'Paula Praktikum', detail: 'Praktikum · Kindergarten' }])
    expect(again.infoVisits).toEqual([{ kind: 'infoVisit', id: visit.id, name: 'Neu (Nina)', detail: 'Infogespräch am 02.11.2026 · Kindergarten' }])
  })
})

describe('helpers of the Datenauskunft', () => {
  it('reads a filled Bogen as text', () => {
    const content = JSON.stringify({ sections: [{ id: 's', title: 'Teil 1', hint: '', items: [
      { id: 'a', kind: 'choices', question: 'Farbe', options: [{ id: 'r', label: 'rot' }, { id: 'g', label: 'grün' }] },
      { id: 'b', kind: 'rating', criterion: 'Pünktlichkeit' },
      { id: 'c', kind: 'checkbox', label: 'Impfpass gesehen' },
      { id: 'd', kind: 'date', question: 'Seit wann?' },
      { id: 'e', kind: 'text', question: 'Leer' },
    ] }] })
    expect(formText(content, JSON.stringify({ a: ['g'], b: { value: '+', remark: 'immer' }, c: true, d: '2026-01-02' }))).toBe([
      '■ Teil 1', 'Farbe: grün', 'Pünktlichkeit: + (Stärke / entspricht den Erwartungen) – immer', 'Impfpass gesehen: ja', 'Seit wann?: 02.01.2026',
    ].join('\n'))
    expect(formText('kein json', '{}')).toBe('')
  })

  it('searches names as whole words, case and umlauts as written', () => {
    const pattern = namePattern(['Jö', 'Jörg', 'Jörg Müller'])!
    expect(pattern.test('heute war jörg da')).toBe(true)
    expect(pattern.test('Jörg  Müller')).toBe(true)
    expect(pattern.test('Jörgen')).toBe(false)
    expect(namePattern(['', 'Al'])).toBeNull()
  })
})

describe('a large record', () => {
  it('exports years of attendance and time records within limits', async () => {
    const child = addChild(db, 1, { firstName: 'Lara', lastName: 'Lang' })
    const anna = addEmployee(db, 'Anna Viel')
    const days: { childId: number; date: string }[] = []
    const start = Date.UTC(2015, 0, 1)
    for (let index = 0; index < 4000; index++) days.push({ childId: child, date: new Date(start + index * 86_400_000).toISOString().slice(0, 10) })
    db.transaction((tx) => {
      for (let index = 0; index < days.length; index += 500) tx.insert(childAttendanceDays).values(days.slice(index, index + 500)).run()
      const dayRows = tx.select({ id: childAttendanceDays.id }).from(childAttendanceDays).all()
      for (let index = 0; index < dayRows.length; index += 500) {
        tx.insert(childAttendanceStays).values(dayRows.slice(index, index + 500).map(row => ({ dayId: row.id, arrived: 480, left: 900 }))).run()
      }
      const records = []
      for (let index = 0; index < 20_000; index++) {
        const date = new Date(start + Math.floor(index / 2) * 86_400_000).toISOString().slice(0, 10)
        records.push({ employeeId: anna, date, start: index % 2 ? 780 : 450, end: index % 2 ? 960 : 720, source: 'terminal' as const, createdAt: AT })
      }
      for (let index = 0; index < records.length; index += 500) tx.insert(timeRecords).values(records.slice(index, index + 500)).run()
      const planned = []
      for (let index = 0; index < 10_000; index++) {
        planned.push({ employeeId: anna, date: new Date(start + index * 86_400_000).toISOString().slice(0, 10), kind: 'shift' as const, start: 450, end: 960, updatedAt: AT })
      }
      for (let index = 0; index < planned.length; index += 500) tx.insert(entries).values(planned.slice(index, index + 500)).run()
    })
    const began = performance.now()
    const kid = await exportOf('child', child)
    const staff = await exportOf('employee', anna)
    const seconds = (performance.now() - began) / 1000
    expect(seconds).toBeLessThan(30)
    expect(kid.area('anwesenheit').zeilen).toHaveLength(4000)
    expect(kid.area('anwesenheit-zeiten').zeilen).toHaveLength(4000)
    expect(staff.area('zeiterfassung').zeilen).toHaveLength(20_000)
    expect(staff.area('dienstplan').zeilen).toHaveLength(10_000)
    // The Übersicht stays readable: the first rows, then where the rest is.
    expect(staff.overview).toContain(`… und ${20_000 - OVERVIEW_MAX_ROWS} weitere Einträge`)
    expect(staff.overview.length).toBeLessThan(3_000_000)
    expect(staff.zip.length).toBeLessThan(20_000_000)
  }, 60_000)
})

describe('the employee of a plan hint', () => {
  it('is read only from types that name an employee', () => {
    expect(ackKeyEmployeeId('short_rest|2026-10-05|7')).toBe(7)
    expect(ackKeyEmployeeId('maternity|2026-10-05|7|late')).toBe(7)
    expect(ackKeyEmployeeId('youth|2026-10-05|7|rest')).toBe(7)
    for (const key of ['coverage|2026-10-05|7', 'staffing|2026-10-05|7|f|420-600', 'edge|2026-10-05|opening|7', 'unknown|2026-10-05|7',
      'short_rest|2026-10-05|7|x', 'maternity|2026-10-05|7', 'short_rest|2026-10-05|abc']) {
      expect(ackKeyEmployeeId(key), key).toBeNull()
    }
  })
})
