import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { MyOpenItemsDto } from '../../shared/types/api'
import { menuButtonLabel, openItemLinks, openItemsLineText } from '../../app/utils/openItems'
import { openItemsWanted } from '../../app/utils/openItemsWanted'

const NONE: MyOpenItemsDto = {
  knowledge: 0, sign: 0, signOverdue: 0, selfAssessments: 0, leaveDecisions: 0, leaveNotice: false, requirements: 0,
  changes: 0, leaveToDecide: 0, signOverdueAll: 0, signReturned: 0, signDeclined: 0,
}
const layout = readFileSync(new URL('../../app/layouts/default.vue', import.meta.url), 'utf8')

describe('„Offen für dich“ as one line, and the phone\'s menu button', () => {
  it('sums every open thing into one line „6 Dinge zu erledigen“', () => {
    const links = openItemLinks({ ...NONE, sign: 1, knowledge: 2, selfAssessments: 1, leaveNotice: true, requirements: 1 })
    expect(openItemsLineText(links)).toBe('6 Dinge zu erledigen')
    expect(openItemsLineText(openItemLinks({ ...NONE, leaveDecisions: 1 }))).toBe('1 Ding zu erledigen')
  })

  it('holds everything the header used to count: changed duties, leave to decide and overdue signatures, with links', () => {
    const links = openItemLinks({ ...NONE, changes: 2, leaveToDecide: 3, signOverdueAll: 1 }, '2026-12-04')
    expect(links.map(link => [link.label, link.to, link.count])).toEqual([
      ['2 Änderungen an deinem Dienstplan', '/my/plan/2026/12', 2],
      ['3 Urlaubsanträge entscheiden', '/admin/calendar#offene-antraege', 3],
      ['1 Unterschrift überfällig (Mitarbeitende)', '/admin/employees/signatures', 1],
    ])
  })

  it('tells the senders what came back since they last opened „Unterschriften“, each line counted in the total', () => {
    const links = openItemLinks({ ...NONE, signOverdueAll: 1, signReturned: 3, signDeclined: 1 })
    expect(links.map(link => [link.label, link.to, link.count])).toEqual([
      ['1 Unterschrift überfällig (Mitarbeitende)', '/admin/employees/signatures', 1],
      ['3 Dokumente unterschrieben zurück', '/admin/employees/signatures', 3],
      ['1 Dokument abgelehnt', '/admin/employees/signatures', 1],
    ])
    expect(openItemsLineText(links)).toBe('5 Dinge zu erledigen')
    expect(openItemLinks({ ...NONE, signReturned: 1, signDeclined: 2 }).map(link => link.label))
      .toEqual(['1 Dokument unterschrieben zurück', '2 Dokumente abgelehnt'])
  })

  it('shows on the menu button exactly the number of the line, so nothing waiting is left out', () => {
    // A Leitung with an employee: an unread change, two leave requests to decide, one overdue signature, a document to
    // sign and a Pflichttermin to confirm – formerly split over „Meins (n)“, „Urlaubsplanung (n)“ and „Mitarbeitende (n)“.
    const links = openItemLinks({ ...NONE, changes: 1, leaveToDecide: 2, signOverdueAll: 1, sign: 1, attendance: { count: 1, eventId: 4, year: 2026 } })
    expect(menuButtonLabel(links)).toBe('Menü (6)')
    expect(openItemsLineText(links)).toBe('6 Dinge zu erledigen')
    expect(menuButtonLabel(openItemLinks(NONE))).toBe('Menü')
  })

  it('is what the layout puts on the phone\'s menu button (not the menu\'s own counts)', () => {
    expect(layout).toContain(':label="menuButtonLabel(openItems.links.value)"')
    expect(layout).toContain('useOpenItemsLoader()')
    expect(layout).not.toContain('totalCount')
  })
})

describe('openItemsWanted (load „Offen für dich“ only where it is shown)', () => {
  it('loads on phones and on the pages with the card or the button, never at the tablet or signed out', () => {
    expect(openItemsWanted({ role: 'observer', path: '/notes', narrow: true })).toBe(true)
    expect(openItemsWanted({ role: 'observer', path: '/my/plan/2026/12', narrow: false })).toBe(true)
    expect(openItemsWanted({ role: 'admin', path: '/plan/2026/12', narrow: false })).toBe(true)
    expect(openItemsWanted({ role: 'admin', path: '/admin/employees', narrow: false })).toBe(false)
    expect(openItemsWanted({ role: 'terminal', path: '/plan/2026/12', narrow: true })).toBe(false)
    expect(openItemsWanted({ role: null, path: '/login', narrow: true })).toBe(false)
  })
})
