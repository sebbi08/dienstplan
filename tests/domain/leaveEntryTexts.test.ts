import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  dayModeItems, dayModeOf, editDropsPastDays, leaveEditQuestion, leaveEditToast, leaveEntryToast, leaveRemovalQuestion, rangeFor,
  switchDayMode,
} from '../../app/utils/leaveEntry'

const format = (date: string) => date.split('-').reverse().join('.')

describe('texts of „Urlaub eintragen“ and „Entfernen“', () => {
  it('names the plan days written, singular and plural', () => {
    expect(leaveEntryToast({ booked: 1, keptAbsences: 0 }, 'Urlaub')).toEqual({ title: 'Urlaub an 1 Tag eingetragen.', color: 'success' })
    expect(leaveEntryToast({ booked: 5, keptAbsences: 0 }, 'Überstundenfrei').title).toBe('Überstundenfrei an 5 Tagen eingetragen.')
  })

  it('names kept absences neutrally, other leave included, with singular verbs for one day', () => {
    expect(leaveEntryToast({ booked: 2, keptAbsences: 1 }, 'Sonderurlaub').title).toBe(
      'Sonderurlaub an 2 Tagen eingetragen. 1 Tag mit einer anderen Abwesenheit (Krank, Fortbildung, Urlaub o. Ä.) blieb unverändert und zählt nicht als Sonderurlaub.',
    )
    expect(de.leavePlanning.approvedKept(2)).toBe(
      'Genehmigt. 2 Tage mit einer anderen Abwesenheit (Krank, Fortbildung, Urlaub o. Ä.) blieben unverändert und zählen nicht als Urlaub.',
    )
  })

  it('is neutral when nothing was written', () => {
    expect(leaveEntryToast({ booked: 0, keptAbsences: 0 }, 'Urlaub')).toEqual({ title: 'Der Zeitraum ist schon eingetragen.', color: 'neutral' })
    expect(leaveEntryToast({ booked: 0, keptAbsences: 3 }, 'Sonderurlaub')).toMatchObject({ color: 'neutral' })
    expect(leaveEntryToast({ booked: 0, keptAbsences: 3 }, 'Sonderurlaub').title).toMatch(/^Nichts eingetragen\. 3 Tage mit einer anderen Abwesenheit/)
  })

  it('asks about „Einträge“ when ÜF or another entry would be replaced, else about „Dienste“', () => {
    expect(de.leavePlanning.overwriteConfirm(2, 'Urlaub')).toBe(
      'An 2 Tagen sind schon Dienste eingetragen. Durch „Urlaub“ ersetzen? (Krank und andere Abwesenheiten bleiben immer erhalten.)',
    )
    expect(de.leavePlanning.overwriteConfirm(1, 'Urlaub', true)).toBe(
      'An 1 Tag sind schon Einträge eingetragen. Durch „Urlaub“ ersetzen? (Krank und andere Abwesenheiten bleiben immer erhalten.)',
    )
  })

  it('warns about minus hours only when the period has past days', () => {
    expect(leaveRemovalQuestion('Urlaub', '2026-12-01', '2026-12-04', '2026-11-19', format))
      .toBe('Urlaub vom 01.12.2026 bis 04.12.2026 entfernen? Die Tage sind danach wieder frei.')
    expect(leaveRemovalQuestion('Urlaub', '2026-11-16', '2026-11-20', '2026-11-19', format))
      .toBe('Urlaub vom 16.11.2026 bis 20.11.2026 entfernen? Ohne andere Einträge zählen vergangene Tage danach als Minusstunden.')
    expect(de.leaveEntry.removedKeptClosure(2, 1)).toBe('2 Tage entfernt. 1 Tag aus Schließzeiten bleibt eingetragen.')
  })
})

describe('„Bearbeiten“ of a listed period', () => {
  const vacation = (from: string, to: string) => ({ from, to, kind: 'vacation' })

  it('warns only when days before today drop out of the period', () => {
    const today = '2026-11-19'
    // In the future: never.
    expect(editDropsPastDays(vacation('2026-11-23', '2026-11-27'), vacation('2026-11-24', '2026-11-24'), today)).toBe(false)
    // Past days kept (lengthened, the future part shortened, the kind changed): no.
    expect(editDropsPastDays(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-16', '2026-11-25'), today)).toBe(false)
    expect(editDropsPastDays(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-16', '2026-11-18'), today)).toBe(false)
    expect(editDropsPastDays(vacation('2026-11-16', '2026-11-20'), { from: '2026-11-16', to: '2026-11-20', kind: 'training' }, today)).toBe(false)
    // A past day drops out at the start or at the end.
    expect(editDropsPastDays(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-17', '2026-11-20'), today)).toBe(true)
    expect(editDropsPastDays(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-16', '2026-11-17'), today)).toBe(true)
    expect(editDropsPastDays(vacation('2026-11-09', '2026-11-13'), vacation('2026-11-23', '2026-11-27'), today)).toBe(true)
    expect(leaveEditQuestion(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-16', '2026-11-25'), 'Urlaub', today, format)).toBeNull()
    const question = leaveEditQuestion(vacation('2026-11-16', '2026-11-20'), vacation('2026-11-19', '2026-11-20'), 'Urlaub', today, format)
    expect(question).toBe('Vergangene Tage fallen aus Urlaub vom 16.11.2026 bis 20.11.2026 heraus. Ohne andere Einträge zählen sie danach als Minusstunden. Trotzdem speichern?')
    expect(question!.length).toBeLessThanOrEqual(300)
  })

  it('names what was written and freed, neutral when nothing changed', () => {
    expect(leaveEditToast({ booked: 2, keptAbsences: 0, freed: 1 }, 'Fortbildung'))
      .toEqual({ title: 'Gespeichert. Fortbildung an 2 Tagen eingetragen. 1 Tag wieder frei.', color: 'success' })
    expect(leaveEditToast({ booked: 0, keptAbsences: 0, freed: 2 }, 'Urlaub').title).toBe('Gespeichert. 2 Tage wieder frei.')
    expect(leaveEditToast({ booked: 0, keptAbsences: 0, freed: 0, reasonUpdated: 2 }, 'Sonderurlaub'))
      .toEqual({ title: 'Gespeichert. Begründung für 2 Tage Sonderurlaub aktualisiert.', color: 'success' })
    expect(leaveEditToast({ booked: 0, keptAbsences: 0, freed: 0 }, 'Urlaub')).toEqual({ title: 'Nichts geändert.', color: 'neutral' })
    expect(leaveEditToast({ booked: 0, keptAbsences: 1, freed: 0 }, 'Schule').title).toMatch(/^Nichts geändert\. 1 Tag mit einer anderen Abwesenheit/)
    expect(de.leaveEntry.title('Anna')).toBe('Abwesenheit eintragen – Anna')
    expect(de.leaveEntry.editTitle('Anna')).toBe('Abwesenheit bearbeiten – Anna')
    expect(de.leaveEntry.fromEvent('Erste Hilfe')).toBe('aus Termin „Erste Hilfe“')
  })
})

describe('„Ein Tag | Mehrere Tage“', () => {
  it('offers „Ein Tag“ and „Mehrere Tage“', () => {
    expect(dayModeItems).toEqual([{ label: 'Ein Tag', value: 'single' }, { label: 'Mehrere Tage', value: 'range' }])
  })

  it('sends from = to = „Am“ for one day and Von/Bis for several', () => {
    const dates = { day: '2026-12-03', from: '2026-12-01', to: '2026-12-04' }
    expect(rangeFor('single', dates)).toEqual({ from: '2026-12-03', to: '2026-12-03' })
    expect(rangeFor('range', dates)).toEqual({ from: '2026-12-01', to: '2026-12-04' })
    expect(rangeFor('single', { day: '', from: '2026-12-01', to: '2026-12-04' })).toEqual({ from: '', to: '' })
  })

  it('keeps Von as „Am“ and fills Von and Bis with that day when switching back', () => {
    const single = switchDayMode('single', { day: '', from: '2026-12-01', to: '2026-12-04' })
    expect(single).toEqual({ day: '2026-12-01', from: '2026-12-01', to: '2026-12-04' })
    expect(switchDayMode('range', { ...single, day: '2026-12-07' })).toEqual({ day: '2026-12-07', from: '2026-12-07', to: '2026-12-07' })
    expect(switchDayMode('single', { day: '2026-12-07', from: '', to: '' })).toEqual({ day: '', from: '', to: '' })
    expect(switchDayMode('range', { day: '', from: '2026-12-01', to: '2026-12-04' })).toEqual({ day: '', from: '', to: '' })
  })

  it('opens a stored single day as „Ein Tag“', () => {
    expect(dayModeOf('2026-12-03', '2026-12-03')).toBe('single')
    expect(dayModeOf('2026-12-03', '2026-12-04')).toBe('range')
  })
})
