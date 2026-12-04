import type { MeetingKind } from '../types/api'
import type { IsoDate } from './types'

/**
 * „Kind in andere Einrichtung verschieben“ (docs/BETRIEB.md, Kinder): the old record stays in the old facility with all
 * its data (left the day before the move), the new facility gets a new record with the master data, every contact ban
 * and copies of what the Träger ticked. These are the parts that are ticked as a whole („Blöcke“); documents, forms
 * and parent meetings are ticked one by one.
 */
export const CHILD_MOVE_BLOCKS = ['consents', 'notes', 'accidents', 'health', 'contacts'] as const
export type ChildMoveBlock = typeof CHILD_MOVE_BLOCKS[number]

/** What the Träger ticked; left out of the request = everything (the dialog ticks everything by default). */
export interface ChildMoveSelection {
  documentIds: number[]
  formIds: number[]
  meetingIds: number[]
  blocks: ChildMoveBlock[]
}

/**
 * One line of the protocol. `kind` names the part (the page words it), `label` the item where there is one (a
 * document's title, a form's title, a group's name, a contact's name), `date` its day, `count` the size of a block.
 */
export type ChildMoveItemKind =
  // taken / not taken
  | 'master' | 'contactBan' | 'document' | 'form' | 'meeting' | ChildMoveBlock
  // stays with the old record in any case (listed under „Nicht übernommen“)
  | 'attendance' | 'groupHistory' | 'developmentDocs' | 'ifsg' | 'infoVisit'
  // cleared
  | 'group' | 'careType' | 'keyEducator' | 'plannedGroupChange' | 'futureSchool'
  // to do in the new facility
  | 'chooseGroup' | 'chooseCareType' | 'chooseKeyEducator' | 'checkDocumentType' | 'checkConsents' | 'chooseFutureSchool'

/**
 * `otherType`: filed under „Sonstiges“ (no like-named document type there); `noTemplate`: the new facility has no
 * template of that name; `hiddenQuestions`: some answers are kept under questions the new facility does not ask;
 * `staysOld`: never taken, it stays with the old record; `deselected`: not ticked.
 */
export type ChildMoveHint = 'otherType' | 'noTemplate' | 'hiddenQuestions' | 'staysOld' | 'deselected'

export interface ChildMoveItem {
  kind: ChildMoveItemKind
  label?: string
  date?: IsoDate | null
  count?: number
  hint?: ChildMoveHint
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
  documents: { id: number; title: string; typeName: string; date: IsoDate | null; otherType: boolean }[]
  forms: { id: number; title: string; date: IsoDate | null; noTemplate: boolean }[]
  meetings: { id: number; date: IsoDate; kind: MeetingKind }[]
  blocks: { key: ChildMoveBlock; count: number; hint: ChildMoveHint | null }[]
  contactBans: { name: string }[]
  cleared: ChildMoveItem[]
  stays: ChildMoveItemKind[]
}

/** The parts that always stay with the old record, in the order of the protocol. */
export const CHILD_MOVE_STAYS: ChildMoveItemKind[] = ['attendance', 'groupHistory', 'developmentDocs', 'ifsg', 'infoVisit']

/** Everything of the preview ticked: what the dialog starts with, and what a request without a selection means. */
export function fullSelection(preview: Pick<ChildMovePreviewDto, 'documents' | 'forms' | 'meetings'>): ChildMoveSelection {
  return {
    documentIds: preview.documents.map(item => item.id),
    formIds: preview.forms.map(item => item.id),
    meetingIds: preview.meetings.map(item => item.id),
    blocks: [...CHILD_MOVE_BLOCKS],
  }
}
