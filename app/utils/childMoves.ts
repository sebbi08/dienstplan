import type { ChildMoveItem } from '#shared/domain/childMoves'
import type { MeetingKind } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * One line of the „Verschiebe-Protokoll“ (record section and printout): the part, the item with its day, the size of a
 * block and the hint, e.g. „Dokument: Impfpass (01.02.2026) – wird unter ‚Sonstiges‘ einsortiert“.
 */
export function moveItemText(item: ChildMoveItem): string {
  const m = de.childMove
  const label = item.kind === 'meeting' && item.label ? de.parentMeetings.kinds[item.label as MeetingKind] ?? item.label : item.label
  let text = m.kinds[item.kind]
  if (label) text += `: ${label}`
  // A label the reader may not see is not sent (confidential document, Bogen of an info visit): only what it was.
  else if (item.restricted) text += ` (${m.restricted[item.restricted]})`
  if (item.date) text += item.kind === 'plannedGroupChange' ? ` am ${formatDate(item.date)}` : ` (${formatDate(item.date)})`
  if (item.count !== undefined) text += ` (${m.count(item.count)})`
  if (item.hint) text += ` – ${m.hints[item.hint]}`
  return text
}
