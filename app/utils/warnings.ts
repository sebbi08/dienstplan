// The plan's warnings: markers per cell and per day, and their texts. The texts are imported relative so a test can load
// this file.
import { cellKey } from '#shared/domain/cells'
import { addDays, weekday } from '#shared/domain/dates'
import type { MaternityWarning } from '#shared/domain/maternity'
import { formatDuration, formatTime } from '#shared/domain/time'
import type { Warning } from '#shared/domain/warnings'
import { restMinutes } from '#shared/domain/workingTimeLaw'
import type { YouthWarning } from '#shared/domain/youthProtection'
import { de } from '../locales/de'

export interface WarningIndex {
  byCell: Map<string, Warning[]>
  byDate: Map<string, Warning[]>
}

function push(map: Map<string, Warning[]>, key: string, warning: Warning) {
  map.set(key, [...(map.get(key) ?? []), warning])
}

export function indexWarnings(warnings: Warning[]): WarningIndex {
  const byCell = new Map<string, Warning[]>()
  const byDate = new Map<string, Warning[]>()
  for (const warning of warnings) {
    push(byDate, warning.date, warning)
    if (warning.type !== 'coverage' && warning.type !== 'edge' && warning.type !== 'staffing') push(byCell, cellKey(warning.employeeId, warning.date), warning)
  }
  return { byCell, byDate }
}

/** „Anna: 9:00 Std. – in der Schwangerschaft höchstens 8,5 Std. (§ 4 MuSchG)“ and the other rules of a Mutterschutz case. */
function maternityText(warning: MaternityWarning, name: string): string {
  const t = de.warnings.maternity
  switch (warning.rule) {
    case 'hours':
      // Never in the period after the birth: there any work is the hint „protected“.
      return t.hours(
        name, formatDuration(warning.value), warning.phase === 'breastfeeding' ? t.phases.breastfeeding : t.phases.pregnancy,
        (warning.limit / 60).toLocaleString('de-DE'),
      )
    case 'late':
      return t.late(name)
    case 'early':
      return t.early(name)
    case 'sunday':
      return t.sunday(name)
    case 'rest':
      return t.rest(name, formatDuration(warning.value))
    case 'average':
      return t.average(name, formatDuration(warning.value), de.months[Number(warning.date.slice(5, 7)) - 1]!)
    case 'doubleWeek':
      return t.doubleWeek(name, formatDuration(warning.value), String(warning.limit / 60))
    case 'protected':
      return warning.miscarriage ? t.protectedMiscarriage(name) : t.protected(name)
    case 'ban':
      return t.ban(name)
  }
}

/** „Anna: 9:00 Std. geplant – unter 18 höchstens 8 Std. am Tag (§ 8 JArbSchG)“ and the other rules of the JArbSchG. */
function youthText(warning: YouthWarning, name: string): string {
  const t = de.warnings.youth
  switch (warning.rule) {
    case 'hours':
      return t.hours(name, formatDuration(warning.value), (warning.limit / 60).toLocaleString('de-DE'))
    case 'week':
      return t.week(name, formatDuration(warning.value))
    case 'days':
      return t.days(name, warning.value)
    case 'early':
      return t.early(name, formatTime(warning.value))
    case 'late':
      return t.late(name, formatTime(warning.value))
    case 'saturday':
      return t.saturday(name)
    case 'sunday':
      return t.sunday(name)
    case 'holiday':
      return t.holiday(name)
    case 'rest':
      return t.rest(name, formatDuration(warning.value))
    case 'break':
      // 60 minutes from more than 6 hours of work, 30 from more than 4:30 h.
      return t.break(name, warning.value, warning.limit === 60 ? '6' : '4,5', warning.limit)
    case 'stretch':
      return t.stretch(name, formatDuration(warning.value))
    case 'schoolDay':
      return t.schoolDay(name)
    case 'schoolBefore':
      return t.schoolBefore(name, formatTime(warning.limit))
    case 'eve':
      return t.eve(name, formatTime(warning.value), `${warning.date.slice(8, 10)}.${warning.date.slice(5, 7)}.`)
    case 'examBan':
      return t.examBan(name)
  }
}

export function warningText(warning: Warning, names: Map<number, string>): string {
  switch (warning.type) {
    case 'missing_entry':
      return de.warnings.missingEntry(names.get(warning.employeeId) ?? '?')
    case 'coverage':
      // „Zeitraum besetzt“ names its weakest time; „Genau dieser Dienst“ counts the duties.
      return warning.gap
        ? de.warnings.coverageSpan(warning.label, warning.found, warning.required, formatTime(warning.gap.start), formatTime(warning.gap.end), warning.groupName)
        : de.warnings.coverage(warning.label, warning.found, warning.required, warning.groupName)
    case 'edge':
      return de.warnings.edge(warning.edge, formatTime(warning.time), warning.found, warning.required, warning.groupName, warning.careEnd)
    case 'target_gap':
      return de.warnings.targetGap(names.get(warning.employeeId) ?? '?', formatDuration(warning.missingMinutes))
    case 'open_record':
      return de.warnings.openRecord(names.get(warning.employeeId) ?? '?')
    case 'missing_record':
      return de.warnings.missingRecord(names.get(warning.employeeId) ?? '?')
    case 'break_rule':
      return de.warnings.breakRule(names.get(warning.employeeId) ?? '?')
    case 'record_on_absence':
      return de.warnings.recordOnAbsence(names.get(warning.employeeId) ?? '?')
    case 'long_absence_duty':
      return de.warnings.longAbsenceDuty(names.get(warning.employeeId) ?? '?')
    case 'training_conflict':
      return de.warnings.trainingConflict(names.get(warning.employeeId) ?? '?', `${formatTime(warning.start)}–${formatTime(warning.end)}`)
    case 'record_without_plan':
      return de.warnings.recordWithoutPlan(names.get(warning.employeeId) ?? '?')
    case 'max_hours':
      return de.warnings.maxHours(names.get(warning.employeeId) ?? '?', formatDuration(warning.minutes))
    case 'max_hours_recorded':
      return de.warnings.maxHoursRecorded(names.get(warning.employeeId) ?? '?', formatDuration(warning.minutes))
    case 'short_rest':
    case 'short_rest_recorded':
      // The rest starts on the day before the warning's day.
      return de.warnings.shortRest(
        names.get(warning.employeeId) ?? '?', formatDuration(restMinutes(warning.from, warning.to)),
        formatTime(warning.from), de.weekdaysShort[weekday(addDays(warning.date, -1))]!,
        formatTime(warning.to), de.weekdaysShort[weekday(warning.date)]!,
      )
    case 'long_stretch':
      return de.warnings.longStretch(names.get(warning.employeeId) ?? '?', formatDuration(warning.minutes))
    case 'child_sick_days':
      return warning.taken === null || warning.entitlement === null
        ? de.warnings.childSickDaysOver(names.get(warning.employeeId) ?? '?')
        : de.warnings.childSickDays(names.get(warning.employeeId) ?? '?', warning.taken, warning.entitlement)
    case 'maternity':
      return maternityText(warning, names.get(warning.employeeId) ?? '?')
    case 'work_limit':
      return de.warnings.workLimit(names.get(warning.employeeId) ?? '?')
    case 'youth':
      return youthText(warning, names.get(warning.employeeId) ?? '?')
    case 'youth_birth_year':
      return de.warnings.youth.birthYear(names.get(warning.employeeId) ?? '?')
    case 'youth_birthday':
      return de.warnings.youth.birthday(names.get(warning.employeeId) ?? '?')
    case 'staffing':
      return de.warnings.staffing(
        warning.groupName, formatTime(warning.from), formatTime(warning.to), warning.have, warning.need, warning.fachkraft,
      )
  }
}
