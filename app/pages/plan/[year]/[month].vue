<script setup lang="ts">
import type {
  ApplyEntriesResultDto, ApplyMode, CalendarEventDto, CalendarEventSaveDto, CalendarEventSaveResultDto, CodeDto, EntryDto, EntryInput,
  EntryTimesInput, EventTrainingResultDto, MonthPlanDto, NoteField, RevertResultDto, TemplateDto,
} from '#shared/types/api'
import { needsTrainingDialog, saveCalendarEvent, trainingSummary } from '~/utils/eventTraining'
import { hasPlannedDuty } from '#shared/domain/balance'
import { cellKey } from '#shared/domain/cells'
import { MAX_APPLY_CELLS } from '#shared/domain/clearDuties'
import { todayIso } from '#shared/domain/dates'
import { fullShiftOptions } from '#shared/domain/suggest'
import { PLAN_EDITOR_QUERY } from '#shared/domain/tablet'
import { isTargetGapCode } from '#shared/domain/warnings'
import type { GapSuggestion } from '~/components/plan/PlanCellMenu.vue'
import type { SickLeaveTarget } from '~/components/sick/SickLeaveModal.vue'
import { de } from '~/locales/de'
import { entryApplyMode } from '~/utils/applyMode'
import { dutiesInCells, monthCells } from '~/utils/clearDuties'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { escapeClosesOverview, readInfoHidden, writeInfoHidden } from '~/utils/planCompact'
import { readShortLabels, shortLabelLegend, writeShortLabels } from '~/utils/shortLabels'
import { isPlanEditorView } from '~/utils/routeAccess'
import { readGroupFilter, shownGroup, writeGroupFilter } from '~/utils/groups'
import { busyCellKeys, type CellScope, cellScope, isMarker } from '~/utils/helpOuts'
import { planWithoutHidden } from '~/utils/longAbsence'
import { monthDayStep } from '~/utils/dayOverviewView'
import { type PlanView, planViewMode, readPlanView, writePlanView } from '~/utils/planDayList'
import { isModalOpen, isPlanFieldTarget, undoShortcut } from '~/utils/planUndo'

const route = useRoute()
const year = computed(() => Number(route.params.year))
const month = computed(() => Number(route.params.month))
const { can } = useCan()
// At the tablet the person who unlocked it edits the plan („Dienstplan bearbeiten“) with their own account's rights.
const { onTablet, planEdit, editingPlan, lock } = useChildRights()
const toast = useToast()
const confirm = useConfirm()
/**
 * At the tablet: the plan editor's view (opened by „Dienstplan bearbeiten“ with `?editor=1`) while a person edits the
 * plan. The „Dienstplan“ tile's view has no `?editor=1` and stays read-only, also after a reload.
 */
const editorView = computed(() => onTablet.value && editingPlan.value && isPlanEditorView(route.path, route.query))

// At the tablet only the editor's view asks for the editing person's plan (`?editor=1` to the server too); without it
// the server always answers the released plan, whatever unlock may be left on the server.
const { data: plan, error, refresh } = await useFetch<MonthPlanDto>(() => `/api/plan/${year.value}/${month.value}`, {
  query: computed(() => (editorView.value ? { [PLAN_EDITOR_QUERY]: '1' } : {})),
})
// The editor (draft, templates, help-outs, warnings: plan.edit, as the server sends the draft); otherwise read-only. At
// the tablet only in the editor's view and when the server sent the editor's data.
const isAdmin = computed(() => (onTablet.value ? editorView.value && plan.value?.admin != null : can('plan.edit')))
// The tile's view needs no unlock: whatever is left of one (a lock the server has not confirmed) is ended again.
onMounted(() => {
  if (onTablet.value && !isPlanEditorView(route.path, route.query)) void lock()
})
/** „Freigeben“ and „Änderungen verwerfen“: plan.release (at the tablet the editing person's). */
const canRelease = computed(() => (onTablet.value ? planEdit.value?.canRelease === true : can('plan.release')))
/** The employees' personal data (which child is sick): employees.personal (at the tablet the editing person's). */
const seesPersonal = computed(() => (onTablet.value ? planEdit.value?.seesPersonal === true : can('employees.personal')))
/** The sick days right: „Im Dienst erkrankt“ is offered only with it (the server refuses it otherwise). */
const seesSickness = computed(() => (onTablet.value ? planEdit.value?.seesSickness === true : can('employees.sickness')))

/**
 * At the tablet, editing ends with the lock (lock time, „Sperren“, another person, rights gone): the draft goes off the
 * screen at once and the tablet returns to its start page (nothing typed in a dialog is kept; every change already went
 * to the server when it was made).
 */
const lockedOut = ref(false)
/** When the editing session ends however much it is used (from the last status while editing). */
let editEndsAt: number | null = null
watch(() => planEdit.value?.endsAt, (endsAt) => {
  if (endsAt) editEndsAt = Date.parse(endsAt)
}, { immediate: true })
watch(editingPlan, (now, before) => {
  if (!onTablet.value || now || !before || !isPlanEditorView(route.path, route.query)) return
  // Ended by the time limit (not by „Sperren“ or the lock time): say so, the start page follows.
  if (editEndsAt !== null && Date.now() >= editEndsAt - 2_000) {
    toast.add({ title: de.plan.tabletEditTimeUp, color: 'warning', icon: 'i-lucide-clock', duration: 15_000 })
  }
  lockedOut.value = true
  plan.value = undefined
  void navigateTo('/terminal')
})
const run = useAction(refresh)

// --- appointments (the same dialog as in the year calendar; whoever manages the calendar, not at the tablet) ------
const canEditEvents = computed(() => !onTablet.value && can('calendar.edit'))
const eventDialog = reactive<{ open: boolean; event: CalendarEventDto | null; date: string }>({ open: false, event: null, date: '' })
function openNewEvent(date: string) {
  Object.assign(eventDialog, { open: true, event: null, date })
}
function openEvent(event: CalendarEventDto) {
  Object.assign(eventDialog, { open: true, event, date: event.date })
}
/** What saving a Pflichttermin with „im Dienstplan eintragen“ did to the plan: a dialog when days were left out. */
const trainingResult = reactive<{ open: boolean; result: EventTrainingResultDto | null }>({ open: false, result: null })
/** Saves; writing into a released month is asked first (saveCalendarEvent) – cancelled, the dialog stays open. */
async function saveEvent(value: CalendarEventSaveDto) {
  const event = eventDialog.event
  const saved = { value: null as CalendarEventSaveResultDto | null }
  const ok = await run(async () => {
    saved.value = await saveCalendarEvent(event?.id ?? null, value, confirm)
  })
  if (!ok || !saved.value) return
  toast.add({ title: de.common.saved, color: 'success' })
  eventDialog.open = false
  const planEntries = saved.value?.planEntries ?? null
  if (needsTrainingDialog(planEntries)) Object.assign(trainingResult, { open: true, result: planEntries })
  else if (planEntries) toast.add({ title: de.eventTraining.resultTitle, description: trainingSummary(planEntries), color: 'success' })
}
async function removeEvent(event: CalendarEventDto) {
  const question = event.training ? de.eventTraining.deleteConfirm : event.requirement ? de.eventRequirements.deleteConfirm : de.calendar.confirmDelete
  if (!await confirm(question)) return
  if (await run(() => $fetch<unknown>(`/api/calendar-events/${event.id}`, { method: 'DELETE' }), de.common.deleted)) eventDialog.open = false
}
/** „Teilnahme bestätigen“ of a Pflichttermin, from the appointment dialog. */
const attendance = reactive<{ open: boolean; eventId: number | null }>({ open: false, eventId: null })
function openAttendance(eventId: number) {
  eventDialog.open = false
  Object.assign(attendance, { open: true, eventId })
}

const selection = usePlanSelection()
const selectedDate = ref<string | null>(null)
const modalOpen = ref(false)
const modalCode = ref<CodeDto | null>(null)
const discardOpen = ref(false)
const helperOpen = ref(false)
const editOpen = ref(false)
const editEntry = ref<EntryDto | null>(null)
const cellMenu = reactive<{ open: boolean; reference: HTMLElement | null }>({ open: false, reference: null })
/** The quick time entry at a cell (see onQuickEntry). */
const quickEntry = reactive<{ open: boolean; reference: HTMLElement | null }>({ open: false, reference: null })
const breakOpen = ref(false)
const releaseStatusKey = ref(0) // reloads the message status after a release
const weekTemplate = reactive<{ open: boolean; mode: 'save' | 'apply'; weekStart: string }>({ open: false, mode: 'save', weekStart: '' })
/** „Als Tagesvorlage speichern“ / „Tagesvorlage einsetzen“ from the day overview. */
const dayTemplate = reactive<{ open: boolean; mode: 'save' | 'apply'; date: string }>({ open: false, mode: 'save', date: '' })

/**
 * „im Plan zeigen“ in the line below the plan: persons taken out of the plan for a long absence whose columns are shown
 * again in this view (a plan editor gets them sent); another month starts without them.
 */
const revealed = ref<Set<number>>(new Set())
function toggleRevealed(employeeId: number) {
  const next = new Set(revealed.value)
  if (!next.delete(employeeId)) next.add(employeeId)
  revealed.value = next
}
/** The plan as the grid and the day overview show it (planWithoutHidden). */
const gridPlan = computed(() => (plan.value ? planWithoutHidden(plan.value, revealed.value) : null))

watch([year, month], () => {
  selection.clear()
  cellMenu.open = false
  quickEntry.open = false
  selectedDate.value = null
  revealed.value = new Set()
})

/**
 * "Gruppe: alle / …" above the plan (only with groups): shows one group's block, the Springer and the helpers.
 * Remembered per browser; read after mounting, so the server-rendered page and the browser agree.
 */
const groupFilter = ref<number | null>(null)
onMounted(() => {
  groupFilter.value = readGroupFilter()
})
const activeGroup = computed(() => (plan.value ? shownGroup(plan.value, groupFilter.value) : null))

/** „Info-Spalten ausblenden“: remembered per device; read after mounting, like the group filter. */
const infoHidden = ref(false)
onMounted(() => {
  infoHidden.value = readInfoHidden()
})
function toggleInfo() {
  infoHidden.value = !infoHidden.value
  writeInfoHidden(infoHidden.value)
}

/**
 * „Dienste als Kürzel“: a shift with its Dienst's exact times shows the Kürzel (shortLabels.ts); remembered per device,
 * off by default, read after mounting like the other view switches. Not linked to the print view's own switch.
 */
const shortLabels = ref(false)
onMounted(() => {
  shortLabels.value = readShortLabels()
})
function toggleShortLabels() {
  shortLabels.value = !shortLabels.value
  writeShortLabels(shortLabels.value)
}
/**
 * Only for whoever may edit the plan (`isAdmin`, as for editing): the others never get the switch and always see the
 * times, whatever this device remembered.
 */
const shownShortLabels = computed(() => isAdmin.value && shortLabels.value)
/** While it is on, one line under the table and the phone list says what the Kürzel stand for (also when printed). */
const shortLegend = computed(() => (shownShortLabels.value && plan.value ? shortLabelLegend(plan.value.templates) : []))

/**
 * Phones: the plan as a list of one day (PlanDayList) instead of the wide table – for whoever only reads the plan; a plan
 * editor keeps the table. „Tagesliste / Tabelle“ switches, remembered per device. Before mounting both are rendered and
 * CSS picks by the width (`narrow` is null), afterwards only the one shown.
 */
const narrow = useNarrow()
const { user } = useUserSession()
const storedView = ref<PlanView | null>(null)
onMounted(() => {
  storedView.value = readPlanView()
})
const listMode = computed(() => planViewMode(storedView.value, isAdmin.value) === 'list')

/**
 * „Rückgängig“ / „Wiederholen“ (usePlanUndo): every edit made here is sent so that the server remembers it; the history
 * stays across months and group filters and goes when the plan page is left (a reload starts empty, like Word).
 * Strg+Z (Cmd+Z) undoes, Strg+Y and Strg+Umschalt+Z redo – not while typing in a field, inside a dialog or while a
 * window is open, not while an edit is on its way, and only where the editing buttons are (isAdmin, not the phone's day
 * list).
 */
const planUndo = usePlanUndo()
const undoShown = computed(() => isAdmin.value && !(narrow.value && listMode.value))
function onUndoKey(event: KeyboardEvent) {
  if (!undoShown.value || lockedOut.value) return
  const action = undoShortcut(event, isPlanFieldTarget(event.target) || isModalOpen(document.body))
  if (!action) return
  event.preventDefault()
  if (planUndo.busy.value) return
  void (action === 'undo' ? planUndo.undo(refresh) : planUndo.redo(refresh))
}
onMounted(() => window.addEventListener('keydown', onUndoKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onUndoKey))
onBeforeRouteLeave(() => planUndo.clear())

function setView(view: PlanView) {
  storedView.value = view
  writePlanView(view)
}
/** The day the list shows: kept across months (a swipe past the month's end opens the next month at its first day). */
const listDate = useState<string | null>('plan-day-list-date', () => null)
const dayListDate = computed({
  get: () => {
    const days = plan.value?.days.map(day => day.date) ?? []
    if (listDate.value && days.includes(listDate.value)) return listDate.value
    return days.includes(todayIso()) ? todayIso() : days[0] ?? todayIso()
  },
  set: (date: string) => {
    listDate.value = date
  },
})
/**
 * „Info-Spalten ausblenden“ on a phone: only a plan editor in the table has the button there; for everybody else the
 * columns show (nothing stays hidden without a way back).
 */
const infoButtonOnPhone = computed(() => isAdmin.value && !listMode.value)
const shownInfoHidden = computed(() => infoHidden.value && (narrow.value !== true || infoButtonOnPhone.value))
function onListNavigate(nextYear: number, nextMonth: number, date: string) {
  listDate.value = date
  void navigate(nextYear, nextMonth)
}

/**
 * The day overview beside the plan (non-modal): the plan stays usable (a click on it does not close the overview, another
 * date shows that day); Escape and the X close it, except that Escape in a field of the plan belongs to the field. The date
 * (or Info marker) that opened it gets the focus back.
 */
let overviewTrigger: HTMLElement | null = null
function openOverview(date: string, trigger: HTMLElement | null) {
  selectedDate.value = date
  overviewTrigger = trigger
}
function focusOverviewTrigger(date: string | null) {
  const trigger = overviewTrigger?.isConnected
    ? overviewTrigger
    : date ? document.querySelector<HTMLElement>(`tr[data-date="${date}"] [data-day-button]`) : null
  trigger?.focus()
}
let overviewClosedDate: string | null = null
const overviewContent = {
  'data-day-overview': '',
  'onInteractOutside': (event: Event) => event.preventDefault(),
  'onEscapeKeyDown': (event: KeyboardEvent) => {
    if (!escapeClosesOverview(event.target as HTMLElement | null)) event.preventDefault()
  },
  'onCloseAutoFocus': (event: Event) => {
    event.preventDefault()
    focusOverviewTrigger(overviewClosedDate)
  },
}
function closeOverview() {
  overviewClosedDate = selectedDate.value
  selectedDate.value = null
}
/** Phones (the plan is covered by the overview): ‹ › to the day before or after, within the month; the day list follows. */
const overviewStep = (delta: 1 | -1) => (selectedDate.value ? monthDayStep(dates.value, selectedDate.value, delta) : null)
function stepOverview(delta: 1 | -1) {
  const next = overviewStep(delta)
  if (!next) return
  selectedDate.value = next
  listDate.value = next
  overviewTrigger = null
}
const groupItems = computed(() => [
  { label: de.groups.filterAll, value: 0 },
  ...(plan.value?.groups ?? []).map(group => ({ label: group.name, value: group.id })),
])
const groupSelect = computed({
  get: () => activeGroup.value ?? 0,
  set: (value: number) => {
    groupFilter.value = value || null
    writeGroupFilter(groupFilter.value)
    // Cells of a hidden block must not stay selected.
    selection.clear()
    cellMenu.open = false
    quickEntry.open = false
  },
})

const dates = computed(() => plan.value?.days.map(day => day.date) ?? [])
/** What fits the selection: helper cells take no absences, help-out days elsewhere only absences. */
const scope = computed((): CellScope => (plan.value ? cellScope(plan.value, selection.cells.value) : 'normal'))
const busy = computed(() => (plan.value ? busyCellKeys(plan.value) : new Set<string>()))

/**
 * One selected cell with a target gap: with only VZ/Büro, offer every full shift (F2, M, S) around them;
 * otherwise (or without such a shift) a special shift of exactly the missing time after the last entry.
 */
const gapSuggestions = computed((): GapSuggestion[] => {
  const current = plan.value
  const cell = selection.cells.value.length === 1 ? selection.cells.value[0] : undefined
  if (!current?.admin || !cell) return []
  const gap = current.admin.warnings.find(w => w.type === 'target_gap' && w.employeeId === cell.employeeId && w.date === cell.date)
  if (gap?.type !== 'target_gap') return []
  const dayEntries = current.entries.filter(entry => entry.employeeId === cell.employeeId && entry.date === cell.date)
  if (dayEntries.every(entry => entry.kind === 'break' || isTargetGapCode(entry.codeKey))) {
    const options = fullShiftOptions(dayEntries, current.templates)
    if (options.length > 0) {
      return options.map(template => ({ templateId: template.id, start: template.start, end: template.end, shortLabel: template.shortLabel }))
    }
  }
  const ends = dayEntries.filter(entry => entry.end !== null).map(entry => entry.end!)
  if (ends.length === 0) return []
  const start = Math.max(...ends)
  const end = Math.ceil((start + gap.missingMinutes) / 5) * 5
  return end <= 24 * 60 ? [{ templateId: null, start, end, shortLabel: '' }] : []
})

/**
 * "Im Dienst erkrankt" fits a cell of the own staff (never a helper's: their home facility marks it) whose day, today or
 * earlier, has a duty and no full-day absence; a help-out elsewhere counts as duty. A marked cell can always be opened.
 * Only for whoever may see the sick days (employees.sickness), as the server requires.
 */
const today = todayIso()
function canMarkSick(employeeId: number, date: string): boolean {
  const current = plan.value
  if (!current?.admin || !seesSickness.value) return false
  if (current.admin.sickLeaves[cellKey(employeeId, date)]) return true
  const employee = current.employees.find(candidate => candidate.id === employeeId)
  if (date > today || !employee || employee.helpFrom) return false
  return hasPlannedDuty(current.entries.filter(entry => entry.employeeId === employeeId && entry.date === date))
}
const sickLeave = reactive<{ open: boolean; target: SickLeaveTarget | null }>({ open: false, target: null })
function openSickLeave(employeeId: number, date: string) {
  const current = plan.value
  const employee = current?.employees.find(candidate => candidate.id === employeeId)
  if (!current?.admin || !employee) return
  const mark = current.admin.sickLeaves[cellKey(employeeId, date)] ?? null
  Object.assign(sickLeave, { open: true, target: { employeeId, name: employee.name, date, mark } })
}
/** The single selected cell, when it can be marked. */
const sickLeaveCell = computed(() => {
  const cell = selection.cells.value.length === 1 ? selection.cells.value[0] : undefined
  return cell && canMarkSick(cell.employeeId, cell.date) ? cell : null
})

function hasSelection(): boolean {
  if (selection.cells.value.length > 0) return true
  toast.add({ title: de.plan.selectFirst, color: 'warning' })
  return false
}

function apply(mode: ApplyMode, entry: EntryInput | null) {
  if (!hasSelection()) return
  const groupId = entry ? keptGroup() : undefined
  const body = { cells: selection.cells.value, mode, entry: entry && groupId !== undefined ? { ...entry, groupId } : entry }
  run(async () => {
    const result = await planUndo.send<ApplyEntriesResultDto>('/api/entries', { method: 'POST', body })
    // „Krank melden“ left days alone that were already „abwesend“ (which ones is not told).
    if (result.skippedAbsent) toast.add({ title: de.plan.reportSickSkipped, color: 'warning' })
  })
}

/** „Krank melden“ (an editor without the sick days right): afterwards only the Leitung or the Träger can change the day. */
async function onReportSick() {
  const codeId = plan.value?.reportSickCodeId
  if (codeId == null || !hasSelection()) return
  if (await confirm(de.plan.reportSickConfirm, { confirmLabel: de.plan.reportSick, danger: false })) {
    apply('replace', { kind: 'code', codeId })
  }
}

/**
 * Writing one cell keeps the group its duty counts for ("→ Mäuse"), so changing the shift does not move it back to the
 * home group; a range always gets the home group. The server leaves absences and breaks without a group.
 */
function keptGroup(): number | undefined {
  const cells = selection.cells.value
  const current = plan.value
  if (cells.length !== 1 || !current?.groups.length) return undefined
  const cell = cells[0]!
  const groupId = current.entries.find(entry => entry.employeeId === cell.employeeId && entry.date === cell.date
    && entry.groupId !== null && !isMarker(entry, current.facilityId))?.groupId
  // Only a group of this plan: an id left over from another facility would be refused by the server.
  return current.groups.find(group => group.id === groupId)?.id
}

async function onClear() {
  if (hasSelection() && await confirm(de.plan.clearConfirm, { confirmLabel: de.plan.clear })) apply('clear', null)
}

/**
 * „Nur Dienste löschen“: every duty of the selected cells; without a selection the whole shown month – with a chosen
 * group only the duties counting for it (also the Springer's and helpers', not the members' for another group; the
 * server decides by `groupId`). Asks first with the range, the number of duties and how many lie before today; the
 * server removes only duties and leaves days planned elsewhere and private days alone.
 */
async function onClearDuties() {
  const current = gridPlan.value
  if (!current) return
  const selected = selection.cells.value.length > 0
  const groupId = selected ? null : activeGroup.value
  const groupName = current.groups.find(group => group.id === groupId)?.name ?? null
  const range = selected ? de.plan.clearDutiesSelection : de.plan.clearDutiesMonth(de.months[month.value - 1]!, year.value, groupName)
  const found = dutiesInCells(current, selected ? selection.cells.value : monthCells(current, groupId), todayIso(), groupId)
  if (found.count === 0) {
    toast.add({ title: de.plan.clearDutiesNone(range), color: 'warning' })
    return
  }
  if (found.cells.length > MAX_APPLY_CELLS) {
    toast.add({ title: de.plan.clearDutiesTooMany(MAX_APPLY_CELLS), color: 'warning' })
    return
  }
  if (!await confirm(de.plan.clearDutiesConfirm(range, found.count, found.past), { confirmLabel: de.plan.clearDuties })) return
  const body = { cells: found.cells, mode: 'clear_duties' satisfies ApplyMode, entry: null, groupId }
  await run(async () => {
    const result = await planUndo.send<ApplyEntriesResultDto>('/api/entries', { method: 'POST', body })
    toast.add({ title: de.plan.clearDutiesDone(result.deleted ?? 0), color: 'success' })
  })
}

/** A duty is added to what the cells hold; a full-day code or a code without times replaces it (see entryApplyMode). */
function onEntry(entry: EntryInput) {
  apply(entryApplyMode(entry, plan.value?.codes ?? []), entry)
}

function onTemplate(template: TemplateDto) {
  onEntry({ kind: 'shift', templateId: template.id })
}

/** Per selected cell the entries it holds: the entry dialog hints at more than 10 hours on the day (§ 3 ArbZG). */
const selectedDayEntries = computed(() => selection.cells.value.map(cell => (plan.value?.entries ?? [])
  .filter(entry => entry.employeeId === cell.employeeId && entry.date === cell.date)))

function openModal(code: CodeDto | null) {
  if (!hasSelection()) return
  modalCode.value = code
  modalOpen.value = true
}

/**
 * „Kind krank“ for one person, with the right to see the children: the dialog asks which child (optional);
 * „Sonderurlaub“ always asks for the reason (optional, „Sonstiges“ with a text).
 */
const codeDetails = reactive<{ open: boolean; code: CodeDto | null; employeeId: number | null; date: string | null }>({
  open: false, code: null, employeeId: null, date: null,
})
function needsDetails(code: CodeDto): boolean {
  const employeeIds = new Set(selection.cells.value.map(cell => cell.employeeId))
  return code.key === 'special_leave' || (code.key === 'child_sick' && employeeIds.size === 1 && seesPersonal.value)
}

function onCode(code: CodeDto) {
  if (code.requiresTimes) openModal(code)
  else if (needsDetails(code)) {
    const first = [...selection.cells.value].sort((a, b) => a.date.localeCompare(b.date))[0]!
    Object.assign(codeDetails, { open: true, code, employeeId: first.employeeId, date: first.date })
  }
  else onEntry({ kind: 'code', codeId: code.id })
}

function onAddBreak() {
  if (hasSelection()) breakOpen.value = true
}

function onBreakSubmit(value: { start: number; end: number }) {
  apply('add', { kind: 'break', start: value.start, end: value.end })
}

function onDiscard(keys: string[]) {
  run(async () => {
    const result = await $fetch<RevertResultDto>(`/api/plan/${year.value}/${month.value}/revert`, { method: 'POST', body: { keys } })
    // Helper cells of a facility without the Träger's permission stay as they are.
    if (result.notPaired.length) toast.add({ title: de.plan.discardNotPaired(result.notPaired), color: 'warning' })
    // „Urlaub nur an Schließtagen“: a released „Schließtag“ that is a working day for the person now does not come back.
    if (result.closureWorkdays.length) {
      toast.add({ title: de.plan.discardClosureWorkdays(result.closureWorkdays.map(day => `${day.name} ${formatDate(day.date)}`)), color: 'warning' })
    }
  }, de.plan.discarded)
}

function onFillGap(gap: GapSuggestion) {
  if (gap.templateId !== null) apply('add', { kind: 'shift', templateId: gap.templateId })
  else apply('add', { kind: 'special', start: gap.start, end: gap.end })
}

function onCellClick(employeeId: number, date: string, event: MouseEvent) {
  if (!isAdmin.value) return
  selection.click(employeeId, date, event, dates.value, key => !busy.value.has(key))
  cellMenu.reference = (event.target as HTMLElement).closest('td')
  cellMenu.open = selection.cells.value.length > 0
}

/**
 * Double click, long press, Enter or F2 on a cell: the quick time entry opens at it, for the cell or the selection it
 * belongs to. What is typed goes the „Sonderdienst“ dialog's way (onEntry: added to the cells, the server names a cell
 * that overlaps).
 */
function onQuickEntry(employeeId: number, date: string, cell: HTMLElement, afterDoubleClick: boolean) {
  if (!isAdmin.value) return
  selection.selectForQuickEntry(employeeId, date, afterDoubleClick)
  cellMenu.open = false
  Object.assign(quickEntry, { open: true, reference: cell })
}

/** Runs an action of the cell menu after closing it, so a dialog it opens gets the focus. */
function fromMenu<A extends unknown[]>(action: (...args: A) => unknown) {
  return (...args: A) => {
    cellMenu.open = false
    action(...args)
  }
}
const menuActions = {
  template: fromMenu(onTemplate), code: fromMenu(onCode), special: fromMenu(() => openModal(null)), clear: fromMenu(onClear),
  clearDuties: fromMenu(onClearDuties), fillGap: fromMenu(onFillGap), addBreak: fromMenu(onAddBreak), reportSick: fromMenu(onReportSick),
  sickLeave: fromMenu(() => {
    if (sickLeaveCell.value) openSickLeave(sickLeaveCell.value.employeeId, sickLeaveCell.value.date)
  }),
}

/** Whether it worked: the Info field keeps the typed text when it did not (useAction shows the error). */
function onNoteSave(date: string, field: NoteField, value: string): Promise<boolean> {
  return run(() => planUndo.send<unknown>(`/api/day-notes/${date}`, { method: 'PUT', body: { field, value } }))
}

function onRemoveEntry(id: number) {
  run(() => planUndo.send<unknown>(`/api/entries/${id}`, { method: 'DELETE' }))
}

function onEditEntry(entry: EntryDto) {
  editEntry.value = entry
  editOpen.value = true
}

/**
 * New times (when changed, or with a changed home-office mark) and the group the duty counts for (when changed; null =
 * the home group): one step of „Rückgängig“.
 */
function onEditSubmit(id: number, times: EntryTimesInput | null, groupId: number | null | undefined) {
  run(() => planUndo.group(async (send) => {
    if (times) await send<unknown>(`/api/entries/${id}`, { method: 'PUT', body: times })
    if (groupId !== undefined) await send<unknown>(`/api/entries/${id}/group`, { method: 'PUT', body: { groupId } })
  }))
}

async function onRemoveHelper(helpOutId: number, name: string) {
  if (!await confirm(de.plan.removeHelperConfirm(name), { confirmLabel: de.plan.removeHelperAction })) return
  selection.clear()
  cellMenu.open = false
  run(() => planUndo.send<unknown>(`/api/help-outs/${helpOutId}`, { method: 'DELETE' }), de.plan.helperRemoved)
}

function openWeekTemplate(mode: 'save' | 'apply', weekStart: string) {
  Object.assign(weekTemplate, { open: true, mode, weekStart })
}

function openDayTemplate(mode: 'save' | 'apply', date: string) {
  Object.assign(dayTemplate, { open: true, mode, date })
}

async function release() {
  if (!await confirm(de.plan.releaseConfirm, { confirmLabel: de.plan.release, danger: false })) return
  let result: { notified: string[] } | undefined
  const ok = await run(async () => {
    result = await $fetch<{ notified: string[] }>(`/api/plan/${year.value}/${month.value}/release`, { method: 'POST' })
  })
  if (ok) toast.add({ title: de.notifications.released(result?.notified ?? []), color: 'success' })
  releaseStatusKey.value += 1
}

/** Another month; the plan editor at the tablet stays the editor there. */
function navigate(nextYear: number, nextMonth: number) {
  return navigateTo({ path: `/plan/${nextYear}/${nextMonth}`, query: editorView.value ? { [PLAN_EDITOR_QUERY]: '1' } : {} })
}
</script>

<template>
  <div class="space-y-2">
    <template v-if="plan && !error && !lockedOut">
      <!--
        One row for month, release, print, the toolbar and the group filter (wraps on narrower screens); the Leitung's own
        to-dos behind „Offen (n)“ and the notices in one slim line, so the plan keeps the room.
      -->
      <PlanHeader
        :plan="plan" :is-admin="isAdmin" :can-release="canRelease" :printable="!(onTablet && isAdmin)" :group-filter="activeGroup"
        :compact="isAdmin" @navigate="navigate" @release="release" @discard="discardOpen = true"
      >
        <!-- „Rückgängig“ / „Wiederholen“: wherever the editing buttons are (also with the toolbar folded). -->
        <PlanUndoButtons v-if="undoShown" :refresh="refresh" />
        <PlanToolbar
          v-if="undoShown" inline clear-duties
          :templates="plan.templates" :codes="plan.codes"
          :selected-count="selection.cells.value.length" :selection="selection.selected.value" :scope="scope"
          :several-facilities="plan.facilityName !== null" :report-sick="plan.reportSickCodeId !== null"
          @template="onTemplate" @code="onCode" @special="openModal(null)" @clear="onClear" @clear-duties="onClearDuties"
          @add-helper="helperOpen = true" @report-sick="onReportSick"
        />
        <USelect
          v-if="plan.groups.length" v-model="groupSelect" :items="groupItems" size="sm" class="w-36 print:hidden" :aria-label="de.groups.filter"
          :title="de.groups.filter"
        />
        <!-- Phones only: „Tagesliste / Tabelle“ (remembered per device). -->
        <div class="flex rounded-md ring-1 ring-gray-300 md:hidden print:hidden" role="group" :aria-label="de.planDayList.view" :title="de.planDayList.viewHint">
          <UButton
            size="sm" icon="i-lucide-list" :color="listMode ? 'primary' : 'neutral'" :variant="listMode ? 'soft' : 'ghost'"
            :aria-pressed="listMode" :label="de.planDayList.list" @click="setView('list')"
          />
          <UButton
            size="sm" icon="i-lucide-table" :color="listMode ? 'neutral' : 'primary'" :variant="listMode ? 'ghost' : 'soft'"
            :aria-pressed="!listMode" :label="de.planDayList.table" @click="setView('table')"
          />
        </div>
        <template #actions>
          <!-- The label only on wide screens; narrower ones show the icon (name and tooltip stay). -->
          <UButton
            size="sm" color="neutral" variant="ghost" :icon="infoHidden ? 'i-lucide-panel-right-open' : 'i-lucide-panel-right-close'"
            :aria-label="de.planCompact.hideInfo" :aria-pressed="infoHidden" class="print:hidden" :class="infoButtonOnPhone ? '' : 'max-md:hidden'"
            :title="`${infoHidden ? de.planCompact.showInfo : de.planCompact.hideInfo} – ${de.planCompact.infoToggleHint}`" @click="toggleInfo"
          >
            <span class="hidden 2xl:inline">{{ infoHidden ? de.planCompact.showInfo : de.planCompact.hideInfo }}</span>
          </UButton>
          <!-- „Dienste als Kürzel“ (plan editors only): pressed while on; the label only on wide screens, like the Info switch. -->
          <UButton
            v-if="isAdmin" size="sm" icon="i-lucide-case-sensitive" :color="shortLabels ? 'primary' : 'neutral'" :variant="shortLabels ? 'soft' : 'ghost'"
            :aria-label="de.plan.shortLabels" :aria-pressed="shortLabels" class="print:hidden"
            :title="`${de.plan.shortLabels} – ${de.plan.shortLabelsHint}`" @click="toggleShortLabels"
          >
            <span class="hidden 2xl:inline">{{ de.plan.shortLabels }}</span>
          </UButton>
          <!-- The Leitung's own to-dos (with a linked employee), as on „Mein Dienstplan“; hidden while nothing is open. -->
          <PlanOpenItemsButton v-if="isAdmin && !onTablet" />
          <!-- „?“: the handbook's chapter (Träger, Leitung) or the staff guide; never at the tablet. -->
          <HelpLink topic="plan" />
        </template>
      </PlanHeader>
      <PlanNoticesLine v-if="isAdmin" :key="`${year}-${month}-${releaseStatusKey}`" :plan="plan" :setup="!onTablet" />
      <PlanDiscardModal v-if="isAdmin" v-model:open="discardOpen" :plan="plan" @submit="onDiscard" />
      <PlanHelperModal v-if="isAdmin && plan.facilityName !== null" v-model:open="helperOpen" :year="year" :month="month" @done="refresh" />
      <PlanDayList
        v-if="listMode && narrow !== false" v-model:date="dayListDate" class="md:hidden print:hidden" :plan="gridPlan ?? plan"
        :group-id="activeGroup" :own-employee-id="user?.employeeId ?? null" :short-labels="shownShortLabels"
        @navigate="onListNavigate" @overview="openOverview"
      />
      <PlanGrid
        v-if="!(listMode && narrow)" :class="listMode ? 'max-md:hidden print:block' : ''"
        :plan="gridPlan ?? plan" :group-filter="activeGroup" :plain-actuals="onTablet" :info-hidden="shownInfoHidden" :short-labels="shownShortLabels"
        :selected="selection.selected.value" :editable="isAdmin" :selected-date="selectedDate" :events-editable="canEditEvents"
        :save-note="onNoteSave"
        @event-click="openEvent" @cell-click="onCellClick" @date-click="openOverview" @remove-entry="onRemoveEntry"
        @edit-entry="onEditEntry" @save-week="openWeekTemplate('save', $event)" @apply-week="openWeekTemplate('apply', $event)"
        @remove-helper="onRemoveHelper" @sick-leave="openSickLeave" @warnings-changed="refresh" @quick-entry="onQuickEntry"
      />
      <!-- „Dienste als Kürzel“: the key, under the table and the phone list alike (no tooltip on touch; kept in a Ctrl+P print). -->
      <p v-if="shortLegend.length" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 print:mt-1">
        <span class="font-semibold">{{ de.plan.legend }}:</span>
        <span v-for="item in shortLegend" :key="item">{{ item }}</span>
      </p>
      <PlanHiddenWarnings v-if="isAdmin" :plan="gridPlan ?? plan" />
      <PlanLongAbsences :plan="plan" :group-filter="activeGroup" :revealed="revealed" @toggle="toggleRevealed" />
      <!-- The day overview beside the plan (not below it); the plan stays usable, another date shows that day. At most
           about 40 % of a laptop screen wide (its time grid scrolls sideways when it needs more). -->
      <USlideover
        :open="selectedDate !== null" :modal="false" :overlay="false" :content="overviewContent"
        :title="selectedDate ? de.overview.title(formatDate(selectedDate)) : ''" :description="narrow ? undefined : de.planCompact.overviewHint"
        :ui="{ content: 'w-full sm:max-w-md xl:max-w-lg 2xl:max-w-2xl', body: 'p-3 sm:p-4' }" class="print:hidden"
        @update:open="(open: boolean) => { if (!open) closeOverview() }"
      >
        <!-- Phones: the overview covers the plan, so ‹ › change the day instead of a click on another date. -->
        <template v-if="narrow" #actions>
          <div class="flex gap-1">
            <UButton
              icon="i-lucide-chevron-left" color="neutral" variant="outline" :aria-label="de.overview.prevDay" :disabled="!overviewStep(-1)"
              @click="stepOverview(-1)"
            />
            <UButton
              icon="i-lucide-chevron-right" color="neutral" variant="outline" :aria-label="de.overview.nextDay" :disabled="!overviewStep(1)"
              @click="stepOverview(1)"
            />
          </div>
        </template>
        <template #body>
          <PlanDayOverviewPanel
            v-if="selectedDate" :plan="gridPlan ?? plan" :date="selectedDate" :group-id="activeGroup" :can-edit-events="canEditEvents"
            :with-info="shownInfoHidden" :can-edit-plan="isAdmin" embedded @close="closeOverview" @add-event="openNewEvent"
            @event-click="openEvent" @save-day="openDayTemplate('save', $event)" @apply-day="openDayTemplate('apply', $event)"
          />
        </template>
      </USlideover>
      <PlanTimeEntryModal v-model:open="modalOpen" :code="modalCode" :day-entries="selectedDayEntries" @submit="onEntry" />
      <PlanQuickTimeEntry
        v-if="isAdmin" v-model:open="quickEntry.open" :reference="quickEntry.reference" :day-entries="selectedDayEntries"
        @submit="onEntry"
      />
      <PlanBreakModal v-model:open="breakOpen" @submit="onBreakSubmit" />
      <PlanCodeDetailsModal
        v-model:open="codeDetails.open" :code="codeDetails.code" :employee-id="codeDetails.employeeId" :date="codeDetails.date"
        @submit="onEntry"
      />
      <PlanEntryEditModal
        v-model:open="editOpen" :entry="editEntry" :plan="plan"
        :can-mark-sick="editEntry !== null && canMarkSick(editEntry.employeeId, editEntry.date)"
        @submit="onEditSubmit" @sick-leave="openSickLeave($event.employeeId, $event.date)"
      />
      <CalendarEventDialog
        v-if="canEditEvents" v-model:open="eventDialog.open" :event="eventDialog.event" :date="eventDialog.date"
        @save="saveEvent" @remove="eventDialog.event && removeEvent(eventDialog.event)"
        @attendance="eventDialog.event && openAttendance(eventDialog.event.id)"
      />
      <CalendarEventTrainingResult v-if="canEditEvents" v-model:open="trainingResult.open" :result="trainingResult.result" />
      <CalendarEventAttendanceDialog
        v-if="canEditEvents" v-model:open="attendance.open" :event-id="attendance.eventId" @saved="refresh"
      />
      <SickLeaveModal v-if="isAdmin" v-model:open="sickLeave.open" :target="sickLeave.target" @done="refresh" />
      <PlanWeekTemplateModal
        v-if="isAdmin" v-model:open="weekTemplate.open" :mode="weekTemplate.mode" :week-start="weekTemplate.weekStart"
        :groups="plan.groups" @done="refresh"
      />
      <PlanDayTemplateModal
        v-if="isAdmin" v-model:open="dayTemplate.open" :mode="dayTemplate.mode" :date="dayTemplate.date"
        :groups="plan.groups" :group-id="activeGroup" @done="refresh"
      />
      <PlanCellMenu
        v-if="isAdmin" v-model:open="cellMenu.open" :reference="cellMenu.reference"
        :templates="plan.templates" :codes="plan.codes"
        :selected-count="selection.cells.value.length" :gap-suggestions="gapSuggestions" :scope="scope"
        :can-mark-sick="sickLeaveCell !== null" :report-sick="plan.reportSickCodeId !== null" @sick-leave="menuActions.sickLeave"
        @template="menuActions.template" @code="menuActions.code" @special="menuActions.special" @clear="menuActions.clear"
        @clear-duties="menuActions.clearDuties" @fill-gap="menuActions.fillGap" @add-break="menuActions.addBreak" @report-sick="menuActions.reportSick"
      />
    </template>
    <template v-else-if="!lockedOut">
      <MonthNav :year="year" :month="month" @change="navigate" />
      <UAlert color="warning" variant="soft" :title="errorMessage(error)" />
    </template>
  </div>
</template>
