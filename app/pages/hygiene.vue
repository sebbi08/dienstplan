<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { IsoDate } from '#shared/domain/types'
import type { HygieneMonthDto, HygieneMonthRowDto, HygieneMonthTickDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { hygieneCanBackfill, hygieneTickText } from '~/utils/hygiene'

/**
 * „Hygieneplan“ (Mehr → Hygieneplan, „Hygieneplan bearbeiten“): the tab „Monatsübersicht“ – per Bereich the month like
 * the paper form, a tick taken back from its cell (the cell's details still name it, greyed, with who took it back and
 * when), one forgotten ticked after the fact from an empty cell („Nachtragen“:
 * who did it, optionally the time), „Drucken / PDF“ (/print/hygiene/<year>/<month>) – and the tab „Bereiche und Aufgaben“
 * (`?tab=plan`). Ticking itself happens at the tablet.
 */
useHead({ title: de.hygiene.title })
const t = de.hygiene
const route = useRoute()
type Tab = 'month' | 'plan'
const tab = computed<Tab>(() => (route.query.tab === 'plan' ? 'plan' : 'month'))
const tabs: Tab[] = ['month', 'plan']
function selectTab(next: Tab) {
  navigateTo({ query: { ...route.query, tab: next === 'month' ? undefined : next } }, { replace: true })
}

const today = parseIsoDate(todayIso())
const year = computed(() => Number(route.query.year) || today.year)
const month = computed(() => Number(route.query.month) || today.month)
function changeMonth(nextYear: number, nextMonth: number) {
  navigateTo({ query: { ...route.query, year: String(nextYear), month: String(nextMonth) } }, { replace: true })
}
const { data, error, refresh } = await useFetch<HygieneMonthDto>('/api/hygiene/month', {
  query: { year, month }, key: 'hygiene-month',
})
// The Bereiche and tasks changed on the other tab: the month shows them when coming back.
watch(tab, (next) => {
  if (next === 'month') void refresh()
})

const selected = ref<{ row: HygieneMonthRowDto; date: IsoDate; ticks: HygieneMonthTickDto[] } | null>(null)
const dialogOpen = computed({ get: () => selected.value !== null, set: (open) => { if (!open) selected.value = null } })
function select(row: HygieneMonthRowDto, date: IsoDate, ticks: HygieneMonthTickDto[]) {
  selected.value = { row, date, ticks }
}
const run = useAction(refresh)
const confirm = useConfirm()
// Nachtragen
const adding = ref<{ row: HygieneMonthRowDto; date: IsoDate } | null>(null)
const addOpen = computed({ get: () => adding.value !== null, set: (open) => { if (!open) adding.value = null } })
const addForm = reactive<{ employeeId: number | undefined; time: string }>({ employeeId: undefined, time: '' })
const staffItems = computed(() => (data.value?.staff ?? []).map(person => ({ label: person.name, value: person.id })))
/** The ticks of the selected cell taken back, and whether one can be added there after the fact. */
const selectedRemoved = computed(() => (selected.value ? selected.value.row.removed[selected.value.date] ?? [] : []))
const selectedCanAdd = computed(() => !!data.value && !!selected.value && hygieneCanBackfill(data.value, selected.value.row, selected.value.date))
function startAdd(row: HygieneMonthRowDto, date: IsoDate) {
  selected.value = null
  adding.value = { row, date }
  addForm.employeeId = undefined
  addForm.time = ''
}
async function saveAdd() {
  const target = adding.value
  if (!target || addForm.employeeId === undefined) return
  const body = { taskId: target.row.taskId, date: target.date, employeeId: addForm.employeeId, time: addForm.time.trim() || null }
  if (await run(() => $fetch('/api/hygiene/ticks', { method: 'POST', body }))) adding.value = null
}
async function undo(tick: HygieneMonthTickDto) {
  if (!await confirm(t.undoConfirm, { confirmLabel: t.undo })) return
  if (await run(() => $fetch(`/api/hygiene/ticks/${tick.id}`, { method: 'DELETE' }))) selected.value = null
}
</script>

<template>
  <div class="mx-auto max-w-[110rem] space-y-4">
    <h1 class="text-2xl font-semibold">{{ t.title }}</h1>
    <div role="tablist" class="flex flex-wrap gap-2">
      <button
        v-for="key in tabs" :key="key" type="button" role="tab" :aria-selected="tab === key"
        class="min-h-11 rounded-xl px-4 text-base font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-primary"
        :class="tab === key ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-gray-700 ring-gray-300 hover:bg-gray-50'"
        @click="selectTab(key)"
      >
        {{ t.tabs[key] }}
      </button>
    </div>

    <HygienePlanEditor v-if="tab === 'plan'" />
    <template v-else>
      <div class="flex flex-wrap items-center gap-3">
        <MonthNav :year="year" :month="month" @change="changeMonth" />
        <UButton class="ml-auto" icon="i-lucide-printer" color="neutral" variant="outline" :label="t.print" :to="`/print/hygiene/${year}/${month}`" target="_blank" />
      </div>
      <p class="text-sm text-gray-600">{{ t.intro }} {{ t.monthHint }}</p>
      <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
      <template v-else-if="data">
        <p v-if="!data.areas.length" class="text-gray-600">{{ t.noAreas }}</p>
        <section v-for="area in data.areas" :key="area.id" class="space-y-2">
          <h2 class="text-lg font-semibold">
            {{ area.name }} <span v-if="area.archived" class="font-normal text-gray-500">{{ t.archived }}</span>
          </h2>
          <div class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200">
            <HygieneMonthTable :month="data" :area="area" @select="select" @add="startAdd" />
          </div>
        </section>
        <p class="text-sm">
          <span class="font-semibold">{{ t.legend }}:</span>
          {{ data.legend.length ? data.legend.map(entry => t.legendEntry(entry.short, entry.name)).join(' · ') : t.noLegend }}
        </p>
      </template>
    </template>

    <UModal v-model:open="dialogOpen" :title="selected ? t.cellDialogTitle(formatDate(selected.date)) : ''">
      <template #body>
        <div v-if="selected" class="space-y-3">
          <p class="font-medium">{{ selected.row.text }}</p>
          <ul v-if="selected.ticks.length" class="divide-y divide-gray-100">
            <li v-for="tick in selected.ticks" :key="tick.id" class="flex flex-wrap items-center gap-2 py-2">
              <span class="flex-1">{{ hygieneTickText(tick) }}</span>
              <UButton color="error" variant="outline" size="sm" :label="t.undo" @click="undo(tick)" />
            </li>
          </ul>
          <template v-if="selectedRemoved.length">
            <p class="text-sm font-semibold text-gray-500">{{ t.removedTitle }}</p>
            <ul class="space-y-1 text-sm text-gray-500">
              <li v-for="tick in selectedRemoved" :key="tick.id">{{ hygieneTickText(tick) }}</li>
            </ul>
          </template>
          <div v-if="selectedCanAdd" class="flex justify-end">
            <UButton icon="i-lucide-plus" color="neutral" variant="outline" :label="t.backfill" @click="startAdd(selected.row, selected.date)" />
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="addOpen" :title="adding ? t.backfillTitle(formatDate(adding.date)) : ''">
      <template #body>
        <form v-if="adding" class="space-y-3" @submit.prevent="saveAdd">
          <p class="font-medium">{{ adding.row.text }}</p>
          <p v-if="!staffItems.length" class="text-sm text-gray-600">{{ t.backfillNoStaff }}</p>
          <UFormField v-else :label="t.backfillWho" required>
            <USelect v-model="addForm.employeeId" :items="staffItems" :placeholder="t.backfillPick" class="w-full" />
          </UFormField>
          <UFormField :label="t.backfillTime">
            <UInput v-model="addForm.time" type="time" class="w-36" />
          </UFormField>
          <p class="text-sm text-gray-600">{{ t.backfillHint }}</p>
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="outline" :label="t.cancel" @click="adding = null" />
            <UButton type="submit" :label="t.save" :disabled="addForm.employeeId === undefined" />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
