<script setup lang="ts">
import type { IsoDate } from '#shared/domain/types'
import { formatTime } from '#shared/domain/time'
import type { HygieneMonthDto, HygieneMonthRowDto, HygieneMonthTickDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * One Bereich of the Hygieneplan's month like the paper form: a row per task (grouped by Häufigkeit, the group named in
 * its first row), a column per day (weekends, holidays and closure days grey), in a cell the Kürzel of who ticked it
 * (the title: name, time and the task's text then). Days of a period without a tick are yellow and the last column
 * names those periods („offen“). On the page a cell with ticks is a button (`select`); the printout has none.
 */
const props = defineProps<{ month: HygieneMonthDto; area: HygieneMonthDto['areas'][number]; printing?: boolean }>()
const emit = defineEmits<{ select: [row: HygieneMonthRowDto, date: IsoDate, ticks: HygieneMonthTickDto[]] }>()
const t = de.hygiene

/** Whether the day lies in a period of the row that stayed open. */
const openOn = (row: HygieneMonthRowDto, date: IsoDate) => row.open.some(period => period.from <= date && date <= period.to)
/** The first row of each Häufigkeit names it. */
const firstOfGroup = (index: number) => index === 0 || props.area.rows[index - 1]!.frequency !== props.area.rows[index]!.frequency
const cellTitle = (ticks: HygieneMonthTickDto[]) => ticks.map(tick => t.cellTitle(tick.name, formatTime(tick.doneAt), tick.taskText)).join('\n')
const shorts = (ticks: HygieneMonthTickDto[]) => ticks.map(tick => tick.short).join(' ')

const th = 'border border-gray-400 px-0.5 py-0.5 text-center font-semibold'
const td = 'border border-gray-400 px-0.5 py-0.5 text-center align-middle'
</script>

<template>
  <table class="w-full border-collapse" :class="printing ? 'text-[9px]' : 'text-xs'">
    <thead class="bg-gray-100">
      <tr>
        <th :class="th" class="text-left">{{ t.frequency }}</th>
        <th :class="th" class="min-w-40 text-left">{{ t.task }}</th>
        <th v-for="day in month.days" :key="day.date" :class="[th, day.grey ? 'bg-gray-300' : '']">{{ Number(day.date.slice(8)) }}</th>
        <th :class="th" class="text-left">{{ t.openColumn }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, index) in area.rows" :key="row.taskId" class="break-inside-avoid">
        <td :class="td" class="whitespace-nowrap text-left" :style="firstOfGroup(index) ? undefined : 'border-top-color: transparent'">
          {{ firstOfGroup(index) ? t.frequencies[row.frequency] : '' }}
        </td>
        <th scope="row" :class="td" class="text-left font-medium">
          {{ row.text }} <span v-if="row.archived" class="font-normal text-gray-500">{{ t.archived }}</span>
        </th>
        <td
          v-for="day in month.days" :key="day.date" :class="[td, day.grey ? 'bg-gray-300' : openOn(row, day.date) ? 'bg-amber-100' : '']"
          :title="row.cells[day.date] ? cellTitle(row.cells[day.date]!) : undefined"
        >
          <template v-if="row.cells[day.date]">
            <span v-if="printing">{{ shorts(row.cells[day.date]!) }}</span>
            <button
              v-else type="button" class="w-full rounded font-semibold text-sky-800 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-primary"
              @click="emit('select', row, day.date, row.cells[day.date]!)"
            >
              {{ shorts(row.cells[day.date]!) }}
            </button>
          </template>
        </td>
        <td :class="td" class="whitespace-nowrap text-left text-amber-800">
          {{ row.open.length ? t.openPeriods(row.open.map(period => period.label).join(', ')) : '' }}
        </td>
      </tr>
    </tbody>
  </table>
</template>
