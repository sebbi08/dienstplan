<script setup lang="ts">
import { weekday } from '#shared/domain/dates'
import type { IsoDate } from '#shared/domain/types'
import type { MyPlanDayDto, MyTimeDto, RecordedDayDto, TimeRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDayShort, formatSpan } from '~/utils/format'

/**
 * „Heute“ on top of „Mein Dienstplan“ (phones, current month): today's duties with their break and group, the stamping
 * right below, today's times once, then the day's texts. Without a released plan only the stamping and today's times.
 */
const props = defineProps<{
  date: IsoDate
  day: MyPlanDayDto | null
  time: MyTimeDto | null
  records: TimeRecordDto[]
  recorded?: RecordedDayDto
  homeGroupName: string | null
  refresh: () => Promise<unknown>
}>()
const timeEnabled = computed(() => !!props.time?.enabled)
/** The home group, unless every duty of today counts for another group (named on its chip). */
const groupLine = computed(() => {
  const entries = props.day?.entries ?? []
  if (!props.homeGroupName || entries.length === 0 || entries.every(entry => entry.groupName)) return null
  return props.homeGroupName
})
</script>

<template>
  <MyPlanDayCard v-if="day" :day="day" :records="records" :recorded="recorded" :time-enabled="timeEnabled" :label="de.myPlan.today" today>
    <p v-if="groupLine" class="text-xs text-gray-600">{{ de.myPlan.group(groupLine) }}</p>
    <MyPlanStampBox v-if="time?.enabled" :time="time" :refresh="refresh" />
  </MyPlanDayCard>
  <section v-else-if="time?.enabled" class="space-y-2 rounded-lg bg-sky-50 p-2 text-sm ring-2 ring-sky-500">
    <div class="flex flex-wrap items-baseline gap-x-2">
      <span class="font-semibold text-sky-800">{{ de.myPlan.today }}</span>
      <span class="font-medium">{{ formatDayShort(date, weekday(date)) }}</span>
    </div>
    <MyPlanStampBox :time="time" :refresh="refresh" />
    <p class="text-xs">
      <span class="text-gray-500">{{ de.time.todayRecords }}:</span>
      {{ time.todayRecords.length ? time.todayRecords.map(formatSpan).join(' · ') : de.time.none }}
    </p>
  </section>
</template>
