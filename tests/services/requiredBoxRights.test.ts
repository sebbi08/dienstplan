import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { requiredDocumentTypes } from '../../server/db/schema'
import { listEmployeeDocuments, updateEmployeeDocument, uploadEmployeeDocument } from '../../server/services/employeeDocuments'
import {
  createRequiredType, employeeRequiredDocuments, linkRequiredDocument, updateRequiredType, uploadRequiredDocument, type RequiredDocsActor,
} from '../../server/services/requiredDocuments'
import { EMPLOYEE_DOCUMENT_FOLDERS, FOLDER_PERMISSION, type EmployeeDocumentFolder } from '../../shared/domain/personnel'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { EmployeeDocumentsDto, EmployeeRequiredDocumentDto, RequiredDocumentTypeInput, SessionUser } from '../../shared/types/api'
import { personnelFileFolders } from '../../app/utils/personnel'
import { requiredBoxFiles, storedFileDocuments } from '../../app/utils/requiredDocuments'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'

const TODAY = '2026-12-08'
const NOW = new Date('2026-12-08T09:00:00.000Z')
const PDF = Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')
const file = { data: PDF, filename: 'scan.pdf' }

/**
 * Nachweise after merging the folder „Pflichtdokumente“ into the box „Pflichtdokumente“: whatever the viewer's folder
 * keys, the files shown on the tab (the section „Personalakte“ without the folder, plus the box with its rows' files,
 * the kept files and „Weitere Dateien im Fach“) are exactly the ones shown before (every folder sent, plus the kept
 * files) – none goes out of sight, none comes into it. Both parts load from the same two routes as before.
 */
describe('Nachweise: the folder „Pflichtdokumente“ inside the box – no file shown more or less than before', () => {
  let db: Db
  let traeger: SessionUser
  let anna: number
  const all = (): RequiredDocsActor => ({ id: traeger.id, role: traeger.role, permissions: traeger.permissions })
  const typeId = (name: string) => db.select().from(requiredDocumentTypes).where(eq(requiredDocumentTypes.facilityId, 1)).all().find(row => row.name === name)!.id
  const input = (overrides: Partial<RequiredDocumentTypeInput> = {}): RequiredDocumentTypeInput => ({
    name: 'Hygieneschulung', folder: 'required', appliesTo: 'all', validityMonths: null, templateId: null, active: true, mode: 'file', ...overrides,
  })
  const put = (folder: EmployeeDocumentFolder, title: string, documentDate: string) =>
    uploadEmployeeDocument(db, all(), 1, anna, { folder, title, documentDate, note: '' }, file, NOW)

  beforeEach(() => {
    db = createTestDb()
    traeger = addUser(db, 'traeger', 'provider')
    anna = addEmployee(db, 'Anna Probe')
    // Linked files (two for Masernnachweis: one counts, one earlier), the Arbeitsvertrag in „Vertrag“, unlinked files.
    uploadRequiredDocument(db, all(), 1, anna, typeId('Masernnachweis'), { title: '', documentDate: '2025-01-10', note: '' }, file, NOW)
    uploadRequiredDocument(db, all(), 1, anna, typeId('Masernnachweis'), { title: '', documentDate: '2026-01-10', note: '' }, file, NOW)
    uploadRequiredDocument(db, all(), 1, anna, typeId('Arbeitsvertrag'), { title: '', documentDate: '2024-08-01', note: '' }, file, NOW)
    put('required', 'Scan ohne Zuordnung', '2026-02-01')
    put('qualifications', 'Erzieherinnen-Urkunde', '2020-07-01')
    put('salary', 'Gehaltsänderung', '2026-01-01')
    // A file linked to a type that is switched off afterwards (the box no longer asks for it).
    const hygiene = createRequiredType(db, all(), 1, input())
    linkRequiredDocument(db, all(), 1, put('required', 'Hygiene alt', '2025-05-05'), hygiene)
    updateRequiredType(db, all(), 1, hygiene, input({ active: false }))
    // A file kept for a type switched to „nur Einsicht vermerken“ (marked „nicht aufbewahren“), and one of a type in „Qualifikationen“.
    const check = createRequiredType(db, all(), 1, input({ name: 'Gesundheitszeugnis' }))
    linkRequiredDocument(db, all(), 1, put('required', 'Gesundheitszeugnis Scan', '2025-03-03'), check)
    updateRequiredType(db, all(), 1, check, input({ name: 'Gesundheitszeugnis', mode: 'inspection' }))
    const course = createRequiredType(db, all(), 1, input({ name: 'Fortbildung Kinderschutz', folder: 'qualifications' }))
    linkRequiredDocument(db, all(), 1, put('qualifications', 'Kinderschutz-Kurs', '2026-04-04'), course)
    // A kept file whose type „nur Einsicht“ lies in „Qualifikationen“, moved into „Pflichtdokumente“ afterwards.
    const elsewhere = createRequiredType(db, all(), 1, input({ name: 'Hygiene-Nachweis Qualifikation', folder: 'qualifications' }))
    const moved = put('qualifications', 'Erste-Hilfe-Scan (verschoben)', '2025-06-06')
    linkRequiredDocument(db, all(), 1, moved, elsewhere)
    updateRequiredType(db, all(), 1, elsewhere, input({ name: 'Hygiene-Nachweis Qualifikation', folder: 'qualifications', mode: 'inspection' }))
    updateEmployeeDocument(db, all(), 1, moved, { folder: 'required', title: 'Erste-Hilfe-Scan (verschoben)', documentDate: '2025-06-06', note: '' })
  })

  /** The ids shown before: every folder the route sent, plus the files the box lists as kept for a type „nur Einsicht“. */
  const before = (documents: EmployeeDocumentsDto, rows: EmployeeRequiredDocumentDto[]) => new Set([
    ...Object.values(documents).flat().map(document => document.id), ...rows.flatMap(row => row.storedFiles.map(stored => stored.id)),
  ])
  /** The ids shown now, with how often each appears in the box (the folder „Pflichtdokumente“ must show each once). */
  const after = (documents: EmployeeDocumentsDto, rows: EmployeeRequiredDocumentDto[]) => {
    const box = requiredBoxFiles(rows, documents)
    const inBox = [
      ...[...box.rows.values()].flatMap(entry => [...(entry.current ? [entry.current.id] : []), ...entry.earlier.map(document => document.id)]),
      ...rows.flatMap(row => row.storedFiles.map(stored => stored.id)), ...box.others.map(document => document.id),
    ]
    const section = personnelFileFolders(documents).flatMap(folder => documents[folder]!.map(document => document.id))
    return { ids: new Set([...inBox, ...section]), inBox }
  }

  it('keeps the same files in sight for every combination of folder keys (all 128), also when the rows request fails', () => {
    const keys = EMPLOYEE_DOCUMENT_FOLDERS.map(folder => FOLDER_PERMISSION[folder])
    for (let mask = 0; mask < 2 ** keys.length; mask++) {
      const held = keys.filter((_, index) => mask & (1 << index))
      const viewer: RequiredDocsActor = { id: traeger.id, role: 'admin', permissions: new Set<PermissionKey>(['employees.view', ...held]) }
      const documents = listEmployeeDocuments(db, viewer, 1, anna)
      const rows = employeeRequiredDocuments(db, viewer, 1, anna, TODAY)
      const label = held.join(' + ') || 'no folder key'
      const folderIds = (documents.required ?? []).map(document => document.id)
      // The folder „Pflichtdokumente“ only with its key.
      expect(folderIds.length > 0, label).toBe(held.includes('employees.docs.required'))
      // With the rows, and with the documents alone (the rows request failed: boxView 'documents').
      for (const shownRows of [rows, []]) {
        const now = after(documents, shownRows)
        expect([...now.ids].sort(), label).toEqual([...before(documents, shownRows)].sort())
        for (const id of folderIds) expect(now.inBox.filter(shown => shown === id), `${label}: ${id}`).toHaveLength(1)
      }
    }
  })

  it('lists a kept file of the folder whose type lies in a folder the viewer may not use under „Weitere Dateien“', () => {
    const viewer: RequiredDocsActor = { id: traeger.id, role: 'admin', permissions: new Set<PermissionKey>(['employees.view', 'employees.docs.required']) }
    const box = requiredBoxFiles(employeeRequiredDocuments(db, viewer, 1, anna, TODAY), listEmployeeDocuments(db, viewer, 1, anna))
    expect(box.others.find(document => document.title === 'Erste-Hilfe-Scan (verschoben)')).toMatchObject({ inspectionFile: true })
    // With the type's folder too, it is in that type's yellow box (with its document for the „⋯“ actions), not among the others.
    const both: RequiredDocsActor = { ...viewer, permissions: new Set<PermissionKey>([...viewer.permissions, 'employees.docs.qualifications']) }
    const rows = employeeRequiredDocuments(db, both, 1, anna, TODAY)
    const documents = listEmployeeDocuments(db, both, 1, anna)
    const typeRow = rows.find(row => row.name === 'Hygiene-Nachweis Qualifikation')!
    expect(storedFileDocuments(typeRow, documents).map(entry => entry.document?.title)).toEqual(['Erste-Hilfe-Scan (verschoben)'])
    expect(requiredBoxFiles(rows, documents).others.map(document => document.title)).not.toContain('Erste-Hilfe-Scan (verschoben)')
  })

  it('lays out the folder for the Träger: linked files under their rows, the rest under „Weitere Dateien im Fach“', () => {
    const documents = listEmployeeDocuments(db, all(), 1, anna)
    const rows = employeeRequiredDocuments(db, all(), 1, anna, TODAY)
    const box = requiredBoxFiles(rows, documents)
    const title = (id: number | undefined) => Object.values(documents).flat().find(document => document.id === id)?.title
    const measles = box.rows.get(typeId('Masernnachweis'))!
    expect([measles.current?.documentDate, ...measles.earlier.map(document => document.documentDate)]).toEqual(['2026-01-10', '2025-01-10'])
    // Types filed in another folder: no file lines in the box (the row keeps „Öffnen“, the file stays in its folder).
    expect(box.rows.has(typeId('Arbeitsvertrag'))).toBe(false)
    expect(box.rows.has(typeId('Fortbildung Kinderschutz'))).toBe(false)
    expect(title(rows.find(row => row.name === 'Arbeitsvertrag')!.documentId!)).toBe('Arbeitsvertrag')
    expect(documents.qualifications!.map(document => document.title)).toContain('Kinderschutz-Kurs')
    expect(box.others.map(document => document.title)).toEqual(['Scan ohne Zuordnung', 'Hygiene alt'])
    // The kept file stays in its row's yellow box only.
    expect(rows.find(row => row.name === 'Gesundheitszeugnis')!.storedFiles.map(stored => stored.title)).toEqual(['Gesundheitszeugnis Scan'])
    expect(personnelFileFolders(documents)).toEqual(['contract', 'application', 'qualifications', 'correspondence', 'measures', 'salary'])
  })

  it('„Datei hochladen“ in „Weitere Dateien im Fach“ files into the folder without a link (the folder key, as the folder list did)', () => {
    const viewer: RequiredDocsActor = { id: traeger.id, role: 'admin', permissions: new Set<PermissionKey>(['employees.view', 'employees.docs.required']) }
    const id = uploadEmployeeDocument(db, viewer, 1, anna, { folder: 'required', title: 'Neuer Scan', documentDate: '2026-12-01', note: '' }, file, NOW)
    const documents = listEmployeeDocuments(db, viewer, 1, anna)
    const box = requiredBoxFiles(employeeRequiredDocuments(db, viewer, 1, anna, TODAY), documents)
    expect(box.others[0]).toMatchObject({ id, title: 'Neuer Scan', requiredTypeId: null })
    // Without the folder's key the route refuses (the area is not shown then either).
    const other: RequiredDocsActor = { ...viewer, permissions: new Set<PermissionKey>(['employees.view', 'employees.docs.qualifications']) }
    expect(() => uploadEmployeeDocument(db, other, 1, anna, { folder: 'required', title: 'x', documentDate: '2026-12-01', note: '' }, file, NOW)).toThrow()
    expect(listEmployeeDocuments(db, other, 1, anna).required).toBeUndefined()
  })

  it('links a file of „Weitere Dateien im Fach“ to a Pflichtdokument: it moves under that row and counts', () => {
    const scan = listEmployeeDocuments(db, all(), 1, anna).required!.find(document => document.title === 'Scan ohne Zuordnung')!
    linkRequiredDocument(db, all(), 1, scan.id, typeId('Belehrung Infektionsschutz'))
    const documents = listEmployeeDocuments(db, all(), 1, anna)
    const rows = employeeRequiredDocuments(db, all(), 1, anna, TODAY)
    const box = requiredBoxFiles(rows, documents)
    expect(box.rows.get(typeId('Belehrung Infektionsschutz'))!.current?.id).toBe(scan.id)
    expect(rows.find(row => row.name === 'Belehrung Infektionsschutz')).toMatchObject({ state: 'present', documentId: scan.id })
    expect(box.others.map(document => document.title)).toEqual(['Hygiene alt'])
  })
})
