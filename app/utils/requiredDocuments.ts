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
 * The files kept for a row of a type „nur Einsicht vermerken“ (the yellow box), each with its document from the documents
 * route when it is there (it always is: both routes list only folders the viewer may use) – so the yellow box offers the
 * folder list's actions for it (Herunterladen, Ändern incl. moving it) besides „Datei jetzt löschen“. `document` null:
 * not in the documents list (not loaded, or failed) – then only „Datei ansehen“ and „Datei jetzt löschen“, as before.
 */
export function storedFileDocuments(
  row: EmployeeRequiredDocumentDto, documents: EmployeeDocumentsDto | null | undefined,
): { stored: EmployeeRequiredDocumentDto['storedFiles'][number]; document: EmployeeDocumentDto | null }[] {
  const all = documents ? Object.values(documents).flat() : []
  return row.storedFiles.map(stored => ({ stored, document: all.find(document => document.id === stored.id) ?? null }))
}

/**
 * What the box shows of the files, decided from the two requests: `source` 'rows' – the rows and the documents are
 * there (requiredBoxFiles with the rows); 'documents' – the rows request failed, so every file of the folder is listed
 * under „Weitere Dateien im Fach“ from the documents alone (none goes out of sight) and `rowsError` shows the error with
 * „Erneut versuchen“; 'wait' – the documents (or the first rows) are not there yet. `showOthers`: „Weitere Dateien im
 * Fach“ with „Datei hochladen“, whenever files are shown and the viewer may use the folder.
 */
export function boxView(input: {
  rowsStatus: 'idle' | 'pending' | 'success' | 'error'; rowsLoaded: boolean; documentsLoaded: boolean; mayUseFolder: boolean
}): { source: 'wait' | 'rows' | 'documents'; rowsError: boolean; showOthers: boolean } {
  const rowsError = input.rowsStatus === 'error'
  const source = !input.documentsLoaded ? 'wait' : rowsError ? 'documents' : input.rowsLoaded ? 'rows' : 'wait'
  return { source, rowsError, showOthers: source !== 'wait' && input.mayUseFolder }
}

/** What the „⋯“ menu of a file in the box offers – every action the folder list offers besides „Öffnen“. */
export type FileMenuAction = 'download' | 'refill' | 'send' | 'edit' | 'remove' | 'link'

/**
 * The „⋯“ menu of a file line in the box, as in the folder list of the section „Personalakte“: Herunterladen, „Bearbeiten“
 * (a PDF filled further) and „Zum Unterschreiben senden“ (with signRequests.manage) – neither for a file marked „nicht
 * aufbewahren“ (the server refuses both) –, Ändern, Löschen (left out where the line has its own delete button: the yellow
 * box's „Datei jetzt löschen“), and „Einem Pflichtdokument zuordnen“ where it is offered (never for a file „nicht
 * aufbewahren“ either).
 */
export function fileMenuActions(
  document: EmployeeDocumentDto, options: { canSend: boolean; linkable: boolean; removable?: boolean },
): FileMenuAction[] {
  const pdf = document.mimeType === 'application/pdf' && !document.inspectionFile
  return [
    'download', ...(pdf ? ['refill' as const] : []), ...(pdf && options.canSend ? ['send' as const] : []), 'edit',
    ...(options.removable === false ? [] : ['remove' as const]),
    ...(options.linkable && !document.inspectionFile ? ['link' as const] : []),
  ]
}

/**
 * „Einem Pflichtdokument zuordnen“ for a file of „Weitere Dateien im Fach“: the rows it can be linked to – a type with a
 * file (never „nur Einsicht vermerken“), asked for (not retired), in the file's folder (the server checks it all again).
 */
export const linkableTypes =(rows: readonly EmployeeRequiredDocumentDto[], folder: EmployeeDocumentFolder): EmployeeRequiredDocumentDto[] =>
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
 * in the chosen folder (filesSignedCopy), else none (0) – so a folder changed by hand to another one drops the type. Only
 * once the types are loaded – before that the preset from the box is kept.
 */
export function keptRequiredType(
  types: readonly RequiredDocumentTypeDto[] | null, folder: EmployeeDocumentFolder, typeId: number,
): number {
  if (types === null) return typeId
  return types.some(type => type.id === typeId && filesSignedCopy(type, folder)) ? typeId : 0
}

/**
 * The choice „Als Pflichtdokument ablegen“ offers, whatever folder is chosen at the moment: every type that can take a
 * signed copy in its own folder (filesSignedCopy there – active, keeps a file, never „nur Einsicht vermerken“) whose folder
 * the sender may use (`folders`, usableFolders); choosing one moves the copy into that folder (folderOfType).
 */
export const signedCopyTypes = (
  types: readonly RequiredDocumentTypeDto[] | null, folders: readonly EmployeeDocumentFolder[],
): RequiredDocumentTypeDto[] => (types ?? []).filter(type => folders.includes(type.folder) && filesSignedCopy(type, type.folder))

/** The folder for the signed copies once a type is chosen: the type's own; without one (0, or not offered) unchanged. */
export const folderOfType = (
  types: readonly RequiredDocumentTypeDto[], typeId: number, folder: EmployeeDocumentFolder,
): EmployeeDocumentFolder => types.find(type => type.id === typeId)?.folder ?? folder

const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de')

/**
 * The type the title names: the title (trimmed, case ignored) is the type's name or starts with it followed by
 * something that is not a letter or digit (e.g. „Belehrung Datenschutz 2026“ for „Belehrung Datenschutz“). Only when
 * exactly one of the offered types fits, else 0 – then nothing is preselected.
 */
export function titleRequiredType(title: string, types: readonly RequiredDocumentTypeDto[]): number {
  const text = normalized(title)
  const fits = types.filter((type) => {
    const name = normalized(type.name)
    if (name === '' || !text.startsWith(name)) return false
    const next = text.charAt(name.length)
    return next === '' || !/[\p{L}\p{N}]/u.test(next)
  })
  return fits.length === 1 ? fits[0]!.id : 0
}

/**
 * „Als Pflichtdokument ablegen“ preselected from the title while the sender has chosen neither a type nor a folder by
 * hand (and no type came preset from the box): the type the title names with its folder, else none in the folder the
 * dialog opened with.
 */
export function titleChoice(
  title: string, types: readonly RequiredDocumentTypeDto[], openedFolder: EmployeeDocumentFolder,
): { requiredTypeId: number; folder: EmployeeDocumentFolder } {
  const requiredTypeId = titleRequiredType(title, types)
  return { requiredTypeId, folder: requiredTypeId ? folderOfType(types, requiredTypeId, openedFolder) : openedFolder }
}

/**
 * The folder and „Als Pflichtdokument ablegen“ of „Zum Unterschreiben senden“ during one opening of the dialog (changed
 * only through requiredChoice). `openedFolder`: the folder it opened with. `chosenByHand`: the sender chose a type or a
 * folder by hand – the title no longer preselects. `folderFromType`: the folder was moved by a type (preselected or chosen),
 * not chosen by hand – „keins“ then puts the copy back into `openedFolder`. `preset`: the type came from the box
 * Pflichtdokumente and always wins over the title.
 */
export interface RequiredChoice {
  requiredTypeId: number
  folder: EmployeeDocumentFolder
  openedFolder: EmployeeDocumentFolder
  chosenByHand: boolean
  folderFromType: boolean
  preset: boolean
}

/**
 * The dialog opens: the box's type with its folder when the sender may use that folder, else „Schriftverkehr“ (or the
 * first folder the sender may use) and the box's type, if any, until the types are loaded (keptRequiredType drops it then).
 */
export function openedChoice(
  folders: readonly EmployeeDocumentFolder[], preset: { id: number; folder: EmployeeDocumentFolder } | undefined,
): RequiredChoice {
  const folder = preset && folders.includes(preset.folder)
    ? preset.folder
    : folders.includes('correspondence') ? 'correspondence' : folders[0] ?? 'correspondence'
  return { requiredTypeId: preset?.id ?? 0, folder, openedFolder: folder, chosenByHand: false, folderFromType: false, preset: preset !== undefined }
}

/**
 * What happens in the dialog. `types`: the types offered (signedCopyTypes), null while they are still loading.
 * - 'typesLoaded': a preset type the folder cannot take is dropped, then the title may preselect.
 * - 'title': the title names exactly one type (titleChoice) – only while nothing was chosen by hand, no type came from the
 *   box and the types are loaded.
 * - 'typeByHand': a type moves the copy into its folder; „keins“ (0) puts it back into the folder the dialog opened with
 *   when a type had moved it there, and leaves a folder chosen by hand.
 * - 'folderByHand': the type stays only when it can take the copy in that folder, else „keins“.
 */
export type RequiredChoiceEvent =
  | { kind: 'typesLoaded'; types: readonly RequiredDocumentTypeDto[]; title: string }
  | { kind: 'title'; types: readonly RequiredDocumentTypeDto[] | null; title: string }
  | { kind: 'typeByHand'; types: readonly RequiredDocumentTypeDto[] | null; typeId: number }
  | { kind: 'folderByHand'; types: readonly RequiredDocumentTypeDto[] | null; folder: EmployeeDocumentFolder }

export function requiredChoice(state: RequiredChoice, event: RequiredChoiceEvent): RequiredChoice {
  switch (event.kind) {
    case 'typesLoaded': {
      const kept = { ...state, requiredTypeId: keptRequiredType(event.types, state.folder, state.requiredTypeId) }
      return requiredChoice(kept, { kind: 'title', types: event.types, title: event.title })
    }
    case 'title': {
      if (state.chosenByHand || state.preset || event.types === null) return state
      const choice = titleChoice(event.title, event.types, state.openedFolder)
      return { ...state, ...choice, folderFromType: choice.requiredTypeId !== 0 && choice.folder !== state.openedFolder }
    }
    case 'typeByHand': {
      if (event.typeId === 0) {
        return { ...state, requiredTypeId: 0, chosenByHand: true, folder: state.folderFromType ? state.openedFolder : state.folder, folderFromType: false }
      }
      const folder = folderOfType(event.types ?? [], event.typeId, state.folder)
      return { ...state, requiredTypeId: event.typeId, chosenByHand: true, folder, folderFromType: state.folderFromType || folder !== state.folder }
    }
    case 'folderByHand':
      return {
        ...state, folder: event.folder, chosenByHand: true, folderFromType: false,
        requiredTypeId: keptRequiredType(event.types, event.folder, state.requiredTypeId),
      }
  }
}
