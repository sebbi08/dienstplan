import { describe, expect, it } from 'vitest'
import { ageOn, childPurgeDate, childStatus, hiddenFromViewer, neverStarted, nextBirthday, purgeDate, recordStart } from '../../shared/domain/children'

describe('hiddenFromViewer', () => {
  const today = '2026-10-08'
  const waitlist = { admissionStatus: 'waitlist' as const, entryDate: null, leftOn: null }
  const future = { admissionStatus: 'contract' as const, entryDate: '2026-11-01', leftOn: null }
  const undated = { admissionStatus: 'contract' as const, entryDate: null, leftOn: null }
  const active = { admissionStatus: 'contract' as const, entryDate: '2026-10-08', leftOn: null }
  const archived = { admissionStatus: 'contract' as const, entryDate: '2024-09-01', leftOn: '2026-10-07' }
  const none = { waitlist: false, futureContracts: false }

  it('hides the waitlist only while it is switched off', () => {
    expect(hiddenFromViewer(waitlist, none, today)).toBe(true)
    expect(hiddenFromViewer(waitlist, { waitlist: true, futureContracts: false }, today)).toBe(false)
    expect(hiddenFromViewer(waitlist, { waitlist: false, futureContracts: true }, today)).toBe(true)
  })

  it('hides contract children before their entry day (or without one) while future contracts are switched off', () => {
    for (const child of [future, undated]) {
      expect(hiddenFromViewer(child, none, today)).toBe(true)
      expect(hiddenFromViewer(child, { waitlist: true, futureContracts: false }, today)).toBe(true)
      expect(hiddenFromViewer(child, { waitlist: false, futureContracts: true }, today)).toBe(false)
    }
  })

  it('never hides active or archived children', () => {
    expect(hiddenFromViewer(active, none, today)).toBe(false)
    expect(hiddenFromViewer(archived, none, today)).toBe(false)
  })

  it('hides nothing from a viewer without visibility switches (managers)', () => {
    for (const child of [waitlist, future, undated, active, archived]) expect(hiddenFromViewer(child, null, today)).toBe(false)
  })
})

describe('childStatus', () => {
  it('is planned without an entry date or before it', () => {
    expect(childStatus({ admissionStatus: 'contract', entryDate: null, leftOn: null }, '2026-10-08')).toBe('planned')
    expect(childStatus({ admissionStatus: 'contract', entryDate: '2026-11-01', leftOn: null }, '2026-10-08')).toBe('planned')
  })

  it('is active from the entry day through the leaving day', () => {
    expect(childStatus({ admissionStatus: 'contract', entryDate: '2026-10-08', leftOn: null }, '2026-10-08')).toBe('active')
    expect(childStatus({ admissionStatus: 'contract', entryDate: '2024-09-01', leftOn: '2026-10-08' }, '2026-10-08')).toBe('active')
  })

  it('is always planned for a waitlist child, whatever its dates', () => {
    expect(childStatus({ admissionStatus: 'waitlist', entryDate: null, leftOn: null }, '2026-10-13')).toBe('planned')
    expect(childStatus({ admissionStatus: 'waitlist', entryDate: '2025-09-01', leftOn: null }, '2026-10-13')).toBe('planned')
  })

  it('is archived the day after leaving', () => {
    expect(childStatus({ admissionStatus: 'contract', entryDate: '2024-09-01', leftOn: '2026-10-07' }, '2026-10-08')).toBe('archived')
  })
})

describe('purgeDate', () => {
  it('adds whole years', () => {
    expect(purgeDate('2026-07-31', 3)).toBe('2029-07-31')
  })

  it('moves 29 February to 28 February in a non-leap target year', () => {
    expect(purgeDate('2024-02-29', 1)).toBe('2025-02-28')
    expect(purgeDate('2024-02-29', 4)).toBe('2028-02-29')
  })
})

describe('childPurgeDate: accident reports stay 5 years after the accident (DGUV Vorschrift 1 § 24 Abs. 6)', () => {
  it('is the purge date without an accident report or with an old one', () => {
    expect(childPurgeDate('2026-07-31', 3, null)).toBe('2029-07-31')
    expect(childPurgeDate('2026-07-31', 3, '2023-05-10')).toBe('2029-07-31')
    // Exactly the same day.
    expect(childPurgeDate('2026-07-31', 3, '2024-07-31')).toBe('2029-07-31')
  })

  it('waits for the newest accident report to be 5 years old', () => {
    expect(childPurgeDate('2026-07-31', 3, '2026-03-02')).toBe('2031-03-02')
    expect(childPurgeDate('2026-07-31', 10, '2026-03-02')).toBe('2036-07-31')
    expect(childPurgeDate('2026-07-31', 3, '2024-02-29')).toBe('2029-07-31')
    expect(childPurgeDate('2025-01-31', 1, '2024-02-29')).toBe('2029-02-28')
  })
})

describe('ageOn', () => {
  it('counts full years and months', () => {
    expect(ageOn('2022-03-15', '2026-10-08')).toEqual({ years: 4, months: 6 })
    expect(ageOn('2022-03-15', '2026-10-15')).toEqual({ years: 4, months: 7 })
    expect(ageOn('2022-10-08', '2026-10-08')).toEqual({ years: 4, months: 0 })
    expect(ageOn('2022-10-09', '2026-10-08')).toEqual({ years: 3, months: 11 })
  })

  it('counts a birth day the month does not have on the last day of the month', () => {
    expect(ageOn('2020-02-29', '2027-02-28')).toEqual({ years: 7, months: 0 })
    expect(ageOn('2020-02-29', '2027-02-27')).toEqual({ years: 6, months: 11 })
    expect(ageOn('2020-02-29', '2028-02-28')).toEqual({ years: 7, months: 11 })
    expect(ageOn('2020-02-29', '2028-02-29')).toEqual({ years: 8, months: 0 })
    expect(ageOn('2025-01-31', '2025-02-28')).toEqual({ years: 0, months: 1 })
    expect(ageOn('2025-01-31', '2025-02-27')).toEqual({ years: 0, months: 0 })
    expect(ageOn('2025-01-31', '2025-04-30')).toEqual({ years: 0, months: 3 })
  })
})

describe('nextBirthday', () => {
  it('counts today as the next birthday', () => {
    expect(nextBirthday('2022-10-08', '2026-10-08')).toEqual({ date: '2026-10-08', turns: 4 })
  })

  it('rolls over to next year once the birthday has passed', () => {
    expect(nextBirthday('2022-03-15', '2026-10-08')).toEqual({ date: '2027-03-15', turns: 5 })
  })

  it('moves a 29 February birthday to 28 February in non-leap years', () => {
    expect(nextBirthday('2020-02-29', '2027-01-10')).toEqual({ date: '2027-02-28', turns: 7 })
    expect(nextBirthday('2020-02-29', '2027-12-01')).toEqual({ date: '2028-02-29', turns: 8 })
  })
})

describe('neverStarted', () => {
  it('is true only for a leaving day before the record\'s first day', () => {
    expect(neverStarted({ entryDate: '2025-09-01', facilitySince: '2026-10-13', leftOn: '2026-10-12' })).toBe(true)
    expect(neverStarted({ entryDate: '2027-01-01', facilitySince: null, leftOn: '2026-10-12' })).toBe(true)
    expect(neverStarted({ entryDate: '2025-09-01', facilitySince: '2026-10-13', leftOn: '2026-10-13' })).toBe(false)
    expect(neverStarted({ entryDate: '2025-09-01', facilitySince: null, leftOn: '2026-10-12' })).toBe(false)
    expect(neverStarted({ entryDate: '2025-09-01', facilitySince: '2026-10-13', leftOn: null })).toBe(false)
    expect(neverStarted({ entryDate: null, facilitySince: null, leftOn: '2026-10-12' })).toBe(false)
  })
})

describe('recordStart', () => {
  it('is the entry day, the later move day of a record moved in, or null without an entry day', () => {
    expect(recordStart({ entryDate: '2026-09-01', facilitySince: null })).toBe('2026-09-01')
    expect(recordStart({ entryDate: '2025-09-01', facilitySince: '2026-10-13' })).toBe('2026-10-13')
    expect(recordStart({ entryDate: '2027-01-01', facilitySince: '2026-10-13' })).toBe('2027-01-01')
    expect(recordStart({ entryDate: null, facilitySince: '2026-10-13' })).toBeNull()
  })
})
