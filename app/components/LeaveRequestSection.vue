<script setup lang="ts">
import { todayIso, weekday } from '#shared/domain/dates'
import { formatDuration, formatSignedDuration } from '#shared/domain/time'
import type { LeaveRequestDto, LeaveRequestKind, LeaveRequestPreviewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDayShort, formatNumber } from '~/utils/format'
import { dayModeItems, rangeFor, switchDayMode, type DayMode } from '~/utils/leaveEntry'

/**
 * "Urlaub beantragen" (Urlaub or Überstundenfrei, whole days; „Ein Tag“ sends from = to = „Am“, „Mehrere Tage“ Von and
 * Bis) and the own requests with their status (only shown while the module is active).
 */
const emit = defineEmits<{ changed: [] }>()
// The same key as „Mein Urlaub“'s short line, which counts the open requests as „beantragt“.
const { data: requests, refresh } = await useFetch<LeaveRequestDto[]>('/api/my/leave-requests', { key: 'my-leave-requests' })
const run = useAction(async () => {
  await refresh()
  emit('changed')
})
const confirm = useConfirm()

// Seen here: the decisions on the own requests leave „Offen für dich“ (and the menu button's count) right away.
onMounted(async () => {
  if (!requests.value?.some(request => request.status === 'approved' || request.status === 'rejected')) return
  try {
    const { seen } = await $fetch<{ seen: number }>('/api/my/leave-requests/seen', { method: 'POST' })
    if (seen > 0) await refreshNuxtData(OPEN_ITEMS_KEY)
  }
  catch {
    // Not marked: the hint stays until the next visit or its 14 days are over.
  }
})

const today = todayIso()
const form = reactive<{ mode: DayMode; day: string; from: string; to: string; note: string; kind: LeaveRequestKind }>({
  mode: 'range', day: '', from: '', to: '', note: '', kind: 'vacation',
})
/** The period of the request, whatever the mode. */
const period = computed(() => rangeFor(form.mode, form))
function setMode(mode: DayMode) {
  if (mode !== form.mode) Object.assign(form, switchDayMode(mode, form), { mode })
}
const kindItems = (['vacation', 'overtime_off'] as const).map(kind => ({ label: de.leaveRequests.kinds[kind], value: kind }))
const preview = ref<LeaveRequestPreviewDto | null>(null)
const previewError = ref('')
// Only the answer to the latest date choice is shown (quick changes may answer out of order).
let latest = 0
watch(() => [period.value.from, period.value.to, form.kind], async ([from, to, kind]) => {
  const call = ++latest
  preview.value = null
  previewError.value = ''
  if (!from || !to) return
  try {
    const answer = await $fetch<LeaveRequestPreviewDto>('/api/my/leave-requests/preview', { query: { from, to, kind } })
    if (call === latest) preview.value = answer
  }
  catch (failure) {
    if (call === latest) previewError.value = errorMessage(failure)
  }
})

const daysText = (dates: string[]) => dates.map(date => formatDayShort(date, weekday(date))).join(', ')

async function send() {
  const ok = await run(() => $fetch<unknown>('/api/my/leave-requests', {
    method: 'POST', body: { ...period.value, note: form.note, kind: form.kind },
  }), de.leaveRequests.sent)
  if (ok) Object.assign(form, { mode: 'range', day: '', from: '', to: '', note: '', kind: 'vacation' })
}

async function withdraw(request: LeaveRequestDto) {
  if (!await confirm(de.leaveRequests.withdrawConfirm, { confirmLabel: de.leaveRequests.withdraw })) return
  run(() => $fetch<unknown>(`/api/my/leave-requests/${request.id}/withdraw`, { method: 'POST' }), de.leaveRequests.withdrawn)
}

const STATUS_COLOR = { open: 'warning', approved: 'success', rejected: 'error', withdrawn: 'neutral' } as const
</script>

<template>
  <section class="space-y-4 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <form class="space-y-3" @submit.prevent="send">
      <h2 class="font-semibold">{{ de.leaveRequests.titles[form.kind] }}</h2>
      <UFormField :label="de.leaveRequests.kind" :hint="form.kind === 'overtime_off' ? de.leaveRequests.kindHint : undefined">
        <URadioGroup v-model="form.kind" orientation="horizontal" :items="kindItems" />
      </UFormField>
      <UFormField :label="de.dayMode.label">
        <URadioGroup :model-value="form.mode" orientation="horizontal" :items="dayModeItems" @update:model-value="setMode($event as DayMode)" />
      </UFormField>
      <div class="grid gap-3 sm:grid-cols-3">
        <UFormField v-if="form.mode === 'single'" :label="de.dayMode.day" class="sm:col-span-2">
          <DateTextInput v-model="form.day" :label="de.dayMode.day" :min="today" class="w-full" required />
        </UFormField>
        <UFormField v-if="form.mode === 'range'" :label="de.leaveRequests.from"><DateTextInput v-model="form.from" :label="de.leaveRequests.from" :min="today" class="w-full" required /></UFormField>
        <UFormField v-if="form.mode === 'range'" :label="de.leaveRequests.to"><DateTextInput v-model="form.to" :label="de.leaveRequests.to" :min="form.from || today" class="w-full" required /></UFormField>
        <UFormField :label="de.leaveRequests.note"><UInput v-model="form.note" maxlength="300" class="w-full" /></UFormField>
      </div>
      <p v-if="previewError" class="text-sm text-red-700">{{ previewError }}</p>
      <p v-else-if="preview" class="text-sm">
        {{ de.leaveRequests.preview(preview.workdays) }}<template v-if="preview.minutesTaken !== undefined">, {{ de.leaveRequests.minutesTaken(formatDuration(preview.minutesTaken)) }}</template><template v-if="preview.availableAfter !== null">, {{ de.leaveRequests.availableAfter(formatNumber(preview.availableAfter)) }}</template>
        <template v-if="preview.balanceAfter !== undefined"><br>{{ de.leaveRequests.balanceAfter(formatSignedDuration(preview.balanceAfter)) }}</template>
      </p>
      <p v-if="preview?.overLimitDates.length" class="text-sm font-medium text-amber-700">
        {{ de.leaveRequests.overLimitHint(daysText(preview.overLimitDates)) }}
      </p>
      <UButton type="submit" icon="i-lucide-send" :label="de.leaveRequests.send" :disabled="!preview" />
    </form>

    <div class="space-y-2">
      <h2 class="font-semibold">{{ de.leaveRequests.mine }}</h2>
      <p v-if="!requests?.length" class="text-sm text-gray-500">{{ de.leaveRequests.none }}</p>
      <ul v-else class="divide-y divide-gray-100 text-sm">
        <li v-for="request in requests" :key="request.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span>{{ formatDate(request.startDate) }} – {{ formatDate(request.endDate) }}</span>
          <span class="text-gray-500">{{ de.leaveRequests.preview(request.workdays) }}</span>
          <UBadge v-if="request.kind === 'overtime_off'" color="secondary" variant="soft" :label="de.leaveRequests.kinds.overtime_off" />
          <UBadge :color="STATUS_COLOR[request.status]" variant="soft" :label="de.leaveRequests.status[request.status]" />
          <span v-if="request.decidedBy && request.status !== 'withdrawn'" class="text-xs text-gray-500">{{ de.leaveRequests.decidedBy(request.decidedBy) }}</span>
          <span v-if="request.decisionNote" class="text-xs text-gray-600">„{{ request.decisionNote }}“</span>
          <UButton
            v-if="request.status === 'open'" class="ml-auto min-h-10" size="md" color="neutral" variant="outline"
            icon="i-lucide-undo-2" :label="de.leaveRequests.withdraw" @click="withdraw(request)"
          />
        </li>
      </ul>
    </div>
  </section>
</template>
