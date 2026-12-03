import { describe, expect, it } from 'vitest'
import { keyEducatorGroupQuery, keyEducatorsInGroup } from '../../shared/domain/keyEducators'
import type { KeyEducatorChildDto, KeyEducatorsDto } from '../../shared/types/api'
import { de } from '../../app/locales/de'

const child = (lastName: string, groupId: number | null): KeyEducatorChildDto => ({
  id: lastName.length, lastName, firstName: 'K', birthDate: '2022-01-01', groupId, groupName: null, age: null, start: null, waitlist: false,
})

const overview: KeyEducatorsDto = {
  educators: [
    { employeeId: 1, name: 'Anna', groupName: 'Mäuse', current: [child('Maus', 1), child('Baer', 2)], upcoming: [child('Neu', null)] },
    { employeeId: 2, name: 'Bert', groupName: null, current: [child('Baer2', 2)], upcoming: [] },
  ],
  without: { current: [child('Ohne', 1)], upcoming: [child('OhneNeu', 2)] },
  gone: { current: [], upcoming: [child('Weg', 1)] },
  groups: [{ id: 1, name: 'Mäuse' }, { id: 2, name: 'Bären' }],
}

describe('keyEducatorsInGroup', () => {
  it('keeps everything for „Alle Gruppen“', () => {
    expect(keyEducatorsInGroup(overview, null)).toEqual(overview)
  })

  it('keeps the children of the group only and drops a Bezugserzieher left without children', () => {
    const mice = keyEducatorsInGroup(overview, 1)
    expect(mice.educators.map(block => [block.name, block.current.map(entry => entry.lastName), block.upcoming.length])).toEqual([['Anna', ['Maus'], 0]])
    expect(mice.without).toEqual({ current: [child('Ohne', 1)], upcoming: [] })
    expect(mice.gone.upcoming.map(entry => entry.lastName)).toEqual(['Weg'])
    // A child still to come without a group is listed under „Alle Gruppen“ only.
    expect(keyEducatorsInGroup(overview, 2).educators.flatMap(block => block.upcoming)).toEqual([])
    expect(mice.groups).toEqual(overview.groups)
  })
})

describe('keyEducatorGroupQuery', () => {
  it('reads a group id from the address, everything else is „Alle Gruppen“', () => {
    expect(keyEducatorGroupQuery('3')).toBe(3)
    for (const value of [undefined, '', 'none', '0', '-1', '3a', ['3']]) expect(keyEducatorGroupQuery(value)).toBeNull()
  })
})

describe('the header of a Bezugserzieher', () => {
  it('names the home group and counts singular and plural', () => {
    const heading = de.children.keyEducators.heading
    expect(heading('Anna Muster', 'Mäuse', 5, 2)).toBe('Anna Muster (Mäuse) – 5 Kinder, 2 kommen dazu')
    expect(heading('Anna Muster', null, 1, 1)).toBe('Anna Muster – 1 Kind, 1 kommt dazu')
    expect(heading('Anna Muster', 'Mäuse', 0, 3)).toBe('Anna Muster (Mäuse) – 0 Kinder, 3 kommen dazu')
    expect(heading('Anna Muster', 'Mäuse', 4, 0)).toBe('Anna Muster (Mäuse) – 4 Kinder')
  })
})
