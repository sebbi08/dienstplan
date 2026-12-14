import { describe, expect, it } from 'vitest'
import {
  computeDay, creditedWithoutStamping, creditsFullDuration, creditsTargetOnly, dayCredit, fullCreditBreakMinutes, fullCreditMinutes,
  isFullCreditTraining, wholeTimedDayDecides, type ActualTime,
} from '../../shared/domain/balance'
import { shownCellEntries } from '../../shared/domain/cells'
import { cellIdentity } from '../../shared/domain/releaseDiff'
import { describeCell, describeCellDetailed } from '../../shared/domain/describe'
import {
  mayChangeTrainingEvent, trainingBreakError, trainingDays, trainingSkipReason, visibleSkipReason, type TrainingDay,
} from '../../shared/domain/eventTraining'
import { BW_RULES } from '../../shared/domain/holidays'
import { dayCreditedMinutes, recordedDay } from '../../shared/domain/stamping'
import type { EmploymentInfo } from '../../shared/domain/targets'
import type { DomainEntry } from '../../shared/domain/types'
import { timeWarnings } from '../../shared/domain/warnings'
import { plannedLawWarnings, recordedLawWarnings } from '../../shared/domain/workingTimeLaw'
import { code, shift } from '../helpers/entries'
import { chipCreditNotes } from '../../app/utils/planCells'
import { creditModeQuestion } from '../../app/utils/settingsForms'
import { allowsFullCredit } from '../../app/utils/timeEntry'
import { de } from '../../app/locales/de'

/** 20 hours a week on Monday to Friday: a daily target of 4 hours. */
const partTime: EmploymentInfo = { hours: [{ weeklyMinutes: 1200, validFrom: '2026-01-01' }], leftOn: null, holidays: BW_RULES }
const day = '2026-12-01' // Tuesday
/** A Fortbildung 9:00–17:00 (8 hours), with or without „volle Dauer anrechnen“. */
const training = (fullCredit: boolean, start = 540, end = 1020): DomainEntry => ({ ...code(1, day, 'training', 'daily_target', start, end), fullCredit })

describe('„volle Dauer anrechnen“ (balance)', () => {
  it('credits the whole time of the Fortbildung less the legal break: a 4-hour day with a 9–17 course gives 3:30 overtime', () => {
    expect(computeDay(partTime, day, [training(true)])).toMatchObject({ target: 240, credit: 450, delta: 210 })
  })
  it('without the mark the daily target counts, as before', () => {
    expect(computeDay(partTime, day, [training(false)])).toMatchObject({ target: 240, credit: 240, delta: 0 })
  })
  it('only on a Fortbildung with times – whatever the Anrechnung of its code (the tick wins)', () => {
    expect(isFullCreditTraining(training(true))).toBe(true)
    expect(isFullCreditTraining({ ...code(1, day, 'training', 'daily_target'), fullCredit: true })).toBe(false)
    expect(isFullCreditTraining({ ...code(1, day, 'school', 'daily_target', 540, 1020), fullCredit: true })).toBe(false)
    expect(isFullCreditTraining({ ...code(1, day, 'training', 'timed', 540, 1020), fullCredit: true })).toBe(true)
    // With „tatsächliche Zeit“ the tick still deducts at least the legal break: 9:00–17:00 → 7:30.
    expect(computeDay(partTime, day, [{ ...code(1, day, 'training', 'timed', 540, 1020), fullCredit: true }]).credit).toBe(450)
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
    // Stamped 7:00–9:00 at the Kita, the course 9:00–17:00: 10 hours, minus the course's legal break (nobody stamps it).
    expect(dayCreditedMinutes([{ start: 420, end: 540 }], [training(true)], 'stamp')).toBe(570)
    // An in-house course stamped at the tablet as well counts once – as stamped (the records decide).
    expect(dayCreditedMinutes([{ start: 540, end: 1020 }], [training(true)], 'stamp')).toBe(480)
    // Automatic breaks: the legal 30 minutes of more than 6 hours come off.
    expect(dayCreditedMinutes([], [training(true)], 'auto')).toBe(450)
    const actual: ActualTime = { from: '2026-11-01', today: '2026-12-10', minutesByDate: new Map([[day, 450]]) }
    expect(computeDay(partTime, day, [training(true)], actual)).toMatchObject({ credit: 450, delta: 210 })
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
  it('deducts the legal break (§ 4 ArbZG) the same in the plan, with stamped and with automatic breaks', () => {
    /** What the day credits: plan / forecast, time tracking with stamped breaks, with automatic breaks (no stamps). */
    const credits = (entry: DomainEntry) => [
      computeDay(partTime, day, [entry]).credit,
      dayCreditedMinutes([], [entry], 'stamp'),
      dayCreditedMinutes([], [entry], 'auto'),
    ]
    // 9:00–17:00: 480 → 450, without a break and with the 30 minutes entered.
    expect(credits(training(true))).toEqual([450, 450, 450])
    expect(credits({ ...training(true), breakStart: 720, breakEnd: 750 })).toEqual([450, 450, 450])
    // A shorter break entered by hand still deducts the legal 30 minutes.
    expect(credits({ ...training(true), breakStart: 720, breakEnd: 735 })).toEqual([450, 450, 450])
    // A longer entered break counts as entered.
    expect(credits({ ...training(true), breakStart: 720, breakEnd: 780 })).toEqual([420, 420, 420])
    // 8:00–18:00: over 9 hours, 45 minutes – with or without 30 minutes entered.
    expect(credits(training(true, 480, 1080))).toEqual([555, 555, 555])
    expect(credits({ ...training(true, 480, 1080), breakStart: 720, breakEnd: 750 })).toEqual([555, 555, 555])
    // 9:00–15:00: exactly 6 hours, no break due.
    expect(credits(training(true, 540, 900))).toEqual([360, 360, 360])
    expect(fullCreditBreakMinutes(training(true))).toBe(30)
    expect(fullCreditMinutes(training(true, 480, 1080))).toBe(555)
    // Without the mark the daily target counts; no break is deducted from it.
    expect(computeDay(partTime, day, [training(false)]).credit).toBe(240)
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
  it('takes every day of the appointment, the weekend included (a Saturday course is working time)', () => {
    expect(trainingDays({ date: day, endDate: null })).toEqual([day])
    expect(trainingDays({ date: '2026-12-04', endDate: '2026-12-07' })).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'])
    expect(trainingDays({ date: '2026-12-05', endDate: '2026-12-06' })).toEqual(['2026-12-05', '2026-12-06'])
  })
})

describe('trainingBreakError', () => {
  const span = { start: 540, end: 1020 }
  it('takes no break, or one inside the time at least as long as the legal one', () => {
    expect(trainingBreakError(span, { start: null, end: null })).toBeNull()
    expect(trainingBreakError(span, { start: 720, end: 750 })).toBeNull()
    expect(trainingBreakError({ start: 540, end: 900 }, { start: 720, end: 735 })).toBeNull() // 5:45 left: none due
  })
  it('refuses half a break, one outside the time, and one shorter than the law asks', () => {
    expect(trainingBreakError(span, { start: 720, end: null })).toBe('event_training_break')
    expect(trainingBreakError(span, { start: 750, end: 720 })).toBe('event_training_break')
    expect(trainingBreakError(span, { start: 1000, end: 1040 })).toBe('event_training_break')
    expect(trainingBreakError(span, { start: 720, end: 740 })).toBe('event_training_break_short')
    expect(trainingBreakError({ start: 480, end: 1080 }, { start: 720, end: 750 })).toBe('event_training_break_short') // 9:30 → 45
  })
})

describe('trainingSkipReason', () => {
  const at = (changes: Partial<TrainingDay> = {}): TrainingDay => ({
    date: day, info: partTime, entries: [], span: { start: 540, end: 1020 }, ...changes,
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
    expect(trainingSkipReason(at({ entries: [{ ...code(1, day, 'vacation', 'daily_target'), closureId: 3 }] }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'closure_day', 'daily_target')] }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'vacation', 'daily_target')] }))).toBe('leave')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'school', 'daily_target')] }))).toBe('absent')
    expect(trainingSkipReason(at({ entries: [{ ...shift(1, day, 420, 600), helpFacilityId: 2 }] }))).toBe('elsewhere')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'training', 'daily_target')] }))).toBe('training')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'training', 'daily_target', 600, 660)] }))).toBe('training')
  })
  it('a closure of the facility is no reason by itself: only the person\'s closure booking (e.g. a pädagogischer Tag)', () => {
    // The closure booking replaced by a duty in the morning: the course in the afternoon goes in beside it.
    expect(trainingSkipReason(at({ entries: [shift(1, day, 420, 540)] }))).toBeNull()
    expect(trainingSkipReason(at({ entries: [{ ...code(1, day, 'closure_day', 'daily_target'), closureId: 3 }] }))).toBe('closure')
  })
  it('names Krank, Mutterschutz and Elternzeit only for a viewer of sicknesses, „abwesend“ for everybody else', () => {
    const reasons = { sick: 'sick', child_sick: 'sick', maternity: 'maternity', employment_ban: 'maternity' } as const
    for (const [key, reason] of Object.entries(reasons) as [keyof typeof reasons, string][]) {
      expect(trainingSkipReason(at({ entries: [code(1, day, key, 'daily_target')] })), key).toBe(reason)
      expect(trainingSkipReason(at({ entries: [code(1, day, key, 'daily_target', 600, 700)] })), key).toBe(reason)
    }
    expect(trainingSkipReason(at({ info: { ...partTime, longAbsences: [{ start: '2026-11-01', end: null, reason: 'sick' }] } }))).toBe('sick')
    expect(trainingSkipReason(at({ info: { ...partTime, longAbsences: [{ start: '2026-11-01', end: null, reason: 'other' }] } }))).toBe('absent')
    expect(trainingSkipReason(at({
      info: { ...partTime, parentalLeaves: [{ start: '2026-11-01', end: '2027-06-30', partTimeWeeklyMinutes: null, partTimeWorkdays: null, reduceLeave: false }] },
    }))).toBe('parental_leave')
    for (const reason of ['sick', 'maternity', 'parental_leave'] as const) {
      expect(visibleSkipReason(reason, false)).toBe('absent')
      expect(visibleSkipReason(reason, true)).toBe(reason)
    }
    expect(visibleSkipReason('leave', false)).toBe('leave')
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

describe('Fortbildung on a Schließtag: the Schließtag stays in the background', () => {
  const at = (changes: Partial<TrainingDay> = {}): TrainingDay => ({
    date: day, info: partTime, entries: [], span: { start: 540, end: 960 }, ...changes,
  })
  /** The person's booking of a closure in „Schließtag“ mode. */
  const closureDay = () => ({ ...code(1, day, 'closure_day', 'daily_target'), closureId: 3, closureDay: true })

  it('a Schließtag booking is no reason: the Fortbildung goes in beside it', () => {
    expect(trainingSkipReason(at({ entries: [closureDay()] }))).toBeNull()
  })
  it('the other reasons stay: an entry in its time, a private absence, a Fortbildung already there', () => {
    expect(trainingSkipReason(at({ entries: [closureDay(), shift(1, day, 480, 720)] }))).toBe('conflict')
    expect(trainingSkipReason(at({ entries: [closureDay(), code(1, day, 'sick', 'daily_target')] }))).toBe('sick')
    expect(trainingSkipReason(at({ entries: [closureDay(), code(1, day, 'training', 'daily_target', 600, 660)] }))).toBe('training')
  })
  it('a booking of an „Urlaub“ closure (or a Schließtag without the mark) still keeps it out', () => {
    expect(trainingSkipReason(at({ entries: [{ ...code(1, day, 'vacation', 'daily_target'), closureId: 3 }] }))).toBe('closure')
    expect(trainingSkipReason(at({ entries: [code(1, day, 'vacation', 'daily_target')] }))).toBe('leave')
    expect(trainingSkipReason(at({ entries: [{ ...code(1, day, 'closure_day', 'daily_target'), closureId: 3 }] }))).toBe('closure')
  })

  const schliesstag = code(1, day, 'closure_day', 'daily_target')
  it('hours: the day credits the Schließtag; the Fortbildung adds nothing (never twice)', () => {
    expect(computeDay(partTime, day, [schliesstag, training(false, 540, 960)])).toMatchObject({ target: 240, credit: 240, delta: 0 })
    expect(creditsTargetOnly([schliesstag, training(false, 540, 960)])).toBe(true)
  })
  it('hours: with „Ganze Dauer“ the course time counts instead of the Schließtag (9:00–16:00 → 6:30)', () => {
    expect(creditsFullDuration([schliesstag, training(true, 540, 960)])).toBe(true)
    expect(computeDay(partTime, day, [schliesstag, training(true, 540, 960)])).toMatchObject({ target: 240, credit: 390, delta: 150 })
    // Urlaub or Krank still decide the day.
    expect(computeDay(partTime, day, [code(1, day, 'vacation', 'daily_target'), training(true, 540, 960)]).credit).toBe(240)
  })
  it('hours: the tick wins whatever the Anrechnung of „Schließtag“ and „Fortbildung“ (Einstellungen → Codes)', () => {
    const timedClosure = code(1, day, 'closure_day', 'timed')
    const timedCourse = { ...code(1, day, 'training', 'timed', 540, 960), fullCredit: true }
    for (const cell of [[timedClosure, training(true, 540, 960)], [schliesstag, timedCourse], [timedClosure, timedCourse]]) {
      expect(creditsFullDuration(cell)).toBe(true)
      expect(computeDay(partTime, day, cell)).toMatchObject({ target: 240, credit: 390, delta: 150 })
    }
    // Without the tick the Schließtag still counts its daily target, a timed course beside it adds nothing.
    expect(computeDay(partTime, day, [timedClosure, training(false, 540, 960)]).credit).toBe(240)
    expect(computeDay(partTime, day, [schliesstag, code(1, day, 'training', 'timed', 540, 960)]).credit).toBe(240)
    // A whole Büro day still decides the day (only the Schließtag gives way).
    expect(creditsFullDuration([code(1, day, 'office', 'timed'), training(true, 540, 960)])).toBe(false)
  })
  it('hints: a timed Schließtag beside a full-credit course is no whole Büro day (stamps and course count, hints stay)', () => {
    const timedClosure = code(1, day, 'closure_day', 'timed')
    expect(wholeTimedDayDecides([timedClosure, training(true, 540, 960)])).toBe(false)
    expect(wholeTimedDayDecides([timedClosure])).toBe(true)
    expect(wholeTimedDayDecides([code(1, day, 'office', 'timed'), training(true, 540, 960)])).toBe(true)
    // An open stamp on that day is reported again; a whole Büro day still needs none.
    const open = [{ start: 420, end: null }]
    expect(timeWarnings(day, 1, [timedClosure, training(true, 540, 960)], open)).toContainEqual({ type: 'open_record', date: day, employeeId: 1 })
    expect(timeWarnings(day, 1, [code(1, day, 'office', 'timed')], open)).toEqual([])
  })

  const labelled = <T extends DomainEntry>(entry: T, label: string) => ({ ...entry, label })
  it('the cell shows only the course time; the Schließtag shows as the cell color only', () => {
    const cell = [labelled(schliesstag, 'Schließtag'), labelled(training(true, 540, 960), 'Fortbildung 9:00–16:00')]
    const shown = shownCellEntries(cell)
    expect(shown.map(entry => entry.label)).toEqual(['9:00–16:00'])
    expect(shown[0]!.closureDayTraining).toBe(true)
    expect(describeCell(shown)).toBe('9:00–16:00')
  })
  it('any other cell is shown as it is', () => {
    const plain = [labelled(training(false), 'Fortbildung 9:00–17:00')]
    expect(shownCellEntries(plain)).toEqual(plain)
    const untimed = [labelled(schliesstag, 'Schließtag'), labelled(code(1, day, 'training', 'daily_target'), 'Fortbildung')]
    expect(shownCellEntries(untimed)).toEqual(untimed)
    const withDuty = [labelled(schliesstag, 'Schließtag'), labelled(shift(1, day, 420, 540), '7:00–9:00')]
    expect(shownCellEntries(withDuty)).toEqual(withDuty)
  })
})

describe('„volle Dauer“ in the plan (PlanEntryChip) and the Codes settings', () => {
  const schliesstag = code(1, day, 'closure_day', 'daily_target')
  /** The chip notes of the cell's chips, as the plan shows them (shownCellEntries, then chipCreditNotes). */
  const notesOf = (cell: DomainEntry[]) => shownCellEntries(cell.map(entry => ({ ...entry, label: entry.codeKey ?? 'Dienst' }))).map(chipCreditNotes)
  it('a full-credit course shows „(volle Dauer)“ under its time, on a Schließtag also in the tooltip', () => {
    expect(notesOf([training(true)])).toEqual([{ mark: '(volle Dauer)', titleLines: [de.plan.fullCreditHint] }])
    const [shown] = shownCellEntries([{ ...schliesstag, label: 'Schließtag' }, { ...training(true, 480, 960), label: 'Fortbildung 8:00–16:00' }])
    expect(shown!.label).toBe('8:00–16:00')
    expect(chipCreditNotes(shown!)).toEqual({
      mark: '(volle Dauer)', titleLines: ['Fortbildung an einem Schließtag (volle Dauer)', de.plan.fullCreditHint],
    })
    // The tick counts with „tatsächliche Zeit“ too (also of the Schließtag), so the chip says it.
    expect(notesOf([{ ...code(1, day, 'training', 'timed', 480, 960), fullCredit: true }])[0]!.mark).toBe('(volle Dauer)')
    expect(notesOf([code(1, day, 'closure_day', 'timed'), training(true, 480, 960)])[0]!.mark).toBe('(volle Dauer)')
    // A duty beside it keeps its own chip without the mark.
    expect(notesOf([shift(1, day, 420, 480), training(true)]).map(notes => notes.mark)).toEqual([null, '(volle Dauer)'])
  })
  it('no „(volle Dauer)“ when Urlaub, Krank or a whole Büro day decides the day (it counts the daily target)', () => {
    for (const other of [code(1, day, 'vacation', 'daily_target'), code(1, day, 'sick', 'daily_target'), code(1, day, 'office', 'timed')]) {
      expect(notesOf([other, training(true)]).every(notes => notes.mark === null && notes.titleLines.length === 0)).toBe(true)
    }
  })
  it('without the tick nothing is added (on a Schließtag only its hint)', () => {
    expect(notesOf([training(false)])).toEqual([{ mark: null, titleLines: [] }])
    const [shown] = shownCellEntries([{ ...schliesstag, label: 'Schließtag' }, { ...training(false, 480, 960), label: 'Fortbildung 8:00–16:00' }])
    expect(chipCreditNotes(shown!)).toEqual({ mark: null, titleLines: ['Fortbildung an einem Schließtag'] })
    expect(notesOf([shift(1, day, 420, 795)])).toEqual([{ mark: null, titleLines: [] }])
  })
  it('the tick is offered on every Fortbildung, whatever its Anrechnung', () => {
    const codeDto = (key: 'training' | 'school', creditMode: 'daily_target' | 'timed') =>
      ({ id: 1, key, label: key, color: 'blue', creditMode, requiresTimes: false, sortOrder: 1 } as const)
    expect(allowsFullCredit(codeDto('training', 'daily_target'))).toBe(true)
    expect(allowsFullCredit(codeDto('training', 'timed'))).toBe(true)
    expect(allowsFullCredit(codeDto('school', 'daily_target'))).toBe(false)
  })
  it('changing the Anrechnung of Schließtag or Fortbildung warns first what it does, then asks as for any code', () => {
    expect(creditModeQuestion('closure_day')).toBe(`${de.settings.creditModeCodeWarning.closure_day} ${de.settings.creditModeConfirm}`)
    expect(creditModeQuestion('closure_day')).toContain('Empfohlen ist „Tagessoll“')
    expect(creditModeQuestion('training')).toContain('Das Häkchen gilt immer')
    expect(creditModeQuestion('office')).toBe(de.settings.creditModeConfirm)
  })
})
