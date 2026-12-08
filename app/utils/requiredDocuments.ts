import type { EmployeeDocumentFolder } from '#shared/domain/personnel'
import { REQUIRED_DOCUMENT_FOLDER } from '#shared/domain/requiredDocuments'
import type { IsoDate } from '#shared/domain/types'
import type {
  EmployeeDocumentDto, EmployeeDocumentsDto, EmployeeRequiredDocumentDto, RequiredDocumentTypeDto, RequiredInspectionInput,
} from '#shared/types/api'

/** The files under a row of the box: the one that counts now (row.documentId) and the earlier ones, newest first. */
export interface RequiredRowFiles {
  current: EmployeeDocumentDto | null
  earlier: EmployeeDocumentDto[]
}

const newestFirst = (a: EmployeeDocumentDto, b: EmployeeDocumentDto) => b.documentDate.localeCompare(a.documentDate) || b.id - a.id

/**
 * The files the box „Pflichtdokumente“ (tab „Nachweise“) shows, taken only from what the documents route sent (the
 * folders the viewer may use): per row of a type with a file (not retired) filed in the folder „Pflichtdokumente“ the
 * documents linked to it – except those marked „nicht aufbewahren“, which never count – the one that counts
 * (`row.documentId`) and the earlier ones; a type filed in another folder gets none here (its files stay listed in that
 * folder of the section „Personalakte“, the row keeps its „Öffnen“). `others` („Weitere Dateien im Fach“): every other
 * file of the folder „Pflichtdokumente“, in the route's order, except those a row already lists as kept for a type „nur
 * Einsicht vermerken“ (`storedFiles`). So each file of that folder is shown exactly once, which is why the section
 * „Personalakte“ leaves the folder out (personnelFileFolders).
 */
export function requiredBoxFiles(
  rows: readonly EmployeeRequiredDocumentDto[], documents: EmployeeDocumentsDto,
): { rows: Map<number, RequiredRowFiles>; others: EmployeeDocumentDto[] } {
  const shown = new Set<number>()
  const byType = new Map<number, RequiredRowFiles>()
  for (const row of rows) {
    for (const stored of row.storedFiles) shown.add(stored.id)
    if (row.mode !== 'file' || row.retired || row.folder !== REQUIRED_DOCUMENT_FOLDER) continue
    const linked = (documents[row.folder] ?? []).filter(document => document.requiredTypeId === row.typeId && !document.inspectionFile).sort(newestFirst)
    for (const document of linked) shown.add(document.id)
    const current = linked.find(document => document.id === row.documentId) ?? null
    byType.set(row.typeId, { current, earlier: linked.filter(document => document !== current) })
  }
  return { rows: byType, others: (documents[REQUIRED_DOCUMENT_FOLDER] ?? []).filter(document => !shown.has(document.id)) }
}

/**
 * „Einem Pflichtdokument zuordnen“ for a file of „Weitere Dateien im Fach“: the rows it can be linked to – a type with a
 * file (never „nur Einsicht vermerken“), asked for (not retired), in the file's folder (the server checks it all again).
 */
/** What the „⋯“ menu of a file in the box offers – every action the folder list offers besides „Öffnen“. */
export type FileMenuAction = 'download' | 'refill' | 'send' | 'edit' | 'remove' | 'link'

/**
 * The „⋯“ menu of a file line in the box, as in the folder list of the section „Personalakte“: Herunterladen, „Bearbeiten“
 * (a PDF filled further) and „Zum Unterschreiben senden“ (with signRequests.manage) – neither for a file marked „nicht
 * aufbewahren“ (the server refuses both) –, Ändern, Löschen, and „Einem Pflichtdokument zuordnen“ where it is offered
 * (never for a file „nicht aufbewahren“ either).
 */
export function fileMenuActions(document: EmployeeDocumentDto, options: { canSend: boolean; linkable: boolean }): FileMenuAction[] {
  const pdf = document.mimeType === 'application/pdf' && !document.inspectionFile
  return [
    'download', ...(pdf ? ['refill' as const] : []), ...(pdf && options.canSend ? ['send' as const] : []), 'edit', 'remove',
    ...(options.linkable && !document.inspectionFile ? ['link' as const] : []),
  ]
}

export const linkableTypes = (rows: readonly EmployeeRequiredDocumentDto[], folder: EmployeeDocumentFolder): EmployeeRequiredDocumentDto[] =>
  rows.filter(row => row.mode === 'file' && !row.retired && row.folder === folder)

/**
 * „Einsicht vermerken“ as typed: the certificate's date, the optional day of inspection ('' = none) and the result –
 * „keine einschlägige Eintragung“ ('none') or „einschlägige Eintragung vorhanden“ ('entry'), null until one is chosen.
 * Nothing is preset, also not on „Neu vermerken“: the result is confirmed actively every time.
 */
export interface InspectionForm {
  certificateDate: string
  inspectedOn: string
  choice: 'none' | 'entry' | null
}

/** A fresh form: the certificate's date and day of inspection as given (a record's, or empty / today), no result. */
export const inspectionForm = (certificateDate: string, inspectedOn: string): InspectionForm => ({ certificateDate, inspectedOn, choice: null })

/**
 * What is sent once the form is complete – a certificate's date not after today, a day of inspection (if any) not after
 * today and not before it, and a result chosen – else null (saving stays disabled).
 */
export function inspectionInput(form: InspectionForm, today: IsoDate): RequiredInspectionInput | null {
  if (form.choice === null || form.certificateDate === '' || form.certificateDate > today) return null
  if (form.inspectedOn !== '' && (form.inspectedOn > today || form.inspectedOn < form.certificateDate)) return null
  return { certificateDate: form.certificateDate, inspectedOn: form.inspectedOn || null, noRelevantEntry: form.choice === 'none' }
}

/**
 * Whether a signed copy can be filed as the type: an active type of the folder that keeps a file – never one „nur
 * Einsicht vermerken“ (the Führungszeugnis, § 72a Abs. 5 SGB VIII; the server refuses it too).
 */
export const filesSignedCopy = (type: RequiredDocumentTypeDto, folder: EmployeeDocumentFolder): boolean =>
  type.active && type.folder === folder && type.mode === 'file'

/**
 * „Als Pflichtdokument ablegen“ in „Zum Unterschreiben senden“: the chosen type stays while it can take the signed copy
 * in the chosen folder (filesSignedCopy), else none (0). Only once the types are loaded – before that the preset from the
 * box is kept.
 */
export function keptRequiredType(
  types: readonly RequiredDocumentTypeDto[] | null, folder: EmployeeDocumentFolder, typeId: number,
): number {
  if (types === null) return typeId
  return types.some(type => type.id === typeId && filesSignedCopy(type, folder)) ? typeId : 0
}
