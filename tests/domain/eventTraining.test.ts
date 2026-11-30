import { describe, expect, it } from 'vitest'
import {
  computeDay, creditedWithoutStamping, creditsFullDuration, creditsTargetOnly, dayCredit, isFullCreditTraining, type ActualTime,
} from '../../shared/domain/balance'
import { cellIdentity } from '../../shared/domain/releaseDiff'
import { describeCellDetailed } from '../../shared/domain/describe'
import { mayChangeTrainingEvent, trainingDays, trainingSkipReason, type TrainingDay } from '../../shared/domain/eventTraining'
import { BW_RULES } from '../../shared/domain/holidays'
import { dayCreditedMinutes, recordedDay } from '../../shared/domain/stamping'
import type { EmploymentInfo } from '../../shared/domain/targets'
import type { DomainEntry } from '../../shared/domain/types'
import { timeWarnings } from '../../shared/domain/warnings'
import { plannedLawWarnings, recordedLawWarnings } from '../../shared/domain/workingTimeLaw'
import { code, shift } from '../helpers/entries'

/** 20 hours a week on Monday to Friday: a daily target of 4 hours. */
const partTime: EmploymentInfo = { hours: [{ weeklyMinutes: 1200, validFrom: '2026-01-01' }], leftOn: null, holidays: BW_RULES }
const day = '2026-12-01' // Tuesday
/** A Fortbildung 9:00–17:00 (8 hours), with or without „volle Dauer anrechnen“. */
const training = (fullCredit: boolean, start = 540, end = 1020): DomainEntry => ({ ...code(1, day, 'training', 'daily_target', start, end), fullCredit })

describe('„volle Dauer anrechnen“ (balance)', () => {
  it('credits the whole time of the Fortbildung: a 4-hour day with an 8-hour course gives 4 hours overtime', () => {
    expect(computeDay(partTime, day, [training(true)])).toMatchObject({ target: 240, credit: 480, delta: 240 })
  })
  it('without the mark the daily target counts, as before', () => {
    expect(computeDay(partTime, day, [training(false)])).toMatchObject({ target: 240, credit: 240, delta: 0 })
  })
  it('only on a Fortbildung with times crediting the daily target', () => {
    expect(isFullCreditTraining(training(true))).toBe(true)
    expect(isFullCreditTraining({ ...code(1, day, 'training', 'daily_target'), fullCredit: true })).toBe(false)
    expect(isFullCreditTraining({ ...code(1, day, 'school', 'daily_target', 540, 1020), fullCredit: true })).toBe(false)
    expect(isFullCreditTraining({ ...code(1, day, 'training', 'timed', 540, 1020), fullCredit: true })).toBe(false)
  })
  it('counts a duty beside it once more, entered breaks off; a full-day absence still decides the day', () => {
    // Duty 7:00–9:00 and the course 9:00–17:00 with a break 12:00–12:30.
    const course = { ...training(true), breakStart: 720, breakEnd: 750 }
    expect(dayCredit([shift(1, day, 420, 540), course], 240)).toBe(120 + 450)
    expect(creditsFullDuration([shift(1, day, 420, 540), course])).toBe(true)
    // Krank on the same day: the daily target, whatever is planned.
    expect(creditsTargetOnly([training(true), code(1, day, 'sick', 'daily_target')])).toBe(true)
    expect(dayCredit([training(true), code(1, day, 'sick', 'daily_target')], 240)).toBe(240)
  })
  it('counts as stamped under the time tracking (like Arzt), its time once with stamps lying inside it', () => {
    expect(creditedWithoutStamping(training(true))).toBe(true)
    expect(creditedWithoutStamping(training(false))).toBe(false)
    // Stamped 7:00–9:00 at the Kita, the course 9:00–17:00: 10 hours, minus nothing (stamped breaks).
    expect(dayCreditedMinutes([{ start: 420, end: 540 }], [training(true)], 'stamp')).toBe(600)
    // An in-house course stamped at the tablet as well counts once.
    expect(dayCreditedMinutes([{ start: 540, end: 1020 }], [training(true)], 'stamp')).toBe(480)
    // Automatic breaks: the legal 30 minutes of more than 6 hours come off.
    expect(dayCreditedMinutes([], [training(true)], 'auto')).toBe(450)
    const actual: ActualTime = { from: '2026-11-01', today: '2026-12-10', minutesByDate: new Map([[day, 480]]) }
    expect(computeDay(partTime, day, [training(true)], actual)).toMatchObject({ credit: 480, delta: 240 })
    expect(computeDay(partTime, day, [training(false)], actual)).toMatchObject({ credit: 240, delta: 0 })
    expect(recordedDay([], [training(true)], true).homeOffice).toEqual([{ start: 540, end: 1020, away: true, training: true }])
  })
  it('leaves the ArbZG hints as they are and gives no „gestempelt an Abwesenheit“ for the duty beside it', () => {
    for (const fullCredit of [true, false]) {
      expect(plannedLawWarnings(day, 1, [training(fullCredit, 360, 1080)], [])).toEqual([{ type: 'max_hours', date: day, employeeId: 1, minutes: 720 }])
      expect(recordedLawWarnings(day, 1, { entries: [training(fullCredit)], records: [] }, 'stamp', null)).toEqual([])
    }
    const records = [{ start: 420, end: 540 }]
    expect(timeWarnings(day, 1, [shift(1, day, 420, 540), training(true)], records)).toEqual([])
    expect(timeWarnings(day, 1, [shift(1, day, 420, 540), training(false)], records)).toEqual([{ type: 'record_on_absence', date: day, employeeId: 1 }])
  })
  it('is part of the plan cell and of what a release compares', () => {
    const entry = { ...training(true), label: 'Fortbildung 9:00–17:00', shortLabel: null, note: null, codeId: 7 }
    expect(describeCellDetailed([entry])).toBe('Fortbildung 9:00–17:00 (volle Dauer)')
    expect(cellIdentity([entry])).not.toBe(cellIdentity([{ ...entry, fullCredit: false }]))
    // Snapshots from before the mark compare as before.
    expect(cellIdentity([{ ...entry, fullCredit: false }])).toBe(cellIdentity([{ ...entry, fullCredit: undefined }]))
  })
})

describe('trainingDays', () => {
  it('takes every day, a longer appointment over a weekend without Saturday and Sunday', () => {
    expect(trainingDays({ date: day, endDate: null })).toEqual([day])
    expect(trainingDays({ date: '2026-12-04', endDate: '2026-12-07' })).toEqual(['2026-12-04', '2026-12-07'])
    expect(trainingDays({ date: '2026-12-05', endDate: '2026-12-06' })).toEqual(['2026-12-05', '2026-12-06'])
  })
})

describe('trainingSkipReason', () => {
  const at = (changes: Partial<TrainingDay> = {}): TrainingDay => ({
    date: day, info: partTime, closure: false, entries: [], span: { start: 540, end: 1020 }, ...changes,
  })
  it('lets the Fortbildung in on a free day and beside entries outside its time', () => {
    expect(trainingSkipReason(at())).toBeNull()
    expect(trainingSkipReason(at({ entries: [shift(1, day, 420, 540)] }))).toBeNull()
    // Also on a part-timer's day off or a weekend day: the course is working time.
    expect(trainingSkipReason(at({ date: '2026-12-05' }))).toBeNull()
  })
  it('names why a day gets none', () => {
    expect(trainingSkipReason(at({ info: { ...partTime, leftOn: '2026-11-30' } }))).toBe('not_employed')
    expect(trainingSkipReason(at({ info: { ...partTime, hours: [{ weeklyMinutes: 1200, validFrom: '2027-01-01' }] } }))).toBe('not_employed')
    expect(trainingSkipReason(at({ date: '2026-12-25' }))).toBe('holiday')
    expect(trainingSkipReason(at({ closure: true }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [{ ...code(1, day, 'vacation', 'daily_target'), closureId: 3 }] }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'closure_day', 'daily_target')] }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'vacation', 'daily_target')] }))).toBe('leave')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'school', 'daily_target')] }))).toBe('absent')
    expect(trainingSkipReason(at({ entries: [{ ...shift(1, day, 420, 600), helpFacilityId: 2 }] }))).toBe('elsewhere')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'training', 'daily_target')] }))).toBe('training')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'training', 'daily_target', 600, 660)] }))).toBe('training')
  })
  it('tells Krank, Mutterschutz, long absences and Elternzeit apart from nothing (all „abwesend“)', () => {
    for (const key of ['sick', 'child_sick', 'maternity', 'employment_ban'] as const) {
      expect(trainingSkipReason(at({ entries: [code(1, day, key, 'daily_target')] })), key).toBe('absent')
      expect(trainingSkipReason(at({ entries: [code(1, day, key, 'daily_target', 600, 700)] })), key).toBe('absent')
    }
    expect(trainingSkipReason(at({ info: { ...partTime, longAbsences: [{ start: '2026-11-01', end: null, reason: 'sick' }] } }))).toBe('absent')
    expect(trainingSkipReason(at({
      info: { ...partTime, parentalLeaves: [{ start: '2026-11-01', end: '2027-06-30', partTimeWeeklyMinutes: null, partTimeWorkdays: null, reduceLeave: false }] },
    }))).toBe('absent')
  })
  it('reports an entry in its time or a whole Büro day as a conflict (the entry stays)', () => {
    expect(trainingSkipReason(at({ entries: [shift(1, day, 480, 720)] }))).toBe('conflict')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'prep_time', 'timed', 1000, 1060)] }))).toBe('conflict')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'office', 'timed')] }))).toBe('conflict')
    // Touching is no overlap.
    expect(trainingSkipReason(at({ entries: [shift(1, day, 1020, 1200)] }))).toBeNull()
  })
})

describe('mayChangeTrainingEvent', () => {
  it('needs the plan right only for an appointment whose Fortbildung goes into the plan', () => {
    expect(mayChangeTrainingEvent(false, false)).toBe(true)
    expect(mayChangeTrainingEvent(true, false)).toBe(false)
    expect(mayChangeTrainingEvent(true, true)).toBe(true)
  })
})
