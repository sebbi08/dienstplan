<script setup lang="ts">
import { HYGIENE_FREQUENCIES, HYGIENE_IDLE_MINUTES, type HygieneFrequency } from '#shared/domain/hygiene'
import { formatTime } from '#shared/domain/time'
import type { HygieneTabletDto, HygieneTabletTaskDto, HygieneTickDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * The tablet's „Hygieneplan“ after name and PIN (pages/terminal.vue, nothing unlocked): the Bereiche as tabs, the tasks
 * grouped by Häufigkeit („Heute“, „Diese Woche“ …). „Erledigt“ ticks a task now (or at the time typed); a task done in
 * its period shows who and when, „nach Bedarf“ stays tickable. A tick of the person's own of today, or any with
 * „Hygieneplan bearbeiten“, can be taken back. Closes after HYGIENE_IDLE_MINUTES without a touch, with „Schließen“, and
 * when the server says the session is over (`close`).
 */
const props = defineProps<{ plan: HygieneTabletDto }>()
const emit = defineEmits<{ close: [] }>()
const t = de.hygiene
const current = ref<HygieneTabletDto>(props.plan)
watch(() => props.plan, (plan) => { current.value = plan })
const areaId = ref<number | null>(props.plan.areas[0]?.id ?? null)
const area = computed(() => current.value.areas.find(candidate => candidate.id === areaId.value) ?? current.value.areas[0] ?? null)
/** The tasks of the shown Bereich by Häufigkeit, in the tablet's order (Heute first, „Nach Bedarf“ last). */
const groups = computed(() => HYGIENE_FREQUENCIES
  .map(frequency => ({ frequency, tasks: (area.value?.tasks ?? []).filter(task => task.frequency === frequency) }))
  .filter(group => group.tasks.length > 0))
const times = reactive<Record<number, string>>({})
const busyId = ref<number | null>(null)
const failure = ref<{ taskId: number; text: string } | null>(null)
const toast = useToast()
const confirm = useConfirm()

// Any touch, key or scrolling counts as use; HYGIENE_IDLE_MINUTES without one closes the plan.
const EVENTS = ['pointerdown', 'keydown', 'wheel'] as const
let idle: ReturnType<typeof setTimeout> | undefined
function touch() {
  clearTimeout(idle)
  idle = setTimeout(() => emit('close'), HYGIENE_IDLE_MINUTES * 60_000)
}
onMounted(() => {
  for (const event of EVENTS) window.addEventListener(event, touch, { capture: true, passive: true })
  touch()
})
onBeforeUnmount(() => {
  clearTimeout(idle)
  for (const event of EVENTS) window.removeEventListener(event, touch, true)
})

/** Errors that mean the list on the screen is out of date. */
const STALE = new Set(['hygiene_already_done', 'hygiene_tick_not_found', 'hygiene_task_not_found'])
async function reload() {
  try {
    current.value = await $fetch<HygieneTabletDto>('/api/terminal/hygiene')
  }
  catch (caught) {
    if (errorCode(caught) === 'hygiene_locked') emit('close')
  }
}

/** The server's answer replaces the list; a session that ran out closes it. */
async function send(taskId: number, request: () => Promise<HygieneTabletDto>) {
  busyId.value = taskId
  failure.value = null
  try {
    current.value = await request()
    delete times[taskId]
  }
  catch (caught) {
    if (errorCode(caught) === 'hygiene_locked') {
      toast.add({ title: de.errors.hygiene_locked, color: 'warning' })
      emit('close')
      return
    }
    failure.value = { taskId, text: errorMessage(caught) }
    // Someone else was faster (another tablet, a second tap): show the plan as it is now, with who did it.
    if (STALE.has(errorCode(caught) ?? '')) await reload()
  }
  finally {
    busyId.value = null
  }
}

function tick(task: HygieneTabletTaskDto) {
  const time = times[task.id]?.trim() || null
  return send(task.id, () => $fetch<HygieneTabletDto>('/api/terminal/hygiene/tick', { method: 'POST', body: { taskId: task.id, time } }))
}

async function undo(task: HygieneTabletTaskDto, entry: HygieneTickDto) {
  if (!await confirm(t.undoConfirm, { confirmLabel: t.undo })) return
  return send(task.id, () => $fetch<HygieneTabletDto>(`/api/terminal/hygiene/ticks/${entry.id}`, { method: 'DELETE' }))
}

/** „Erledigt von A.B., 9:40“; a tick of an earlier day of the period names the day too (one entered without a time, none). */
function doneText(entry: HygieneTickDto): string {
  const time = entry.doneAt === null ? null : formatTime(entry.doneAt)
  return entry.doneOn === current.value.today ? t.doneBy(entry.short, time) : t.doneByOn(entry.short, formatDate(entry.doneOn), time)
}
/** „Erledigt“ is offered while the task is open, and always for „nach Bedarf“. */
const canTick = (task: HygieneTabletTaskDto) => task.open || task.frequency === 'asNeeded'
const groupLabel = (frequency: HygieneFrequency) => t.groups[frequency]
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <h2 class="text-xl font-semibold">{{ t.openedFor(current.name) }}</h2>
      <UButton class="ml-auto" size="lg" color="neutral" variant="outline" icon="i-lucide-x" :label="t.close" @click="emit('close')" />
    </div>
    <p class="text-sm text-gray-500">{{ t.closesHint(HYGIENE_IDLE_MINUTES) }}</p>
    <p v-if="!current.areas.length" class="text-gray-600">{{ t.noAreas }}</p>
    <template v-else>
      <div class="flex flex-wrap gap-2" role="tablist">
        <button
          v-for="entry in current.areas" :key="entry.id" type="button" role="tab" :aria-selected="entry.id === area?.id"
          class="min-h-12 rounded-xl px-5 text-lg font-semibold ring-1"
          :class="entry.id === area?.id ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white ring-gray-200 hover:bg-sky-50'"
          @click="areaId = entry.id"
        >
          {{ entry.name }}
        </button>
      </div>
      <p v-if="!groups.length" class="text-gray-600">{{ t.noTasks }}</p>
      <div v-for="group in groups" :key="group.frequency" class="space-y-2">
        <h3 class="text-lg font-semibold text-gray-700">{{ groupLabel(group.frequency) }}</h3>
        <ul class="divide-y divide-gray-100 rounded-xl bg-white ring-1 ring-gray-200">
          <li v-for="task in group.tasks" :key="task.id" class="flex flex-wrap items-center gap-3 p-3">
            <div class="min-w-48 flex-1 space-y-1">
              <p class="text-lg">{{ task.text }}</p>
              <p v-if="task.open" class="text-sm font-medium text-amber-700">{{ t.open }}</p>
              <p v-for="entry in task.ticks" :key="entry.id" class="flex flex-wrap items-center gap-2 text-sm text-green-800">
                <UIcon name="i-lucide-check" class="size-4" aria-hidden="true" />{{ doneText(entry) }}
                <UButton
                  v-if="entry.canUndo" size="sm" color="neutral" variant="link" :label="t.undo" :aria-label="t.undoLabel(task.text)"
                  :disabled="busyId !== null" @click="undo(task, entry)"
                />
              </p>
              <p v-if="failure?.taskId === task.id" class="text-sm text-red-600">{{ failure.text }}</p>
            </div>
            <template v-if="canTick(task)">
              <!-- A time field shows no placeholder in the browsers: the hint stands visibly above it. -->
              <div class="flex flex-col gap-1">
                <label :for="`hygiene-time-${task.id}`" class="text-sm text-gray-600">{{ t.time }}</label>
                <UInput :id="`hygiene-time-${task.id}`" v-model="times[task.id]" type="time" size="xl" class="w-36" :aria-label="t.timeLabel(task.text)" />
              </div>
              <UButton
                size="xl" color="success" icon="i-lucide-check" :label="t.done" :loading="busyId === task.id" :disabled="busyId !== null"
                class="min-w-36 justify-center self-end" @click="tick(task)"
              />
            </template>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
