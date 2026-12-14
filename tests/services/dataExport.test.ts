import { eq, getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import * as schema from '../../server/db/schema'
import { childSubject, employeeSubject, logAccess, userSubject } from '../../server/services/accessLog'
import { createDataExport, dataExportPeople, formText, namePattern } from '../../server/services/dataExport'
import { ACTOR_COLUMNS, CHILD_AREAS, EMPLOYEE_AREAS, EXCLUDED_COLUMNS } from '../../server/services/dataExportAreas'
import {
  CONFIDENTIAL_FOLDER, DATA_EXPORT_MARK_LABELS, OVERVIEW_MAX_ROWS, SECRET_NOT_SET, SECRET_SET, dataExportColumnLabel,
} from '../../shared/domain/dataExport'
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
  accessLog, applicantVisitDays, applicantVisits, balanceAdjustments, bemProcesses, bemSteps, calendarEventEmployees, calendarEvents,
  changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths, childAttendanceStays,
  childConsentAnswers, childConsentQuestions, childContacts, childDevelopmentDocs, childDocuments, childFormPdfEditors, childFormPdfs,
  childIfsgCases, childMoves, childNotes, childParentMeetings, childPickupAnnouncements, dayNotes, earlySickLeaves, employeeChildren,
  employeeDocuments, employeeEmergencyConsent, employeeEmergencyConsentLog, employeeEmergencyContactLog, employeeEmergencyContacts,
  employeePayroll, employeeRequirements, employees, employeeTrainings, entries, eventTrainingDays, facilityNotes, formAttachments,
  formEditors, formReads, formRevisions, forms, groupBookChanges, groupDayNotes, groupWeekNotes, helpOuts, infoVisits,
  knowledgeConfirmations, knowledgeEntries, leaveEntitlements, leaveExtraDays, leaveForfeitReceipts, leavePlanners, leaveRequests,
  longAbsences, maternityCases, mealVersions, meals, notifications, offlineStamps, parentalLeaveBirths, parentalLeaves, planUndoSteps,
  requiredDocumentTypes, requiredInspectionLog, requiredInspections, requirementTypes, signRequestRecipients, signRequests, staffTalkForms,
  staffTalks, teamMeetingParticipants, teamMeetings, timeDayNotes, timeRecordChanges, timeRecords, userBundleOverrides, users,
  visitDocuments, warningRules, weekTemplateEntries, weekTemplates,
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
  const visit = db.insert(infoVisits).values({ facilityId: 1, visitDate: '2025-05-01', familyName: 'Müller', childId: child, createdAt: AT, updatedAt: AT }).returning().get()
  db.insert(visitDocuments).values({ infoVisitId: visit.id, title: 'Anmeldebogen', mimeType: 'application/pdf', size: 10, data: PDF('anmeldung'), uploadedAt: AT }).run()
  const guardian = db.insert(childContacts).values({ childId: child, name: 'Maria Müller', isGuardian: true, mayPickUp: true }).returning().get()
  db.insert(childContacts).values({ childId: child, name: 'Oma Gerda', relation: 'Oma', mayPickUp: true }).run()
  db.insert(childContacts).values({ childId: child, name: 'Max Müller', isGuardian: true, contactBan: true, contactBanNote: 'Gerichtsbeschluss' }).run()
  const question = db.select().from(childConsentQuestions).where(eq(childConsentQuestions.facilityId, 1)).get()
    ?? db.insert(childConsentQuestions).values({ facilityId: 1, text: 'Fotos aushängen', short: 'Fotos', area: 'Datenschutz' }).returning().get()
  db.insert(childConsentAnswers).values({ childId: child, questionId: question.id, value: true }).run()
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
  const bogen = db.insert(forms).values({
    facilityId: 1, kind: 'child', title: 'Eingewöhnung', content: CONTENT, answers: answers('Mia lacht viel'), createdAt: AT, updatedAt: AT, childId: child,
  }).returning().get()
  const accident = db.insert(forms).values({
    facilityId: 1, kind: 'accident', title: 'Unfallanzeige', content: CONTENT, answers: answers('Ben hat Mia geschubst'), createdAt: AT, updatedAt: AT, childId: child,
  }).returning().get()
  db.insert(formAttachments).values({ formId: accident.id, fileName: 'knie.jpg', mimeType: 'image/jpeg', size: JPG.length, data: JPG, uploadedAt: AT }).run()
  db.insert(formRevisions).values({ formId: bogen.id, savedAt: AT, answers: answers('Mia lacht') }).run()
  db.insert(formEditors).values({ formId: bogen.id, employeeId: educator, grantedAt: AT }).run()
  db.insert(formReads).values({ formId: bogen.id, userId: leitung.id, openedAt: AT }).run()
  db.insert(childParentMeetings).values({ childId: child, date: '2026-10-10', start: 600, kind: 'development', note: 'Vater wirkte belastet', createdAt: AT }).run()
  db.insert(childNotes).values({ childId: child, date: '2026-10-11', text: 'Mia hat heute viel gemalt', createdAt: AT }).run()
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
  db.insert(earlySickLeaves).values({ employeeId: anna, date: '2026-10-06', createdAt: AT }).run()
  db.insert(longAbsences).values({ employeeId: anna, reason: 'rehab', start: '2025-01-01', end: '2025-02-01', createdAt: AT, updatedAt: AT }).run()
  db.insert(balanceAdjustments).values({ employeeId: anna, date: '2026-10-01', minutes: -90, reason: 'Korrektur' }).run()
  db.insert(leaveEntitlements).values({ employeeId: anna, year: 2026, days: 30 }).run()
  db.insert(leaveExtraDays).values({ employeeId: anna, year: 2026, days: 1, reason: 'Sommerfest', createdAt: AT }).run()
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
  alsBearbeiterErfasst: { was: string; anzahl: number }[]
  verweise: Record<string, Record<string, string>>
}

async function exportOf(kind: 'child' | 'employee' | 'user', id: number, render = fakePdf) {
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
  const areas = [...CHILD_AREAS, ...EMPLOYEE_AREAS]
  const areaTables = new Set(areas.map(area => getTableName(area.table)))
  /** Tables whose rows are the person's: the roots and every table an area exports. */
  const owned = new Set(['children', 'employees', 'users', 'child_contacts', ...areaTables])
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
    for (const list of [CHILD_AREAS, EMPLOYEE_AREAS]) expect(new Set(list.map(area => area.key)).size).toBe(list.length)
  })

  it('lists only real columns in the inventory', () => {
    for (const area of areas) {
      const keys = Object.keys(getTableColumns(area.table))
      for (const key of [...area.via, ...Object.keys(area.refs ?? {}), ...(area.secret ?? []), ...(area.files ? [area.files.blob] : [])]) {
        expect(keys, `${area.key}.${key}`).toContain(key)
      }
    }
    for (const entry of [...ACTOR_COLUMNS, ...EXCLUDED_COLUMNS]) expect(Object.keys(getTableColumns(entry.table))).toContain(entry.column)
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
    // The CSV of the contacts says it, too.
    const csv = parseCsv(files.get([...files.keys()].find(name => name.includes('Kontaktpersonen'))!)!.toString('utf8'))
    expect(csv[0]).toContain('Hinweis')
    expect(csv.find(row => row[0] === 'Oma Gerda' || row.includes('Oma Gerda'))).toContain(DATA_EXPORT_MARK_LABELS.others)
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
    const { files, json, area } = await exportOf('employee', anna)
    expect(json.person).toMatchObject({ art: 'Mitarbeiter/in', name: 'Anna Beispiel' })
    expect(json.bereiche.filter(entry => entry.zeilen.length === 0).map(entry => entry.schluessel)).toEqual([])
    expect([...files.keys()].filter(name => name.startsWith('Dokumente/')).sort()).toEqual([
      'Dokumente/Anhänge von Unfallanzeigen/2026-10-01 Anhang befund.pdf',
      'Dokumente/Bewerbungsunterlagen/2026-10-01 Bewerbung Lebenslauf.pdf',
      'Dokumente/Dokumente der Personalakte/2026-10-01 Vertrag und Nachträge Arbeitsvertrag.pdf',
      'Dokumente/Zum Unterschreiben gesendet/2026-10-01 Zum Unterschreiben Datenschutzerklärung.pdf',
    ])
    // Team meetings: taken part in, or named in the minutes (not „Annabell“).
    expect(area('teamsitzungen').zeilen).toHaveLength(2)
    expect(area('plan-infos').zeilen.map(row => row.info1)).toEqual(['Anna Fortbildung'])
    // The own accesses (login, a child record opened) and the accesses to the own data.
    expect(area('zugriffe-eigene').zeilen.map(row => row.action)).toEqual(['access.login', 'child.open'])
    expect(area('zugriffe').zeilen.map(row => row.action)).toEqual(['employee.open', 'access.login'])
    // As a Bearbeiter elsewhere: counted, not copied.
    expect(json.alsBearbeiterErfasst).toEqual([
      { was: 'Notizen zu Kindern geschrieben (Konto)', anzahl: 1 }, { was: 'Notizen zu Kindern geschrieben', anzahl: 1 },
      { was: 'Bögen geöffnet (Konto)', anzahl: 1 }, { was: 'zum Ausfüllen von Bögen freigeschaltet', anzahl: 1 },
    ])
    expect(files.get('Daten/datenauskunft.json')!.toString()).not.toContain('Ole war fröhlich')
    expect(files.has('Daten/Als Bearbeiter erfasst.csv')).toBe(true)
  })

  it('shows secrets only as set or not set, nowhere in the ZIP', async () => {
    const { anna, account } = seedEmployee()
    const { files, area, overview } = await exportOf('employee', anna)
    expect(area('stammdaten').zeilen[0]!.pinHash).toBe(SECRET_SET)
    expect(area('zugaenge').zeilen.map(row => row.passwordHash)).toEqual([SECRET_SET])
    expect(area('rueckgaengig').zeilen[0]!.origin).toBe(SECRET_SET)
    const hash = db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, account.id)).get()!.hash
    for (const [name, data] of files) {
      const text = data.toString('utf8')
      expect(text, name).not.toContain(hash)
      expect(text, name).not.toContain('pinhash-geheim')
      expect(text, name).not.toContain('tablet:abc123')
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
    const logged = db.select().from(accessLog).where(eq(accessLog.action, 'employee.export')).all()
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
