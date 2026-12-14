<script setup lang="ts">
import { weekday } from '#shared/domain/dates'
import type { LeavePlanningSummaryDto, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDayShort } from '~/utils/format'
import { requestKindBadge } from '~/utils/leaveRequestKinds'

/**
 * „Kalender & Urlaub“ → „Kalender“ for the leave planners (formerly the tab „Planung“ of „Urlaubsplanung“): the open
 * requests to decide, „Abwesenheit eintragen“ per person (with plan.edit; the own leave only the Träger, others request
 * it) and the limit „Höchstzahl gleichzeitig im Urlaub“. The year calendar below shows the people on leave per day.
 * `changed`: a decision, an entry or the limit was saved (the page reloads the calendar and the menu's count).
 */
const props = defineProps<{ planning: LeavePlanningSummaryDto; employees: YearCalendarDto['employees'] }>()
const emit = defineEmits<{ changed: [] }>()
const run = useAction(async () => emit('changed'))

const limit = ref<number | null>(null)
watch(() => props.planning.maxConcurrent, value => (limit.value = value ?? null), { immediate: true })
function saveLimit() {
  const value = limit.value === null || String(limit.value) === '' ? null : Number(limit.value)
  run(() => $fetch<unknown>('/api/leave-settings/max', { method: 'PUT', body: { value } }), de.common.saved)
}

const daysText = (dates: string[]) => dates.map(date => formatDayShort(date, weekday(date))).join(', ')

// „Abwesenheit eintragen“ per person, as editing the plan; the own leave only the Träger (others request it).
const { user } = useUserSession()
const { can } = useCan()
const entryEmployees = computed(() => (can('plan.edit') ? props.employees : [])
  .filter(employee => employee.id !== user.value?.employeeId || user.value?.role === 'provider'))
const entryItems = computed(() => entryEmployees.value.map(employee => ({ label: employee.name, value: employee.id })))
/** The chosen person (undefined: none yet) and the dialog. */
const entryEmployeeId = ref<number | undefined>(undefined)
const entryOpen = ref(false)
const entryName = computed(() => entryEmployees.value.find(employee => employee.id === entryEmployeeId.value)?.name ?? '')
</script>

<template>
  <div class="space-y-4">
    <section id="offene-antraege" class="max-w-4xl scroll-mt-20 space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.leavePlanning.openRequests }}</h2>
      <p v-if="!planning.openRequests.length" class="text-sm text-gray-500">{{ de.leavePlanning.noOpenRequests }}</p>
      <div v-for="request in planning.openRequests" :key="request.id" class="space-y-1 border-t border-gray-100 pt-2 text-sm first:border-0 first:pt-0">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="font-semibold">{{ request.name }}</span>
          <UBadge v-if="requestKindBadge(request.kind)" color="secondary" variant="soft" :label="requestKindBadge(request.kind)!" />
          <span>{{ de.leavePlanning.range(formatDate(request.startDate), formatDate(request.endDate), request.workdays) }}</span>
          <LeaveDecisionButtons class="ml-auto" :request="request" @decided="emit('changed')" />
        </div>
        <p v-if="request.note" class="text-gray-600">„{{ request.note }}“</p>
        <p v-if="request.overLimitDates.length" class="font-medium text-purple-700">
          {{ de.leavePlanning.overLimitDays(daysText(request.overLimitDates)) }}
        </p>
      </div>
    </section>

    <div class="flex max-w-4xl flex-wrap gap-4">
      <form
        v-if="entryEmployees.length" class="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200"
        @submit.prevent="entryOpen = entryEmployeeId !== undefined"
      >
        <UFormField :label="de.leaveEntry.person">
          <USelect v-model="entryEmployeeId" :items="entryItems" :placeholder="de.leaveEntry.personPlaceholder" class="w-56" />
        </UFormField>
        <UButton type="submit" icon="i-lucide-calendar-plus" :label="de.leaveEntry.add" :disabled="entryEmployeeId === undefined" />
        <LeaveEntryDialog
          v-if="entryEmployeeId !== undefined" v-model:open="entryOpen" :employee-id="entryEmployeeId" :name="entryName"
          @saved="emit('changed')"
        />
      </form>

      <form class="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200" @submit.prevent="saveLimit">
        <UFormField :label="de.leavePlanning.limit" :hint="de.leavePlanning.limitHint">
          <UInput v-model.number="limit" type="number" min="1" max="100" class="w-32" />
        </UFormField>
        <UButton type="submit" :label="de.common.save" />
      </form>
    </div>
  </div>
</template>
