import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { carePeriodState, careUntilText, clearCare, dayHoursText, fromHoursForm, hasCareTimes, nextForm, toHoursForm, weekdaysText } from '../../app/utils/openingHours'

describe('nextForm', () => {
  const hours = {
    days: [
      { open: 420, close: 990, closed: false }, { open: null, close: null, closed: false },
      { open: null, close: null, closed: false }, { open: null, close: null, closed: false }, { open: null, close: null, closed: false },
    ],
    minAtOpening: 2, minAtClosing: 2,
  }
  const fresh = toHoursForm(hours)

  it('shows the stored hours on first load, even though the form was only the empty start value', () => {
    const empty = toHoursForm(null)
    expect(nextForm(empty, undefined, fresh, false)).toBe(fresh)
    expect(nextForm(undefined, undefined, fresh, false)).toBe(fresh)
  })

  it('rebuilds an untouched form after a refresh', () => {
    const current = toHoursForm(null)
    expect(nextForm(current, JSON.stringify(current), fresh, false)).toBe(fresh)
  })

  it('keeps the edits of a form when another form was saved', () => {
    const edited = toHoursForm(null)
    edited.days[1]!.open = '8:00'
    expect(nextForm(edited, JSON.stringify(toHoursForm(null)), fresh, false)).toBe(edited)
  })

  it('rebuilds the saved form from the answer even with unsaved edits', () => {
    const edited = toHoursForm(null)
    edited.days[1]!.open = '8:00'
    expect(nextForm(edited, JSON.stringify(toHoursForm(null)), fresh, true)).toBe(fresh)
  })
})

describe('edge warning text', () => {
  it('names the time, the edge and how many are planned, with the group first', () => {
    expect(de.warnings.edge('opening', '7:00', 0, 1)).toBe('7:00 Öffnung: niemand eingeplant')
    expect(de.warnings.edge('closing', '16:30', 1, 2, 'Mäuse')).toBe('Mäuse – 16:30 Schließung: 1 von 2 eingeplant')
    expect(de.warnings.edge('closing', '16:30', 1, 2, undefined, true)).toBe('16:30 Betreuungsende: 1 von 2 eingeplant')
  })
})

describe('weekdaysText', () => {
  it('is empty for all weekdays and names ranges and single days otherwise', () => {
    expect(weekdaysText(31)).toBe('')
    expect(weekdaysText(1 | 2 | 4 | 8)).toBe('Mo–Do')
    expect(weekdaysText(16)).toBe('Fr')
    expect(weekdaysText(1 | 4 | 8 | 16)).toBe('Mo, Mi–Fr')
    expect(weekdaysText(1 | 2)).toBe('Mo, Di')
  })
})

describe('dayHoursText', () => {
  it('shows the times, "geschlossen" or nothing', () => {
    expect(dayHoursText({ open: 420, close: 990, closed: false })).toBe('7:00–16:30')
    expect(dayHoursText({ open: null, close: null, closed: true })).toBe('geschlossen')
    expect(dayHoursText({ open: null, close: null, closed: false })).toBeNull()
    expect(dayHoursText(undefined)).toBeNull()
  })
  it('adds the care end, in full or short for the group column', () => {
    const day = { open: 420, close: 1020, closed: false, careUntil: 990 }
    expect(dayHoursText(day)).toBe('7:00–17:00, Betreuung bis 16:30')
    expect(dayHoursText(day, 'short')).toBe('7:00–17:00, Betr. bis 16:30')
    expect(dayHoursText(day, 'none')).toBe('7:00–17:00')
    expect(careUntilText(day)).toBe('Betreuung bis 16:30')
    expect(careUntilText(day, true)).toBe('Betr. bis 16:30')
    expect(careUntilText({ ...day, careUntil: undefined })).toBeNull()
    expect(dayHoursText({ ...day, careUntil: null })).toBe('7:00–17:00')
  })
})

describe('carePeriodState', () => {
  it('marks a period that is over or has not begun, never one that applies or none', () => {
    const form = (careFrom: string, careTo: string) => ({ ...toHoursForm(null), careFrom, careTo })
    expect(carePeriodState(form('', '2026-12-08'), '2026-12-09')).toBe('expired')
    expect(carePeriodState(form('2026-12-10', ''), '2026-12-09')).toBe('notYet')
    expect(carePeriodState(form('2026-12-09', '2026-12-09'), '2026-12-09')).toBeNull()
    expect(carePeriodState(form('', ''), '2026-12-09')).toBeNull()
  })
})

describe('care times in the hours form', () => {
  const base = {
    days: [
      { open: 420, close: 1020, closed: false, careUntil: 990 }, { open: 420, close: 1020, closed: false },
      { open: null, close: null, closed: true }, { open: null, close: null, closed: false }, { open: null, close: null, closed: false },
    ],
    minAtOpening: 1, minAtClosing: 2,
  }

  it('round-trips the care times and the period', () => {
    const hours = { ...base, careFrom: '2026-12-01', careTo: '2027-07-31' }
    const form = toHoursForm(hours)
    expect(form.days[0]!.careUntil).toBe('16:30')
    expect(form.careFrom).toBe('2026-12-01')
    expect(hasCareTimes(form)).toBe(true)
    expect(fromHoursForm(form)).toEqual(hours)
  })

  it('sends the period only with a care time and clears both with „Betreuung bis entfernen“', () => {
    const form = toHoursForm({ ...base, careFrom: '2026-12-01' })
    clearCare(form)
    expect(hasCareTimes(form)).toBe(false)
    expect(form.careFrom).toBe('')
    expect(fromHoursForm(form)).toEqual({ ...base, days: [{ open: 420, close: 1020, closed: false }, ...base.days.slice(1)] })
    form.careFrom = '2026-12-01'
    expect(fromHoursForm(form)!.careFrom).toBeUndefined()
  })

  it('drops the care time of a closed day and rejects an unreadable one', () => {
    const form = toHoursForm(base)
    form.days[0]!.closed = true
    expect(hasCareTimes(form)).toBe(false)
    expect(fromHoursForm(form)!.days[0]).toEqual({ open: null, close: null, closed: true })
    form.days[0]!.closed = false
    form.days[0]!.careUntil = 'xx'
    expect(fromHoursForm(form)).toBeNull()
  })
})

describe('hours form', () => {
  it('round-trips saved hours and drops times of a closed day', () => {
    const hours = {
      days: [
        { open: 420, close: 990, closed: false }, { open: null, close: null, closed: true },
        { open: null, close: null, closed: false }, { open: null, close: null, closed: false }, { open: null, close: null, closed: false },
      ],
      minAtOpening: 2, minAtClosing: 1,
    }
    const form = toHoursForm(hours)
    expect(form.days[0]).toEqual({ open: '7:00', close: '16:30', closed: false, careUntil: '' })
    expect(fromHoursForm(form)).toEqual(hours)
    form.days[0]!.closed = true
    expect(fromHoursForm(form)!.days[0]).toEqual({ open: null, close: null, closed: true })
  })

  it('has an empty form with the default minimum counts for nothing saved, and rejects unreadable times', () => {
    const form = toHoursForm(null)
    expect(form.minAtOpening).toBe(1)
    expect(fromHoursForm(form)!.days.every(day => day.open === null && !day.closed)).toBe(true)
    form.days[2]!.open = 'abc'
    expect(fromHoursForm(form)).toBeNull()
  })
  it('sends an emptied minimum count as a number the server rejects, not as a string', () => {
    const form = toHoursForm(null)
    ;(form as { minAtOpening: unknown }).minAtOpening = ''
    ;(form as { minAtClosing: unknown }).minAtClosing = null
    const hours = fromHoursForm(form)!
    expect(typeof hours.minAtOpening).toBe('number')
    expect(typeof hours.minAtClosing).toBe('number')
    expect(hours.minAtOpening).toBeLessThan(1)
    expect(hours.minAtClosing).toBeLessThan(1)
  })
})
