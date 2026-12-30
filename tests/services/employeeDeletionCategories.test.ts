import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  balanceAdjustments, employeePayroll, employeeRequirements, employees, forms, leavePlanners, releaseSnapshots, requirementTypes, staffTalkForms,
  staffTalks, users, warningAcks,
} from '../../server/db/schema'
import { getActiveUser } from '../../server/services/auth'
import { getBalanceOverview } from '../../server/services/balances'
import {
  categoryHasData, deleteCategories, deleteEmployeeRow, hasPaidOvertimeData, type RetentionCategory,
} from '../../server/services/employeeDeletion'
import { getMonthPlan } from '../../server/services/plan'
import type { SessionUser, SnapshotData } from '../../shared/types/api'
import {
  addEmployeeDocument, documentFolders, employeeColumns, employeeReferences, fillEmployeeData,
} from '../helpers/employeeData'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

const LEFT_ON = '2026-03-15'

/** The columns referencing employees, by the category that clears them (spec Löschfristen §2). */
const IMMEDIATE = [
  'employee_emergency_contacts.employee_id', 'employee_emergency_contact_log.employee_id', 'employee_emergency_consent.employee_id',
  'employee_emergency_consent_log.employee_id',
  'leave_requests.employee_id', 'notifications.employee_id', 'form_editors.employee_id', 'child_form_pdf_editors.employee_id', 'form_reads.employee_id', 'terminal_unlocks.employee_id', 'sign_unlocks.employee_id', 'hygiene_sessions.employee_id', 'week_template_entries.employee_id',
  'children.key_educator_id', 'child_development_docs.done_by_employee_id', 'child_parent_meetings.created_by_employee_id',
  'child_notes.educator_employee_id', 'child_notes.created_by_employee_id', 'forms.created_by_employee_id',
  'form_attachments.uploaded_by_employee_id',
  'child_attendance_changes.changed_by_employee_id', 'group_book_changes.changed_by_employee_id', 'users.employee_id',
  'info_visits.guided_by_employee_id', 'applicant_visits.mentor_employee_id', 'onboarding_checklists.mentor_employee_id',
  'employee_children.employee_id', 'calendar_event_employees.employee_id',
]
/** „Lohn und Steuer“: a category of its own (due with the personal data while a Lohnbüro keeps the payroll records). */
const PAYROLL = 'employee_payroll.employee_id'
/** The weekly hours and help-outs too: without them the person is in no month's plan or Stundenkonto any more. */
const TIME = [
  'event_training_days.employee_id',
  'employee_hours.employee_id', 'help_outs.employee_id', 'entries.employee_id', 'change_log.employee_id', 'time_records.employee_id', 'time_record_changes.employee_id',
  'offline_stamps.employee_id',
  'time_day_notes.employee_id', 'time_day_credits.employee_id', 'early_sick_leaves.employee_id', 'leave_entitlements.employee_id', 'leave_extra_days.employee_id',
  'vacation_stamp_days.employee_id',
  'leave_forfeit_receipts.employee_id', 'parental_leaves.employee_id', 'parental_leave_births.employee_id', 'long_absences.employee_id',
  'warning_rules.employee_id',
]
const ASSESSMENT = [
  'staff_talks.employee_id', 'employee_trainings.employee_id', 'employee_requirements.employee_id', 'knowledge_confirmations.employee_id',
  'sign_request_recipients.employee_id', 'applicant_visits.employee_id', 'onboarding_checklists.employee_id',
]
/**
 * „Einsicht-Vermerke“ (§ 72a Abs. 5 SGB VIII): at the latest 3 months after leaving – the records and their audit lines.
 * The entries of the Pflichttermin „Erweitertes Führungszeugnis“ go along (their column is listed with the assessments,
 * whose other Pflichttermine stay).
 */
const INSPECTION = 'required_inspections.employee_id'
const INSPECTION_LOG = 'required_inspection_log.employee_id'
/** BEM-Unterlagen: the processes (their steps go along). */
const BEM = 'bem_processes.employee_id'
/** Mutterschutz-Unterlagen: the cases. */
const MATERNITY = 'maternity_cases.employee_id'
/** Normal adjustments go with the time data, paid-out ones with the paid overtime. */
const ADJUSTMENTS = 'balance_adjustments.employee_id'
/** Documents by folder: application, qualifications, correspondence, measures with the assessments; contract, salary 10 years. */
const DOCUMENTS = 'employee_documents.employee_id'
/** Accident reports about the employee: with the paid overtime (the longest period). */
const ACCIDENTS = 'forms.employee_id'
/** In no category: the team meeting keeps its participant until the employee row goes (then null, the name stays). */
const PARTICIPANTS = 'team_meeting_participants.employee_id'
/** In no category either: a tick of the Hygieneplan keeps who did it until the employee row goes (then null, the name stays). */
const HYGIENE = 'hygiene_ticks.employee_id'
const HYGIENE_REMOVED = 'hygiene_ticks.removed_by_employee_id'
/**
 * In no category either: what the person signed in Einarbeitungs-Checklisten – the own ones go with their checklist, those of
 * colleagues keep the signature with its name until the employee row goes (then null).
 */
const ONBOARDING_SIGNED = 'onboarding_signatures.employee_id'
const ONBOARDING_EXPLAINED = 'onboarding_steps.explainer_employee_id'
/** A request to sign sent from the person's file: it goes with the category of the folder it came from (here „Vertrag“). */
const SENT_FROM = 'sign_requests.source_employee_id'
const ALL_FOLDERS = ['application', 'contract', 'correspondence', 'measures', 'qualifications', 'required', 'salary']
/** The personnel file fields of the employee row, all set (beforeEach) and cleared with the immediate data. */
const PERSONNEL_FIELDS = {
  birthYear: 1985, street: 'Hauptstraße 1', postalCode: '80331', city: 'München', phone: '089 123456', email: 'tina@example.de',
  nationality: 'deutsch', disability: true, disabilityDegree: 50, disabilityEqual: true, disabilityUntil: '2028-12-31',
  fixedTermUntil: '2027-07-31', probationUntil: '2026-02-28', trainingUntil: '2024-07-31', recognitionYearCounts: true, singleParent: true,
  levelOneSince: '2023-09-01',
}
const PERSONNEL_CLEARED = {
  birthYear: null, street: null, postalCode: null, city: null, phone: null, email: null, nationality: null, disability: false,
  disabilityDegree: null, disabilityEqual: false, disabilityUntil: null, fixedTermUntil: null, probationUntil: null, trainingUntil: null,
  recognitionYearCounts: false, levelOneSince: null,
  singleParent: false,
}

const ZERO = { immediate: 0, inspection: 0, payroll: 0, time: 0, assessment: 0, bem: 0, maternity: 0, paidOvertime: 0 }

let db: Db
let leitung: SessionUser
let traeger: SessionUser
let tina: number
let ben: number
let hort: number
let tinaAccount: SessionUser
let benAccount: SessionUser
let benBefore: Record<string, number>
let benRowBefore: unknown

const refs = (employeeId: number) => employeeReferences(db, employeeId)
const nonZero = (columns: string[], employeeId = tina) => {
  const all = refs(employeeId)
  return columns.filter(column => (all[column] ?? 0) > 0)
}
const adjustments = (employeeId: number, paidOut: boolean) => db.select().from(balanceAdjustments)
  .where(and(eq(balanceAdjustments.employeeId, employeeId), eq(balanceAdjustments.paidOut, paidOut))).all().length
const row = (employeeId: number) => db.select().from(employees).where(eq(employees.id, employeeId)).get()
const inSnapshots = (employeeId: number) => db.select({ data: releaseSnapshots.data }).from(releaseSnapshots).all().some((snapshot) => {
  const data = JSON.parse(snapshot.data) as SnapshotData
  return data.employees.some(employee => employee.id === employeeId) || data.entries.some(entry => entry.employeeId === employeeId)
})
const warningAcksOf = (employeeId: number) => db.select({ key: warningAcks.key }).from(warningAcks).all()
  .filter(ack => ack.key.endsWith(`|${employeeId}`)).length
const talkForms = (employeeId: number) => db.select({ id: staffTalkForms.formId }).from(staffTalkForms)
  .innerJoin(staffTalks, eq(staffTalks.id, staffTalkForms.talkId)).where(eq(staffTalks.employeeId, employeeId)).all().length
const fkCheck = () => db.all(sql`PRAGMA foreign_key_check`)
/** Deletes the categories of the employee in a transaction of their own; answers the changed rows per category. */
const remove = (categories: RetentionCategory[], employeeId = tina) =>
  db.transaction(tx => deleteCategories(tx, employeeId, categories))

/** Ben (active) still has everything, unchanged. */
function expectBenUntouched(): void {
  expect(refs(ben)).toEqual(benBefore)
  expect(row(ben)).toEqual(benRowBefore)
  expect(adjustments(ben, true)).toBe(1)
  expect(getActiveUser(db, benAccount.id)).not.toBeNull()
}

beforeEach(() => {
  db = createTestDb()
  leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea Leitung'))
  traeger = addUser(db, 'traeger', 'provider')
  tina = addEmployee(db, 'Tina Test')
  ben = addEmployee(db, 'Ben Beispiel')
  hort = addFacility(db, 'Hort')
  // The data is entered while Tina still works there; she leaves afterwards.
  fillEmployeeData(db, leitung, [tina, ben], tina, hort, { accidents: true })
  for (const id of [tina, ben]) {
    db.insert(balanceAdjustments).values({ employeeId: id, date: '2026-02-28', minutes: -600, reason: 'Ausgezahlt', paidOut: true }).run()
    db.update(employees).set({
      birthday: '04-12', qualification: 'fachkraft', staffingShare: 80, personnelNumber: `P-${id}`, employedSince: '2020-08-01',
      jobKey: 'educator', jobOther: 'Sprachkita', payGroup: 'S8a', payLevel: 3, ...PERSONNEL_FIELDS,
    }).where(eq(employees.id, id)).run()
    addEmployeeDocument(db, id, 'contract')
    addEmployeeDocument(db, id, 'salary')
  }
  tinaAccount = addUser(db, 'tina', 'observer', tina)
  benAccount = addUser(db, 'ben', 'observer', ben)
  db.insert(leavePlanners).values({ userId: tinaAccount.id }).run()
  db.update(employees).set({ leftOn: LEFT_ON }).where(eq(employees.id, tina)).run()
  benBefore = refs(ben)
  benRowBefore = row(ben)
})

describe('the deletion categories of a left employee', () => {
  it('seeds every column that references employees, and each one belongs to a category', () => {
    const columns = employeeColumns(db).map(({ table, column }) => `${table}.${column}`).sort()
    expect(columns).toEqual([...IMMEDIATE, INSPECTION, INSPECTION_LOG, PAYROLL, ...TIME, ...ASSESSMENT, BEM, MATERNITY, ADJUSTMENTS, DOCUMENTS, ACCIDENTS, PARTICIPANTS, HYGIENE, HYGIENE_REMOVED, SENT_FROM, ONBOARDING_SIGNED, ONBOARDING_EXPLAINED].sort())
    expect(nonZero(columns)).toEqual(columns)
    expect(adjustments(tina, true)).toBe(1)
    expect(adjustments(tina, false)).toBe(1)
    expect(documentFolders(db, tina)).toEqual(ALL_FOLDERS)
  })

  it('deletes exactly the data of each category, and the employee row last', () => {
    // The immediate data.
    const immediate = remove(['immediate'])
    expect(immediate).toMatchObject({ time: 0, assessment: 0, paidOvertime: 0 })
    expect(immediate.immediate).toBeGreaterThan(0)
    expect(nonZero(IMMEDIATE)).toEqual([])
    expect(nonZero(TIME)).toEqual(TIME)
    expect(nonZero(ASSESSMENT)).toEqual(ASSESSMENT)
    expect(row(tina)).toMatchObject({
      name: 'Tina Test', leftOn: LEFT_ON, birthday: null, pinHash: null, pinFailed: 0, pinLockedUntil: null, pinLockLevel: 0,
      qualification: null, staffingShare: null, personnelNumber: null, employedSince: null, jobKey: null, jobOther: null,
      payGroup: null, payLevel: null, ...PERSONNEL_CLEARED,
    })
    expect(documentFolders(db, tina)).toEqual(ALL_FOLDERS)
    // The Mitarbeiter account is gone; the child keeps the name in the logs, without the id.
    expect(getActiveUser(db, tinaAccount.id)).toBeNull()
    expect(db.select().from(users).where(eq(users.id, tinaAccount.id)).get()).toBeUndefined()
    expect(db.select().from(leavePlanners).all()).toEqual([])
    expect(inSnapshots(tina)).toBe(true)
    expect(warningAcksOf(tina)).toBe(1)
    // She is still in the plan and the Stundenkonto of her leaving month, and in the Hort's plan she helped out in.
    expect(getBalanceOverview(db, 1, 2026, 3, '2026-03-16').map(balance => balance.employeeId)).toContain(tina)
    expect(getMonthPlan(db, leitung, 1, 2026, 3, '2026-03-16').employees.map(employee => employee.id)).toContain(tina)
    expect(getMonthPlan(db, traeger, hort, 2026, 9, '2026-03-16').employees.map(employee => employee.id)).toContain(tina)
    expectBenUntouched()
    // Run again it changes nothing.
    expect(remove(['immediate'])).toEqual(ZERO)
    // The recorded inspection of the Führungszeugnis is a category of its own (3 months after leaving): the record, its
    // audit line and the entry of the Pflichttermin „Erweitertes Führungszeugnis“; the other Pflichttermine stay.
    const pflichttermine = () => db.select({ key: requirementTypes.builtinKey }).from(employeeRequirements)
      .innerJoin(requirementTypes, eq(requirementTypes.id, employeeRequirements.typeId)).where(eq(employeeRequirements.employeeId, tina)).all()
      .map(entry => entry.key).sort()
    expect(pflichttermine()).toEqual(['criminal_record', 'first_aid'])
    expect(nonZero([INSPECTION, INSPECTION_LOG])).toEqual([INSPECTION, INSPECTION_LOG])
    expect(remove(['inspection'])).toEqual({ ...ZERO, inspection: 3 })
    expect(nonZero([INSPECTION, INSPECTION_LOG])).toEqual([])
    expect(pflichttermine()).toEqual(['first_aid'])
    // „Lohn und Steuer“ is a category of its own (its period depends on the Lohnbüro setting).
    expect(nonZero([PAYROLL])).toEqual([PAYROLL])
    expect(remove(['payroll'])).toEqual({ ...ZERO, payroll: 1 })
    expect(nonZero([PAYROLL])).toEqual([])

    // The time data; the paid-out adjustments stay.
    const time = remove(['time'])
    expect(time).toMatchObject({ immediate: 0, assessment: 0, paidOvertime: 0 })
    expect(time.time).toBeGreaterThan(0)
    expect(nonZero(TIME)).toEqual([])
    expect(adjustments(tina, false)).toBe(0)
    expect(adjustments(tina, true)).toBe(1)
    expect(inSnapshots(tina)).toBe(false)
    expect(warningAcksOf(tina)).toBe(0)
    expect(warningAcksOf(ben)).toBe(1)
    expect(nonZero(ASSESSMENT)).toEqual(ASSESSMENT)
    expectBenUntouched()
    expect(remove(['time'])).toEqual(ZERO)

    // Staff talks with their forms and the trainings.
    expect(talkForms(tina)).toBeGreaterThan(0)
    const formCount = db.select().from(forms).all().length
    const tinaForms = talkForms(tina)
    const assessment = remove(['assessment'])
    expect(assessment).toMatchObject({ immediate: 0, time: 0, paidOvertime: 0 })
    expect(assessment.assessment).toBeGreaterThan(0)
    expect(nonZero(ASSESSMENT)).toEqual([])
    expect(db.select().from(forms).all().length).toBe(formCount - tinaForms)
    expect(talkForms(ben)).toBe(tinaForms)
    expect(adjustments(tina, true)).toBe(1)
    // Contract and salary documents stay for the longer period, and so does the PDF sent to sign from „Vertrag“.
    expect(documentFolders(db, tina)).toEqual(['contract', 'salary'])
    expect(nonZero([SENT_FROM])).toEqual([SENT_FROM])
    expect(nonZero([BEM])).toEqual([BEM])
    expectBenUntouched()

    // The BEM records (one process each).
    expect(remove(['bem'])).toEqual({ ...ZERO, bem: 1 })
    expect(nonZero([BEM])).toEqual([])
    expect(nonZero([BEM], ben)).toEqual([BEM])
    expectBenUntouched()
    expect(remove(['bem'])).toEqual(ZERO)

    // The Mutterschutz records (one case each).
    expect(remove(['maternity'])).toEqual({ ...ZERO, maternity: 1 })
    expect(nonZero([MATERNITY])).toEqual([])
    expect(nonZero([MATERNITY], ben)).toEqual([MATERNITY])
    expectBenUntouched()

    // The paid-out adjustment with the contract and salary documents, then the employee row.
    expect(hasPaidOvertimeData(db, tina)).toBe(true)
    expect(nonZero([ACCIDENTS])).toEqual([ACCIDENTS])
    // (4 rows and the request sent from „Vertrag“, which has no recipient left after the assessments.)
    expect(remove(['paidOvertime'])).toEqual({ ...ZERO, paidOvertime: 5 })
    expect(nonZero([ACCIDENTS, SENT_FROM])).toEqual([])
    expect(hasPaidOvertimeData(db, tina)).toBe(false)
    expect(documentFolders(db, tina)).toEqual([])
    expect(documentFolders(db, ben)).toEqual(ALL_FOLDERS)
    expect(row(tina)).toBeDefined()
    expect(nonZero([PARTICIPANTS, HYGIENE, HYGIENE_REMOVED, ONBOARDING_SIGNED, ONBOARDING_EXPLAINED])).toEqual([PARTICIPANTS, HYGIENE, HYGIENE_REMOVED, ONBOARDING_SIGNED, ONBOARDING_EXPLAINED])
    expect(db.transaction(tx => deleteEmployeeRow(tx, tina))).toBe(1)
    expect(row(tina)).toBeUndefined()
    expect(Object.entries(refs(tina)).filter(([, n]) => n > 0)).toEqual([])
    expect(fkCheck()).toEqual([])
    expectBenUntouched()
    expect(remove(['immediate', 'inspection', 'payroll', 'time', 'assessment', 'bem', 'maternity', 'paidOvertime'])).toEqual(ZERO)
  })

  it('deletes a linked Leitung account and only unlinks a Träger account', () => {
    const lena = addEmployee(db, 'Lena Leitung', { leftOn: LEFT_ON })
    const lenaAccount = addUser(db, 'lena', 'admin', lena)
    const otto = addEmployee(db, 'Otto Träger', { leftOn: LEFT_ON })
    const provider = addUser(db, 'otto', 'provider', otto)
    remove(['immediate'], lena)
    remove(['immediate'], otto)
    expect(getActiveUser(db, lenaAccount.id)).toBeNull()
    expect(db.select({ employeeId: users.employeeId, active: users.active }).from(users).where(eq(users.id, provider.id)).get())
      .toEqual({ employeeId: null, active: true })
    expect(getActiveUser(db, provider.id)).not.toBeNull()
    expect(getActiveUser(db, traeger.id)).not.toBeNull()
    expect(fkCheck()).toEqual([])
  })

  it('puts the personnel file into the categories: fields and payroll immediate, documents by folder', () => {
    const hanna = addEmployee(db, 'Hanna Hort', { leftOn: LEFT_ON })
    // (Her weekly hours are time data; nothing else is there yet.)
    const NONE = { immediate: false, inspection: false, payroll: false, time: true, assessment: false, bem: false, maternity: false, paidOvertime: false }
    expect(categoryHasData(db, hanna)).toEqual(NONE)
    // Each field of the employee row on its own counts as immediate data, and the immediate helper clears it.
    for (const [field, value] of Object.entries(PERSONNEL_FIELDS)) {
      db.update(employees).set({ [field]: value }).where(eq(employees.id, hanna)).run()
      expect(categoryHasData(db, hanna), field).toEqual({ ...NONE, immediate: true })
      expect(remove(['immediate'], hanna).immediate, field).toBe(1)
      expect(row(hanna), field).toMatchObject(PERSONNEL_CLEARED)
      expect(categoryHasData(db, hanna), field).toEqual(NONE)
    }
    // The payroll row, even an empty one: „Lohn und Steuer“, a category of its own.
    db.insert(employeePayroll).values({ employeeId: hanna }).run()
    expect(categoryHasData(db, hanna)).toEqual({ ...NONE, payroll: true })
    expect(remove(['immediate'], hanna)).toEqual(ZERO)
    expect(remove(['payroll'], hanna).payroll).toBe(1)
    expect(db.select().from(employeePayroll).where(eq(employeePayroll.employeeId, hanna)).all()).toEqual([])
    expect(categoryHasData(db, hanna)).toEqual(NONE)
    // Documents: application, required, qualifications, correspondence and measures with the assessments, contract and salary
    // with the paid overtime.
    for (const folder of ['application', 'required', 'qualifications', 'correspondence', 'measures'] as const) {
      addEmployeeDocument(db, hanna, folder)
      expect(categoryHasData(db, hanna), folder).toEqual({ ...NONE, assessment: true })
      expect(remove(['paidOvertime'], hanna).paidOvertime, folder).toBe(0)
      expect(remove(['immediate'], hanna), folder).toEqual(ZERO)
      expect(remove(['assessment'], hanna).assessment, folder).toBe(1)
      expect(categoryHasData(db, hanna), folder).toEqual(NONE)
    }
    for (const folder of ['contract', 'salary'] as const) {
      addEmployeeDocument(db, hanna, folder)
      expect(categoryHasData(db, hanna), folder).toEqual({ ...NONE, paidOvertime: true })
      expect(hasPaidOvertimeData(db, hanna), folder).toBe(true)
      expect(remove(['immediate', 'assessment'], hanna), folder).toEqual(ZERO)
      expect(remove(['paidOvertime'], hanna).paidOvertime, folder).toBe(1)
      expect(categoryHasData(db, hanna), folder).toEqual(NONE)
    }
    expect(documentFolders(db, tina)).toEqual(ALL_FOLDERS)
    expect(db.transaction(tx => deleteEmployeeRow(tx, hanna))).toBe(1)
    expect(fkCheck()).toEqual([])
    expectBenUntouched()
  })

  it('tells whether the employee has paid-out adjustments', () => {
    const hanna = addEmployee(db, 'Hanna Hort', { facilityId: hort, leftOn: LEFT_ON })
    expect(hasPaidOvertimeData(db, hanna)).toBe(false)
    db.insert(balanceAdjustments).values({ employeeId: hanna, date: '2026-01-01', minutes: 60, reason: 'Übertrag' }).run()
    expect(hasPaidOvertimeData(db, hanna)).toBe(false)
    expect([hasPaidOvertimeData(db, tina), hasPaidOvertimeData(db, ben)]).toEqual([true, true])
  })
})
