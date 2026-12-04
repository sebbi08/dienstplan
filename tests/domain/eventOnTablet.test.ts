import { describe, expect, it } from 'vitest'
import { eventVisibleTo, PUBLIC_AUDIENCE, TABLET_AUDIENCE, type EventAudienceFields } from '../../shared/domain/calendarEvents'

const event = (overrides: Partial<EventAudienceFields> = {}): EventAudienceFields => ({
  visibility: 'all', groupIds: [], employeeIds: [], visibleToAll: false, onTablet: true, ...overrides,
})
const STAFF = { seesAll: false, employeeId: 7, groupId: 3 }
const MANAGER = { seesAll: true, employeeId: null, groupId: null }

describe('„Auch am Tablet“', () => {
  it('on (the default): the tablet sees a Termin for „Alle“ or „Für alle sichtbar“ as before', () => {
    expect(eventVisibleTo(event(), TABLET_AUDIENCE)).toBe(true)
    expect(eventVisibleTo(event({ visibility: 'employees', employeeIds: [7], visibleToAll: true }), TABLET_AUDIENCE)).toBe(true)
    expect(eventVisibleTo(event({ visibility: 'groups', groupIds: [3] }), TABLET_AUDIENCE)).toBe(false)
  })

  it('off: hidden from the tablet only – the staff, the managers and the printouts still see it', () => {
    const off = event({ onTablet: false })
    expect(eventVisibleTo(off, TABLET_AUDIENCE)).toBe(false)
    expect(eventVisibleTo(event({ visibility: 'employees', employeeIds: [7], visibleToAll: true, onTablet: false }), TABLET_AUDIENCE)).toBe(false)
    expect(eventVisibleTo(off, STAFF)).toBe(true)
    expect(eventVisibleTo(off, MANAGER)).toBe(true)
    expect(eventVisibleTo(off, PUBLIC_AUDIENCE)).toBe(true)
  })

  it('a row from before the flag (none given) counts as on', () => {
    const { onTablet: _, ...old } = event()
    expect(eventVisibleTo(old, TABLET_AUDIENCE)).toBe(true)
  })
})
