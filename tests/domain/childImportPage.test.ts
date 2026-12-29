import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { importExample, renamesContact } from '../../app/utils/children'

/** Small texts and rules of the page „Kinder übernehmen“ and of the form of a Bezugsperson. */
describe('the page „Kinder übernehmen“', () => {
  it('shows an example cut, and an IBAN only masked – in any column', () => {
    expect(importExample('Mia', false)).toBe('Mia')
    expect(importExample('x'.repeat(50), false)).toBe(`${'x'.repeat(40)} …`)
    for (const ibanColumn of [true, false]) expect(importExample('DE89 3704 0044 0532 0130 00', ibanColumn)).not.toMatch(/3704|0532/)
    // A mistyped IBAN is known only by its column.
    expect(importExample('DE89 3704 0044 0532 0130 01', true)).not.toMatch(/3704|0532/)
  })

  it('says how many rows hold nothing, and at the end what is left to enter by hand', () => {
    const t = de.childImport
    expect(t.fileRead('Mappe', 44, 42)).toBe('„Mappe“: 44 Zeilen unter den Überschriften, davon 42 ohne Angaben.')
    expect(t.fileRead('Mappe', 44, 44)).toBe('„Mappe“: 44 Zeilen unter den Überschriften.')
    expect([t.emptyRows(1), t.emptyRows(42)]).toEqual(['1 Zeile ohne Angaben wurde ausgelassen.', '42 Zeilen ohne Angaben wurden ausgelassen.'])
    expect(t.doneTodo({ withoutGroup: 0, withoutGuardian: 0, withoutPickUp: 0 })).toEqual([])
    expect(t.doneTodo({ withoutGroup: 30, withoutGuardian: 30, withoutPickUp: 1 })).toEqual([
      'Gruppe: fehlt bei 30 Kindern – in der Akte unter „Stammdaten“.',
      'Wer sorgeberechtigt ist: fehlt bei 30 Kindern – in der Akte bei den Bezugspersonen.',
      'Wer abholen darf: fehlt bei 1 Kind – in der Akte bei den Bezugspersonen.',
    ])
  })
})

describe('the form of a Bezugsperson', () => {
  it('asks whether another person is meant when the name of an existing entry changes, and says nothing of hidden details', () => {
    expect(renamesContact('Anna Sonne', 'Berta Mond')).toBe(true)
    expect(renamesContact('Anna Sonne', 'anna  sonne ')).toBe(false)
    // A new entry, or a name just cleared.
    expect([renamesContact('', 'Anna Sonne'), renamesContact('Anna Sonne', '')]).toEqual([false, false])
    expect(de.children.renamedContact).toContain('neu anlegen')
    expect(de.children.renamedContact).not.toMatch(/Leitung|Träger|verborgen|sichtbar/)
  })
})
