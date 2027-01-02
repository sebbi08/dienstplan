import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  allEntryKeys, clearedOn, documentGroups, entryKeysOf, formGroups, groupCount, groupState, movedAwayText, moveItemText, partlyHints,
  plannedMoveFailureText, plannedMoveText, selectionOf, withEntries,
} from '../../app/utils/childMoves'
import {
  CHILD_MOVE_BLOCKS, dayRanges, firstMoveDay, fullSelection, leavingOnMove, plannedMoveChoice, schoolStartsSoonAfter, selectionOfChoice, type MovableItems,
} from '../../shared/domain/childMoves'

describe('the lines of the „Verschiebe-Protokoll“', () => {
  it('name the part, the item with its day, the size of a block and the hint', () => {
    expect(moveItemText({ kind: 'master' })).toBe('Stammdaten')
    expect(moveItemText({ kind: 'contactBan', label: 'Bernd Vater' })).toBe('Kontaktverbot: Bernd Vater')
    expect(moveItemText({ kind: 'document', label: 'Bericht', date: '2026-02-01', hint: 'otherType' }))
      .toBe('Dokument: Bericht (01.02.2026) – wird unter ‚Sonstiges‘ einsortiert')
    expect(moveItemText({ kind: 'meeting', label: 'development', date: '2026-03-01' })).toBe('Elterngespräch: Entwicklungsgespräch (01.03.2026)')
    expect(moveItemText({ kind: 'form', label: 'Bogen A', date: null, hint: 'noTemplate' })).toBe('Bogen: Bogen A – keine passende Vorlage')
    expect(moveItemText({ kind: 'notes', count: 3, hint: 'deselected' })).toBe('Notizen (3 Einträge) – nicht angehakt')
    expect(moveItemText({ kind: 'attendance', hint: 'staysOld' })).toBe('Anwesenheit – bleibt in der alten Akte')
    expect(moveItemText({ kind: 'plannedGroupChange', label: 'Bären', date: '2026-11-01' })).toBe('Geplanter Gruppenwechsel: Bären am 01.11.2026')
    expect(moveItemText({ kind: 'checkDocumentType', label: 'Bericht' })).toBe('Dokumentart prüfen: Bericht')
    // A label the reader may not see arrives without it: only what it was.
    expect(moveItemText({ kind: 'document', date: '2026-02-01', restricted: 'confidential' })).toBe('Dokument (vertraulich) (01.02.2026)')
    expect(moveItemText({ kind: 'form', date: null, hint: 'deselected', restricted: 'infoForm' })).toBe('Bogen (Infogespräch) – nicht angehakt')
    expect(moveItemText({ kind: 'ifsgOpen', count: 1 })).toBe('Offene Meldung nach § 34 IfSG (1 Eintrag)')
    // The confidential notes on a line of their own (only readers of „Vertrauliches öffnen“ get it at all).
    expect(moveItemText({ kind: 'notes', count: 2, restricted: 'confidentialNotes' })).toBe('Notizen (vertraulich) (2 Einträge)')
  })
})

describe('the day of a move and the leaving here', () => {
  it('starts with the day after a leaving day to come, else with today', () => {
    expect(firstMoveDay(null, '2026-10-13')).toBe('2026-10-13')
    expect(firstMoveDay('2026-10-12', '2026-10-13')).toBe('2026-10-13')
    expect(firstMoveDay('2026-07-31', '2026-10-13')).toBe('2026-10-13')
    expect(firstMoveDay('2026-10-13', '2026-10-13')).toBe('2026-10-14')
    expect(firstMoveDay('2027-02-28', '2026-10-13')).toBe('2027-03-01')
  })

  it('says what the move does to the leaving day: brought forward, kept, or kept with days in no facility', () => {
    expect(leavingOnMove('2027-02-28', '2027-02-01')).toEqual({ becomes: '2027-01-31', gap: null })
    expect(leavingOnMove('2027-02-28', '2027-02-28')).toEqual({ becomes: '2027-02-27', gap: null })
    expect(leavingOnMove('2027-02-28', '2027-03-01')).toEqual({ becomes: null, gap: null })
    expect(leavingOnMove('2027-02-28', '2027-03-02')).toEqual({ becomes: null, gap: { from: '2027-03-01', to: '2027-03-01' } })
    expect(leavingOnMove('2027-07-31', '2027-09-01')).toEqual({ becomes: null, gap: { from: '2027-08-01', to: '2027-08-31' } })
  })

  it('warns of a school start after the day and at most three months later', () => {
    expect(schoolStartsSoonAfter('2027-06-01', '2027-09-01')).toBe(true)
    expect(schoolStartsSoonAfter('2027-05-31', '2027-09-01')).toBe(false)
    expect(schoolStartsSoonAfter('2027-08-31', '2027-09-01')).toBe(true)
    expect(schoolStartsSoonAfter('2027-09-01', '2027-09-01')).toBe(false)
    expect(schoolStartsSoonAfter('2027-10-01', '2027-09-01')).toBe(false)
    expect(schoolStartsSoonAfter('2027-06-01', null)).toBe(false)
  })
})

describe('the texts of a planned move', () => {
  it('say what the move does to the leaving day, also when the child moves on that very day', () => {
    expect(de.childMove.leavingBecomes('28.02.2027', '27.02.2027')).not.toContain('vorher')
  })

  it('say in the archive and the Löschfristen that a move has not worked yet', () => {
    expect(plannedMoveText({ date: '2027-03-01', facilityName: 'Krippe' })).toBe('wechselt am 01.03.2027 in „Krippe“')
    expect(plannedMoveText({ date: '2027-03-01', facilityName: 'Krippe', failed: true }))
      .toBe('sollte am 01.03.2027 in „Krippe“ wechseln – das hat noch nicht geklappt, die App versucht es weiter')
  })

  it('name one or several children whose planned move goes with their record', () => {
    expect(de.retentionPage.plannedMoveConfirm(['Mia'])).toContain('Er wird mitgelöscht, das Kind kommt')
    expect(de.retentionPage.plannedMoveConfirm(['Mia', 'Ben'])).toContain('für Mia, Ben. Die Wechsel werden mitgelöscht, die Kinder kommen')
  })

  it('tell who cannot delete a planned move the way for a child that really goes, right without a plan too', () => {
    expect(de.errors.would_deregister).toContain('melde es von Hand ab. Ist noch ein Wechsel in eine andere Einrichtung geplant, löscht ihn der Träger danach')
  })
})

describe('the selection of the dialog', () => {
  it('starts with everything ticked', () => {
    expect(fullSelection({ documents: [{ id: 3 } as never], forms: [{ id: 4 } as never], meetings: [], pdfs: [{ id: 6 } as never] }))
      .toEqual({ documentIds: [3], formIds: [4], meetingIds: [], pdfIds: [6], blocks: [...CHILD_MOVE_BLOCKS] })
  })
})

describe('the choice of a planned move', () => {
  const items: MovableItems = {
    documents: [{ id: 1, typeId: 10 }, { id: 2, typeId: 10 }, { id: 3, typeId: 20 }, { id: 4, typeId: 20 }, { id: 5, typeId: 30 }],
    forms: [{ id: 6, categoryId: 40 }, { id: 7, categoryId: null }, { id: 8, categoryId: null }],
    pdfIds: [9], meetingIds: [11, 12],
  }
  const selection = { documentIds: [1, 2, 3, 999], formIds: [6, 7], pdfIds: [9], meetingIds: [12], blocks: ['bank' as const, 'notes' as const] }

  it('stores whole categories as such and single items of the others; ids that are not the record\'s are dropped', () => {
    expect(plannedMoveChoice(items, selection)).toEqual({
      documentTypeIds: [10], documentIds: [3], leftDocumentIds: [4, 5], formCategoryIds: [40], formIds: [7], leftFormIds: [8], allPdfs: true, pdfIds: [], allMeetings: false, meetingIds: [12],
      blocks: ['notes', 'bank'],
    })
  })

  it('takes later additions only in whole categories, never a category that was not ticked or not there', () => {
    const later: MovableItems = {
      documents: [...items.documents.filter(doc => doc.id !== 1), { id: 13, typeId: 10 }, { id: 14, typeId: 20 }, { id: 15, typeId: 30 }, { id: 16, typeId: 50 }],
      forms: [...items.forms, { id: 17, categoryId: 40 }, { id: 18, categoryId: null }, { id: 19, categoryId: 41 }],
      pdfIds: [9, 20], meetingIds: [11, 21],
    }
    expect(selectionOfChoice(later, plannedMoveChoice(items, selection))).toEqual({
      documentIds: [2, 3, 13], formIds: [6, 7, 17], pdfIds: [9, 20], meetingIds: [], blocks: ['notes', 'bank'],
    })
    // Nothing there when planning: nothing of it goes along later, also with everything ticked.
    const empty: MovableItems = { documents: [], forms: [], pdfIds: [], meetingIds: [] }
    const nothing = plannedMoveChoice(empty, { documentIds: [], formIds: [], pdfIds: [], meetingIds: [], blocks: [] })
    expect(selectionOfChoice(later, nothing)).toEqual({ documentIds: [], formIds: [], pdfIds: [], meetingIds: [], blocks: [] })
  })

  it('never takes what was there and not ticked, wherever it is filed later; meetings and PDFs neither', () => {
    const later: MovableItems = {
      documents: [{ id: 4, typeId: 10 }, { id: 5, typeId: 10 }, { id: 30, typeId: 10 }],
      forms: [{ id: 8, categoryId: 40 }, { id: 31, categoryId: 40 }], pdfIds: [9, 32], meetingIds: [11, 12, 33],
    }
    expect(selectionOfChoice(later, plannedMoveChoice(items, { ...selection, pdfIds: [] }))).toMatchObject({
      documentIds: [30], formIds: [31], pdfIds: [], meetingIds: [12],
    })
  })

  it('comes back to the dialog as the same ticked boxes', () => {
    const stored = selectionOfChoice(items, plannedMoveChoice(items, selection))
    expect(selectionOf(entryKeysOf(stored), new Set(stored.blocks))).toEqual({ ...selection, documentIds: [1, 2, 3], blocks: ['notes', 'bank'] })
  })
})

describe('the texts of a planned move', () => {
  it('leave out a planned group change up to the day: it still happens in the old facility', () => {
    const cleared = [{ kind: 'group' as const, label: 'Mäuse' }, { kind: 'plannedGroupChange' as const, label: 'Bären', date: '2026-11-01' }]
    expect(clearedOn(cleared, '2026-10-31')).toEqual(cleared)
    expect(clearedOn(cleared, '2026-11-01')).toEqual([cleared[0]])
  })

  it('name the absences to enter again as ranges, a weekend not splitting one', () => {
    const ranges = dayRanges(['2027-03-08', '2027-03-02', '2027-03-04', '2027-03-05'])
    expect(ranges).toEqual([{ from: '2027-03-02', to: '2027-03-02' }, { from: '2027-03-04', to: '2027-03-08' }])
    expect(moveItemText({ kind: 'enterAbsences', ranges })).toBe('Abwesenheiten neu eintragen: 02.03.2027, 04.03.2027 bis 08.03.2027')
    expect(dayRanges([])).toEqual([])
  })

  it('name the reason of a failed try, any other code as an unexpected error', () => {
    expect(plannedMoveFailureText('child_present_today')).toBe('Das Kind war an diesem Tag noch eingestempelt.')
    expect(plannedMoveFailureText('unexpected')).toBe('Es gab einen unerwarteten Fehler.')
    expect(plannedMoveFailureText('document_type_not_found')).toBe('Es gab einen unerwarteten Fehler.')
  })
})

describe('the groups of the dialog (per category)', () => {
  const doc = (id: number, typeName: string, title = '', otherType = false) =>
    ({ id, title, typeName, date: id === 2 ? '2025-07-01' : null, otherType, confidential: false })
  const documents = [
    doc(1, 'Masernnachweis', 'Impfpass'), doc(2, 'Betreuungsvertrag', 'Vertrag'),
    doc(3, 'Hausbesuch', 'Bericht', true), doc(4, 'Ärztliches Attest', 'Attest B'), doc(5, 'Betreuungsvertrag', ''),
  ]
  const form = (id: number, title: string, category: string | null, categoryRank: number, noTemplate = false) =>
    ({ id, title, date: '2026-03-01', noTemplate, info: false, category, categoryRank })

  it('groups the documents by their document type, alphabetically as the types are listed, the hint of a type at the group', () => {
    const groups = documentGroups(documents)
    expect(groups.map(group => [group.label, group.entries.map(entry => entry.key), group.hint])).toEqual([
      ['Ärztliches Attest', ['document:4'], null],
      ['Betreuungsvertrag', ['document:2', 'document:5'], null],
      ['Hausbesuch', ['document:3'], 'otherType'],
      ['Masernnachweis', ['document:1'], null],
    ])
    // Within a type the title names the document (the type's name when it has none); the hint is not repeated.
    expect(groups[1]!.entries.map(entry => entry.label)).toEqual(['Vertrag (01.07.2025)', 'Betreuungsvertrag'])
    expect(groups[2]!.entries[0]!.hint).toBeNull()
  })

  it('groups the Bögen by the category of their template, the parent meetings first as their own group', () => {
    const groups = formGroups({
      pdfs: [],
      meetings: [{ id: 7, date: '2026-03-01', kind: 'development' }],
      forms: [
        form(1, 'Beobachtung', 'Entwicklung › Sprache', 1), form(2, 'Altbogen', null, Number.MAX_SAFE_INTEGER, true),
        form(3, 'Portfolio', 'Entwicklung', 0), form(4, 'Beobachtung 2', 'Entwicklung › Sprache', 1),
      ],
    })
    expect(groups.map(group => [group.label, group.entries.map(entry => entry.key), group.hint])).toEqual([
      ['Elterngespräche', ['meeting:7'], null],
      ['Entwicklung', ['form:3'], null],
      ['Entwicklung › Sprache', ['form:1', 'form:4'], null],
      ['Ohne Kategorie', ['form:2'], 'noTemplate'],
    ])
    expect(groups[0]!.entries[0]!.label).toBe('Entwicklungsgespräch (01.03.2026)')
    expect(groups[1]!.entries[0]!.label).toBe('Portfolio (01.03.2026)')
  })

  it('keeps a hint at the item when not every item of the group has it, and names it under the closed group', () => {
    const [group] = formGroups({ pdfs: [], meetings: [], forms: [form(1, 'A', 'K', 0, true), form(2, 'B', 'K', 0, false), form(3, 'C', 'K', 0, true)] })
    expect(group!.hint).toBeNull()
    expect(group!.entries.map(entry => entry.hint)).toEqual(['noTemplate', null, 'noTemplate'])
    expect(partlyHints(group!)).toEqual(['noTemplate'])
    // A hint of all items is the group's own: nothing „teils“.
    const [all] = documentGroups(documents.filter(entry => entry.typeName === 'Hausbesuch'))
    expect([all!.hint, partlyHints(all!)]).toEqual(['otherType', []])
  })

  it('gives the fixed groups a heading of their own when a real category is named like them', () => {
    const groups = formGroups({
      pdfs: [],
      meetings: [{ id: 7, date: '2026-03-01', kind: 'development' }],
      forms: [form(1, 'Gesprächsbogen', 'Elterngespräche', 0), form(2, 'Lose', 'ohne kategorie', 1), form(3, 'Alt', null, Number.MAX_SAFE_INTEGER)],
    })
    expect(groups.map(group => group.label)).toEqual(['Elterngespräche (Termine)', 'Elterngespräche', 'ohne kategorie', 'Ohne Kategorie (keiner zugeordnet)'])
    expect(new Set(groups.map(group => group.key)).size).toBe(4)
  })

  it('shows a group as ticked, partly ticked („–“) or not ticked, with the count', () => {
    const [, contracts] = documentGroups(documents)
    expect(groupState(contracts!, new Set(['document:2', 'document:5']))).toBe(true)
    expect(groupState(contracts!, new Set(['document:5', 'form:2']))).toBe('indeterminate')
    expect(groupState(contracts!, new Set(['document:1']))).toBe(false)
    expect(groupCount(contracts!, new Set(['document:2', 'document:5']))).toBe('2')
    expect(groupCount(contracts!, new Set(['document:5']))).toBe('1 von 2')
    expect(groupCount(contracts!, new Set())).toBe('2')
  })

  it('ticks or unticks a whole group and leaves the others as they are; „Alle“ and „Keine“ cover every group', () => {
    const groups = documentGroups(documents)
    const start = new Set(['document:1', 'document:4', 'form:9'])
    expect([...withEntries(start, groups[1]!, true)].sort()).toEqual(['document:1', 'document:2', 'document:4', 'document:5', 'form:9'])
    expect([...withEntries(start, groups[0]!, false)]).toEqual(['document:1', 'form:9'])
    // A single item is ticked the same way, as a group of one.
    expect([...withEntries(start, { entries: [groups[1]!.entries[1]!] }, true)]).toEqual(['document:1', 'document:4', 'form:9', 'document:5'])
    expect(start).toEqual(new Set(['document:1', 'document:4', 'form:9']))
    // The box reports `true` for a click on a partly ticked group (ticks all); anything else unticks.
    expect([...withEntries(new Set(['document:2']), groups[1]!, true)].sort()).toEqual(['document:2', 'document:5'])
    expect([...withEntries(new Set(['document:2']), groups[1]!, 'indeterminate')]).toEqual([])
    const all = allEntryKeys([...groups, ...formGroups({ pdfs: [], meetings: [{ id: 7, date: '2026-03-01', kind: 'final' }], forms: [] })])
    expect(all.sort()).toEqual(['document:1', 'document:2', 'document:3', 'document:4', 'document:5', 'meeting:7'])
  })

  it('sends exactly the ticked ids of each part (a single document of a group too)', () => {
    expect(selectionOf(new Set(['document:4', 'form:3', 'meeting:7', 'document:2']), new Set(['health', 'notes'])))
      .toEqual({ documentIds: [4, 2], formIds: [3], meetingIds: [7], pdfIds: [], blocks: ['notes', 'health'] })
    expect(selectionOf(new Set(['pdf:5', 'form:3']), new Set())).toEqual({ documentIds: [], formIds: [3], meetingIds: [], pdfIds: [5], blocks: [] })
  })

  it('lists the PDF observations as one group after the Bögen („PDF-Vorlagen“, renamed when a category has that name)', () => {
    const pdfs = [{ id: 5, title: 'Elternfragebogen', date: '2026-11-03' }]
    const groups = formGroups({ pdfs, meetings: [], forms: [form(1, 'Beobachtung', 'Entwicklung', 0)] })
    expect(groups.map(group => [group.label, group.entries.map(entry => [entry.key, entry.label])])).toEqual([
      ['Entwicklung', [['form:1', 'Beobachtung (01.03.2026)']]],
      ['PDF-Vorlagen', [['pdf:5', 'Elternfragebogen (03.11.2026)']]],
    ])
    expect(formGroups({ pdfs, meetings: [], forms: [form(1, 'B', 'PDF-Vorlagen', 0)] }).map(group => group.label))
      .toEqual(['PDF-Vorlagen', 'PDF-Vorlagen (Beobachtungen)'])
    expect(formGroups({ pdfs: [], meetings: [], forms: [] })).toEqual([])
    expect(moveItemText({ kind: 'formPdf', label: 'Elternfragebogen', date: '2026-11-03' })).toBe('Beobachtung (PDF): Elternfragebogen (03.11.2026)')
  })
})

describe('the line of a record moved away (archive and „Abmeldung“)', () => {
  it('names the target and the move day, and says when the record never started', () => {
    const movedTo = { facilityName: 'Krippe', date: '2026-10-13' }
    expect(movedAwayText(movedTo, null)).toBe('verschoben in: Krippe am 13.10.2026')
    expect(movedAwayText(movedTo, 'beforeStart')).toBe('vor Beginn verschoben in: Krippe am 13.10.2026')
    expect(movedAwayText(movedTo, 'sameDay')).toBe('am 13.10.2026 hierher verschoben und am selben Tag weiter verschoben in: Krippe')
    expect(movedAwayText(movedTo, 'moveDay')).toBe('am 13.10.2026 verschoben in: Krippe')
  })
})
