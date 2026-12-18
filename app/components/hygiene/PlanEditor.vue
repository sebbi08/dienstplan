<script setup lang="ts">
import { HYGIENE_AREA_NAME_MAX, HYGIENE_FREQUENCIES, HYGIENE_TASK_TEXT_MAX, type HygieneFrequency } from '#shared/domain/hygiene'
import type { HygieneAreaDto, HygienePlanDto, HygieneTaskDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { focusOrderArrow, orderArrowId } from '~/utils/orderArrows'

/**
 * „Hygieneplan“ → Bereiche und Aufgaben (hygiene.edit): the facility's Bereiche in their order with their tasks – add,
 * rename, ▲/▼, remove (archived: the ticks stay in the old months); a task's text, Häufigkeit and Bereich change in place.
 * One list for all groups.
 */
const t = de.hygiene
const { data, refresh } = await useFetch<HygienePlanDto>('/api/hygiene/plan', { key: 'hygiene-plan' })
const run = useAction(refresh)
const confirm = useConfirm()
const busy = ref(false)
async function act(action: () => Promise<unknown>): Promise<boolean> {
  busy.value = true
  try {
    return await run(action)
  }
  finally {
    busy.value = false
  }
}

const frequencyItems = HYGIENE_FREQUENCIES.map(value => ({ label: t.frequencies[value], value }))
const areaItems = computed(() => (data.value?.areas ?? []).map(area => ({ label: area.name, value: area.id })))

// Bereiche
const newArea = ref('')
async function addArea() {
  if (!newArea.value.trim()) return
  if (await act(() => $fetch('/api/hygiene/areas', { method: 'POST', body: { name: newArea.value } }))) newArea.value = ''
}
const renaming = ref<{ id: number; name: string } | null>(null)
async function saveRename() {
  const current = renaming.value
  if (!current) return
  if (await act(() => $fetch(`/api/hygiene/areas/${current.id}`, { method: 'PUT', body: { name: current.name } }))) renaming.value = null
}
async function removeArea(area: HygieneAreaDto) {
  if (!await confirm(t.removeAreaConfirm(area.name), { confirmLabel: t.removeArea })) return
  await act(() => $fetch(`/api/hygiene/areas/${area.id}`, { method: 'DELETE' }))
}
async function moveArea(area: HygieneAreaDto, direction: -1 | 1) {
  await act(() => $fetch(`/api/hygiene/areas/${area.id}/move`, { method: 'POST', body: { direction: direction < 0 ? 'up' : 'down' } }))
  focusOrderArrow(`hygiene-area-${area.id}`, direction)
}

// Aufgaben
const adding = reactive<Record<number, { text: string; frequency: HygieneFrequency }>>({})
// One empty draft per Bereich, made when the Bereiche load (not while rendering).
watch(() => data.value?.areas.map(area => area.id) ?? [], (ids) => {
  for (const id of ids) adding[id] ??= { text: '', frequency: 'daily' }
}, { immediate: true })
async function addTask(area: HygieneAreaDto) {
  const draft = adding[area.id]
  if (!draft?.text.trim()) return
  if (await act(() => $fetch('/api/hygiene/tasks', { method: 'POST', body: { areaId: area.id, ...draft } }))) draft.text = ''
}
const editing = ref<{ id: number; areaId: number; text: string; frequency: HygieneFrequency } | null>(null)
function startEdit(task: HygieneTaskDto) {
  editing.value = { id: task.id, areaId: task.areaId, text: task.text, frequency: task.frequency }
}
async function saveEdit() {
  const current = editing.value
  if (!current) return
  const body = { areaId: current.areaId, text: current.text, frequency: current.frequency }
  if (await act(() => $fetch(`/api/hygiene/tasks/${current.id}`, { method: 'PUT', body }))) editing.value = null
}
async function removeTask(task: HygieneTaskDto) {
  if (!await confirm(t.removeTaskConfirm(task.text), { confirmLabel: t.removeTask })) return
  await act(() => $fetch(`/api/hygiene/tasks/${task.id}`, { method: 'DELETE' }))
}
async function moveTask(task: HygieneTaskDto, direction: -1 | 1) {
  await act(() => $fetch(`/api/hygiene/tasks/${task.id}/move`, { method: 'POST', body: { direction: direction < 0 ? 'up' : 'down' } }))
  focusOrderArrow(`hygiene-task-${task.id}`, direction)
}
</script>

<template>
  <div class="space-y-4">
    <p class="text-sm text-gray-600">{{ t.planIntro }}</p>
    <section v-for="(area, areaIndex) in data?.areas ?? []" :key="area.id" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-2">
        <form v-if="renaming?.id === area.id" class="flex flex-wrap items-center gap-2" @submit.prevent="saveRename">
          <UInput v-model="renaming.name" :maxlength="HYGIENE_AREA_NAME_MAX" :aria-label="t.areaName" required />
          <UButton type="submit" :label="t.save" :loading="busy" />
          <UButton color="neutral" variant="ghost" :label="t.cancel" @click="renaming = null" />
        </form>
        <h2 v-else class="text-lg font-semibold">{{ area.name }}</h2>
        <div class="ml-auto flex items-center gap-1">
          <UButton
            :id="orderArrowId(`hygiene-area-${area.id}`, -1)" icon="i-lucide-arrow-up" color="neutral" variant="ghost" :aria-label="`${t.moveUp}: ${area.name}`"
            :disabled="busy || areaIndex === 0" @click="moveArea(area, -1)"
          />
          <UButton
            :id="orderArrowId(`hygiene-area-${area.id}`, 1)" icon="i-lucide-arrow-down" color="neutral" variant="ghost" :aria-label="`${t.moveDown}: ${area.name}`"
            :disabled="busy || areaIndex === (data?.areas.length ?? 0) - 1" @click="moveArea(area, 1)"
          />
          <UButton icon="i-lucide-pencil" color="neutral" variant="ghost" :label="t.renameArea" @click="renaming = { id: area.id, name: area.name }" />
          <UButton icon="i-lucide-trash-2" color="error" variant="ghost" :label="t.removeArea" :disabled="busy" @click="removeArea(area)" />
        </div>
      </div>

      <ul class="divide-y divide-gray-100">
        <li v-for="(task, taskIndex) in area.tasks" :key="task.id" class="py-2">
          <form v-if="editing?.id === task.id" class="grid gap-2 sm:grid-cols-[1fr_auto_auto]" @submit.prevent="saveEdit">
            <UInput v-model="editing.text" :maxlength="HYGIENE_TASK_TEXT_MAX" :aria-label="t.taskText" required />
            <USelect v-model="editing.frequency" :items="frequencyItems" :aria-label="t.frequency" class="w-44" />
            <USelect v-model="editing.areaId" :items="areaItems" :aria-label="t.taskArea" class="w-44" />
            <div class="flex gap-2 sm:col-span-3">
              <UButton type="submit" :label="t.save" :loading="busy" />
              <UButton color="neutral" variant="ghost" :label="t.cancel" @click="editing = null" />
            </div>
          </form>
          <div v-else class="flex flex-wrap items-center gap-2">
            <span class="min-w-48 flex-1">{{ task.text }}</span>
            <UBadge color="neutral" variant="soft">{{ t.frequencies[task.frequency] }}</UBadge>
            <UButton
              :id="orderArrowId(`hygiene-task-${task.id}`, -1)" icon="i-lucide-arrow-up" color="neutral" variant="ghost" size="sm"
              :aria-label="`${t.moveUp}: ${task.text}`" :disabled="busy || taskIndex === 0" @click="moveTask(task, -1)"
            />
            <UButton
              :id="orderArrowId(`hygiene-task-${task.id}`, 1)" icon="i-lucide-arrow-down" color="neutral" variant="ghost" size="sm"
              :aria-label="`${t.moveDown}: ${task.text}`" :disabled="busy || taskIndex === area.tasks.length - 1" @click="moveTask(task, 1)"
            />
            <UButton icon="i-lucide-pencil" color="neutral" variant="ghost" size="sm" :aria-label="`${t.editTask}: ${task.text}`" @click="startEdit(task)" />
            <UButton
              icon="i-lucide-trash-2" color="error" variant="ghost" size="sm" :aria-label="`${t.removeTask}: ${task.text}`" :disabled="busy"
              @click="removeTask(task)"
            />
          </div>
        </li>
      </ul>

      <form v-if="adding[area.id]" class="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3" @submit.prevent="addTask(area)">
        <UInput v-model="adding[area.id]!.text" :maxlength="HYGIENE_TASK_TEXT_MAX" :placeholder="t.taskText" :aria-label="t.taskText" class="min-w-48 flex-1" />
        <USelect v-model="adding[area.id]!.frequency" :items="frequencyItems" :aria-label="t.frequency" class="w-44" />
        <UButton type="submit" icon="i-lucide-plus" :label="t.addTask" :loading="busy" />
      </form>
    </section>

    <form class="flex flex-wrap items-center gap-2 rounded-lg bg-white p-4 ring-1 ring-gray-200" @submit.prevent="addArea">
      <UInput v-model="newArea" :maxlength="HYGIENE_AREA_NAME_MAX" :placeholder="t.areaName" :aria-label="t.areaName" />
      <UButton type="submit" icon="i-lucide-plus" :label="t.addArea" :loading="busy" />
    </form>
  </div>
</template>
