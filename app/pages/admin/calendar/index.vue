<script setup lang="ts">
import { eventLastDay, mayChangeEvent, personEventDays } from '#shared/domain/calendarEvents'
import { parseIsoDate, todayIso, weekday } from '#shared/domain/dates'
import { mayChangeTrainingEvent } from '#shared/domain/eventTraining'
import type {
  CalendarEventAudienceDto, CalendarEventDto, CalendarEventSaveDto, CalendarEventSaveResultDto, EventTrainingResultDto, LeavePlanningDto,
  LeavePlanningSummaryDto, LeaveSettingsDto, YearCalendarDto,
} from '#shared/types/api'
import { de } from '~/locales/de'
import { needsTrainingDialog, saveCalendarEvent, trainingSummary } from '~/utils/eventTraining'
import { absenceDates } from '~/utils/calendarKinds'
import { calendarEventTitle, eventListDateText, eventListTimeText, eventVisibilityText } from '~/utils/calendarLanes'
import { mayAddPersonEvent, personEventBlockedNote, showsPersonEventLegend } from '~/utils/personEvents'
import { calendarPrintItems } from '~/utils/calendarPrint'
import { attendanceIdOf } from '~/utils/eventRequirements'
import { SHOW_REQUESTS_KEY, requestCells, requestText, showRequestsFrom } from '~/utils/calendarRequests'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDateTime, formatDayShort } from '~/utils/format'
import { calendarTabs, LEAVE_LIST_PATH } from '~/utils/areaTabs'

/**
 * „Kalender & Urlaub“ → „Kalender“: one year calendar for the office, each part by its right (formerly the pages
 * „Kalender“ and „Urlaubsplanung“ → „Planung“).
 * - calendar.edit: the calendar from /api/calendar – Termine, closures, holidays, everyone's absences and, for the
 *   Leitung, the Träger and the leave planners, the open requests hatched. Entries are made by clicking: an employee day
 *   enters Urlaub/ÜF/Krank/Fortbildung/Schule into the plan (workdays only, up to a chosen date); the appointments row
 *   adds or edits the appointments. Terminliste and print.
 * - the leave planners (leave.plan while leave requests are on): the open requests to decide, „Abwesenheit eintragen“,
 *   the limit and a row with the people on leave per day (/api/leave-planning; without calendar.edit with its own
 *   calendar of leave and wishes, no Termine – as the former leave planning).
 * - the leave overview (Leitung, Träger): the notice on remaining leave („Hinweis auf Resturlaub ‹Jahr›“).
 */
const route = useRoute()
const year = ref(Number(route.query.year) || parseIsoDate(todayIso()).year)
const { can: canTab } = useCan()
const editor = computed(() => canTab('calendar.edit'))
// The planner flag (the tabs, the menu's count) from the layout's /api/leave-settings – no request of its own.
const { data: leaveSettings } = useNuxtData<LeaveSettingsDto>('leave-settings')
const isPlanner = computed(() => !!leaveSettings.value?.isPlanner)
/**
 * The year's calendar and leave planning in one go – both requests at once, and the grid and the counts switch to a new
 * year together. The planning only with leave.plan; while leave requests are off (or the account plans elsewhere) the
 * server refuses it and there is none (LEAVE_PLANNING_OFF), any other error shows.
 */
const LEAVE_PLANNING_OFF = ['leave_requests_off', 'not_leave_planner']
const requestFetch = useRequestFetch()
interface Loaded {
  calendarData: YearCalendarDto | null
  planning: LeavePlanningDto | LeavePlanningSummaryDto | null
  planningError: string | null
}
const { data: loaded, error: loadError, refresh: reload } = await useAsyncData<Loaded>('admin-calendar', async () => {
  const shownYear = year.value
  const [calendarData, leave] = await Promise.all([
    editor.value ? requestFetch<YearCalendarDto>('/api/calendar', { query: { year: shownYear } }) as Promise<YearCalendarDto> : null,
    canTab('leave.plan')
      ? requestFetch<LeavePlanningDto | LeavePlanningSummaryDto>('/api/leave-planning', { query: { year: shownYear, summary: editor.value ? '1' : undefined } })
          .then((planning): Pick<Loaded, 'planning'> & { error: string | null } => ({ planning, error: null }), (error: unknown) => ({
            planning: null, error: LEAVE_PLANNING_OFF.includes(errorCode(error) ?? '') ? null : errorMessage(error),
          }))
      : { planning: null, error: null },
  ])
  return { calendarData, planning: leave.planning, planningError: leave.error }
}, { watch: [year] })
const planning = computed<Loaded['planning']>(() => loaded.value?.planning ?? null)
const planningError = computed<string | null>(() => loaded.value?.planningError ?? null)
/** The calendar shown: whoever edits it gets it with the Termine, a planner without calendar.edit the leave planning's. */
const calendar = computed<YearCalendarDto | null>(() => {
  const leave = planning.value
  return loaded.value?.calendarData ?? (leave && 'calendar' in leave ? leave.calendar : null)
})
/** Reloads what the viewer sees (a decision or the limit also changes the menu's count of open requests). */
async function refresh() {
  await Promise.all([reload(), planning.value ? refreshNuxtData('leave-settings') : undefined])
}
const run = useAction(refresh)
const confirm = useConfirm()
const toast = useToast()

/** „Wer sieht ihn?“ of the list, with the names of the chosen groups / people. */
const visibilityOf = (event: CalendarEventDto) => eventVisibilityText(event, calendar.value)

/**
 * The group the print button opens ("all": every group one after another, "none": the people without a group). A
 * choice the shown year does not have (nobody in that group) falls back to "all", visibly in the select too.
 */
const printPick = ref('all')
const printGroupItems = computed(() => (calendar.value ? calendarPrintItems(calendar.value, de.calendar.printAllGroups, de.calendar.printNoGroup) : []))
const printGroup = computed({
  get: () => (printGroupItems.value.some(item => item.value === printPick.value) ? printPick.value : 'all'),
  set: (value) => { printPick.value = value },
})

// --- open leave requests (Leitung, Träger, leave planners: the server sends them only to them) ---------------
/** „Anträge zeigen“: on by default, remembered on this device. */
const showRequests = ref(true)
onMounted(() => {
  try {
    showRequests.value = showRequestsFrom(localStorage.getItem(SHOW_REQUESTS_KEY))
  }
  catch { /* no storage: keep the default */ }
})
watch(showRequests, (value) => {
  try {
    localStorage.setItem(SHOW_REQUESTS_KEY, String(value))
  }
  catch { /* no storage */ }
})
const shownRequests = computed(() => (showRequests.value ? calendar.value?.requests ?? null : null))
const planningLink = computed(() => ({ path: LEAVE_LIST_PATH, query: { year: String(year.value) } }))

// --- absences -------------------------------------------------------------------------------------------
const absence = reactive({ open: false, employeeId: 0, date: '' })
const absenceTitle = computed(() => {
  const name = calendar.value?.employees.find(employee => employee.id === absence.employeeId)?.name ?? ''
  return absence.date ? `${name} · ${formatDayShort(absence.date, weekday(absence.date))}${absence.date.slice(0, 4)}` : name
})
/** Kinds the calendar can remove again (Feiertag/Schließtag stay; they come from holidays and closures). */
const REMOVABLE = ['sick', 'maternity', 'vacation', 'overtime_off', 'special_leave', 'training']
const hasAbsence = computed(() => REMOVABLE.includes(calendar.value?.days[absence.employeeId]?.[absence.date] ?? ''))
/** The open request on the clicked day (shown in the dialog with the way to the leave planning). */
const absenceRequest = computed(() => requestCells(shownRequests.value?.requests ?? []).get(absence.employeeId)?.get(absence.date))

function openAbsence(employeeId: number, date: string) {
  Object.assign(absence, { open: true, employeeId, date })
}

/**
 * Working days of that employee: Mon–Fri without public holidays and without their contractual days off; „abwesend“
 * and a full Elternzeit are left as they are (absenceDates).
 */
function workdays(employeeId: number, from: string, to: string): string[] {
  return absenceDates(calendar.value, employeeId, from, to)
}

async function applyAbsence(codeId: number | null, until: string) {
  const data = calendar.value
  if (!data) return
  const employeeId = absence.employeeId
  if (until < absence.date) {
    toast.add({ title: de.calendar.untilBeforeStart, color: 'error' })
    return
  }
  const dates = workdays(employeeId, absence.date, until)
  let body
  if (codeId === null) {
    const removable = dates.filter(date => REMOVABLE.includes(data.days[employeeId]?.[date] ?? ''))
    if (!removable.length) return
    // E.g. half a day ÜF next to a duty: removing clears the whole day, so ask first.
    const withOthers = removable.filter(date => data.otherEntries[employeeId]?.includes(date)).length
    if (withOthers && !await confirm(de.calendar.removeConfirm(withOthers))) return
    body ={ cells: removable.map(date => ({ employeeId, date })), mode: 'clear', entry: null }
  }
  else {
    if (!dates.length) {
      toast.add({ title: de.calendar.noWorkdays, color: 'warning' })
      return
    }
    const replaced = dates.filter(date => data.otherEntries[employeeId]?.includes(date)).length
    if (replaced && !await confirm(de.calendar.replaceConfirm(replaced), { danger: false })) return
    body = { cells: dates.map(date => ({ employeeId, date })), mode: 'replace', entry: { kind: 'code', codeId } }
  }
  if (await run(() => $fetch<unknown>('/api/entries', { method: 'POST', body }), de.common.saved)) absence.open = false
}

// --- appointments ---------------------------------------------------------------------------------------
/** `employeeId`: a new Termin from a person's day („Termin eintragen“ in its picker), for that person. */
const eventDialog = reactive<{ open: boolean; event: CalendarEventDto | null; date: string; employeeId: number | null }>({
  open: false, event: null, date: '', employeeId: null,
})

function openNewEvent(date: string, employeeId: number | null = null) {
  Object.assign(eventDialog, { open: true, event: null, date, employeeId })
}

function openEvent(event: CalendarEventDto) {
  absence.open = false
  Object.assign(eventDialog, { open: true, event, date: event.date, employeeId: null })
}

/** „Termin eintragen“ in the picker of a person's day: only for whoever may edit the calendar. */
const mayAddEvent = computed(() => mayAddPersonEvent(canTab))
function addPersonEvent() {
  absence.open = false
  openNewEvent(absence.date, absence.employeeId)
}
/**
 * Who the Termin dialog can choose (same route and rule as the dialog): loaded once, when a person's day is first clicked.
 * For someone who left „Termin eintragen“ is disabled with a hint (personEventBlockedNote).
 */
const eventAudience = ref<CalendarEventAudienceDto | null>(null)
watch(() => absence.open, (isOpen) => {
  if (!isOpen || !mayAddEvent.value || eventAudience.value) return
  $fetch<CalendarEventAudienceDto>('/api/calendar-events/audience').then((audience) => { eventAudience.value = audience }).catch(() => {})
})
const addEventNote = computed(() => personEventBlockedNote(eventAudience.value, absence.employeeId))
/** The person's Termine on the clicked day (listed in the picker, each opens the Termin). */
const absenceEvents = computed(() => (calendar.value
  ? personEventDays(calendar.value.events, [absence.date]).get(absence.employeeId)?.get(absence.date) ?? []
  : []))

/** What saving a Pflichttermin with „im Dienstplan eintragen“ did to the plan: a dialog when days were left out. */
const trainingResult = reactive<{ open: boolean; result: EventTrainingResultDto | null }>({ open: false, result: null })

/** Saves; writing into a released month is asked first (saveCalendarEvent) – cancelled, the dialog stays open. */
async function saveEvent(value: CalendarEventSaveDto) {
  const event = eventDialog.event
  const saved = { value: null as CalendarEventSaveResultDto | null }
  const ok = await run(async () => {
    saved.value = await saveCalendarEvent(event?.id ?? null, value, confirm)
  })
  if (ok && saved.value) {
    toast.add({ title: de.common.saved, color: 'success' })
    eventDialog.open = false
    year.value = parseIsoDate(value.date).year
    const planEntries = saved.value?.planEntries ?? null
    if (needsTrainingDialog(planEntries)) Object.assign(trainingResult, { open: true, result: planEntries })
    else if (planEntries) toast.add({ title: de.eventTraining.resultTitle, description: trainingSummary(planEntries), color: 'success' })
  }
}

async function removeEvent(event: CalendarEventDto) {
  const question = event.training ? de.eventTraining.deleteConfirm : event.requirement ? de.eventRequirements.deleteConfirm : de.calendar.confirmDelete
  if (!await confirm(question)) return
  if (await run(() => $fetch<unknown>(`/api/calendar-events/${event.id}`, { method: 'DELETE' }), de.common.deleted)) eventDialog.open = false
}

// --- „Teilnahme bestätigen“ of a Pflichttermin (also opened from „Offen für dich“: ?attendance=<id>) -----------
const mayConfirm = computed(() => canTab('employees.edit'))
const attendance = reactive<{ open: boolean; eventId: number | null }>({ open: false, eventId: null })
function openAttendance(eventId: number) {
  eventDialog.open = false
  Object.assign(attendance, { open: true, eventId })
}
/** From its last day on (the button; the server checks it as well). */
const confirmable = (event: CalendarEventDto) => !!event.requirement && mayConfirm.value && eventLastDay(event) <= todayIso()
/**
 * The Terminliste's delete button: a Pflichttermin only for whoever may enter Pflichttermine, as in the dialog (and the
 * server); never the Pflichttermin of a Schließzeit (deleted there).
 */
const deletable = (event: CalendarEventDto) => mayChangeEvent(!!event.requirement, canTab('employees.edit'))
  && mayChangeTrainingEvent(!!event.training, canTab('plan.edit')) && !event.closure
// On the client, at once and whenever the query changes (a link followed on this page reuses it).
onMounted(() => {
  watch(() => route.query.attendance, (value) => {
    const id = attendanceIdOf(value)
    if (id !== null && mayConfirm.value) openAttendance(id)
  }, { immediate: true })
})
async function attendanceSaved() {
  await refresh()
  // Leaves „Offen für dich“ up to date (it reloads on a route change).
  if (route.query.attendance) await navigateTo({ query: { ...route.query, attendance: undefined } }, { replace: true })
}
</script>

<template>
  <div class="space-y-4">
    <AreaTabs :tabs="calendarTabs(canTab, { planner: isPlanner })" :query="{ year: String(year) }" />
    <div class="flex flex-wrap items-center gap-3">
      <!-- Only the notice on remaining leave (the leave overview alone): no calendar to name. -->
      <h1 class="text-2xl font-semibold">{{ editor || calendar ? de.calendar.title : de.nav.calendarLeave }}</h1>
      <!-- „?“: deciding leave for the planners, the Termine for the calendar's editors, else the notice on remaining leave. -->
      <template v-if="planning"><HelpLink topic="leavePlanning" /></template>
      <template v-else-if="editor"><HelpLink topic="calendar" /></template>
      <template v-else-if="canTab('leave.overview')"><HelpLink topic="leaveNotice" /></template>
      <YearNav v-model="year" />
      <template v-if="editor">
        <!-- What the printout shows: all groups one after another (each on its own pages) or one group. -->
        <USelect
          v-if="calendar?.groups.length" v-model="printGroup" :items="printGroupItems" class="ml-auto w-56"
          :aria-label="de.calendar.printGroupLabel"
        />
        <UButton
          :class="calendar?.groups.length ? '' : 'ml-auto'" color="neutral" variant="outline" icon="i-lucide-printer" :label="de.year.print"
          :to="`/admin/print/calendar/${year}${printGroup === 'all' ? '' : `?group=${printGroup}`}`" target="_blank"
        />
      </template>
    </div>
    <!-- Without calendar.edit the own Termine stay in „Mein Kalender“ (the menu entry leads here now). -->
    <NuxtLink v-if="!editor && canTab('calendar.own')" to="/my/calendar" class="inline-block text-sm text-sky-700 hover:underline">
      {{ de.calendar.ownCalendar }}
    </NuxtLink>

    <!-- The leave planners: the open requests to decide (at the top), „Abwesenheit eintragen“ and the limit. -->
    <UAlert v-if="loadError" color="warning" variant="soft" :title="errorMessage(loadError)" />
    <UAlert v-if="planningError" color="warning" variant="soft" :title="planningError" />
    <CalendarLeavePlanning v-if="planning" :planning="planning" :employees="calendar?.employees ?? []" @changed="refresh" />

    <template v-if="calendar">
      <p v-if="editor" class="text-sm text-gray-500">{{ de.year.adminOnly }} {{ de.calendar.clickHint }}</p>
      <div v-if="calendar.requests" class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <USwitch v-model="showRequests" :label="de.calendar.showRequests" />
        <NuxtLink v-if="calendar.requests.canPlan" :to="planningLink" class="text-sm text-sky-700 hover:underline">{{ de.calendar.toPlanning }}</NuxtLink>
        <span v-if="showRequests" class="text-xs text-gray-500">{{ de.calendar.requestsHint }}</span>
      </div>
      <CalendarLegend v-if="editor" :requests="!!shownRequests" :counts="!!planning" :days="calendar.days" :person-events="showsPersonEventLegend(calendar.events)" />
      <CalendarLegend v-else planning :days="calendar.days" />
      <CalendarGroupLegend :groups="calendar.groups" />

      <div class="space-y-3 overflow-x-auto">
        <div v-for="month in 12" :key="month" class="min-w-[900px] rounded-lg bg-white">
          <CalendarMonth
            :calendar="calendar" :month="month" :editable="editor" :requests="shownRequests" :no-events="!editor"
            :counts="planning?.counts" :limit="planning?.maxConcurrent"
            @day-click="openAbsence" @event-day-click="openNewEvent" @event-click="openEvent"
          />
        </div>
      </div>
    </template>

    <section v-if="editor" class="max-w-4xl space-y-3">
      <h2 class="text-lg font-semibold">{{ de.calendar.eventList }}</h2>
      <p v-if="!calendar?.events.length" class="text-sm text-gray-500">{{ de.calendar.noEvents }}</p>
      <!-- Scrolls sideways on its own on a phone, the page does not. -->
      <div v-else class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200">
        <table class="w-full text-sm">
          <thead class="bg-gray-100 text-left text-xs text-gray-600">
            <tr>
              <th class="px-3 py-2">{{ de.calendar.date }}</th><th class="px-3 py-2">{{ de.calendar.time }}</th>
              <th class="px-3 py-2">{{ de.calendar.title2 }}</th><th class="px-3 py-2">{{ de.calendar.staffColumn }}</th><th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in calendar.events" :key="event.id" class="border-t border-gray-100">
              <td class="whitespace-nowrap px-3 py-2">{{ eventListDateText(event) }}</td>
              <td class="whitespace-nowrap px-3 py-2">{{ eventListTimeText(event) }}</td>
              <td class="px-3 py-2">
                {{ event.title }}
                <span v-if="event.requirement" class="mt-0.5 flex flex-wrap items-center gap-1">
                  <UBadge size="sm" variant="soft" color="warning" :label="de.eventRequirements.badge(event.requirement.typeName)" />
                  <span v-if="event.requirement.confirmedAt" class="text-xs text-green-700">
                    {{ de.eventRequirements.confirmedOn(formatDateTime(event.requirement.confirmedAt)) }}
                  </span>
                  <span v-else-if="eventLastDay(event) <= todayIso()" class="text-xs text-amber-800">{{ de.eventRequirements.unconfirmed }}</span>
                </span>
              </td>
              <td class="px-3 py-2">{{ visibilityOf(event) }}</td>
              <td class="whitespace-nowrap px-3 py-2 text-right">
                <UButton
                  v-if="confirmable(event)" size="xs" color="primary" variant="ghost" icon="i-lucide-user-check"
                  :label="de.eventRequirements.confirm" @click="openAttendance(event.id)"
                />
                <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="de.common.edit" @click="openEvent(event)" />
                <UButton
                  v-if="deletable(event)" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete"
                  @click="removeEvent(event)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- „Hinweis auf Resturlaub ‹Jahr›“: whoever sees the leave overview (Leitung, Träger), also without planning. -->
    <LeaveForfeitList v-if="canTab('leave.overview')" :year="year" />

    <CalendarAbsenceDialog
      v-model:open="absence.open" :title="absenceTitle" :date="absence.date" :codes="calendar?.absenceCodes ?? []"
      :has-absence="hasAbsence" :can-add-event="mayAddEvent" :add-event-note="addEventNote" @apply="applyAbsence" @add-event="addPersonEvent"
    >
      <div v-if="absenceRequest" class="space-y-1 rounded-md bg-green-50 p-2 text-sm ring-1 ring-green-200">
        <p>{{ requestText(absenceRequest) }}</p>
        <NuxtLink v-if="calendar?.requests?.canPlan" :to="planningLink" class="text-sky-700 hover:underline">{{ de.calendar.toPlanning }}</NuxtLink>
      </div>
      <div v-if="absenceEvents.length" class="space-y-1 rounded-md bg-yellow-50 p-2 text-sm ring-1 ring-yellow-300">
        <p class="font-medium">{{ de.calendar.personEventsOfDay }}</p>
        <UButton
          v-for="item in absenceEvents" :key="item.id" class="block w-full text-left" color="neutral" variant="link" size="sm"
          icon="i-lucide-pencil" :label="calendarEventTitle(item)" @click="openEvent(item)"
        />
      </div>
    </CalendarAbsenceDialog>
    <CalendarEventDialog
      v-model:open="eventDialog.open" :event="eventDialog.event" :date="eventDialog.date" :employee-id="eventDialog.employeeId"
      @save="saveEvent" @remove="eventDialog.event && removeEvent(eventDialog.event)"
      @attendance="eventDialog.event && openAttendance(eventDialog.event.id)"
    />
    <CalendarEventTrainingResult v-model:open="trainingResult.open" :result="trainingResult.result" />
    <CalendarEventAttendanceDialog v-model:open="attendance.open" :event-id="attendance.eventId" @saved="attendanceSaved" />
  </div>
</template>
