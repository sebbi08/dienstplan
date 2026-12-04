<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { CalendarEventDto, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { eventListDateText, eventListTimeText } from '~/utils/calendarLanes'
import { phoneEventWhen, teamLeaveList, upcomingEvents } from '~/utils/calendarPhone'
import { showsPersonEventLegend } from '~/utils/personEvents'

/**
 * Read-only year calendar for employees: everyone's leave and training, own sick days, the appointments meant for them
 * (also as yellow strips in the rows of the people they are for). A click on a Termin shows it, read-only.
 *
 * Phones: first the Terminliste from today (this year's and next year's), then „Urlaub im Team diesen Monat“ (what the
 * year grid shows the viewer), the year grid only after „Jahresübersicht“ – starting at the current month, its
 * explanation and colours folded. The computer shows the page as it always did.
 */
const today = todayIso()
const now = parseIsoDate(today)
const year = ref(now.year)
const { data: calendar, error } = await useFetch<YearCalendarDto>('/api/my/calendar', { query: { year } })
const shown = reactive<{ open: boolean; event: CalendarEventDto | null }>({ open: false, event: null })
function showEvent(event: CalendarEventDto) {
  Object.assign(shown, { open: true, event })
}

const narrow = useNarrow()
/** Phones: the year grid instead of the lists. */
const yearView = ref(false)
/** Phones, year grid: „Was bedeuten die Farben?“ opened. */
const legendOpen = ref(false)
/** Next year's appointments for the phone list (only fetched on a phone). */
const nextYearEvents = ref<CalendarEventDto[] | null>(null)
watch(narrow, (isNarrow) => {
  if (!isNarrow || nextYearEvents.value) return
  nextYearEvents.value = []
  // Without them the list still shows this year's; an error here says nothing more than the page above.
  $fetch<YearCalendarDto>('/api/my/calendar', { query: { year: now.year + 1 } })
    .then((next) => {
      nextYearEvents.value = next.events
    })
    .catch(() => {})
})
const thisYear = computed(() => (calendar.value?.year === now.year ? calendar.value : null))
const upcoming = computed(() => upcomingEvents([...(thisYear.value?.events ?? []), ...(nextYearEvents.value ?? [])], today))
const SHORT_LIST = 8
const allUpcoming = ref(false)
const listedEvents = computed(() => (allUpcoming.value ? upcoming.value : upcoming.value.slice(0, SHORT_LIST)))
const teamLeave = computed(() => (thisYear.value ? teamLeaveList(thisYear.value, now.month) : []))

/**
 * Phones, this year's grid: it starts at the current month; the months before it come back with „Frühere Monate“.
 * The computer (and another year) shows all twelve.
 */
const earlierShown = ref(false)
const hidesEarlier = computed(() => narrow.value === true && year.value === now.year && now.month > 1 && !earlierShown.value)
const months = computed(() => Array.from({ length: 12 }, (_, index) => index + 1).filter(month => !hidesEarlier.value || month >= now.month))
function openYearView() {
  yearView.value = true
  earlierShown.value = false
  window.scrollTo({ top: 0 })
}
function openList() {
  yearView.value = false
  year.value = now.year
  window.scrollTo({ top: 0 })
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ de.calendar.title }}</h1>
      <YearNav v-model="year" :class="yearView ? '' : 'max-md:hidden'" />
      <UButton
        v-if="yearView" color="neutral" variant="outline" size="sm" icon="i-lucide-list" class="ml-auto md:hidden"
        :label="de.calendarPhone.listView" @click="openList"
      />
    </div>
    <UAlert v-if="error" color="warning" variant="soft" :title="errorMessage(error)" />

    <!-- Phones: the lists first. -->
    <div v-if="!yearView && narrow !== false" class="space-y-5 md:hidden">
      <section class="space-y-2">
        <h2 class="text-lg font-semibold">{{ de.calendarPhone.upcoming }}</h2>
        <p v-if="!upcoming.length" class="text-sm text-gray-500">{{ de.calendarPhone.noUpcoming }}</p>
        <ul v-else class="divide-y divide-gray-100 rounded-lg bg-white text-sm ring-1 ring-gray-200">
          <li v-for="event in listedEvents" :key="event.id">
            <button type="button" class="flex w-full flex-wrap gap-x-2 px-3 py-2 text-left hover:bg-gray-50" @click="showEvent(event)">
              <span class="whitespace-nowrap font-medium">{{ phoneEventWhen(event).date }}</span>
              <span v-if="phoneEventWhen(event).time" class="whitespace-nowrap text-gray-500">{{ phoneEventWhen(event).time }}</span>
              <span class="min-w-0 break-words">{{ event.title }}</span>
            </button>
          </li>
        </ul>
        <UButton
          v-if="!allUpcoming && upcoming.length > SHORT_LIST" color="neutral" variant="link" size="sm"
          :label="de.calendarPhone.more(upcoming.length - SHORT_LIST)" @click="allUpcoming = true"
        />
      </section>
      <section class="space-y-2">
        <h2 class="text-lg font-semibold">{{ de.calendarPhone.teamLeave }}</h2>
        <p v-if="!teamLeave.length" class="text-sm text-gray-500">{{ de.calendarPhone.noTeamLeave }}</p>
        <ul v-else class="divide-y divide-gray-100 rounded-lg bg-white text-sm ring-1 ring-gray-200">
          <li v-for="item in teamLeave" :key="`${item.employeeId}-${item.from}`" class="px-3 py-2 break-words">{{ item.text }}</li>
        </ul>
      </section>
      <UButton color="neutral" variant="outline" icon="i-lucide-calendar-range" :label="de.calendarPhone.yearView" block @click="openYearView" />
    </div>

    <!-- The year grid: always on the computer, on phones after „Jahresübersicht“. -->
    <div :class="yearView ? 'space-y-4' : 'space-y-4 max-md:hidden'">
      <UButton
        color="neutral" variant="link" size="sm" class="px-0 md:hidden" :trailing-icon="legendOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        :aria-expanded="legendOpen" :label="de.calendarPhone.legend" @click="legendOpen = !legendOpen"
      />
      <div :class="legendOpen ? 'space-y-4' : 'space-y-4 max-md:hidden'">
        <p class="text-sm text-gray-500">{{ de.calendar.staffHint }}</p>
        <CalendarLegend :days="calendar?.days" :person-events="showsPersonEventLegend(calendar?.events)" />
        <CalendarGroupLegend v-if="calendar" :groups="calendar.groups" />
      </div>

      <UButton
        v-if="hidesEarlier && calendar" color="neutral" variant="outline" size="sm" icon="i-lucide-chevron-up"
        :label="de.calendarPhone.earlier(de.months[0]!, de.months[now.month - 2]!)" @click="earlierShown = true"
      />
      <div v-if="calendar" class="space-y-3 overflow-x-auto">
        <div v-for="month in months" :key="month" class="min-w-[900px] rounded-lg bg-white">
          <CalendarMonth :calendar="calendar" :month="month" open-events @event-click="showEvent" />
        </div>
      </div>

      <section v-if="calendar?.events.length" class="max-w-3xl space-y-2">
        <h2 class="text-lg font-semibold">{{ de.calendar.eventList }}</h2>
        <ul class="divide-y divide-gray-100 rounded-lg bg-white text-sm ring-1 ring-gray-200">
          <li v-for="event in calendar.events" :key="event.id" class="flex flex-wrap gap-x-3 px-3 py-2">
            <span class="whitespace-nowrap">{{ eventListDateText(event) }}</span>
            <span class="whitespace-nowrap text-gray-500">{{ eventListTimeText(event) }}</span>
            <span class="break-words">{{ event.title }}</span>
          </li>
        </ul>
      </section>
    </div>

    <UModal v-model:open="shown.open" :title="de.calendar.title2">
      <template #body>
        <dl v-if="shown.event" class="space-y-2 text-sm">
          <div><dt class="text-xs text-gray-500">{{ de.calendar.title2 }}</dt><dd class="break-words font-medium">{{ shown.event.title }}</dd></div>
          <div><dt class="text-xs text-gray-500">{{ de.calendar.date }}</dt><dd>{{ eventListDateText(shown.event) }}</dd></div>
          <div v-if="eventListTimeText(shown.event)">
            <dt class="text-xs text-gray-500">{{ de.calendar.time }}</dt><dd>{{ eventListTimeText(shown.event) }}</dd>
          </div>
        </dl>
        <div class="mt-4 flex justify-end">
          <UButton color="neutral" variant="ghost" :label="de.common.close" @click="shown.open = false" />
        </div>
      </template>
    </UModal>
  </div>
</template>
