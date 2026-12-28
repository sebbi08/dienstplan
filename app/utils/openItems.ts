import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { IsoDate } from '#shared/domain/types'
import type { MyOpenItemsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { LEAVE_DECISIONS_LINK, SIGNATURES_PATH } from '~/utils/areaTabs'
import { attendanceLink } from '~/utils/eventRequirements'
import { formatDuration } from '#shared/domain/time'
import { formatDate } from '~/utils/format'

/** One line of „Offen für dich“: what is open (how many things), where it is done. */
export interface OpenItemLink {
  key: string
  label: string
  to: string
  icon: string
  count: number
}

/**
 * The lines of „Offen für dich“ in a fixed order (changed duties, then signatures and confirmations, the planners' and
 * senders' lines last); none for kinds with nothing open. Together they are everything the phone's one number counts.
 */
export function openItemLinks(items: MyOpenItemsDto, today: IsoDate = todayIso()): OpenItemLink[] {
  const t = de.openItems
  const { year, month } = parseIsoDate(today)
  const lines: (OpenItemLink | false)[] = [
    // Unread messages about changed duties: shown (with „Gelesen“) on „Mein Dienstplan“.
    items.changes > 0 && { key: 'changes', label: t.changes(items.changes), to: `/my/plan/${year}/${month}`, icon: 'i-lucide-bell', count: items.changes },
    items.sign > 0 && { key: 'sign', label: t.sign(items.sign, items.signOverdue), to: '/my/sign', icon: 'i-lucide-signature', count: items.sign },
    items.knowledge > 0 && { key: 'knowledge', label: t.knowledge(items.knowledge), to: '/documents?tab=knowledge#knowledge-open', icon: 'i-lucide-book-check', count: items.knowledge },
    items.selfAssessments > 0 && { key: 'self', label: t.selfAssessments(items.selfAssessments), to: '/my/talks', icon: 'i-lucide-clipboard-pen', count: items.selfAssessments },
    items.leaveNotice && { key: 'leaveNotice', label: t.leaveNotice, to: '/my/leave', icon: 'i-lucide-info', count: 1 },
    items.leaveDecisions > 0 && { key: 'leave', label: t.leaveDecisions(items.leaveDecisions), to: '/my/leave', icon: 'i-lucide-plane', count: items.leaveDecisions },
    items.requirements > 0 && { key: 'requirements', label: t.requirements(items.requirements), to: '/my/requirements', icon: 'i-lucide-calendar-check', count: items.requirements },
    // Planners: the open leave requests to decide (at the top of „Kalender & Urlaub“); senders: the facility's overdue
    // requests to sign.
    items.leaveToDecide > 0 && { key: 'leaveToDecide', label: t.leaveToDecide(items.leaveToDecide), to: LEAVE_DECISIONS_LINK, icon: 'i-lucide-calendar-range', count: items.leaveToDecide },
    items.signOverdueAll > 0 && { key: 'signOverdueAll', label: t.signOverdueAll(items.signOverdueAll), to: SIGNATURES_PATH, icon: 'i-lucide-file-clock', count: items.signOverdueAll },
    // Senders: what came back since they last opened Mitarbeitende → Unterschriften (opening it clears both).
    items.signReturned > 0 && { key: 'signReturned', label: t.signReturned(items.signReturned), to: SIGNATURES_PATH, icon: 'i-lucide-file-check', count: items.signReturned },
    items.signDeclined > 0 && { key: 'signDeclined', label: t.signDeclined(items.signDeclined), to: SIGNATURES_PATH, icon: 'i-lucide-file-x', count: items.signDeclined },
    // Leitung and Träger: Pflichttermin appointments whose attendance is still to be confirmed (opens the first one).
    !!items.attendance && { key: 'attendance', label: de.eventRequirements.openItem(items.attendance.count), to: attendanceLink(items.attendance), icon: 'i-lucide-user-check', count: items.attendance.count },
    // Leitung and Träger: each day stamped on Urlaub, until given back or acknowledged in the Zeiterfassung (opens the day).
    ...(items.vacationStamps ?? []).map((item) => {
      const { year: dayYear, month: dayMonth } = parseIsoDate(item.date)
      return {
        key: `vacationStamp-${item.employeeId}-${item.date}`, label: t.vacationStamp(item.name, formatDate(item.date), formatDuration(item.minutes)),
        to: `/admin/time?employee=${item.employeeId}&year=${dayYear}&month=${dayMonth}&date=${item.date}`, icon: 'i-lucide-plane', count: 1,
      }
    }),
  ]
  return lines.filter((line): line is OpenItemLink => line !== false)
}

/** „Offen (n)“ on the plan page: everything the card's lines count, added up (0 = the button is hidden). */
export function openItemsCount(links: readonly OpenItemLink[]): number {
  return links.reduce((sum, link) => sum + link.count, 0)
}

/** The phone's one line for „Offen für dich“: „6 Dinge zu erledigen“ (a tap shows the lines). */
export function openItemsLineText(links: readonly OpenItemLink[]): string {
  return de.openItems.line(openItemsCount(links))
}

/** The phone's menu button: „Menü (6)“ with the same count as „Offen für dich“ (plain „Menü“ while nothing is open). */
export function menuButtonLabel(links: readonly OpenItemLink[]): string {
  const count = openItemsCount(links)
  return count ? `${de.nav.menu} (${count})` : de.nav.menu
}
