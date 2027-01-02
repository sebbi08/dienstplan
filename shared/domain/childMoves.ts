import type { MeetingKind } from '../types/api'
import { addDays, isWeekend } from './dates'
import { addMonths } from './requirements'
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
 * when planning, is never taken (Art. 25 DSGVO). Documents and Bögen can be filed under another category until the day, so
 * those that were there and not ticked are kept too (`left…`) and never taken, wherever they are then; PDF observations
 * and parent meetings are one category each, whose items cannot change it.
 */
export interface PlannedMoveChoice {
  documentTypeIds: number[]
  documentIds: number[]
  leftDocumentIds: number[]
  /** null = the Bögen whose template has no category (or is gone). */
  formCategoryIds: (number | null)[]
  formIds: number[]
  leftFormIds: number[]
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

/** The categories whose items are all ticked, the ticked items of the others (ids that are not the record's are dropped), the unticked ones. */
function wholeAndSingle<C>(items: readonly { id: number; category: C }[], ticked: readonly number[]): { whole: C[]; single: number[]; left: number[] } {
  const chosen = new Set(ticked)
  const missing = new Set(items.filter(item => !chosen.has(item.id)).map(item => item.category))
  return {
    whole: [...new Set(items.map(item => item.category))].filter(category => !missing.has(category)),
    single: items.filter(item => chosen.has(item.id) && missing.has(item.category)).map(item => item.id),
    left: items.filter(item => !chosen.has(item.id)).map(item => item.id),
  }
}

/** The choice a planned move stores for what was ticked, judged on what the record holds now. */
export function plannedMoveChoice(items: MovableItems, selection: ChildMoveSelection): PlannedMoveChoice {
  const documents = wholeAndSingle(items.documents.map(doc => ({ id: doc.id, category: doc.typeId })), selection.documentIds)
  const forms = wholeAndSingle(items.forms.map(form => ({ id: form.id, category: form.categoryId })), selection.formIds)
  const pdfs = wholeAndSingle(items.pdfIds.map(id => ({ id, category: 'pdfs' })), selection.pdfIds ?? [])
  const meetings = wholeAndSingle(items.meetingIds.map(id => ({ id, category: 'meetings' })), selection.meetingIds)
  return {
    documentTypeIds: documents.whole, documentIds: documents.single, leftDocumentIds: documents.left,
    formCategoryIds: forms.whole, formIds: forms.single, leftFormIds: forms.left,
    allPdfs: pdfs.whole.length > 0, pdfIds: pdfs.single,
    allMeetings: meetings.whole.length > 0, meetingIds: meetings.single,
    blocks: CHILD_MOVE_BLOCKS.filter(block => selection.blocks.includes(block)),
  }
}

/**
 * What the stored choice means for the record as it is now: everything of its categories but what was there and not
 * ticked when planning, and the single items still there.
 */
export function selectionOfChoice(items: MovableItems, choice: PlannedMoveChoice): ChildMoveSelection {
  return {
    documentIds: items.documents.filter(doc => choice.documentIds.includes(doc.id)
      || (choice.documentTypeIds.includes(doc.typeId) && !choice.leftDocumentIds.includes(doc.id))).map(doc => doc.id),
    formIds: items.forms.filter(form => choice.formIds.includes(form.id)
      || (choice.formCategoryIds.includes(form.categoryId) && !choice.leftFormIds.includes(form.id))).map(form => form.id),
    pdfIds: items.pdfIds.filter(id => choice.allPdfs || choice.pdfIds.includes(id)),
    meetingIds: items.meetingIds.filter(id => choice.allMeetings || choice.meetingIds.includes(id)),
    blocks: [...choice.blocks],
  }
}

/** A planned move can lie at most this many years ahead. */
export const PLANNED_MOVE_MAX_YEARS = 2

/**
 * Why a planned move ended without being done: the automatic leaving of school children took the child before it
 * (`ended_auto_leave`), or it became a Vormerkung again (`ended_waitlist`). `ended_left` is only read: until January 2027 a
 * leaving by hand ended the plan too, such rows may still wait for „Erledigt“; now the plan stays. Stored in
 * `failure`, with the leaving day or the day it became a Vormerkung in `failedOn`. Such a plan
 * counts nowhere and is never applied; the Träger reads it in „Erinnerungen“ until dismissing it or planning anew.
 */
export const PLANNED_MOVE_ENDED = ['ended_left', 'ended_auto_leave', 'ended_waitlist'] as const
export type PlannedMoveEnd = typeof PLANNED_MOVE_ENDED[number]

/** The day the move dialog starts with: the day after the registered leaving day, today when there is none or that day is past. */
export function firstMoveDay(leftOn: IsoDate | null, today: IsoDate): IsoDate {
  return leftOn !== null && leftOn >= today ? addDays(leftOn, 1) : today
}

/**
 * What a move on `day` does to the registered leaving day of the old record: on or before it, the leaving `becomes` the
 * day before the move; later it stays, and the days between the two (`gap`) count in no facility. The new record never
 * gets a leaving day.
 */
export function leavingOnMove(leftOn: IsoDate, day: IsoDate): { becomes: IsoDate | null; gap: { from: IsoDate; to: IsoDate } | null } {
  const dayBefore = addDays(day, -1)
  if (dayBefore < leftOn) return { becomes: dayBefore, gap: null }
  return { becomes: null, gap: dayBefore > leftOn ? { from: addDays(leftOn, 1), to: dayBefore } : null }
}

/** The dialog warns of a school start that ends the stay in the new facility within this many months after the move day. */
const SCHOOL_START_HINT_MONTHS = 3
export function schoolStartsSoonAfter(day: IsoDate, schoolStart: IsoDate | null): boolean {
  return schoolStart !== null && schoolStart > day && schoolStart <= addMonths(day, SCHOOL_START_HINT_MONTHS)
}

/** Days as ranges in their order; days with only a weekend between them are one range. */
export function dayRanges(days: readonly IsoDate[]): { from: IsoDate; to: IsoDate }[] {
  const ranges: { from: IsoDate; to: IsoDate }[] = []
  for (const day of [...days].sort()) {
    const last = ranges.at(-1)
    let next = last && addDays(last.to, 1)
    while (next && next < day && isWeekend(next)) next = addDays(next, 1)
    if (last && next && next >= day) last.to = day
    else ranges.push({ from: day, to: day })
  }
  return ranges
}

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
 * nothing else, and no link – the record belongs to the other facility until the day. `delayed`: the day has come and the
 * move did not work yet (without the reason). A child with a Sperrvermerk is left out.
 */
export interface IncomingChildDto {
  name: string
  birthDate: IsoDate
  date: IsoDate
  groupName: string | null
  fromFacility: string
  delayed: boolean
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
  | 'checkIfsg' | 'enterAbsences'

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
  /** The days of `enterAbsences` (without the reason). */
  ranges?: { from: IsoDate; to: IsoDate }[]
  restricted?: 'confidential' | 'infoForm' | 'confidentialNotes' | 'bank'
}

/** The stored protocol of a move (child_moves.protocol), the same for both records. */
export interface ChildMoveProtocol {
  taken: ChildMoveItem[]
  notTaken: ChildMoveItem[]
  cleared: ChildMoveItem[]
  todo: ChildMoveItem[]
  /**
   * Only stored, not shown: the child had left before the move day and the old record has just an absence on it, entered
   * before the leaving. The old facility does not list the child on that day (server/services/moveDays.ts).
   */
  ignoresAbsence?: true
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
  /** The days after today with an absence entered: they stay in the old record and are to be entered anew. */
  absences: IsoDate[]
  cleared: ChildMoveItem[]
  stays: ChildMoveItemKind[]
  /**
   * The child's school start by the new facility's cutoff (the manual date wins): moved there before it, the child counts
   * until the day before; null when it ends no stay there (a Vormerkung, a contract start on or after it).
   */
  schoolStart: IsoDate | null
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
