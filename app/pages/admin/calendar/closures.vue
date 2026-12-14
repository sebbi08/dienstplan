<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { ClosureListItemDto, ClosureMode, ClosureSaveDto, EventTrainingResultDto, LeaveSettingsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { closureDefaultDate, closureYearFromQuery, closuresInYear } from '~/utils/closures'
import { formatDate, formatNumber } from '~/utils/format'
import { calendarTabs } from '~/utils/areaTabs'
import { closureRequirementForm, closureRequirementInput } from '~/utils/closureRequirement'
import { needsTrainingDialog, trainingSummary } from '~/utils/eventTraining'

/**
 * „Kalender & Urlaub“ → Schließzeiten (former menu entry; /admin/closures sends here): one year switcher (kept in the
 * address as ?year=) for the closures, the public holidays and the earlier closings. All closures are loaded once and filtered here (a facility has only a few a year).
 */
const route = useRoute()
const router = useRouter()
const year = computed({
  get: () => closureYearFromQuery(route.query.year, parseIsoDate(todayIso()).year),
  set: value => router.replace({ query: { ...route.query, year: String(value) } }),
})

const { data: list, refresh } = await useFetch<ClosureListItemDto[]>('/api/closures')
const shown = computed(() => closuresInYear(list.value ?? [], year.value))
const run = useAction(refresh)
const confirm = useConfirm()
const form = reactive<{ startDate: string; endDate: string; label: string; mode: ClosureMode }>({
  startDate: todayIso(), endDate: todayIso(), label: '', mode: 'vacation',
})
watch(year, (value) => {
  const date = closureDefaultDate(todayIso(), value)
  Object.assign(form, { startDate: date, endDate: date })
}, { immediate: true })
const modeItems = (['vacation', 'closure_day'] as const).map(mode => ({ label: de.closures.modes[mode], value: mode }))
// „Ist ein Pflichttermin“ (only „Schließtag“, only with the Pflichttermin and the plan right): the title starts as the name.
const requirement = ref(closureRequirementForm(null, ''))
const requirementError = ref('')
watch(() => form.label, (label, before) => {
  if (requirement.value.title === (before ?? '')) requirement.value.title = label
})
watch(requirement, () => { requirementError.value = '' }, { deep: true })

/** What the closure's Pflichttermin did to the plan: the Termin dialog's result (a dialog when days were left out). */
const toast = useToast()
const trainingResult = reactive<{ open: boolean; result: EventTrainingResultDto | null }>({ open: false, result: null })
function showPlanEntries(planEntries: EventTrainingResultDto | null) {
  if (needsTrainingDialog(planEntries)) Object.assign(trainingResult, { open: true, result: planEntries })
  else if (planEntries) toast.add({ title: de.eventTraining.resultTitle, description: trainingSummary(planEntries), color: 'success' })
}

async function create() {
  const created = { ...form }
  let body: Record<string, unknown> = created
  if (created.mode === 'closure_day' && mayRequirement.value && requirement.value.on) {
    const checked = closureRequirementInput(requirement.value)
    if ('error' in checked) {
      requirementError.value = checked.error
      return
    }
    body = { ...created, requirement: checked.input }
  }
  const saved = { value: null as ClosureSaveDto | null }
  const ok = await run(async () => {
    saved.value = await $fetch<ClosureSaveDto>('/api/closures', { method: 'POST', body })
  }, de.common.saved)
  if (!ok) return
  showPlanEntries(saved.value?.planEntries ?? null)
  form.label = ''
  requirement.value = closureRequirementForm(null, '')
  // A closure entered for another year: show that year, so it does not seem to vanish.
  if (closuresInYear([created], year.value).length === 0) year.value = parseIsoDate(created.startDate).year
}

const editing = ref<ClosureListItemDto | null>(null)
const editOpen = ref(false)
function edit(closure: ClosureListItemDto) {
  editing.value = closure
  editOpen.value = true
}
/** Reloads the list (with its leave days); a closure moved out of the shown year takes the page to its year. */
async function edited(closure: ClosureSaveDto) {
  showPlanEntries(closure.planEntries)
  await refresh()
  if (closuresInYear([closure], year.value).length === 0) year.value = parseIsoDate(closure.startDate).year
}

async function remove(closure: ClosureListItemDto) {
  // A closure with a Pflichttermin says that the Termin goes too (confirmed participations stay).
  const text = closure.requirement ? `${de.closures.confirmDelete} ${de.closures.requirementRemove(closure.requirement.title)}` : de.closures.confirmDelete
  if (await confirm(text)) run(() => $fetch<unknown>(`/api/closures/${closure.id}`, { method: 'DELETE' }), de.common.deleted)
}
// The tabs of the page (a former menu entry each); „Alle Anträge und Urlaube“ for the leave planners (the menu's
// /api/leave-settings, loaded by the layout).
const { can: canTab } = useCan()
const { data: leaveSettings } = useNuxtData<LeaveSettingsDto>('leave-settings')
const isPlanner = computed(() => !!leaveSettings.value?.isPlanner)
const mayRequirement = computed(() => canTab('employees.edit') && canTab('plan.edit'))
</script>

<template>
  <div class="max-w-4xl space-y-6">
    <AreaTabs :tabs="calendarTabs(canTab, { planner: isPlanner })" :query="{ year: String(year) }" />
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ de.closures.title }}</h1>
      <HelpLink topic="closures" />
      <YearNav v-model="year" />
    </div>
    <p v-if="!shown.length" class="text-sm text-gray-500">{{ de.closures.emptyYear(year) }}</p>
    <table v-else class="w-full overflow-hidden rounded-lg bg-white text-sm ring-1 ring-gray-200">
      <thead class="bg-gray-100 text-left text-xs text-gray-600">
        <tr><th class="px-3 py-2">{{ de.closures.from }}</th><th class="px-3 py-2">{{ de.closures.to }}</th><th class="px-3 py-2">{{ de.closures.label }}</th><th class="px-3 py-2">{{ de.closures.mode }}</th><th class="px-3 py-2 text-right">{{ de.closures.leaveDays }}</th><th /></tr>
      </thead>
      <tbody>
        <tr v-for="closure in shown" :key="closure.id" class="border-t border-gray-100">
          <td class="px-3 py-2">{{ formatDate(closure.startDate) }}</td>
          <td class="px-3 py-2">{{ formatDate(closure.endDate) }}</td>
          <td class="px-3 py-2">
            {{ closure.label }}
            <span v-if="closure.requirement" class="mt-0.5 block text-xs text-amber-800">{{ de.closures.requirementBadge(closure.requirement.title) }}</span>
          </td>
          <td class="px-3 py-2">{{ de.closures.modes[closure.mode] }}</td>
          <td class="px-3 py-2 text-right" :class="{ 'text-gray-500': closure.leaveDays === null }">
            {{ closure.leaveDays === null ? de.closures.noLeave : formatNumber(closure.leaveDays) }}
          </td>
          <td class="whitespace-nowrap px-3 py-2 text-right">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="de.common.edit" @click="edit(closure)" />
            <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="remove(closure)" />
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="shown.length" class="text-xs text-gray-500">{{ de.closures.leaveDaysHint }}</p>
    <ClosuresEditDialog v-model:open="editOpen" :closure="editing" @saved="edited" />
    <CalendarEventTrainingResult v-model:open="trainingResult.open" :result="trainingResult.result" />
    <form class="grid gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:grid-cols-4 sm:items-end" @submit.prevent="create">
      <h2 class="font-semibold sm:col-span-4">{{ de.closures.create }}</h2>
      <MoreHint class="text-xs text-gray-500 sm:col-span-4" :text="de.closures.hint" :more="de.closures.hintMore" />
      <UFormField :label="de.closures.from"><DateTextInput v-model="form.startDate" :label="de.closures.from" class="w-full" required /></UFormField>
      <UFormField :label="de.closures.to"><DateTextInput v-model="form.endDate" :label="de.closures.to" class="w-full" required /></UFormField>
      <UFormField :label="de.closures.label"><UInput v-model="form.label" maxlength="100" class="w-full" required /></UFormField>
      <UFormField :label="de.closures.mode"><USelect v-model="form.mode" :items="modeItems" class="w-full" /></UFormField>
      <ClosuresRequirementFields v-if="form.mode === 'closure_day' && mayRequirement" v-model="requirement" class="sm:col-span-4" />
      <p v-if="requirementError" class="text-sm text-red-600 sm:col-span-4">{{ requirementError }}</p>
      <div class="sm:col-span-4"><UButton type="submit" icon="i-lucide-plus" :label="de.common.add" /></div>
    </form>

    <ClosuresHolidaysSection :year="year" class="border-t border-gray-200 pt-6" />
    <ClosuresEarlyClosuresSection v-model:year="year" class="border-t border-gray-200 pt-6" />
  </div>
</template>
