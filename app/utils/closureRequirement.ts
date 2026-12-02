import type { EventVisibility } from '#shared/domain/calendarEvents'
import { trainingBreakError } from '#shared/domain/eventTraining'
import { formatTime, parseTime } from '#shared/domain/time'
import type { ClosureRequirementDto, ClosureRequirementInput } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * „Ist ein Pflichttermin“ in the closure form (create and edit): the fields as typed. The same checks as the Termin
 * dialog's Pflichttermin with „im Dienstplan eintragen“ (kind, time von–bis, optional break at least the legal one, „Für
 * wen gilt er?“); the server checks them again with the Termin's rules (closureRequirement.ts → calendar.ts).
 */
export interface ClosureRequirementForm {
  on: boolean
  title: string
  requirementTypeId: number | null
  start: string
  end: string
  breakStart: string
  breakEnd: string
  visibility: Exclude<EventVisibility, 'leaders'> | null
  groupIds: number[]
  employeeIds: number[]
  trainingFullCredit: boolean
  /** Days removed by hand to give back („wieder eintragen“), each as employeeId|date. */
  restore: string[]
}

const timeText = (minutes: number | null) => (minutes === null ? '' : formatTime(minutes))

/** The form for a closure: its linked Termin, or empty with the closure's label as title and „Ganze Dauer“ ticked. */
export function closureRequirementForm(requirement: ClosureRequirementDto | null, label: string): ClosureRequirementForm {
  if (!requirement) {
    return {
      on: false, title: label, requirementTypeId: null, start: '', end: '', breakStart: '', breakEnd: '', visibility: null,
      groupIds: [], employeeIds: [], trainingFullCredit: true, restore: [],
    }
  }
  return {
    on: true, title: requirement.title, requirementTypeId: requirement.requirementTypeId, start: timeText(requirement.start),
    end: timeText(requirement.end), breakStart: timeText(requirement.breakStart), breakEnd: timeText(requirement.breakEnd),
    visibility: requirement.visibility, groupIds: [...requirement.groupIds], employeeIds: [...requirement.employeeIds],
    trainingFullCredit: requirement.trainingFullCredit, restore: [],
  }
}

/** Empty = none; undefined = typed but not a valid time. */
const optionalTime = (value: string) => (value.trim() ? parseTime(value) ?? undefined : null)

/** The input to send, or the message of what is missing (in the Termin dialog's words). */
export function closureRequirementInput(form: ClosureRequirementForm): { input: ClosureRequirementInput } | { error: string } {
  if (!form.title.trim()) return { error: de.closures.requirementTitleRequired }
  if (form.requirementTypeId === null) return { error: de.eventRequirements.typeRequired }
  const start = optionalTime(form.start)
  const end = optionalTime(form.end)
  if (start === undefined || end === undefined) return { error: de.common.invalidTime }
  if (start === null || end === null || end <= start) return { error: de.eventTraining.timesRequired }
  const breakStart = optionalTime(form.breakStart)
  const breakEnd = optionalTime(form.breakEnd)
  if (breakStart === undefined || breakEnd === undefined) return { error: de.common.invalidTime }
  if ((breakStart === null) !== (breakEnd === null)) return { error: de.eventTraining.breakIncomplete }
  const breakError = trainingBreakError({ start, end }, { start: breakStart, end: breakEnd })
  if (breakError) return { error: de.errors[breakError] }
  if (form.visibility === null) return { error: de.eventRequirements.participantsRequired }
  if (form.visibility === 'groups' && form.groupIds.length === 0) return { error: de.calendar.pickGroups }
  if (form.visibility === 'employees' && form.employeeIds.length === 0) return { error: de.calendar.pickEmployees }
  return {
    input: {
      title: form.title.trim(), requirementTypeId: form.requirementTypeId, start, end, breakStart, breakEnd, visibility: form.visibility,
      groupIds: form.visibility === 'groups' ? form.groupIds : [], employeeIds: form.visibility === 'employees' ? form.employeeIds : [],
      trainingFullCredit: form.trainingFullCredit,
      ...(form.restore.length
        ? { restoreTraining: form.restore.map((key) => {
            const [id, date] = key.split('|')
            return { employeeId: Number(id), date: date ?? '' }
          }) }
        : {}),
    },
  }
}
