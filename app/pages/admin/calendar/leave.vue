<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { LeaveSettingsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { CALENDAR_PATH, calendarTabs } from '~/utils/areaTabs'
import type { LeaveFilter } from '~/utils/leaveYearList'

/**
 * „Kalender & Urlaub“ → „Alle Anträge und Urlaube“ (formerly „Urlaubsplanung“ → `?tab=all`): every request and leave
 * period of the year, open ones decided here as well, with its print view. For the leave planners (leave.plan; while
 * leave requests are off the list says so); anyone else goes to the year calendar instead.
 */
const route = useRoute()
const year = ref(Number(route.query.year) || parseIsoDate(todayIso()).year)
const { can } = useCan()
if (!can('leave.plan')) await navigateTo({ path: CALENDAR_PATH, query: route.query }, { replace: true })
// The planner flag (the tabs) from the layout's /api/leave-settings – no request of its own.
const { data: leaveSettings } = useNuxtData<LeaveSettingsDto>('leave-settings')
const isPlanner = computed(() => !!leaveSettings.value?.isPlanner)
const yearFilter = ref<LeaveFilter>({ employeeId: null, kind: null, status: null })
// Decisions also update the open-request count in the menu.
const decided = () => refreshNuxtData('leave-settings')
</script>

<template>
  <div class="space-y-4">
    <AreaTabs :tabs="calendarTabs(can, { planner: isPlanner })" :query="{ year: String(year) }" />
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ de.leaveYearList.tabAll }}</h1>
      <HelpLink topic="leavePlanning" />
      <YearNav v-model="year" />
    </div>
    <LeaveYearList v-if="can('leave.plan')" v-model:filter="yearFilter" :year="year" @decided="decided" />
  </div>
</template>
