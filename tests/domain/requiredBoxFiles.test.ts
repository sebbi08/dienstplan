import { describe, expect, it } from 'vitest'
import type { EmployeeDocumentDto, EmployeeDocumentsDto, EmployeeRequiredDocumentDto } from '../../shared/types/api'
import { personnelFileFolders } from '../../app/utils/personnel'
import { boxView, fileMenuActions, linkableTypes, requiredBoxFiles, storedFileDocuments } from '../../app/utils/requiredDocuments'

/**
 * Nachweise: the box „Pflichtdokumente“ shows the files of the folder „Pflichtdokumente“ itself – under each row the
 * linked files (the one that counts, the earlier ones collapsed), below „Weitere Dateien im Fach“ – and the section
 * „Personalakte“ lists every other folder. Every file of the folder shows exactly once, and nothing that the documents
 * route did not send.
 */
const doc = (id: number, folder: EmployeeDocumentDto['folder'], requiredTypeId: number | null, documentDate: string, extra: Partial<EmployeeDocumentDto> = {}): EmployeeDocumentDto => ({
  id, folder, title: `D${id}`, documentDate, note: '', mimeType: 'application/pdf', size: 1, uploadedBy: null, uploadedAt: `${documentDate}T08:00:00.000Z`,
  fillable: false, requiredTypeId, ...extra,
})
const row = (typeId: number, folder: EmployeeRequiredDocumentDto['folder'], extra: Partial<EmployeeRequiredDocumentDto> = {}): EmployeeRequiredDocumentDto => ({
  typeId, name: `T${typeId}`, folder, validityMonths: null, templateId: null, state: 'missing', date: null, expiresOn: null, documentId: null,
  mode: 'file', certificate: false, inspection: null, storedFiles: [], history: [], retired: null, ...extra,
})
const ids = (documents: readonly EmployeeDocumentDto[]) => documents.map(document => document.id)

describe('the box „Pflichtdokumente“ with the files of its folder', () => {
  it('puts the linked files under their row: the one that counts first, the earlier ones newest first', () => {
    const documents: EmployeeDocumentsDto = {
      required: [doc(3, 'required', 7, '2026-10-01'), doc(1, 'required', 7, '2024-10-01'), doc(2, 'required', 7, '2025-10-01')],
    }
    const files = requiredBoxFiles([row(7, 'required', { documentId: 3, state: 'present' })], documents)
    expect(files.rows.get(7)?.current?.id).toBe(3)
    expect(ids(files.rows.get(7)!.earlier)).toEqual([2, 1])
    expect(files.others).toEqual([])
  })

  it('orders earlier files of the same day by id (newest first) and keeps the counting one even if it is not the first', () => {
    const documents: EmployeeDocumentsDto = { required: [doc(4, 'required', 7, '2026-01-01'), doc(5, 'required', 7, '2026-01-01'), doc(6, 'required', 7, '2026-01-01')] }
    const files = requiredBoxFiles([row(7, 'required', { documentId: 6 })], documents)
    expect(files.rows.get(7)?.current?.id).toBe(6)
    expect(ids(files.rows.get(7)!.earlier)).toEqual([5, 4])
  })

  it('lists the files linked to nothing (or to a type the box does not ask for) under „Weitere Dateien im Fach“', () => {
    const documents: EmployeeDocumentsDto = {
      required: [doc(1, 'required', null, '2026-03-01'), doc(2, 'required', 99, '2026-02-01'), doc(3, 'required', 7, '2026-01-01')],
    }
    const files = requiredBoxFiles([row(7, 'required', { documentId: 3 })], documents)
    expect(ids(files.others)).toEqual([1, 2])
  })

  it('shows a file kept for a type „nur Einsicht vermerken“ only in its row (yellow box), one without such a row among the others', () => {
    const documents: EmployeeDocumentsDto = {
      required: [doc(1, 'required', 8, '2026-01-01', { inspectionFile: true }), doc(2, 'required', null, '2026-01-02', { inspectionFile: true })],
    }
    const inspection = row(8, 'required', { mode: 'inspection', storedFiles: [{ id: 1, title: 'D1', documentDate: '2026-01-01' }] })
    const files = requiredBoxFiles([inspection], documents)
    expect(files.rows.has(8)).toBe(false)
    expect(ids(files.others)).toEqual([2])
  })

  it('never counts a file marked „nicht aufbewahren“ under a file row, and leaves a retired row without files', () => {
    const documents: EmployeeDocumentsDto = {
      required: [doc(1, 'required', 7, '2026-01-01', { inspectionFile: true }), doc(2, 'required', 9, '2026-01-01')],
    }
    const files = requiredBoxFiles([row(7, 'required'), row(9, 'required', { retired: 'inactive' })], documents)
    expect(files.rows.get(7)).toEqual({ current: null, earlier: [] })
    expect(files.rows.has(9)).toBe(false)
    expect(ids(files.others)).toEqual([1, 2])
  })

  it('lists no files under a type filed in another folder (they stay in that folder, the row keeps „Öffnen“), nor among the others', () => {
    const documents: EmployeeDocumentsDto = {
      contract: [doc(1, 'contract', 5, '2026-01-01'), doc(2, 'contract', null, '2026-01-01')],
      required: [],
    }
    const files = requiredBoxFiles([row(5, 'contract', { documentId: 1 })], documents)
    expect(files.rows.has(5)).toBe(false)
    expect(files.others).toEqual([])
  })

  it('shows each file of the folder exactly once and nothing the documents route did not send', () => {
    const documents: EmployeeDocumentsDto = {
      required: [
        doc(1, 'required', 7, '2026-05-01'), doc(2, 'required', 7, '2025-05-01'), doc(3, 'required', null, '2026-04-01'),
        doc(4, 'required', 8, '2026-03-01', { inspectionFile: true }), doc(5, 'required', 12, '2026-02-01'), doc(6, 'required', 7, '2024-01-01', { inspectionFile: true }),
      ],
    }
    const rows = [
      row(7, 'required', { documentId: 1 }), row(8, 'required', { mode: 'inspection', storedFiles: [{ id: 4, title: 'D4', documentDate: '2026-03-01' }] }),
      // A type of a folder the documents route did not send: no files from anywhere.
      row(10, 'salary', { documentId: 77 }),
    ]
    const files = requiredBoxFiles(rows, documents)
    const shown = [
      ...[...files.rows.values()].flatMap(entry => [...(entry.current ? [entry.current.id] : []), ...ids(entry.earlier)]),
      ...rows.flatMap(entry => entry.storedFiles.map(stored => stored.id)), ...ids(files.others),
    ]
    expect([...shown].sort()).toEqual([1, 2, 3, 4, 5, 6])
    expect(files.rows.has(10)).toBe(false)
  })

  it('shows no file of the folder without its key (the route sends no „required“)', () => {
    const files = requiredBoxFiles([row(7, 'qualifications', { documentId: 1 })], { qualifications: [doc(1, 'qualifications', 7, '2026-01-01')] })
    expect(files.others).toEqual([])
    expect(files.rows.size).toBe(0)
  })

  it('offers in the „⋯“ menu every action of the folder list: no „Bearbeiten“ / „Senden“ for an image or a file „nicht aufbewahren“', () => {
    const pdf = doc(1, 'required', null, '2026-01-01')
    expect(fileMenuActions(pdf, { canSend: true, linkable: true })).toEqual(['download', 'refill', 'send', 'edit', 'remove', 'link'])
    expect(fileMenuActions(pdf, { canSend: false, linkable: false })).toEqual(['download', 'refill', 'edit', 'remove'])
    const image = doc(2, 'required', null, '2026-01-01', { mimeType: 'image/png' })
    expect(fileMenuActions(image, { canSend: true, linkable: false })).toEqual(['download', 'edit', 'remove'])
    const kept = doc(3, 'required', null, '2026-01-01', { inspectionFile: true })
    expect(fileMenuActions(kept, { canSend: true, linkable: true })).toEqual(['download', 'edit', 'remove'])
  })

  it('leaves „Löschen“ out of the menu where the line has its own delete button (the yellow box)', () => {
    const kept = doc(3, 'required', 8, '2026-01-01', { inspectionFile: true })
    expect(fileMenuActions(kept, { canSend: true, linkable: false, removable: false })).toEqual(['download', 'edit'])
  })

  it('gives each kept file of the yellow box its document from the documents list, in any folder sent (null if missing)', () => {
    const inspection = row(8, 'required', {
      mode: 'inspection',
      storedFiles: [{ id: 1, title: 'D1', documentDate: '2026-01-01' }, { id: 2, title: 'D2', documentDate: '2026-01-02' }, { id: 9, title: 'D9', documentDate: '2026-01-03' }],
    })
    const documents: EmployeeDocumentsDto = {
      required: [doc(1, 'required', 8, '2026-01-01', { inspectionFile: true })],
      correspondence: [doc(2, 'correspondence', null, '2026-01-02', { inspectionFile: true })],
    }
    expect(storedFileDocuments(inspection, documents).map(entry => [entry.stored.id, entry.document?.id ?? null])).toEqual([[1, 1], [2, 2], [9, null]])
    expect(storedFileDocuments(inspection, undefined).every(entry => entry.document === null)).toBe(true)
  })

  it('lists every file of the folder under „Weitere Dateien“ when the rows request failed (none goes out of sight)', () => {
    const documents: EmployeeDocumentsDto = {
      required: [doc(1, 'required', 7, '2026-01-01'), doc(2, 'required', null, '2026-01-02'), doc(3, 'required', 8, '2026-01-03', { inspectionFile: true })],
    }
    expect(ids(requiredBoxFiles([], documents).others)).toEqual([1, 2, 3])
  })
})

describe('what the box shows, decided from its two requests (boxView, used by the component)', () => {
  const view = (rowsStatus: 'idle' | 'pending' | 'success' | 'error', rowsLoaded: boolean, documentsLoaded: boolean, mayUseFolder = true) =>
    boxView({ rowsStatus, rowsLoaded, documentsLoaded, mayUseFolder })

  it('waits for the documents and the first rows; a refresh keeps the loaded rows', () => {
    expect(view('pending', false, true)).toEqual({ source: 'wait', rowsError: false, showOthers: false })
    expect(view('success', true, false)).toEqual({ source: 'wait', rowsError: false, showOthers: false })
    expect(view('success', true, true)).toEqual({ source: 'rows', rowsError: false, showOthers: true })
    expect(view('pending', true, true)).toEqual({ source: 'rows', rowsError: false, showOthers: true })
  })

  it('falls back to the documents alone with an error when the rows request failed – also after an earlier success', () => {
    expect(view('error', false, true)).toEqual({ source: 'documents', rowsError: true, showOthers: true })
    expect(view('error', true, true)).toEqual({ source: 'documents', rowsError: true, showOthers: true })
    expect(view('error', false, false)).toEqual({ source: 'wait', rowsError: true, showOthers: false })
  })

  it('shows „Weitere Dateien im Fach“ (with „Datei hochladen“) only to a viewer who may use the folder', () => {
    expect(view('success', true, true, false).showOthers).toBe(false)
    expect(view('error', true, true, false).showOthers).toBe(false)
  })
})

describe('linking a file of „Weitere Dateien“', () => {
  it('offers a file of „Weitere Dateien“ to the active file types of its folder only', () => {
    const rows = [
      row(1, 'required'), row(2, 'required', { mode: 'inspection' }), row(3, 'contract'), row(4, 'required', { retired: 'notApplicable' }), row(5, 'required'),
    ]
    expect(linkableTypes(rows, 'required').map(entry => entry.typeId)).toEqual([1, 5])
    expect(linkableTypes(rows, 'salary')).toEqual([])
  })
})

describe('the section „Personalakte“ on the tab „Nachweise“', () => {
  it('lists every folder the route sent except „Pflichtdokumente“, in the usual order', () => {
    expect(personnelFileFolders({ salary: [], required: [], contract: [], qualifications: [] })).toEqual(['contract', 'qualifications', 'salary'])
    expect(personnelFileFolders({ required: [] })).toEqual([])
    expect(personnelFileFolders({})).toEqual([])
  })
})
