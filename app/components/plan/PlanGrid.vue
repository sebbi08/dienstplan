<script setup lang="ts">
import { cellFillColor, cellKey, noteKey, shownCellEntries } from '#shared/domain/cells'
import { formatDuration, formatSignedDuration, formatTime } from '#shared/domain/time'
import { dayWarnings, type DayWarning } from '#shared/domain/warningList'
import { applyWarningRules } from '#shared/domain/warningRules'
import type { Warning } from '#shared/domain/warnings'
import type {
  CalendarEventDto, DayRowDto, EmployeeColumnDto, EntryDto, MonthPlanDto, NoteField, WarningRuleDto, WeekSummaryDto,
} from '#shared/types/api'
import { de } from '~/locales/de'
import { balanceClass, cellFillClasses } from '~/utils/colors'
import { pendingChangeText, releasedChangeText } from '~/utils/changes'
import { formatDate, formatDateTime, formatDayLong, formatDayShort } from '~/utils/format'
import { planBlocks } from '~/utils/groups'
import { busyCellKeys, isMarker } from '~/utils/helpOuts'
import { dayHoursText } from '~/utils/openingHours'
import { longAbsenceCells } from '~/utils/longAbsence'
import { parentalLeaveCells } from '~/utils/parentalLeave'
import { dayInfoLines } from '~/utils/planCompact'
import { PRINT_WIDTHS, type PrintPart } from '~/utils/planPrint'
import { gridStep, quickEntryHandlers, rovingStop } from '~/utils/quickEntry'
import { templateUseHint } from '~/utils/templateUses'
import { indexWarnings, warningText } from '~/utils/warnings'
import { ruleText } from '~/utils/warningRules'

const props = defineProps<{
  plan: MonthPlanDto
  selected?: Set<string>
  editable?: boolean
  selectedDate?: string | null
  /** The print view: helper columns say "(Aushilfe)", help-outs elsewhere are plain text. */
  print?: boolean
  /** The group chosen above the plan: only its block is shown, plus the Springer and helpers (null = all). */
  groupFilter?: number | null
  /** The recorded times as plain text, not as links to the time records (the plan editor at the tablet, which has none). */
  plainActuals?: boolean
  /** The appointments in Info 1 open on click (whoever manages the calendar; never in print). */
  eventsEditable?: boolean
  /**
   * „Info-Spalten ausblenden“: no Info columns; a day with Info texts or appointments gets a small marker at its date that
   * shows them.
   */
  infoHidden?: boolean
  /**
   * The print view's part of a plan split for the page (planPrint.ts): only these columns, the Info columns only in the
   * last part; `printZoom` < 1: the part is printed at its fixed width, scaled down to the page.
   */
  printPart?: PrintPart | null
  printZoom?: number
  /** Saves an Info text (editable); tells whether it worked, so the field keeps the typed text when it did not. */
  saveNote?: (date: string, field: NoteField, value: string) => Promise<boolean>
}>()
const emit = defineEmits<{
  cellClick: [employeeId: number, date: string, event: MouseEvent]
  /** A date (or its Info marker) was clicked: the day overview opens; `trigger` gets the focus back when it closes. */
  dateClick: [date: string, trigger: HTMLElement | null]
  removeEntry: [id: number]
  editEntry: [entry: EntryDto]
  saveWeek: [weekStart: string]
  applyWeek: [weekStart: string]
  removeHelper: [helpOutId: number, name: string]
  sickLeave: [employeeId: number, date: string]
  /** A warning was acknowledged or taken back, or a rule „Immer ausblenden…“ made: the plan reloads. */
  warningsChanged: []
  /** Double click, long press, Enter or F2 on an editable cell: the quick time entry opens at `cell`. */
  quickEntry: [employeeId: number, date: string, cell: HTMLElement, afterDoubleClick: boolean]
  /** An appointment in Info 1 was clicked (eventsEditable). */
  eventClick: [event: CalendarEventDto]
}>()

/**
 * The quick time entry fits a cell the editor can enter a special shift into: not a helper's day in another plan, not a
 * day helping out elsewhere (only absences go there), never in the print view.
 */
const quickEntryAllowed = (cell: { busy: boolean; marker: unknown }) => !!props.editable && !props.print && !cell.busy && !cell.marker
const quick = quickEntryHandlers<{ employeeId: number; date: string }>(
  ({ employeeId, date }, element, afterDoubleClick) => emit('quickEntry', employeeId, date, element, afterDoubleClick),
  ({ employeeId, date }, key) => {
    const next = gridStep(quickGrid.value, cellKey(employeeId, date), key)
    if (next) scroller.value?.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus()
  },
)
/** The cell focused last: the grid's one tab stop (roving tabindex), so Tab leaves the grid in one step. */
const focusedCell = ref<string | null>(null)

/** A timed entry in an already selected cell opens the edit dialog on click; the first click selects the cell. */
function isEntryEditable(key: string, entry: EntryDto): boolean {
  return !!props.editable && !!props.selected?.has(key) && entry.start !== null
}

function onEntryClick(key: string, entry: EntryDto, event: MouseEvent) {
  if (!isEntryEditable(key, entry) || event.shiftKey || event.ctrlKey || event.metaKey) return
  event.stopPropagation()
  // The stored entry, not its shown form (a Fortbildung on a Schließtag shows only its time).
  emit('editEntry', props.plan.entries.find(candidate => candidate.id === entry.id) ?? entry)
}

// Own scroll area sized to end at the window bottom, so the page does not scroll as well.
const scroller = ref<HTMLElement | null>(null)
const gridMaxHeight = useFitToViewport(scroller)

const NOTE_FIELDS: NoteField[] = ['info1', 'info2']
const employeeNames = computed(() => new Map(props.plan.employees.map(employee => [employee.id, employee.name])))

/**
 * Columns in blocks (see planBlocks): each group's members and then its "anwesend" column, the Springer, the helpers.
 * Without groups there is one block of all employees, no header row above the names and no attendance column.
 */
type Column = ({ kind: 'employee'; employee: EmployeeColumnDto } | { kind: 'attendance'; groupId: number }) & { block: string; label: string | null }
const blocks = computed(() => planBlocks(props.plan, props.groupFilter ?? null))
const showBlocks = computed(() => props.plan.groups.length > 0)
/** The print view's part (printPart): only its columns; on screen all of them. */
const part = computed(() => (props.print ? props.printPart ?? null : null))
const columns = computed((): Column[] => {
  const all = blocks.value.flatMap(block => [
    ...block.employees.map(employee => ({ kind: 'employee' as const, employee, block: block.key, label: block.label })),
    ...(block.groupId !== null ? [{ kind: 'attendance' as const, groupId: block.groupId, block: block.key, label: block.label }] : []),
  ])
  return part.value ? all.slice(part.value.from, part.value.to) : all
})
/** The block names above the shown columns (a block split between two printed parts is named in both). */
const blockHeaders = computed(() => {
  const headers: { key: string; label: string | null; span: number }[] = []
  for (const column of columns.value) {
    const last = headers.at(-1)
    if (last?.key === column.block) last.span += 1
    else headers.push({ key: column.block, label: column.label, span: 1 })
  }
  return headers
})
/** Info 1 and Info 2: not when hidden („Info-Spalten ausblenden“, on screen) and not in a printed part before the last. */
const showInfo = computed(() => (props.print ? part.value?.withInfo ?? true : !props.infoHidden))
/** The cell after the KW and total rows' columns: Info 1 and Info 2, as far as they are shown. */
const trailingSpan = computed(() => (showInfo.value ? 2 : 0))
/** Printed: fixed column widths (planPrint.ts); a part wider than the page keeps them and is scaled down (printZoom). */
const printWidths = PRINT_WIDTHS
const printStyle = computed(() => {
  if (!props.print) return undefined
  const zoom = props.printZoom ?? 1
  return { '--print-zoom': String(zoom), '--print-width': zoom < 1 && part.value ? `${part.value.width}px` : '100%' }
})
const groupNames = computed(() => new Map(props.plan.groups.map(group => [group.id, group.name])))
const homeGroups = computed(() => new Map(props.plan.employees.map(employee => [employee.id, employee.groupId ?? null])))
/** The group a duty counts for when it is not the person's home group ("→ Mäuse"); null otherwise. */
function groupTag(entry: EntryDto): string | null {
  if (entry.groupId === null || entry.groupId === homeGroups.value.get(entry.employeeId)) return null
  return groupNames.value.get(entry.groupId) ?? null
}
/**
 * „Immer ausblenden…“: the facility's rules hide matching warnings from the cells and the day's icon; the day's popover
 * names them under „n Warnungen durch Regeln ausgeblendet“ (and PlanHiddenWarnings below the plan all of the month's). A
 * day with only hidden warnings gets a small grey marker instead of the triangle. A warning worse than when its rule hid
 * it shows again, marked „trotz Regel angezeigt“.
 */
const warningRuleList = computed(() => props.plan.admin?.warningRules ?? [])
const ruled = computed(() => applyWarningRules(props.plan.admin?.warnings ?? [], warningRuleList.value))
const warnings = computed(() => indexWarnings(ruled.value.shown))
const worseWarnings = computed(() => new Set(ruled.value.worse.map(({ warning }) => warning)))
const hiddenByDate = computed(() => {
  const map = new Map<string, { warning: Warning; rule: WarningRuleDto; key: string; text: string; ruleText: string }[]>()
  ruled.value.hidden.forEach(({ warning, rule }, index) => map.set(warning.date, [...(map.get(warning.date) ?? []), {
    warning, rule, key: `hidden-${index}`, text: warningText(warning, employeeNames.value), ruleText: de.warningRules.hiddenBy(ruleText(rule, formatDate)),
  }]))
  return map
})
/** The day whose popover shows its hidden warnings (a day with only hidden ones shows them anyway). */
const hiddenOpen = ref<string | null>(null)
const hiddenListId = useId()
/** „Immer ausblenden…“ of a warning of a day's popover (`rule`: the rule of a hidden warning, to edit or delete). */
const ruleDialog = reactive<{ open: boolean; warning: Warning | null; rule: WarningRuleDto | null }>({ open: false, warning: null, rule: null })
function openRuleDialog(warning: Warning, rule: WarningRuleDto | null = null) {
  Object.assign(ruleDialog, { open: true, warning, rule })
}

/**
 * „Zur Kenntnis genommen“ in the popover of a day's warning icon (Leitung and Träger: plan.admin). An acknowledged warning
 * stays in the popover, greyed, until its values change; the icon turns grey when all of the day's are acknowledged.
 */
const warningAcks = computed(() => new Map((props.plan.admin?.warningAcks ?? []).map(ack => [ack.key, ack])))
const ackSignatures = computed(() => new Map([...warningAcks.value].map(([key, ack]) => [key, ack.signature])))
const { busy: ackBusy, run: runAck } = useBusyAction()

async function changeAck(item: DayWarning) {
  const done = await runAck(() => (item.acknowledged
    ? $fetch<{ ok: boolean }>('/api/plan/warning-acks', { method: 'DELETE', body: { keys: [item.key] } })
    : $fetch<{ ok: boolean }>('/api/plan/warning-acks', { method: 'POST', body: { items: [{ key: item.key, signature: item.signature }] } })))
  if (done) emit('warningsChanged')
}

function acknowledgedTitle(item: DayWarning): string | undefined {
  const ack = item.acknowledged ? warningAcks.value.get(item.key) : undefined
  return ack ? de.warnings.acknowledgedBy(ack.byName, formatDateTime(ack.at)) : undefined
}

/** Helper columns ("Aushilfe aus …"): no overtime rows; removable while they hold no entries. */
const helperColumns = computed(() => new Set(props.plan.employees.filter(employee => employee.helpFrom).map(employee => employee.id)))
const helpOutIds = computed(() => new Map((props.plan.admin?.helpers ?? []).map(helper => [helper.employeeId, helper.helpOutId])))
/** Helpers whose home facility is not (any more) paired with this one: their column stays, marked „nicht freigegeben“. */
const unpairedHelpers = computed(() => new Set((props.plan.admin?.helpers ?? []).filter(helper => !helper.paired).map(helper => helper.employeeId)))
const withEntries = computed(() => new Set(props.plan.entries.map(entry => entry.employeeId)))
function removableHelpOut(employeeId: number): number | null {
  if (!props.editable || withEntries.value.has(employeeId)) return null
  return helpOutIds.value.get(employeeId) ?? null
}
/** The working days of a full Elternzeit: „Elternzeit“ or „abwesend“ (no stored entry, see MonthPlanDto.parentalLeave). */
const parentalLeave = computed(() => parentalLeaveCells(props.plan))
/** The working days of a long absence without an entry: the reason or „abwesend“ (no stored entry, see MonthPlanDto.longAbsence). */
const longAbsence = computed(() => longAbsenceCells(props.plan))
/** Helper days that belong to another plan: "belegt", not selectable. */
const busy = computed(() => busyCellKeys(props.plan))

function onCellClick(cell: { busy: boolean; employeeId: number }, date: string, event: MouseEvent) {
  // The click after a long press opened the quick time entry; it does not select again.
  if (quick.consumeClick()) return
  if (!cell.busy) emit('cellClick', cell.employeeId, date, event)
}

/** A help-out elsewhere is one read-only chip: "Aushilfe in …" with the times of its entries. */
function markerOf(cellEntries: EntryDto[]): { facility: string; lines: string[] } | null {
  const markers = cellEntries.filter(entry => isMarker(entry, props.plan.facilityId))
  if (markers.length === 0) return null
  return {
    facility: props.plan.facilityNames[markers[0]!.helpFacilityId!] ?? '?',
    lines: markers.map(entry => (entry.kind === 'break' ? de.plan.breakEntry(entry.label.slice(1, -1)) : entry.label)),
  }
}

const entriesByCell = computed(() => {
  const map = new Map<string, EntryDto[]>()
  for (const entry of props.plan.entries) {
    const key = cellKey(entry.employeeId, entry.date)
    map.set(key, [...(map.get(key) ?? []), entry])
  }
  return map
})

const weekByLastDay = computed(() => {
  const map = new Map<string, WeekSummaryDto>()
  for (const week of props.plan.admin?.weeks ?? []) {
    const last = props.plan.days.filter(day => day.date >= week.weekStart && day.date <= week.weekEnd).at(-1)
    if (last) map.set(last.date, week)
  }
  return map
})

/**
 * "Im Dienst erkrankt" as tooltip of a marked cell; managers only (the markers come with plan.admin) and never in the
 * print view.
 */
function sickLeaveText(key: string): string | undefined {
  const mark = props.print ? undefined : props.plan.admin?.sickLeaves[key]
  if (!mark) return undefined
  return de.sickLeave.tooltip(mark.leftAt === null ? null : formatTime(mark.leftAt)) + (mark.note ? ` · ${mark.note}` : '')
}

function joinLines(lines: (string | undefined)[]): string | undefined {
  return lines.filter(Boolean).join('\n') || undefined
}

/** Orange frames mark changes on screen only; the printout shows the plan without them. */
function markClass(item: { pending: boolean; changed: boolean }): string {
  if (item.pending) return 'outline-2 -outline-offset-2 outline-dashed outline-orange-500 print:outline-none'
  return item.changed ? 'outline-2 -outline-offset-2 outline-orange-400 print:outline-none' : ''
}

/** Admin-only, under each name: balance today and the balance at the end of the shown month with all its planned shifts. */
const headerBalances = computed(() => new Map((props.plan.admin?.balances ?? []).map(balance => [balance.employeeId, [
  { label: de.plan.headerToday, hint: de.plan.balanceTodayHint, minutes: balance.today },
  { label: de.plan.headerPlanned, hint: de.plan.balancePlannedHint, minutes: balance.monthEnd },
]])))

/**
 * Admin-only month footer: carry-over, this month's difference and the resulting total per employee (not in a printout
 * without „Stunden mitdrucken“: the server sends no balances then).
 */
const totals = computed(() => {
  const balances = props.plan.admin?.balances
  if (!balances?.length) return []
  const byEmployee = new Map(balances.map(balance => [balance.employeeId, balance]))
  const column = (pick: (carry: number, total: number) => number) => columns.value.map((column) => {
    if (column.kind === 'attendance' || helperColumns.value.has(column.employee.id)) return null
    const balance = byEmployee.get(column.employee.id)
    return balance ? pick(balance.previousMonthEnd, balance.monthEnd) : 0
  })
  return [
    { label: de.plan.totalsCarryOver, values: column(carry => carry) },
    { label: de.plan.totalsMonth, values: column((carry, total) => total - carry) },
    { label: de.plan.totalsTotal, values: column((_, total) => total) },
  ]
})

const columnCount = computed(() => columns.value.length + 1 + trailingSpan.value)

/**
 * A blank separator row closes every week (after its KW row for admins, after Sunday for observers and in a printout
 * without „Stunden mitdrucken“, which has no KW rows), except at month end.
 */
function endsWeek(row: { day: DayRowDto; week: unknown }, index: number): boolean {
  if (index === rows.value.length - 1) return false
  return props.plan.admin?.weeks.length ? row.week !== null : row.day.weekday === 6
}

/**
 * The sticky date column covers what scrolls under it: in a table with collapsed borders a cell's background leaves out
 * the borders, so red break times and orange change frames showed through its edges while scrolling sideways. A layer
 * behind the cell's content, a little larger than the cell, with its background and border closes the gaps (on screen).
 */
const STICKY_COVER = 'before:pointer-events-none before:absolute before:-inset-y-px before:-right-px before:-left-1 before:-z-10 before:border before:border-gray-200 before:bg-inherit print:before:hidden'

function rowClass(day: DayRowDto): string {
  if (day.holidayKey || day.closureLabel) return 'bg-blue-50'
  return day.isWeekend ? 'bg-gray-100 text-gray-500' : 'bg-white'
}

const rows = computed(() => props.plan.days.map((day) => {
  const cells = columns.value.map((column) => {
    if (column.kind === 'attendance') {
      const count = props.plan.attendance[column.groupId]?.[day.date] ?? 0
      // Nothing on free days nobody works.
      const quiet = count === 0 && (day.isWeekend || Boolean(day.holidayKey) || Boolean(day.closureLabel))
      return {
        kind: 'attendance' as const, key: `attendance-${column.groupId}`, count: quiet ? null : count,
        // The group's own opening hours of the day, small beside its count.
        hours: dayHoursText(day.groupOpening[column.groupId]), groupName: groupNames.value.get(column.groupId) ?? '',
      }
    }
    const employee = column.employee
    const key = cellKey(employee.id, day.date)
    const cellWarnings = warnings.value.byCell.get(key) ?? []
    const gap = cellWarnings.find(warning => warning.type === 'target_gap')
    const pending = props.plan.admin?.pendingChanges[key]
    const cellEntries = entriesByCell.value.get(key) ?? []
    const marker = markerOf(cellEntries)
    const sickLeave = sickLeaveText(key)
    return {
      kind: 'employee' as const,
      key,
      employeeId: employee.id,
      busy: busy.value.has(key),
      quick: quickEntryAllowed({ busy: busy.value.has(key), marker }),
      marker,
      // A Fortbildung on a Schließtag shows only its time, the Schließtag only as the cell color (shownCellEntries).
      entries: marker ? [] : shownCellEntries(cellEntries),
      changed: Boolean(props.plan.changes[key]),
      pending: Boolean(pending),
      missing: cellWarnings.some(warning => warning.type === 'missing_entry'),
      fill: marker ? null : cellFillColor(cellEntries),
      gapMinutes: gap?.type === 'target_gap' ? gap.missingMinutes : null,
      actual: props.plan.admin?.actuals[key] ?? null,
      sickLeave,
      parentalLeave: parentalLeave.value.get(key) ?? null,
      longAbsence: longAbsence.value.get(key) ?? null,
      title: joinLines([
        sickLeave,
        longAbsence.value.has(key) && !props.print ? (cellEntries.length ? de.longAbsence.planLeaveHint : de.longAbsence.planCellHint) : undefined,
        parentalLeave.value.get(key) === de.parentalLeave.planLabel && !props.print ? de.parentalLeave.planHint : undefined,
        busy.value.has(key) && !props.print ? de.plan.helperBusyHint : undefined,
        marker && props.editable ? de.plan.markerHint : undefined,
        pendingChangeText(pending),
        releasedChangeText(props.plan.changes[key]),
        ...cellWarnings.map(warning => warningText(warning, employeeNames.value)),
      ]),
    }
  })
  const notes = NOTE_FIELDS.map((field) => {
    const key = noteKey(field, day.date)
    const notePending = props.plan.admin?.pendingChanges[key]
    return {
      field,
      value: day[field],
      changed: Boolean(props.plan.changes[key]),
      pending: Boolean(notePending),
      title: joinLines([pendingChangeText(notePending), releasedChangeText(props.plan.changes[key])]),
    }
  })
  const dayWarningList = warnings.value.byDate.get(day.date) ?? []
  const week = weekByLastDay.value.get(day.date)
  const templateUse = week ? templateUseHint(week) : null
  return {
    day,
    cells,
    notes,
    // With the Info columns hidden: what they hold, for the marker at the date.
    infoLines: props.infoHidden && !props.print ? dayInfoLines(day) : [],
    warnings: dayWarnings(dayWarningList, ackSignatures.value),
    hidden: hiddenByDate.value.get(day.date) ?? [],
    warningTitle: joinLines(dayWarningList.map(warning => warningText(warning, employeeNames.value))),
    week: week
      ? {
          number: week.weekNumber,
          start: week.weekStart,
          templateName: week.templateName,
          // On screen the use hint names the template already when it filled the week last (the mark stays for a saved
          // week); the hint is not printed, so the printout keeps the mark.
          templateMarkPrintOnly: Boolean(templateUse) && week.templateUses[0]?.templateName === week.templateName,
          templateUse,
          // Helpers' hours count in their home facility: their column stays empty. A group's template name stands
          // in its attendance column (the facility's template name in the KW column).
          totals: columns.value.map(column => (column.kind === 'attendance'
            ? { key: `attendance-${column.groupId}`, total: null, templateName: week.templateNames[String(column.groupId)] ?? null }
            : {
                key: `employee-${column.employee.id}`,
                templateName: null,
                total: helperColumns.value.has(column.employee.id)
                  ? null
                  : week.totals.find(total => total.employeeId === column.employee.id)
                    ?? { employeeId: column.employee.id, target: 0, credit: 0, delta: 0 },
              })),
        }
      : null,
  }
}))

/** Days × columns of the cells with the quick entry (null elsewhere), for the arrow keys and the tab stop. */
const quickGrid = computed(() => rows.value.map(row => row.cells.map(cell => (cell.kind === 'employee' && cell.quick ? cell.key : null))))
const tabStop = computed(() => rovingStop(quickGrid.value, focusedCell.value))
</script>

<template>
  <!-- Own scroll area so the name row (top) and the date column (left) stay visible while scrolling. -->
  <div
    ref="scroller" class="max-h-(--grid-max-h) overflow-auto rounded-lg ring-1 ring-gray-200 max-md:pr-2 print:max-h-none print:pr-0 print:overflow-visible print:ring-0 print:[zoom:var(--print-zoom)]"
    :style="{ '--grid-max-h': gridMaxHeight ?? 'calc(100dvh - 10rem)', ...printStyle }"
  >
    <table class="w-full border-collapse text-sm print:w-(--print-width) print:table-fixed">
      <!-- Printed: fixed widths, so the plan's width is known (planPrint.ts) and long texts wrap inside their column (the
           warning icon at the date is not printed). -->
      <colgroup v-if="print">
        <col :style="{ width: `${printWidths.date}px` }">
        <col v-for="(column, index) in columns" :key="index" :style="{ width: `${column.kind === 'attendance' ? printWidths.attendance : printWidths.employee}px` }">
        <template v-if="showInfo">
          <col :style="{ width: `${printWidths.info}px` }">
          <col :style="{ width: `${printWidths.info}px` }">
        </template>
      </colgroup>
      <thead class="sticky top-0 z-20 bg-gray-100 text-xs text-gray-600 shadow-[0_1px_0_var(--color-gray-300)] print:static print:table-header-group print:shadow-none">
        <!-- With groups: the block names above the names; date and info columns span both rows. -->
        <tr v-if="showBlocks">
          <th rowspan="2" :class="STICKY_COVER" class="sticky left-0 z-30 w-28 border border-gray-200 bg-gray-100 px-2 py-1 text-left">{{ de.plan.date }}</th>
          <th
            v-for="block in blockHeaders" :key="block.key" :colspan="block.span"
            class="border border-gray-300 bg-gray-200 px-2 py-1 text-center text-sm font-semibold text-gray-800"
          >
            {{ block.label }}
          </th>
          <template v-if="showInfo">
            <th rowspan="2" class="border border-gray-200 bg-gray-100 px-2 py-1">{{ de.plan.info1 }}</th>
            <th rowspan="2" class="border border-gray-200 bg-gray-100 px-2 py-1">{{ de.plan.info2 }}</th>
          </template>
        </tr>
        <tr>
          <th v-if="!showBlocks" :class="STICKY_COVER" class="sticky left-0 z-30 w-28 border border-gray-200 bg-gray-100 px-2 py-1 text-left">{{ de.plan.date }}</th>
          <template v-for="column in columns" :key="column.kind === 'employee' ? column.employee.id : `attendance-${column.groupId}`">
            <th
              v-if="column.kind === 'attendance'" class="w-14 border border-gray-200 bg-gray-100 px-1 py-1 font-normal whitespace-nowrap italic"
              :title="de.groups.presentHint"
            >
              {{ de.groups.present }}
            </th>
            <th v-else class="min-w-28 border border-gray-200 bg-gray-100 px-2 py-1 print:min-w-0 print:break-words">
              <div>{{ column.employee.name }}</div>
              <template v-if="column.employee.helpFrom">
                <div v-if="print" class="font-normal">{{ de.plan.helperPrint }}</div>
                <div v-else class="whitespace-nowrap font-normal text-gray-500">
                  {{ de.plan.helperFrom(column.employee.helpFrom) }}
                  <span v-if="unpairedHelpers.has(column.employee.id)" class="ml-1 rounded bg-amber-100 px-1 text-xs font-medium text-amber-800" :title="de.helpoutPairs.notPairedTitle">
                    {{ de.helpoutPairs.notPairedBadge }}
                  </span>
                  <button
                    v-if="removableHelpOut(column.employee.id) !== null" type="button"
                    class="ml-1 align-middle text-gray-400 hover:text-red-600 print:hidden"
                    :title="de.plan.removeHelper" :aria-label="de.plan.removeHelper"
                    @click="emit('removeHelper', removableHelpOut(column.employee.id)!, column.employee.name)"
                  >
                    <UIcon name="i-lucide-user-minus" />
                  </button>
                </div>
              </template>
              <template v-if="headerBalances.has(column.employee.id)">
                <div
                  v-for="line in headerBalances.get(column.employee.id)" :key="line.label"
                  class="whitespace-nowrap font-normal print:whitespace-normal" :title="line.hint"
                >
                  <span class="text-gray-500">{{ line.label }}</span>
                  <span class="ml-1 whitespace-nowrap" :class="balanceClass(line.minutes)">{{ formatSignedDuration(line.minutes) }} h</span>
                </div>
              </template>
            </th>
          </template>
          <template v-if="!showBlocks">
            <template v-if="showInfo">
              <th class="border border-gray-200 bg-gray-100 px-2 py-1">{{ de.plan.info1 }}</th>
              <th class="border border-gray-200 bg-gray-100 px-2 py-1">{{ de.plan.info2 }}</th>
            </template>
          </template>
        </tr>
      </thead>
      <tbody>
        <template v-for="(row, index) in rows" :key="row.day.date">
          <!-- Printed across pages, a day (and its KW row) is never cut in half; the name rows repeat on each page. -->
          <tr :class="[rowClass(row.day), 'break-inside-avoid']" :data-date="row.day.date">
            <td
              class="sticky left-0 z-10 border border-gray-200 px-2 py-1 align-top print:overflow-hidden print:whitespace-nowrap"
              :class="[rowClass(row.day), STICKY_COVER, selectedDate === row.day.date ? 'outline-2 -outline-offset-2 outline-sky-500' : '']"
            >
              <span class="inline-flex items-center gap-1 whitespace-nowrap">
                <button type="button" data-day-button class="text-left font-medium hover:underline" @click="emit('dateClick', row.day.date, $event.currentTarget as HTMLElement | null)">
                  {{ formatDayShort(row.day.date, row.day.weekday) }}
                </button>
                <!-- The day's warnings (Leitung and Träger) right beside the date, so they stay in view with the sticky date
                     column: red while one is open, grey when all are acknowledged. The print view only shows the icon (not
                     printed on paper); on the plan a click (or tap) opens the day's warnings. A day with only warnings hidden by
                     rules gets a small grey marker instead (not in the print view), which opens the same popover. -->
                <template v-if="plan.admin && (row.warnings.state !== 'none' || (row.hidden.length && !print))">
                  <UIcon
                    v-if="print" name="i-lucide-triangle-alert" :title="row.warningTitle" class="size-4 shrink-0 print:hidden"
                    :class="row.warnings.state === 'open' ? 'text-red-600' : 'text-gray-400'"
                  />
                  <!-- Below the icon (above when there is more room): beside it, the popover would not fit a phone's width; never
                       taller than the room it has (it scrolls). -->
                  <UPopover v-else :content="{ side: 'bottom', align: 'start', collisionPadding: 8 }">
                    <button
                      v-if="row.warnings.state !== 'none'"
                      type="button" data-warning-button class="inline-flex rounded hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-500 print:hidden"
                      :class="row.warnings.state === 'open' ? 'text-red-600' : 'text-gray-400'"
                      :title="row.warningTitle" :aria-label="de.warnings.dayButton(formatDayLong(row.day.date, row.day.weekday))"
                    >
                      <UIcon name="i-lucide-triangle-alert" class="size-4" />
                    </button>
                    <button
                      v-else
                      type="button" data-hidden-warnings-button class="inline-flex rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus-visible:outline-2 focus-visible:outline-sky-500 print:hidden"
                      :title="de.warningRules.hiddenCount(row.hidden.length)"
                      :aria-label="de.warningRules.hiddenMarker(row.hidden.length, formatDayLong(row.day.date, row.day.weekday))"
                    >
                      <UIcon name="i-lucide-eye-off" class="size-3.5" />
                    </button>
                    <template #content>
                      <div class="max-h-[min(70dvh,var(--reka-popover-content-available-height,70dvh))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-3 text-left text-sm whitespace-normal">
                        <h3 class="mb-2 font-semibold">{{ de.warnings.dayTitle(formatDayLong(row.day.date, row.day.weekday)) }}</h3>
                        <ul v-if="row.warnings.items.length" class="space-y-2">
                          <li
                            v-for="item in row.warnings.items" :key="item.key"
                            :class="item.acknowledged ? 'text-gray-400' : 'text-gray-800'" :title="acknowledgedTitle(item)"
                          >
                            <p>{{ warningText(item.warning, employeeNames) }}</p>
                            <p v-if="worseWarnings.has(item.warning)" class="mt-0.5 flex items-start gap-1 text-xs text-amber-700">
                              <UIcon name="i-lucide-eye" class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                              {{ de.warningRules.worse }}
                            </p>
                            <div class="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
                              <UButton
                                size="xs" color="neutral" variant="link" icon="i-lucide-eye-off" :disabled="ackBusy" :title="de.warningRules.hideHint"
                                @click="openRuleDialog(item.warning)"
                              >
                                {{ de.warningRules.hide }}
                              </UButton>
                              <UButton
                                v-if="item.acknowledged" size="xs" color="neutral" variant="link" :disabled="ackBusy"
                                @click="changeAck(item)"
                              >
                                {{ de.warnings.undo }}
                              </UButton>
                              <UButton
                                v-else size="xs" color="neutral" variant="outline" icon="i-lucide-check" :disabled="ackBusy"
                                :title="de.warnings.acknowledgeHint" @click="changeAck(item)"
                              >
                                {{ de.warnings.acknowledge }}
                              </UButton>
                            </div>
                          </li>
                        </ul>
                        <!-- Warnings hidden by a rule „Immer ausblenden…“: one line, opened on demand (at once on a day with only
                             hidden ones), grey with their rule, which „Regel bearbeiten…“ opens to change or delete. -->
                        <div
                          v-if="row.hidden.length" class="text-xs text-gray-500"
                          :class="row.warnings.items.length ? 'mt-3 border-t border-gray-200 pt-2' : ''"
                        >
                          <button
                            v-if="row.warnings.items.length"
                            type="button" class="inline-flex items-center gap-1 rounded hover:underline focus-visible:outline-2 focus-visible:outline-sky-500"
                            :aria-expanded="hiddenOpen === row.day.date" :aria-controls="`${hiddenListId}-${row.day.date}`"
                            :title="hiddenOpen === row.day.date ? de.warningRules.hiddenHide : de.warningRules.hiddenShow"
                            @click="hiddenOpen = hiddenOpen === row.day.date ? null : row.day.date"
                          >
                            <UIcon :name="hiddenOpen === row.day.date ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4" aria-hidden="true" />
                            {{ de.warningRules.hiddenCount(row.hidden.length) }}
                          </button>
                          <p v-else class="inline-flex items-center gap-1">
                            <UIcon name="i-lucide-eye-off" class="size-3.5" aria-hidden="true" />
                            {{ de.warningRules.hiddenCount(row.hidden.length) }}
                          </p>
                          <ul
                            v-show="hiddenOpen === row.day.date || !row.warnings.items.length" :id="`${hiddenListId}-${row.day.date}`"
                            class="mt-1 space-y-1 pl-5 text-gray-400"
                          >
                            <li v-for="item in row.hidden" :key="item.key">
                              <p>{{ item.text }}</p>
                              <p class="italic">{{ item.ruleText }}</p>
                              <UButton
                                size="xs" color="neutral" variant="link" icon="i-lucide-pencil" class="px-0" :disabled="ackBusy"
                                @click="openRuleDialog(item.warning, item.rule)"
                              >
                                {{ de.warningRules.edit }}
                              </UButton>
                            </li>
                          </ul>
                        </div>
                      </div>
                    </template>
                  </UPopover>
                </template>
                <!-- Info columns hidden: a small marker beside the date of a day with Info texts or appointments; it opens the
                     day overview, which shows them (an appointment opens there on click). -->
                <button
                  v-if="row.infoLines.length" type="button"
                  class="inline-flex rounded text-sky-700 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-500"
                  :title="row.infoLines.join('\n')" :aria-label="de.planCompact.infoMarker(formatDayLong(row.day.date, row.day.weekday))"
                  @click="emit('dateClick', row.day.date, $event.currentTarget as HTMLElement | null)"
                >
                  <UIcon name="i-lucide-message-square-text" class="size-4" />
                </button>
              </span>
              <div v-if="row.day.holidayKey" class="text-xs text-blue-700 print:truncate">{{ de.holidays[row.day.holidayKey] }}</div>
              <div v-else-if="row.day.closureLabel" class="text-xs text-blue-700 print:truncate">{{ row.day.closureLabel }}</div>
              <div v-if="dayHoursText(row.day.opening)" class="text-xs font-normal text-gray-500">{{ dayHoursText(row.day.opening) }}</div>
            </td>
            <template v-for="cell in row.cells" :key="cell.key">
              <!-- The group's hours stay inside the column (on screen and printed): they wrap after the dash, never into Info 1. -->
              <td
                v-if="cell.kind === 'attendance'" class="overflow-hidden border border-gray-200 px-1 py-1 text-center align-top font-semibold"
                :title="de.groups.presentHint"
              >
                {{ cell.count ?? '' }}
                <div
                  v-if="cell.hours" class="text-[10px] leading-tight font-normal text-gray-500 [overflow-wrap:anywhere] print:text-[0.65rem]"
                  :title="`${de.openingHours.planHint(cell.groupName)}: ${cell.hours}`"
                >
                  {{ cell.hours }}
                </div>
              </td>
              <td
                v-else
                class="border border-gray-200 px-1 py-1 align-top print:overflow-hidden print:py-0!"
                :class="[
                  editable && !cell.busy ? 'cursor-pointer hover:bg-sky-50' : '',
                  cell.quick ? '[-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600' : '',
                  selected?.has(cell.key) ? 'bg-sky-100'
                  : cell.missing ? 'bg-red-50' : cell.busy && !print ? 'bg-gray-50' : cell.fill ? cellFillClasses[cell.fill] : '',
                  markClass(cell),
                ]"
                :title="cell.quick ? joinLines([cell.title, de.quickEntry.hint]) : cell.title"
                :tabindex="cell.quick ? (cell.key === tabStop ? 0 : -1) : undefined" :data-cell="cell.quick ? cell.key : undefined"
                @focus="cell.quick && (focusedCell = cell.key)"
                @click="onCellClick(cell, row.day.date, $event)"
                @mousedown="cell.quick && quick.mousedown($event)"
                @dblclick="cell.quick && quick.dblclick($event, { employeeId: cell.employeeId, date: row.day.date })"
                @keydown="cell.quick && quick.keydown($event, { employeeId: cell.employeeId, date: row.day.date })"
                @pointerdown="quick.pointerdown($event, cell.quick ? { employeeId: cell.employeeId, date: row.day.date } : null)"
                @pointermove="quick.pointermove" @pointerup="quick.pointerup" @pointercancel="quick.pointercancel"
                @contextmenu="quick.contextmenu" @selectstart="quick.selectstart"
              >
                <div class="flex flex-col items-start gap-0.5 print:gap-0">
                  <span v-if="cell.busy && !print" class="text-xs italic text-gray-600">{{ de.plan.helperBusy }}</span>
                  <span v-if="cell.marker && print" class="text-xs text-gray-600">
                    {{ de.myPlan.helpOutIn(cell.marker.facility) }} {{ cell.marker.lines.join(', ') }}
                  </span>
                  <span
                    v-else-if="cell.marker"
                    class="inline-flex flex-col whitespace-nowrap rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 ring-1 ring-gray-300"
                  >
                    <span class="font-medium">{{ de.myPlan.helpOutIn(cell.marker.facility) }}</span>
                    <span v-for="(line, lineIndex) in cell.marker.lines" :key="lineIndex">{{ line }}</span>
                  </span>
                  <span
                    v-if="cell.parentalLeave" class="whitespace-nowrap print:whitespace-normal rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 ring-1 ring-gray-300 print:ring-0"
                  >{{ cell.parentalLeave }}</span>
                  <span
                    v-if="cell.longAbsence" class="whitespace-nowrap print:whitespace-normal rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 ring-1 ring-gray-300 print:ring-0"
                  >{{ cell.longAbsence }}</span>
                  <!-- A double click on a chip that opens its edit dialog stays with the dialog (data-quick-skip). -->
                  <PlanEntryChip
                    v-for="entry in cell.entries" :key="entry.id" :entry="entry" :removable="editable"
                    :editable="isEntryEditable(cell.key, entry)" :cell-title="cell.title" :group-name="groupTag(entry)"
                    :data-quick-skip="isEntryEditable(cell.key, entry) || undefined"
                    @remove="emit('removeEntry', $event)" @click="onEntryClick(cell.key, entry, $event)"
                  />
                  <button
                    v-if="cell.sickLeave" type="button" class="inline-flex text-rose-700 hover:text-rose-900 print:hidden"
                    :title="cell.sickLeave" :aria-label="cell.sickLeave" @click.stop="emit('sickLeave', cell.employeeId, row.day.date)"
                  >
                    <UIcon name="i-lucide-thermometer" class="size-4" />
                  </button>
                  <span v-if="cell.gapMinutes !== null" class="text-xs text-amber-700">{{ de.plan.stillMissing(formatDuration(cell.gapMinutes)) }}</span>
                  <span
                    v-if="cell.actual && plainActuals" class="text-xs"
                    :class="cell.actual.deviates || cell.actual.open ? 'font-medium text-orange-600' : 'text-gray-500'"
                  >
                    {{ de.time.recorded }} {{ formatDuration(cell.actual.minutes) }}<template v-if="cell.actual.open"> ({{ de.time.open }})</template>
                  </span>
                  <NuxtLink
                    v-else-if="cell.actual" :to="`/admin/time?employee=${cell.employeeId}&year=${plan.year}&month=${plan.month}&date=${row.day.date}`"
                    class="text-xs hover:underline" :class="cell.actual.deviates || cell.actual.open ? 'font-medium text-orange-600' : 'text-gray-500'"
                    @click.stop
                  >
                    {{ de.time.recorded }} {{ formatDuration(cell.actual.minutes) }}<template v-if="cell.actual.open"> ({{ de.time.open }})</template>
                  </NuxtLink>
                </div>
              </td>
            </template>
            <td
              v-for="note in showInfo ? row.notes : []" :key="note.field"
              class="border border-gray-200 px-1 py-1 align-top break-words whitespace-normal"
              :class="markClass(note)"
              :title="note.title"
            >
              <!-- At most two lines with „…“ (a click shows the whole text, editing it in the field); the whole text in print. -->
              <div class="w-52 print:w-auto">
                <PlanInfoField
                  v-if="editable && saveNote" :value="note.value" :label="`${de.plan[note.field]} ${formatDayShort(row.day.date, row.day.weekday)}`"
                  :save="(text: string) => saveNote!(row.day.date, note.field, text)"
                />
                <PlanInfoText v-else-if="note.value" :text="note.value" />
                <!-- Info 1 only, after its own text and outside the field: the day's appointments, then its automatic events
                     (read-only). Info 2 holds only its own text. -->
                <PlanDayEvents
                  v-if="note.field === 'info1'" :events="row.day.events" :date="row.day.date" :editable="eventsEditable && !print"
                  class="mt-0.5 px-1" @event-click="emit('eventClick', $event)"
                />
                <PlanAutoEvents v-if="note.field === 'info1'" :events="row.day.autoEvents" class="mt-0.5 px-1" />
              </div>
            </td>
          </tr>
          <tr v-if="row.week" class="break-inside-avoid bg-gray-50 text-xs">
            <td :class="STICKY_COVER" class="sticky left-0 z-10 border border-gray-200 bg-gray-50 px-2 py-1 font-medium print:overflow-hidden print:text-ellipsis print:whitespace-nowrap">
              {{ de.plan.week(row.week.number) }}
              <!-- Info columns hidden: no cell is left after the totals, so the week's links become icons beside its number
                   and the texts their tooltip. -->
              <span
                v-if="!showInfo && editable" class="ml-1 inline-flex items-center gap-1 align-middle print:hidden"
                :title="[row.week.templateUse?.text, de.plan.weekHint].filter(Boolean).join('\n')"
              >
                <button
                  type="button" class="inline-flex rounded text-sky-700 hover:bg-sky-50" :title="de.weekTemplates.saveWeek" :aria-label="de.weekTemplates.saveWeek"
                  @click="emit('saveWeek', row.week.start)"
                >
                  <UIcon name="i-lucide-save" class="size-4" />
                </button>
                <button
                  type="button" class="inline-flex rounded text-sky-700 hover:bg-sky-50" :title="de.weekTemplates.applyWeek" :aria-label="de.weekTemplates.applyWeek"
                  @click="emit('applyWeek', row.week.start)"
                >
                  <UIcon name="i-lucide-calendar-plus" class="size-4" />
                </button>
              </span>
              <div
                v-if="row.week.templateName" class="font-normal text-sky-700 print:block print:truncate"
                :class="{ 'hidden': row.week.templateMarkPrintOnly }" :title="de.weekTemplates.markHint"
              >
                {{ de.weekTemplates.mark(row.week.templateName) }}
              </div>
            </td>
            <template v-for="column in row.week.totals" :key="column.key">
              <td
                v-if="column.templateName" class="border border-gray-200 px-1 py-1 text-center text-[11px] leading-tight text-sky-700"
                :title="de.weekTemplates.markHint"
              >
                {{ column.templateName }}
              </td>
              <td
                v-else-if="column.total" class="border border-gray-200 px-2 py-1 text-center font-medium"
                :class="balanceClass(column.total.delta)"
                :title="de.plan.weekTooltip(formatDuration(column.total.target), formatDuration(column.total.credit))"
              >
                {{ formatSignedDuration(column.total.delta) }}
              </td>
              <td v-else class="border border-gray-200" />
            </template>
            <td v-if="showInfo" :colspan="trailingSpan" class="border border-gray-200 px-2 py-1 text-gray-500">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span v-if="row.week.templateUse" class="text-gray-500 print:hidden" :title="row.week.templateUse.title">{{ row.week.templateUse.text }}</span>
                <span>{{ de.plan.weekHint }}</span>
                <template v-if="editable">
                  <button type="button" class="text-sky-700 hover:underline print:hidden" @click="emit('saveWeek', row.week.start)">
                    {{ de.weekTemplates.saveWeek }}
                  </button>
                  <button type="button" class="text-sky-700 hover:underline print:hidden" @click="emit('applyWeek', row.week.start)">
                    {{ de.weekTemplates.applyWeek }}
                  </button>
                </template>
              </div>
            </td>
          </tr>
          <tr v-if="endsWeek(row, index)" aria-hidden="true">
            <td :colspan="columnCount" class="h-4 border-x-0 bg-white print:h-1" />
          </tr>
        </template>
      </tbody>
      <!-- Printed only once at the end (not repeated at the foot of every page) and kept together. -->
      <tfoot v-if="totals.length" class="break-inside-avoid bg-gray-50 text-xs print:table-row-group">
        <tr aria-hidden="true">
          <td :colspan="columnCount" class="h-4 border-x-0 bg-white print:h-1" />
        </tr>
        <tr v-for="(row, index) in totals" :key="row.label" class="break-inside-avoid break-before-avoid" :class="index === totals.length - 1 ? 'font-semibold' : ''">
          <td :class="STICKY_COVER" class="sticky left-0 z-10 border border-gray-200 bg-gray-50 px-2 py-1 print:break-words">{{ row.label }}</td>
          <td
            v-for="(minutes, column) in row.values" :key="column"
            class="border border-gray-200 px-2 py-1 text-center" :class="minutes === null ? '' : balanceClass(minutes)"
          >
            <template v-if="minutes !== null">{{ formatSignedDuration(minutes) }}</template>
          </td>
          <td v-if="showInfo" :colspan="trailingSpan" class="border border-gray-200" />
        </tr>
      </tfoot>
    </table>
    <PlanWarningRuleModal
      v-if="plan.admin && !print" v-model:open="ruleDialog.open" :warning="ruleDialog.warning" :names="employeeNames"
      :rules="warningRuleList" :rule="ruleDialog.rule" @saved="emit('warningsChanged')"
    />
  </div>
</template>
