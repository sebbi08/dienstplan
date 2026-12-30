import type { MeetingKind } from '../types/api'
import type { IsoDate } from './types'

/**
 * „Kind in andere Einrichtung verschieben“ (docs/BETRIEB.md, Kinder): the old record stays in the old facility with all
 * its data (left the day before the move), the new facility gets a new record with the master data, every contact ban
 * and copies of what the Träger ticked. These are the parts that are ticked as a whole („Blöcke“); documents, forms
 * and parent meetings are ticked one by one.
 */
export const CHILD_MOVE_BLOCKS = ['consents', 'notes', 'accidents', 'health', 'contacts', 'bank'] as const
export type ChildMoveBlock = typeof CHILD_MOVE_BLOCKS[number]

/** What the Träger ticked; left out of the request = everything (the dialog ticks everything by default). */
export interface ChildMoveSelection {
  documentIds: number[]
  formIds: number[]
  meetingIds: number[]
  /** The PDF observations (filled PDF templates of „Beobachtungen“); left out = none. */
  pdfIds?: number[]
  blocks: ChildMoveBlock[]
}

/**
 * The stored choice of a planned move (child_planned_moves.choice): a category ticked as a whole (a document type, the
 * category of the Bögen's templates, the PDF observations, the parent meetings) as that category, so what is added to it
 * until the move day goes along; of a partly ticked one the single ids. A category that was not ticked, or had no entry
 * when planning, is never taken (Art. 25 DSGVO).
 */
export interface PlannedMoveChoice {
  documentTypeIds: number[]
  documentIds: number[]
  /** null = the Bögen whose template has no category (or is gone). */
  formCategoryIds: (number | null)[]
  formIds: number[]
  allPdfs: boolean
  pdfIds: number[]
  allMeetings: boolean
  meetingIds: number[]
  blocks: ChildMoveBlock[]
}

/** What of a record can be ticked, with the category of each document and Bogen. */
export interface MovableItems {
  documents: { id: number; typeId: number }[]
  forms: { id: number; categoryId: number | null }[]
  pdfIds: number[]
  meetingIds: number[]
}

/** The categories whose items are all ticked, and the ticked items of the others (ids that are not the record's are dropped). */
function wholeAndSingle<C>(items: readonly { id: number; category: C }[], ticked: readonly number[]): { whole: C[]; single: number[] } {
  const chosen = new Set(ticked)
  const missing = new Set(items.filter(item => !chosen.has(item.id)).map(item => item.category))
  return {
    whole: [...new Set(items.map(item => item.category))].filter(category => !missing.has(category)),
    single: items.filter(item => chosen.has(item.id) && missing.has(item.category)).map(item => item.id),
  }
}

/** The choice a planned move stores for what was ticked, judged on what the record holds now. */
export function plannedMoveChoice(items: MovableItems, selection: ChildMoveSelection): PlannedMoveChoice {
  const documents = wholeAndSingle(items.documents.map(doc => ({ id: doc.id, category: doc.typeId })), selection.documentIds)
  const forms = wholeAndSingle(items.forms.map(form => ({ id: form.id, category: form.categoryId })), selection.formIds)
  const pdfs = wholeAndSingle(items.pdfIds.map(id => ({ id, category: 'pdfs' })), selection.pdfIds ?? [])
  const meetings = wholeAndSingle(items.meetingIds.map(id => ({ id, category: 'meetings' })), selection.meetingIds)
  return {
    documentTypeIds: documents.whole, documentIds: documents.single,
    formCategoryIds: forms.whole, formIds: forms.single,
    allPdfs: pdfs.whole.length > 0, pdfIds: pdfs.single,
    allMeetings: meetings.whole.length > 0, meetingIds: meetings.single,
    blocks: CHILD_MOVE_BLOCKS.filter(block => selection.blocks.includes(block)),
  }
}

/** What the stored choice means for the record as it is now: everything of its categories and the single items still there. */
export function selectionOfChoice(items: MovableItems, choice: PlannedMoveChoice): ChildMoveSelection {
  return {
    documentIds: items.documents.filter(doc => choice.documentTypeIds.includes(doc.typeId) || choice.documentIds.includes(doc.id)).map(doc => doc.id),
    formIds: items.forms.filter(form => choice.formCategoryIds.includes(form.categoryId) || choice.formIds.includes(form.id)).map(form => form.id),
    pdfIds: items.pdfIds.filter(id => choice.allPdfs || choice.pdfIds.includes(id)),
    meetingIds: items.meetingIds.filter(id => choice.allMeetings || choice.meetingIds.includes(id)),
    blocks: [...choice.blocks],
  }
}

/** A planned move can lie at most this many years ahead. */
export const PLANNED_MOVE_MAX_YEARS = 2

/**
 * The planned move as the old record shows it („wechselt am … in …“, Leitung and Träger in the office); `failure` is
 * the error code of the last refused try and `failedOn` its day (null = not tried yet).
 */
export interface PlannedMoveDto {
  date: IsoDate
  facilityName: string
  groupName: string | null
  plannedByName: string
  failure: string | null
  failedOn: IsoDate | null
}

/** The planned move for the dialog (Träger): what it starts with when changing it. */
export interface PlannedMoveEditDto {
  facilityId: number
  date: IsoDate
  groupId: number | null
  /** What the stored choice takes of the record now. */
  selection: ChildMoveSelection
}

/** What the dialog saves; `groupId` null = no group chosen. */
export interface PlannedMoveInput {
  facilityId: number
  date: IsoDate
  groupId: number | null
  /** Left out = everything there is now. */
  selection?: ChildMoveSelection
}

/**
 * A child that is planned to move into the viewer's facility (Leitung and Träger in the office): these fields and
 * nothing else, and no link – the record belongs to the other facility until the day.
 */
export interface IncomingChildDto {
  name: string
  birthDate: IsoDate
  date: IsoDate
  groupName: string | null
  fromFacility: string
}

/**
 * One line of the protocol. `kind` names the part (the page words it), `label` the item where there is one (a
 * document's title, a form's title, a group's name, a contact's name), `date` its day, `count` the size of a block.
 */
export type ChildMoveItemKind =
  // taken / not taken
  | 'master' | 'contactBan' | 'ifsgOpen' | 'document' | 'form' | 'formPdf' | 'meeting' | ChildMoveBlock
  // stays with the old record in any case (listed under „Nicht übernommen“)
  | 'attendance' | 'groupHistory' | 'developmentDocs' | 'ifsg' | 'infoVisit'
  // cleared
  | 'group' | 'careType' | 'keyEducator' | 'plannedGroupChange' | 'futureSchool'
  // to do in the new facility
  | 'chooseGroup' | 'chooseCareType' | 'chooseKeyEducator' | 'checkDocumentType' | 'checkConsents' | 'chooseFutureSchool'
  | 'checkIfsg'

/**
 * `otherType`: filed under „Sonstiges“ (no like-named document type there); `noTemplate`: the new facility has no
 * template of that name; `hiddenQuestions`: some answers are kept under questions the new facility does not ask;
 * `staysOld`: never taken, it stays with the old record; `deselected`: not ticked.
 */
export type ChildMoveHint = 'otherType' | 'noTemplate' | 'hiddenQuestions' | 'staysOld' | 'deselected'

/**
 * `restricted`: the label is only for readers who may see the item in the record – a confidential document's title
 * (children.confidential, „Vertrauliches öffnen“) or a Bogen of an info visit (childForms.manage); everyone else gets the
 * line without the label. `confidentialNotes` (the block „Notizen“, its confidential part): the whole line, count
 * included, only for readers with children.confidential – for everyone else the confidential notes do not exist.
 * `bank` (the block „Bankdaten“): likewise only for readers with children.bank.
 * An open § 34 IfSG case (`ifsgOpen`) is stored with its count only, never with the disease.
 */
export interface ChildMoveItem {
  kind: ChildMoveItemKind
  label?: string
  date?: IsoDate | null
  count?: number
  hint?: ChildMoveHint
  restricted?: 'confidential' | 'infoForm' | 'confidentialNotes' | 'bank'
}

/** The stored protocol of a move (child_moves.protocol), the same for both records. */
export interface ChildMoveProtocol {
  taken: ChildMoveItem[]
  notTaken: ChildMoveItem[]
  cleared: ChildMoveItem[]
  todo: ChildMoveItem[]
}

/** The move as a record shows it: `out` in the old record („gewechselt nach …“), `in` in the new one („gekommen aus …“). */
export interface ChildMoveDto {
  id: number
  direction: 'out' | 'in'
  date: IsoDate
  fromFacilityName: string
  toFacilityName: string
  movedByName: string
  childName: string
  birthDate: IsoDate
  protocol: ChildMoveProtocol
}

/** GET /api/children/:id/moves: the record's moves and the reader's name (for the printout's footer). */
export interface ChildMovesResponse { moves: ChildMoveDto[]; viewerName: string }

/** The preview of the dialog after choosing the target facility: what can be ticked and what happens anyway. */
export interface ChildMovePreviewDto {
  targetName: string
  /** The groups of the new facility to choose from (none for school children: that needs a further care contract). */
  groups: { id: number; name: string }[]
  documents: { id: number; title: string; typeName: string; date: IsoDate | null; otherType: boolean; confidential: boolean }[]
  /**
   * `category`: „Kategorie › Unterkategorie“ of the Bogen's template in the old facility (null without template or
   * category), `categoryRank` its place in the tree order (those without one last); the dialog groups by it.
   */
  forms: { id: number; title: string; date: IsoDate | null; noTemplate: boolean; info: boolean; category: string | null; categoryRank: number }[]
  /** The PDF observations (filled PDF templates of „Beobachtungen“), ticked one by one like the Bögen. */
  pdfs: { id: number; title: string; date: IsoDate }[]
  meetings: { id: number; date: IsoDate; kind: MeetingKind }[]
  blocks: { key: ChildMoveBlock; count: number; hint: ChildMoveHint | null }[]
  contactBans: { name: string }[]
  /** Open § 34 IfSG cases (readmission pending): always copied, so the new facility blocks „Kommt“ too. */
  ifsgOpen: number
  /** Stamped „Kommt“ today without „Geht“: the move is refused (409 child_present_today) until „Geht“ is stamped. */
  presentToday: boolean
  cleared: ChildMoveItem[]
  stays: ChildMoveItemKind[]
}

/** The parts that always stay with the old record, in the order of the protocol. */
export const CHILD_MOVE_STAYS: ChildMoveItemKind[] = ['attendance', 'groupHistory', 'developmentDocs', 'ifsg', 'infoVisit']

/** Everything of the preview ticked: what the dialog starts with, and what a request without a selection means. */
export function fullSelection(preview: Record<'documents' | 'forms' | 'meetings' | 'pdfs', readonly { id: number }[]>): ChildMoveSelection {
  return {
    documentIds: preview.documents.map(item => item.id),
    formIds: preview.forms.map(item => item.id),
    meetingIds: preview.meetings.map(item => item.id),
    pdfIds: preview.pdfs.map(item => item.id),
    blocks: [...CHILD_MOVE_BLOCKS],
  }
}
