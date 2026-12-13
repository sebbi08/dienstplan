<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDayShort } from '~/utils/format'
import { changeMarkClass } from '~/utils/planCells'
import { dayStep, planDayList, startsAtScreenEdge, swipeStep } from '~/utils/planDayList'
import { shiftShortLabel, shortLabelTemplates } from '~/utils/shortLabels'

/**
 * The team plan on phones as a list of one day (planDayList): „‹ Fr 04.12. ›“ (and „Heute“) on top, a swipe to the left
 * or right changes the day too; at the month's first or last day the neighbouring month opens (`navigate`). The day's
 * Info and appointments first, then the people by group, the viewer's own group first, each with the cell's contents as
 * the table shows them. A tap on the date opens the Tagesübersicht (`overview`).
 */
/** `shortLabels`: „Dienste als Kürzel“ (the plan page's switch), as in the table. */
const props = defineProps<{
  plan: MonthPlanDto; date: string; groupId: number | null; ownEmployeeId: number | null; shortLabels?: boolean
}>()
const shortTemplates = computed(() => shortLabelTemplates(props.plan.templates))
const emit = defineEmits<{
  'update:date': [date: string]
  'navigate': [year: number, month: number, date: string]
  'overview': [date: string, trigger: HTMLElement | null]
}>()

const list = computed(() => planDayList(props.plan, props.date, { groupId: props.groupId, ownEmployeeId: props.ownEmployeeId }))
const today = todayIso()
const dayTitle = computed(() => (list.value.weekday === null ? props.date : formatDayShort(props.date, list.value.weekday)))

function go(date: string) {
  const { year, month } = parseIsoDate(date)
  if (year === props.plan.year && month === props.plan.month) emit('update:date', date)
  else emit('navigate', year, month, date)
}
function step(delta: 1 | -1) {
  go(dayStep(props.date, delta).date)
}

let touch: { x: number; y: number } | null = null
function onTouchStart(event: TouchEvent) {
  const point = event.touches[0]
  // Two fingers, or a start at the screen's edge (the browser's back gesture on an iPhone): no day change.
  touch = event.touches.length === 1 && point && !startsAtScreenEdge(point.clientX, window.innerWidth)
    ? { x: point.clientX, y: point.clientY }
    : null
}
function onTouchCancel() {
  touch = null
}
function onTouchEnd(event: TouchEvent) {
  const point = event.changedTouches[0]
  if (!touch || !point) return
  const delta = swipeStep(point.clientX - touch.x, point.clientY - touch.y)
  touch = null
  if (delta !== 0) step(delta)
}
</script>

<template>
  <section class="space-y-3" :aria-label="de.planDayList.list" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd"
    @touchcancel.passive="onTouchCancel"
  >
    <div class="flex items-center gap-1 rounded-lg bg-white p-1 ring-1 ring-gray-200">
      <UButton
        icon="i-lucide-chevron-left" color="neutral" variant="ghost" size="lg" :aria-label="de.planDayList.prevDay"
        @click="step(-1)"
      />
      <button
        type="button" data-day-button class="min-w-0 flex-1 rounded py-1 text-center text-lg font-semibold hover:bg-gray-50"
        @click="emit('overview', date, $event.currentTarget as HTMLElement | null)"
      >
        {{ dayTitle }}
        <span class="block text-xs font-normal text-gray-500">{{ de.planDayList.overview }}</span>
      </button>
      <UButton
        icon="i-lucide-chevron-right" color="neutral" variant="ghost" size="lg" :aria-label="de.planDayList.nextDay"
        @click="step(1)"
      />
      <UButton v-if="date !== today" color="neutral" variant="outline" size="sm" :label="de.planDayList.today" @click="go(today)" />
    </div>
    <p class="sr-only">{{ de.planDayList.swipeHint }}</p>

    <div
      v-if="list.dayLabel || list.hours || list.info.length || list.infoChange.text"
      class="space-y-1 rounded-lg bg-sky-50 px-3 py-2 text-sm ring-1 ring-sky-100" :class="changeMarkClass(list.infoChange)"
    >
      <p v-if="list.dayLabel || list.hours" class="flex flex-wrap gap-x-3">
        <span v-if="list.dayLabel" class="font-medium text-blue-700">{{ list.dayLabel }}</span>
        <span v-if="list.hours" class="text-gray-600">{{ list.hours }}</span>
      </p>
      <ul v-if="list.info.length" class="space-y-0.5">
        <li v-for="(line, index) in list.info" :key="index" class="break-words">{{ line }}</li>
      </ul>
      <p v-if="list.infoChange.text" class="text-xs whitespace-pre-line break-words text-orange-700">{{ list.infoChange.text }}</p>
    </div>

    <section v-for="group in list.groups" :key="group.key" class="space-y-1">
      <h3 v-if="group.label" class="flex items-baseline justify-between gap-2 px-1 text-sm font-semibold text-gray-800">
        <span>{{ group.label }}</span>
        <span v-if="group.present !== null" class="text-xs font-normal text-gray-500">{{ de.planDayList.present(group.present) }}</span>
      </h3>
      <ul class="divide-y divide-gray-100 rounded-lg bg-white text-sm ring-1 ring-gray-200">
        <li v-if="!group.people.length" class="px-3 py-2 text-gray-500">{{ de.planDayList.nobody }}</li>
        <li v-for="person in group.people" :key="person.employeeId" class="flex items-start gap-2 px-3 py-2"
          :class="[person.own ? 'bg-sky-50/60' : '', changeMarkClass(person)]"
        >
          <span class="w-2/5 min-w-0 shrink-0 break-words font-medium" :class="person.off ? 'text-gray-400' : 'text-gray-900'">
            {{ person.name }}
            <span v-if="person.own" class="text-xs font-normal text-sky-700">({{ de.planDayList.you }})</span>
          </span>
          <span class="flex min-w-0 flex-1 flex-col items-start gap-1">
            <span v-if="person.off" class="text-xs text-gray-400">{{ de.planDayList.free }}</span>
            <template v-for="(item, index) in person.items" :key="index">
              <template v-if="item.kind === 'entry'">
                <PlanEntryChip
                  :entry="item.entry" :group-name="item.groupName" :short="shortLabels ? shiftShortLabel(item.entry, shortTemplates) : null"
                />
                <span v-if="item.entry.note" class="text-xs break-words text-gray-500">{{ item.entry.note }}</span>
              </template>
              <span
                v-else-if="item.kind === 'text'"
                class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 ring-1 ring-gray-300"
              >{{ item.text }}</span>
              <span v-else class="inline-flex flex-col rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 ring-1 ring-gray-300">
                <span class="font-medium">{{ de.myPlan.helpOutIn(item.facility) }}</span>
                <span v-for="(line, lineIndex) in item.lines" :key="lineIndex">{{ line }}</span>
              </span>
            </template>
            <!-- The table's orange frame and its tooltip „Freigabe … : vorher → jetzt“, written out (no tooltips on phones). -->
            <span v-if="person.changeText" class="text-xs whitespace-pre-line break-words text-orange-700">{{ person.changeText }}</span>
          </span>
        </li>
      </ul>
    </section>
  </section>
</template>
