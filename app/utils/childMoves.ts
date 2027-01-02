import { CHILD_MOVE_BLOCKS, type ChildMoveBlock, type ChildMoveHint, type ChildMoveItem, type ChildMovePreviewDto, type ChildMoveSelection } from '#shared/domain/childMoves'
import type { IsoDate } from '#shared/domain/types'
import type { ArchivedChildDto, MeetingKind, PlannedMoveTargetDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * The line of a record moved away (archive row and „Abmeldung“ of the record): „verschoben in: ‹Einrichtung› am ‹Datum›“,
 * for a record moved away before it started (no leaving day shown) „vor Beginn verschoben in: …“ or, moved on the day
 * it was moved in, „am ‹Datum› hierher verschoben und am selben Tag weiter verschoben in: …“; with an entry of the move
 * day (the child was there or absent that day) neutrally „am ‹Datum› verschoben in: …“.
 */
export function movedAwayText(movedTo: NonNullable<ArchivedChildDto['movedTo']>, before: ArchivedChildDto['movedBeforeStart']): string {
  const l = de.childLifecycle
  const texts = { moveDay: l.movedOnMoveDay, sameDay: l.movedOnSameDay, beforeStart: l.movedBeforeStart }
  return (before === null ? de.childLifecycle.movedTo : texts[before])(movedTo.facilityName, formatDate(movedTo.date))
}

/** A move still planned, in the archive and the Löschfristen: „wechselt am …“, or that it has not worked yet. */
export function plannedMoveText(move: PlannedMoveTargetDto): string {
  return (move.failed ? de.childLifecycle.movesOnDelayed : de.childLifecycle.movesOn)(formatDate(move.date), move.facilityName)
}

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
  if (item.ranges) text += `: ${rangesText(item.ranges)}`
  if (item.count !== undefined) text += ` (${m.count(item.count)})`
  if (item.hint) text += ` – ${m.hints[item.hint]}`
  return text
}

/** „02.03.2027 bis 05.03.2027, 09.03.2027“. */
export function rangesText(ranges: NonNullable<ChildMoveItem['ranges']>): string {
  return ranges.map(({ from, to }) => (from === to ? formatDate(from) : de.childMove.range(formatDate(from), formatDate(to)))).join(', ')
}

// The move dialog ticks per category: the documents by their document type, the Bögen by the category of their
// template, the parent meetings as one group. A group's box ticks all its items („–“ when only some are ticked); the
// chevron opens it to tick single items. The ticked items are kept as keys, „document:12“, „form:3“, „meeting:5“.

/** A ticked item of the dialog: the part and its id. */
export type MoveEntryKey = `${'document' | 'form' | 'pdf' | 'meeting'}:${number}`

export interface MoveEntry { key: MoveEntryKey; label: string; hint: ChildMoveHint | null }

/** A category of the dialog; `hint` is set when every item has it (then the items do not repeat it). */
export interface MoveGroup { key: string; label: string; hint: ChildMoveHint | null; entries: MoveEntry[] }

const withDate = (label: string, date: string | null) => (date ? `${label} (${formatDate(date)})` : label)

/** Groups items in the order of their rank (then name), keeping their order within a group; a common hint moves up. */
function grouped<T>(items: readonly T[], of: (item: T) => { key: string; label: string; rank: number; entry: MoveEntry }): MoveGroup[] {
  const groups = new Map<string, MoveGroup & { rank: number }>()
  for (const item of items) {
    const { key, label, rank, entry } = of(item)
    let group = groups.get(key)
    if (!group) groups.set(key, group = { key, label, rank, hint: null, entries: [] })
    group.entries.push(entry)
  }
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, 'de'))
    .map(({ rank: _, ...group }) => {
      const hint = group.entries[0]!.hint
      if (hint === null || group.entries.some(entry => entry.hint !== hint)) return group
      return { ...group, hint, entries: group.entries.map(entry => ({ ...entry, hint: null })) }
    })
}

/**
 * The documents by their document type, alphabetically as the facility lists its types; „wird unter ‚Sonstiges‘
 * einsortiert“ depends on the type only, so it shows at the group.
 */
export function documentGroups(documents: ChildMovePreviewDto['documents']): MoveGroup[] {
  return grouped(documents, doc => ({
    key: `type:${doc.typeName}`, label: doc.typeName || de.childMove.noType, rank: 0,
    entry: { key: `document:${doc.id}`, label: withDate(doc.title || doc.typeName, doc.date), hint: doc.otherType ? 'otherType' : null },
  }))
}

const sameHeading = (a: string, b: string) => a.localeCompare(b, 'de', { sensitivity: 'accent' }) === 0

/**
 * The parent meetings first (one group), then the Bögen by the category of their template, those without one last, then
 * the PDF observations (one group). A real category named like one of the fixed headings („Elterngespräche“, „Ohne
 * Kategorie“, „PDF-Vorlagen“) keeps its name; the fixed group then gets a heading of its own, so no two boxes read alike
 * (as `groupTemplateChoices` does for the pickers).
 */
export function formGroups(preview: Pick<ChildMovePreviewDto, 'forms' | 'meetings' | 'pdfs'>): MoveGroup[] {
  const m = de.childMove
  const categories = preview.forms.flatMap(form => (form.category === null ? [] : [form.category]))
  const clashes = (heading: string) => categories.some(category => sameHeading(category, heading))
  const meetings: MoveGroup[] = preview.meetings.length === 0 ? [] : [{
    key: 'meetings', label: clashes(m.meetingsGroup) ? m.meetingsGroupClash : m.meetingsGroup, hint: null,
    entries: preview.meetings.map(meeting => ({
      key: `meeting:${meeting.id}` as const, label: withDate(de.parentMeetings.kinds[meeting.kind] ?? meeting.kind, meeting.date), hint: null,
    })),
  }]
  const none = clashes(de.forms.categories.none) ? de.forms.categories.noneClash : de.forms.categories.none
  const pdfs: MoveGroup[] = preview.pdfs.length === 0 ? [] : [{
    key: 'pdfs', label: clashes(m.pdfsGroup) ? m.pdfsGroupClash : m.pdfsGroup, hint: null,
    entries: preview.pdfs.map(pdf => ({ key: `pdf:${pdf.id}` as const, label: withDate(pdf.title, pdf.date), hint: null })),
  }]
  return [...meetings, ...grouped(preview.forms, form => ({
    key: `category:${form.category ?? ''}`, label: form.category ?? none, rank: form.categoryRank,
    entry: { key: `form:${form.id}`, label: withDate(form.title, form.date), hint: form.noTemplate ? 'noTemplate' : null },
  })), ...pdfs]
}

/**
 * The hints only some items of a group have (a hint of all of them is the group's own): named under the closed group
 * as „teils: …“, so opening it is never needed to see one.
 */
export function partlyHints(group: MoveGroup): ChildMoveHint[] {
  return [...new Set(group.entries.flatMap(entry => (entry.hint ? [entry.hint] : [])))]
}

/** The box of a group: ticked, partly ticked („–“) or not ticked. */
export function groupState(group: MoveGroup, selected: ReadonlySet<string>): boolean | 'indeterminate' {
  const ticked = group.entries.filter(entry => selected.has(entry.key)).length
  return ticked === 0 ? false : ticked === group.entries.length ? true : 'indeterminate'
}

/** The count next to a group: „3“, or „1 von 3“ while only some are ticked. */
export function groupCount(group: MoveGroup, selected: ReadonlySet<string>): string {
  const ticked = group.entries.filter(entry => selected.has(entry.key)).length
  return ticked === 0 || ticked === group.entries.length ? String(group.entries.length) : de.childMove.someOf(ticked, group.entries.length)
}

/**
 * A copy of the ticked keys with a whole group (or a single item, as a group of one) ticked or not. `on` is what the
 * box reports: only `true` ticks (a click on a partly ticked box reports `true`, so it ticks all).
 */
export function withEntries(selected: ReadonlySet<string>, group: Pick<MoveGroup, 'entries'>, on: boolean | 'indeterminate'): Set<string> {
  const next = new Set(selected)
  for (const entry of group.entries) {
    if (on === true) next.add(entry.key)
    else next.delete(entry.key)
  }
  return next
}

/** Every item of the groups („Alle anhaken“). */
export function allEntryKeys(groups: readonly MoveGroup[]): MoveEntryKey[] {
  return groups.flatMap(group => group.entries.map(entry => entry.key))
}

/** The ticked keys of a stored choice (changing a planned move), the reverse of `selectionOf`. */
export function entryKeysOf(selection: ChildMoveSelection): Set<MoveEntryKey> {
  const keys = (part: 'document' | 'form' | 'pdf' | 'meeting', ids: readonly number[]) => ids.map(id => `${part}:${id}` as MoveEntryKey)
  return new Set([
    ...keys('document', selection.documentIds), ...keys('form', selection.formIds), ...keys('pdf', selection.pdfIds ?? []),
    ...keys('meeting', selection.meetingIds),
  ])
}

/**
 * What the dialog lists as cleared for a move on `day`: a planned group change up to that day still happens in the old
 * facility (the daily run applies it before the move), so only a later one is cleared.
 */
export function clearedOn(items: readonly ChildMoveItem[], day: IsoDate): ChildMoveItem[] {
  return items.filter(item => item.kind !== 'plannedGroupChange' || !item.date || item.date > day)
}

/** Why a planned move did not work, by the error code of its last try. */
export function plannedMoveFailureText(code: string): string {
  const texts: Record<string, string> = de.childMove.failures
  return texts[code] ?? texts.unexpected!
}

/** What the dialog sends: the ticked ids of each part and the ticked blocks (in their order). */
export function selectionOf(selected: ReadonlySet<string>, blocks: ReadonlySet<ChildMoveBlock>): ChildMoveSelection {
  const ids = (part: string) => [...selected].filter(key => key.startsWith(`${part}:`)).map(key => Number(key.slice(part.length + 1)))
  return {
    documentIds: ids('document'), formIds: ids('form'), meetingIds: ids('meeting'), pdfIds: ids('pdf'),
    blocks: CHILD_MOVE_BLOCKS.filter(block => blocks.has(block)),
  }
}
