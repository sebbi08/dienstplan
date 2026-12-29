import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { errorMessage, errorTextOf } from '../../app/utils/errors'

const failed = (code: string, details?: Record<string, unknown>) => ({ data: { data: { code, details } } })

describe('the text of a failed API call', () => {
  it('names the cell of an overlap: employee, weekday and day', () => {
    // 2026-12-03 is a Thursday.
    expect(errorMessage(failed('entries_overlap', { employeeId: 3, date: '2026-12-03', name: 'Anna' })))
      .toBe('Anna, Do 03.12.: überschneidet sich mit einem vorhandenen Eintrag – erst diesen Eintrag ändern oder entfernen.')
  })
  it('falls back to the general overlap text without the cell (single-entry edit)', () => {
    expect(errorMessage(failed('entries_overlap'))).toBe(de.errors.entries_overlap)
    expect(errorMessage(failed('entries_overlap', { employeeId: 3 }))).toBe(de.errors.entries_overlap)
  })
  it('names the cell of a whole Büro/VZ day on a day off', () => {
    // 2026-10-10 is a Saturday.
    expect(errorMessage(failed('full_day_needs_target', { employeeId: 3, date: '2026-10-10', name: 'Anna' })))
      .toBe('Anna, Sa 10.10.: An einem freien Tag bitte Büro bzw. VZ mit Uhrzeit eintragen.')
    expect(errorMessage(failed('full_day_needs_target'))).toBe('An einem freien Tag bitte Büro bzw. VZ mit Uhrzeit eintragen.')
    expect(errorTextOf('full_day_needs_target_cell')).toBe(de.errors.generic)
  })
  it('names the cell of a week template refused on the server: employee and weekday', () => {
    expect(errorMessage(failed('entries_overlap', { employeeId: 3, weekday: 2, name: 'Anna' })))
      .toBe('Anna, Mittwoch: überschneidet sich mit einem vorhandenen Eintrag – erst diesen Eintrag ändern oder entfernen.')
    expect(errorMessage(failed('break_outside_work', { employeeId: 3, weekday: 0, name: 'Anna' })))
      .toBe(`Anna, Montag: ${de.errors.break_outside_work}`)
    expect(errorMessage(failed('break_overlap', { employeeId: 3, weekday: 4, name: 'Berta' })))
      .toBe(`Berta, Freitag: ${de.errors.break_overlap}`)
    expect(errorMessage(failed('break_overlap'))).toBe(de.errors.break_overlap)
    expect(errorMessage(failed('template_entry_not_allowed'))).toBe(de.errors.template_entry_not_allowed)
    // A Tagesvorlage's cell (weekday 0, kind 'day') is named „Tag“, never „Montag“.
    expect(errorMessage(failed('break_outside_work', { employeeId: 3, weekday: 0, name: 'Anna', kind: 'day' })))
      .toBe(`Anna, Tag: ${de.errors.break_outside_work}`)
  })
  it('names the text of an Einarbeitungs-Checkliste that is too long, and its limit', () => {
    expect(errorMessage(failed('onboarding_text_too_long', { text: 'remarks', max: 4000 })))
      .toBe('Der Text bei „Anmerkungen / noch offene Punkte“ ist zu lang (höchstens 4.000 Zeichen). Bitte kürze ihn.')
    expect(errorMessage(failed('onboarding_text_too_long', { text: 'x', max: 5 }))).toBe(de.errors.onboarding_text_too_long)
  })
  it('names the entry day of a leaving day before it, and has a plain text without it', () => {
    expect(errorMessage(failed('left_on_before_entry', { entryDate: '2027-01-01' })))
      .toBe('Das Austrittsdatum darf nicht vor dem Eintritt (01.01.2027) liegen. Ein Kind, das noch nicht angefangen hat, wird gelöscht statt abgemeldet.')
    expect(errorMessage(failed('left_on_before_entry'))).toBe(de.errors.left_on_before_entry)
    // A started child: no word about deleting; a record moved in: its first day is the move day.
    expect(errorMessage(failed('left_on_before_entry', { entryDate: '2026-09-01', movedIn: false, started: true })))
      .toBe('Das Austrittsdatum darf nicht vor dem Eintritt (01.09.2026) liegen.')
    expect(errorMessage(failed('left_on_before_entry', { entryDate: '2026-10-01', movedIn: true, started: true })))
      .toBe('Das Austrittsdatum darf nicht vor dem Beginn in dieser Einrichtung (01.10.2026) liegen.')
  })
  it('has its own text for a move refused because a child that left already reached its school start', () => {
    expect(errorMessage(failed('school_start_reached', { archived: true }))).toBe(de.errors.school_start_reached_archived)
    expect(errorMessage(failed('school_start_reached'))).toBe(de.errors.school_start_reached)
    expect(errorMessage(failed('child_has_attendance'))).toBe('Für dieses Kind gibt es schon Anwesenheiten – prüfe das Eintrittsdatum.')
  })
  it('keeps the plain texts and the generic one', () => {
    expect(errorMessage(failed('login_invalid'))).toBe(de.errors.login_invalid)
    expect(errorMessage(failed('no_such_code'))).toBe(de.errors.generic)
    expect(errorMessage(null)).toBe(de.errors.generic)
  })
  it('never hands out a text function as a text', () => {
    expect(errorTextOf('entries_overlap_cell')).toBe(de.errors.generic)
    expect(errorTextOf('entries_overlap')).toBe(de.errors.entries_overlap)
    expect(errorTextOf(undefined)).toBe(de.errors.generic)
  })
})
