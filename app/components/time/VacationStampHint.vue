<script setup lang="ts">
import { formatDuration } from '#shared/domain/time'
import type { TimeDayDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDateTime } from '~/utils/format'

/**
 * A day of the Zeiterfassung stamped on Urlaub (server/services/vacationStamps.ts): the hint with its minutes, and – for
 * whoever may – „Urlaubstag zurückgeben“ (employees.edit), „Zur Kenntnis genommen“ (time.manage) or, once given back,
 * „Rückgabe zurücknehmen“ (also when the return no longer counts, e.g. its stamps were deleted). Nobody but the Träger handles an own day (the server checks every request too). With
 * „Flexible Arbeitszeit“ the line „zusätzlich gearbeitet“ of a free day stands here as well; without it, that the time
 * does not count as overtime, and for whoever may change the switch the way to it.
 */
const props = defineProps<{ day: Pick<TimeDayDto, 'date' | 'vacationStamp' | 'extraMinutes' | 'stampsNotCounted'>; employeeId: number }>()
const emit = defineEmits<{ done: [] }>()

const t = de.time.vacationStamp
const { can } = useCan()
const { user } = useUserSession()
const confirm = useConfirm()
const run = useAction(async () => emit('done'))

const ownDay = computed(() => user.value?.employeeId === props.employeeId && !can('users.providerAccounts'))
const mayReturn = computed(() => can('employees.edit') && !ownDay.value)
const mayAcknowledge = computed(() => can('time.manage') && !ownDay.value)
const stamp = computed(() => props.day.vacationStamp)
const byLine = computed(() => (stamp.value?.by && stamp.value.at ? t.by(stamp.value.by, formatDateTime(stamp.value.at)) : null))
const body = computed(() => ({ employeeId: props.employeeId, date: props.day.date }))

async function giveBack() {
  if (!await confirm(t.returnConfirm, { confirmLabel: t.returnDay, danger: false })) return
  run(() => $fetch<unknown>('/api/time-records/vacation-stamps/return', { method: 'POST', body: body.value }), de.common.saved)
}
async function undo() {
  if (!await confirm(t.undoConfirm, { confirmLabel: t.undo, danger: false })) return
  run(() => $fetch<unknown>('/api/time-records/vacation-stamps/return', { method: 'DELETE', query: body.value }), de.common.saved)
}
function acknowledge() {
  run(() => $fetch<unknown>('/api/time-records/vacation-stamps/acknowledge', { method: 'POST', body: body.value }), de.common.saved)
}
</script>

<template>
  <div v-if="day.extraMinutes > 0" class="text-xs text-emerald-700">{{ de.time.extraWorked(formatDuration(day.extraMinutes)) }}</div>
  <div v-if="stamp" class="space-y-1 text-xs">
    <template v-if="stamp.state === 'returned'">
      <div class="inline-flex items-center gap-1 text-sky-800">
        <UIcon name="i-lucide-plane" class="shrink-0" aria-hidden="true" />
        <span>{{ t.returned }}<template v-if="byLine"> ({{ byLine }})</template></span>
      </div>
      <!-- A day given back whose stamps are gone (or outside the range): it counts as Urlaub again. -->
      <div v-if="!stamp.counts" class="text-amber-700">{{ stamp.cause === 'out_of_range' ? t.notCountingRange : t.notCounting }}</div>
      <UButton v-if="mayReturn" size="xs" color="neutral" variant="outline" icon="i-lucide-undo-2" :label="t.undo" @click="undo" />
    </template>
    <template v-else>
      <div class="inline-flex items-center gap-1 text-sky-800">
        <UIcon name="i-lucide-plane" class="shrink-0" aria-hidden="true" />
        <span>{{ t.hint(formatDuration(stamp.minutes)) }}</span>
      </div>
      <div v-if="day.stampsNotCounted" class="text-amber-700">
        {{ t.notCounted }}
        <NuxtLink v-if="mayReturn" :to="`/admin/employees/${employeeId}?tab=stamping`" class="whitespace-nowrap underline">{{ t.notCountedMore }}</NuxtLink>
      </div>
      <div v-if="stamp.state === 'acknowledged'" class="text-gray-500">{{ t.acknowledged }}<template v-if="byLine"> ({{ byLine }})</template></div>
      <div class="flex flex-wrap gap-1">
        <UButton v-if="mayReturn" size="xs" color="neutral" variant="outline" :label="t.returnDay" @click="giveBack" />
        <UButton
          v-if="mayAcknowledge && stamp.state === 'open'" size="xs" color="neutral" variant="ghost" icon="i-lucide-check"
          :label="t.acknowledge" @click="acknowledge"
        />
      </div>
    </template>
  </div>
</template>
