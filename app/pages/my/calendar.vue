<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { CalendarEventDto, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { eventListDateText, eventListTimeText } from '~/utils/calendarLanes'
import { showsPersonEventLegend } from '~/utils/personEvents'

/**
 * Read-only year calendar for employees: everyone's leave and training, own sick days, the appointments meant for them
 * (also as yellow strips in the rows of the people they are for). A click on a Termin shows it, read-only.
 */
const year = ref(parseIsoDate(todayIso()).year)
const { data: calendar, error } = await useFetch<YearCalendarDto>('/api/my/calendar', { query: { year } })
const shown = reactive<{ open: boolean; event: CalendarEventDto | null }>({ open: false, event: null })
function showEvent(event: CalendarEventDto) {
  Object.assign(shown, { open: true, event })
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ de.calendar.title }}</h1>
      <YearNav v-model="year" />
    </div>
    <p class="text-sm text-gray-500">{{ de.calendar.staffHint }}</p>
    <UAlert v-if="error" color="warning" variant="soft" :title="errorMessage(error)" />
    <CalendarLegend :days="calendar?.days" :person-events="showsPersonEventLegend(calendar?.events)" />
    <CalendarGroupLegend v-if="calendar" :groups="calendar.groups" />

    <div v-if="calendar" class="space-y-3 overflow-x-auto">
      <div v-for="month in 12" :key="month" class="min-w-[900px] rounded-lg bg-white">
        <CalendarMonth :calendar="calendar" :month="month" open-events @event-click="showEvent" />
      </div>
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
</template>
