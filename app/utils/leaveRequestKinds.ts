import { isDayAbsenceKind, LEAVE_REQUEST_KINDS } from '#shared/domain/leave'
import { formatDuration } from '#shared/domain/time'
import type { LeaveRequestKind, LeaveRequestPreviewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatNumber } from '~/utils/format'

/** „Was möchtest du beantragen?“ under „Mein Urlaub“: Urlaub, Überstundenfrei, Fortbildung, Schule. */
export const requestKindItems = LEAVE_REQUEST_KINDS.map(kind => ({ label: de.leaveRequests.kinds[kind], value: kind }))

/** The badge next to a request (lists, decisions): its kind, none for plain Urlaub. */
export function requestKindBadge(kind: LeaveRequestKind): string | null {
  return kind === 'vacation' ? null : de.leaveRequests.kinds[kind]
}

/** The hint under the kind: what ÜF, Fortbildung and Schule take instead of leave days (none for Urlaub). */
export function requestKindHint(kind: LeaveRequestKind): string | undefined {
  if (kind === 'overtime_off') return de.leaveRequests.kindHint
  return isDayAbsenceKind(kind) ? de.leaveRequests.dayKindHint : undefined
}

/**
 * The first line of the preview: „5 Arbeitstage, danach noch 25 Tage Urlaub“ (Urlaub), „2 Arbeitstage, 15:36 Std. vom
 * Stundenkonto“ (ÜF), „3 Arbeitstage, kein Urlaub“ (Fortbildung, Schule). The ÜF balance afterwards is a line of its own.
 */
export function previewLine(preview: LeaveRequestPreviewDto, kind: LeaveRequestKind): string {
  const parts = [de.leaveRequests.preview(preview.workdays)]
  if (isDayAbsenceKind(kind)) parts.push(de.leaveRequests.noLeave)
  if (preview.minutesTaken !== undefined) parts.push(de.leaveRequests.minutesTaken(formatDuration(preview.minutesTaken)))
  if (preview.availableAfter !== null) parts.push(de.leaveRequests.availableAfter(formatNumber(preview.availableAfter)))
  return parts.join(', ')
}
