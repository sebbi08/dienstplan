import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Db } from '../../server/db/client'
import { onboardingTemplates, requiredDocumentTypes } from '../../server/db/schema'
import { ServiceError } from '../../server/lib/errors'
import { createFacility } from '../../server/services/facilities'
import { readOnboardingFile } from '../../server/services/onboardingFile'
import {
  copyOnboardingTemplate, createOnboardingTemplate, deleteOnboardingTemplate, listOnboardingTemplates, moveOnboardingTemplate,
  updateOnboardingTemplate,
} from '../../server/services/onboardingTemplates'
import { createRequiredType, employeeRequiredDocuments, listRequiredTypes, updateRequiredType } from '../../server/services/requiredDocuments'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { OnboardingTemplateInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'
import { testWorkbook } from '../helpers/xlsx'

const step = (text: string, section = '', hint = '') => ({ section, text, hint })
const input = (overrides: Partial<OnboardingTemplateInput> = {}): OnboardingTemplateInput => ({
  name: 'Einarbeitung Fachkräfte', steps: [step('Rundgang', '1. Woche'), step('Notfallplan', '2. Woche', 'mit Feuerlöscher')], requiredTypeId: null, active: true, ...overrides,
})

describe('Vorlagen der Einarbeitungs-Checklisten', () => {
  let db: Db
  let traeger: SessionUser
  const typeNamed = (name: string, facilityId = 1) => db.select().from(requiredDocumentTypes).where(eq(requiredDocumentTypes.facilityId, facilityId)).all().find(row => row.name === name)!
  const limited = (keys: PermissionKey[]) => ({ permissions: new Set<PermissionKey>(keys) })

  beforeEach(() => {
    db = createTestDb()
    traeger = addUser(db, 'traeger', 'provider')
  })

  it('adds, changes, copies, orders and deletes Vorlagen per facility', () => {
    const type = typeNamed('Einarbeitung')
    const first = createOnboardingTemplate(db, traeger, 1, input({ requiredTypeId: type.id, steps: [step('  Rundgang  durch das Haus ', '1. Woche'), step('', '1. Woche')] }))
    expect(listOnboardingTemplates(db, traeger, 1)).toEqual([{
      id: first, name: 'Einarbeitung Fachkräfte', steps: [step('Rundgang durch das Haus', '1. Woche')], requiredTypeId: type.id, requiredTypeName: 'Einarbeitung', intro: '', confirmation: '', active: true,
    }])
    const second = copyOnboardingTemplate(db, traeger, 1, first)
    const third = copyOnboardingTemplate(db, traeger, 1, first)
    const names = () => listOnboardingTemplates(db, traeger, 1).map(template => template.name)
    expect(names()).toEqual(['Einarbeitung Fachkräfte', 'Einarbeitung Fachkräfte (Kopie)', 'Einarbeitung Fachkräfte (Kopie 2)'])
    updateOnboardingTemplate(db, traeger, 1, second, input({ name: 'Praktikum', active: false }))
    moveOnboardingTemplate(db, traeger, 1, third, 'up')
    moveOnboardingTemplate(db, traeger, 1, first, 'up')
    expect(names()).toEqual(['Einarbeitung Fachkräfte', 'Einarbeitung Fachkräfte (Kopie 2)', 'Praktikum'])
    deleteOnboardingTemplate(db, traeger, 1, first)
    expect(names()).toEqual(['Einarbeitung Fachkräfte (Kopie 2)', 'Praktikum'])
    // Another facility has its own.
    const krippe = addFacility(db, 'Krippe')
    expect(listOnboardingTemplates(db, traeger, krippe)).toEqual([])
    expect(errorCode(() => updateOnboardingTemplate(db, traeger, krippe, second, input()))).toBe('onboarding_template_not_found')
  })

  it('checks name, steps and Pflichtdokument', () => {
    const code = (overrides: Partial<OnboardingTemplateInput>) => errorCode(() => createOnboardingTemplate(db, traeger, 1, input(overrides)))
    createOnboardingTemplate(db, traeger, 1, input())
    expect(code({ name: ' einarbeitung FACHKRÄFTE' })).toBe('onboarding_template_name_taken')
    expect(code({ name: ' ' })).toBe('onboarding_template_name_required')
    expect(code({ name: 'X', steps: [step(' ')] })).toBe('onboarding_steps_required')
    expect(code({ name: 'X', steps: [step('x'.repeat(301))] })).toBe('onboarding_step_too_long')
    expect(code({ name: 'X', steps: Array.from({ length: 401 }, () => step('x')) })).toBe('onboarding_too_many_steps')
    expect(code({ name: 'X', requiredTypeId: 9999 })).toBe('onboarding_type_invalid')
    // „nur Einsicht“ takes no file.
    expect(code({ name: 'X', requiredTypeId: typeNamed('Erweitertes Führungszeugnis').id })).toBe('onboarding_type_invalid')
    const krippe = createFacility(db, 'Krippe').id
    expect(code({ name: 'X', requiredTypeId: typeNamed('Einarbeitung', krippe).id })).toBe('onboarding_type_invalid')
  })

  it('follows the rights of the Pflichtdokumente: the settings and the key of the folder', () => {
    const contract = createOnboardingTemplate(db, traeger, 1, input({ name: 'Im Vertrag', requiredTypeId: typeNamed('Arbeitsvertrag').id }))
    const plain = createOnboardingTemplate(db, traeger, 1, input())
    const reader = limited(['employees.view', 'employees.docs.required'])
    expect(listOnboardingTemplates(db, reader, 1).map(template => template.id)).toEqual([plain])
    expect(listOnboardingTemplates(db, limited(['employees.view']), 1)).toEqual([])
    expect(errorCode(() => createOnboardingTemplate(db, reader, 1, input({ name: 'X' })))).toBe('forbidden')
    const editor = limited(['employees.view', 'settings.facility', 'employees.docs.required'])
    expect(errorCode(() => updateOnboardingTemplate(db, editor, 1, contract, input({ name: 'X' })))).toBe('forbidden')
    expect(errorCode(() => updateOnboardingTemplate(db, editor, 1, plain, input({ requiredTypeId: typeNamed('Arbeitsvertrag').id })))).toBe('forbidden')
    expect(errorCode(() => copyOnboardingTemplate(db, limited(['settings.facility']), 1, plain))).toBe('forbidden')
  })

  it('keeps the Vorlage when its Pflichtdokument is deleted', () => {
    const type = typeNamed('Einarbeitung')
    const id = createOnboardingTemplate(db, traeger, 1, input({ requiredTypeId: type.id }))
    db.delete(requiredDocumentTypes).where(eq(requiredDocumentTypes.id, type.id)).run()
    expect(db.select().from(onboardingTemplates).where(eq(onboardingTemplates.id, id)).get()).toMatchObject({ requiredTypeId: null })
  })

  it('asks the Pflichtdokument „Einarbeitung“ of nobody without a checklist', () => {
    const anna = addEmployee(db, 'Anna Probe')
    const actor = { id: traeger.id, role: traeger.role, permissions: traeger.permissions }
    expect(employeeRequiredDocuments(db, actor, 1, anna, '2026-12-29').map(row => row.name)).not.toContain('Einarbeitung')
    const type = listRequiredTypes(db, actor, 1).find(row => row.name === 'Einarbeitung')!
    expect(type.onboarding).toBe(true)
    // Saved without the flag it stays; taken away, everybody is asked again.
    const values = { name: type.name, folder: type.folder, appliesTo: type.appliesTo, validityMonths: null, templateId: null, active: true, mode: 'file' as const }
    updateRequiredType(db, actor, 1, type.id, values)
    expect(employeeRequiredDocuments(db, actor, 1, anna, '2026-12-29').map(row => row.name)).not.toContain('Einarbeitung')
    updateRequiredType(db, actor, 1, type.id, { ...values, onboarding: false })
    expect(employeeRequiredDocuments(db, actor, 1, anna, '2026-12-29').map(row => row.name)).toContain('Einarbeitung')
    // Never together with „nur Einsicht“.
    const seen = createRequiredType(db, actor, 1, { ...values, name: 'Einsicht', mode: 'inspection', onboarding: true })
    expect(listRequiredTypes(db, actor, 1).find(row => row.id === seen)!.onboarding).toBe(false)
  })
})

describe('Schritte aus einer Datei', () => {
  const failed = async (action: () => Promise<unknown>) => {
    try { await action() }
    catch (error) { if (error instanceof ServiceError) return error.code; throw error }
    throw new Error('no error')
  }

  it('reads an Excel file sheet by sheet and a CSV file', async () => {
    const table = [['Nr.', 'Abschnitt', 'Schritt', 'Hinweis'], [1, '1. Woche', 'Rundgang', 'mit Garten'], [2, '1. Woche', 'Schlüssel', null]]
    expect(await readOnboardingFile({ data: testWorkbook([{ name: 'Kita', rows: table }]), filename: 'C:\\Listen\\einarbeitung.xlsx' })).toEqual({
      fileName: 'einarbeitung.xlsx', title: '', intro: '', confirmation: '',
      sheets: [{ name: expect.any(String), unusable: null, rows: [
        { kind: 'section', text: '1. Woche', hint: '' }, { kind: 'step', text: 'Rundgang', hint: 'mit Garten' }, { kind: 'step', text: 'Schlüssel', hint: '' },
      ] }],
    })
    const csv = await readOnboardingFile({ data: Buffer.from('1. Woche:\nRundgang durch das Haus\n- Schlüssel übergeben\n'), filename: 'liste.csv' })
    expect(csv.sheets[0]!.rows.map(row => [row.kind, row.text])).toEqual([['section', '1. Woche'], ['step', 'Rundgang durch das Haus'], ['step', 'Schlüssel übergeben']])
    const several = await readOnboardingFile({ data: testWorkbook([{ name: 'Leer', rows: [] }, { name: 'Lang', rows: Array.from({ length: 401 }, (_, n) => [`Schritt Nummer ${n}`]) }, { name: 'Kita', rows: [['Rundgang']] }]), filename: 'x.xlsx' })
    expect(several.sheets.map(sheet => [sheet.name, sheet.unusable, sheet.rows.length])).toEqual([['Lang', 'Zu viele Schritte (höchstens 400)', 0], ['Kita', null, 1]])
  })

  it('refuses other files and files without a step', async () => {
    expect(await failed(() => readOnboardingFile({ data: Buffer.from('%PDF-1.4'), filename: 'x.pdf' }))).toBe('onboarding_file_type')
    expect(await failed(() => readOnboardingFile({ data: Buffer.from('1;2\n'), filename: 'x.csv' }))).toBe('onboarding_file_no_steps')
    expect(await failed(() => readOnboardingFile({ data: Buffer.alloc(5 * 1024 * 1024 + 1), filename: 'x.csv' }))).toBe('child_import_file_too_large')
  })
})
