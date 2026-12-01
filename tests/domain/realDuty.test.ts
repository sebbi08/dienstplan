import { describe, expect, it } from 'vitest'
import { isRealDuty } from '../../shared/domain/longAbsence'
import type { CodeKey, DomainEntry } from '../../shared/domain/types'

// What keeps a person in the plan during a long absence (and what „Dienste entfernen“ and the warning „Dienst während
// längerer Abwesenheit“ count): only real work, decided by the kind and the code – never by the code's „Anrechnung“.

type Entry = Pick<DomainEntry, 'kind' | 'codeKey' | 'creditMode' | 'start'>
const shift = (start: number | null = 465): Entry => ({ kind: 'shift', codeKey: null, creditMode: 'timed', start })
const special = (start: number | null = 465): Entry => ({ kind: 'special', codeKey: null, creditMode: 'timed', start })
const code = (codeKey: CodeKey | null, creditMode: Entry['creditMode'], start: number | null = null): Entry => ({ kind: 'code', codeKey, creditMode, start })

describe('isRealDuty', () => {
  it.each([
    ['a shift', shift()],
    ['a special shift (also in home office or as a help-out: the same entry)', special()],
    ['Büro with times', code('office', 'timed', 480)],
    ['Büro as a whole day', code('office', 'timed')],
    ['VZ with times', code('prep_time', 'timed', 480)],
    ['VZ as a whole day', code('prep_time', 'timed')],
    ['Arzt with times', code('doctor', 'timed', 600)],
    ['Büro with times, Anrechnung „Tagessoll“', code('office', 'daily_target', 480)],
    ['VZ as a whole day, Anrechnung „Tagessoll“', code('prep_time', 'daily_target')],
    ['Arzt with times, Anrechnung „keine“', code('doctor', 'none', 600)],
  ])('counts %s', (_, entry) => {
    expect(isRealDuty(entry)).toBe(true)
  })

  it.each([
    ['a break', { kind: 'break', codeKey: null, creditMode: 'timed', start: 720 } as Entry],
    ['a shift without times', shift(null)],
    ['a special shift without times', special(null)],
    ['Schule with times, Anrechnung „tatsächliche Zeit“', code('school', 'timed', 480)],
    ['„sonstiges“ with times, Anrechnung „tatsächliche Zeit“', code('other', 'timed', 1080)],
    ['Fortbildung with times', code('training', 'daily_target', 540)],
    ['Fortbildung with times, Anrechnung „tatsächliche Zeit“', code('training', 'timed', 540)],
    ['Urlaub as a whole day', code('vacation', 'daily_target')],
    ['Urlaub as a whole day, Anrechnung „tatsächliche Zeit“', code('vacation', 'timed')],
    ['Schließtag, Anrechnung „tatsächliche Zeit“', code('closure_day', 'timed')],
    ['Feiertag, Anrechnung „tatsächliche Zeit“', code('holiday', 'timed')],
    ['Krank', code('sick', 'daily_target')],
    ['a masked code (viewer without the health data)', code(null, 'daily_target')],
  ])('does not count %s', (_, entry) => {
    expect(isRealDuty(entry)).toBe(false)
  })
})
