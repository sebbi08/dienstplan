import { describe, expect, it } from 'vitest'
import type { CalendarEventDto } from '../../shared/types/api'
import { eventVisibilityText } from '../../app/utils/calendarLanes'
import { mayAddPersonEvent, newEventForm, personEventLines } from '../../app/utils/personEvents'

const event = (changes: Partial<CalendarEventDto> = {}): CalendarEventDto => ({
  id: 1, date: '2026-10-14', endDate: null, start: 540, end: 600, title: 'Gespräch', visibility: 'employees', groupIds: [], employeeIds: [5],
  visibleToAll: false, ...changes,
})

describe('„Termin eintragen“ from a person\'s day', () => {
  it('is offered only to whoever may edit the calendar', () => {
    expect(mayAddPersonEvent(permission => permission === 'calendar.edit')).toBe(true)
    expect(mayAddPersonEvent(() => false)).toBe(false)
    expect(mayAddPersonEvent(permission => permission === 'plan.edit')).toBe(false)
  })

  it('opens the Termin dialog on that day with „Bestimmte Personen“ and this person ticked, „Für alle sichtbar“ off', () => {
    expect(newEventForm('2026-10-14', 5)).toMatchObject({
      date: '2026-10-14', visibility: 'employees', employeeIds: [5], groupIds: [], visibleToAll: false, title: '', requirement: false,
    })
    // From the day number in the header: nothing chosen yet.
    expect(newEventForm('2026-10-14', null)).toMatchObject({ date: '2026-10-14', visibility: null, employeeIds: [] })
  })
})

describe('the markers in a person\'s row', () => {
  it('name each Termin of the day with its time (tooltip)', () => {
    expect(personEventLines([event(), event({ id: 2, start: null, end: null, title: 'Fortbildung' })]))
      .toEqual(['Termin: 14.10. 9:00–10:00 Gespräch', 'Termin: 14.10. Fortbildung'])
  })
})

describe('the Terminliste', () => {
  it('says when a Termin for persons is visible to everyone', () => {
    const calendar = { groups: [], employees: [{ id: 5, name: 'Anna', groupId: null, color: null }] }
    expect(eventVisibilityText(event(), calendar)).toBe('Bestimmte Personen: Anna')
    expect(eventVisibilityText(event({ visibleToAll: true }), calendar)).toBe('Bestimmte Personen: Anna · für alle sichtbar')
  })
})
