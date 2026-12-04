import { describe, expect, it } from 'vitest'
import type { MyOpenItemsDto } from '../../shared/types/api'
import { menuButtonLabel, openItemLinks, openItemsCount, openItemsLineText } from '../../app/utils/openItems'

const NONE: MyOpenItemsDto = {
  knowledge: 0, sign: 0, signOverdue: 0, selfAssessments: 0, leaveDecisions: 0, leaveNotice: false, requirements: 0,
}

describe('„Offen für dich“ as one line, and the menu button', () => {
  it('sums every open thing into one line „6 Dinge zu erledigen“', () => {
    const links = openItemLinks({ ...NONE, sign: 1, knowledge: 2, selfAssessments: 1, leaveNotice: true, requirements: 1 })
    expect(openItemsLineText(links)).toBe('6 Dinge zu erledigen')
    expect(openItemsLineText(openItemLinks({ ...NONE, leaveDecisions: 1 }))).toBe('1 Ding zu erledigen')
  })

  it('counts on the menu button exactly what the line counts', () => {
    for (const items of [
      NONE,
      { ...NONE, sign: 3, signOverdue: 1 },
      { ...NONE, knowledge: 2, leaveDecisions: 2, requirements: 3 },
      { ...NONE, leaveNotice: true, attendance: { count: 2, eventId: 4, year: 2026 } },
    ]) {
      const links = openItemLinks(items)
      const count = openItemsCount(links)
      expect(menuButtonLabel(links)).toBe(count ? `Menü (${count})` : 'Menü')
      if (count) expect(openItemsLineText(links)).toContain(String(count))
    }
  })
})
