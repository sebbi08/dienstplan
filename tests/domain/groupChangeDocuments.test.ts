import { describe, expect, it } from 'vitest'
import { allEntryKeys, documentGroups, groupState, withEntries } from '../../app/utils/childMoves'
import { documentsChoice, keptDocumentKeys } from '../../app/utils/groupChangeDocuments'

const KEEP_ALL = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }
const doc = (id: number, typeName: string, title: string) => ({ id, title, typeName, date: null, otherType: false, confidential: false })
// The record's documents in the dialog: grouped like the facility move (same helper, same picker).
const groups = documentGroups([doc(1, 'Betreuungsvertrag', 'Vertrag'), doc(2, 'Ärztliches Attest', 'Attest'), doc(3, 'Betreuungsvertrag', 'Änderung')])
const all = allEntryKeys(groups)

describe('the documents of „Gruppenwechsel planen“', () => {
  it('groups the record\'s documents by document type like the facility move', () => {
    expect(groups.map(group => [group.label, group.entries.map(entry => entry.key)])).toEqual([
      ['Ärztliches Attest', ['document:2']], ['Betreuungsvertrag', ['document:1', 'document:3']],
    ])
  })

  it('opens a new change and one that keeps the documents with everything ticked', () => {
    expect(keptDocumentKeys(null, all)).toEqual(all)
    expect(keptDocumentKeys({ keep: KEEP_ALL, reviewDocumentIds: null }, all)).toEqual(all)
  })

  it('opens a change with a list with all but the listed ones, one of the whole section with none ticked', () => {
    expect(keptDocumentKeys({ keep: { ...KEEP_ALL, documents: false }, reviewDocumentIds: [3] }, all)).toEqual(['document:2', 'document:1'])
    expect(keptDocumentKeys({ keep: { ...KEEP_ALL, documents: false }, reviewDocumentIds: null }, all)).toEqual([])
  })

  it('sends the unticked documents, and keeps the section when everything is ticked', () => {
    // A whole category unticked (both contracts), the Attest kept.
    const kept = withEntries(new Set(all), groups[1]!, false)
    expect(groupState(groups[1]!, kept)).toBe(false)
    expect(documentsChoice(all, kept, null, true)).toEqual({ documents: false, reviewDocumentIds: [1, 3] })
    expect(documentsChoice(all, new Set(all), null, false)).toEqual({ documents: true })
    expect(documentsChoice(all, new Set(), null, true)).toEqual({ documents: false, reviewDocumentIds: [2, 1, 3] })
  })

  it('leaves a whole-section change as it is until its documents are touched', () => {
    const whole = { keep: { ...KEEP_ALL, documents: false }, reviewDocumentIds: null }
    expect(documentsChoice(all, new Set(), whole, false)).toEqual({ documents: false })
    expect(documentsChoice(all, new Set(['document:2']), whole, true)).toEqual({ documents: false, reviewDocumentIds: [1, 3] })
  })
})
