import { describe, expect, it } from 'vitest'
import { moveItemText } from '../../app/utils/childMoves'
import { CHILD_MOVE_BLOCKS, fullSelection } from '../../shared/domain/childMoves'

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
  })
})

describe('the selection of the dialog', () => {
  it('starts with everything ticked', () => {
    expect(fullSelection({ documents: [{ id: 3 } as never], forms: [{ id: 4 } as never], meetings: [] }))
      .toEqual({ documentIds: [3], formIds: [4], meetingIds: [], blocks: [...CHILD_MOVE_BLOCKS] })
  })
})
