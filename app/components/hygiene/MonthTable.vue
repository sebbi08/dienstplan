<script setup lang="ts">
import type { IsoDate } from '#shared/domain/types'
import type { HygieneMonthDto, HygieneMonthRowDto, HygieneMonthTickDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'
import { hygieneCanBackfill, hygieneTickText } from '~/utils/hygiene'

/**
 * One Bereich of the Hygieneplan's month like the paper form: a row per task (grouped by Häufigkeit, the group named in
 * its first row), a column per day (weekends, holidays and closure days grey), in a cell the Kürzel of who ticked it (the
 * title: name, time, the task's text then and, entered in the office, by whom and when). Days of a period without a tick
 * are yellow and the last column names those periods („offen“). On the page a cell with ticks is a button (`select`), so
 * is an empty one with a tick taken back (a grey „↺“: the details name who took it back), and an empty one where a tick
 * is still possible offers „Nachtragen“ (`add`, a „+“: faint on touch screens, shown on hover or focus with a mouse;
 * one tab stop per row, the arrow keys move along it). The printout has none of these and a fixed layout that fits a
 * whole month on A4 landscape (the task's text and „offen“ wrap, the day columns stay narrow).
 */
const props = defineProps<{ month: HygieneMonthDto; area: HygieneMonthDto['areas'][number]; printing?: boolean }>()
const emit = defineEmits<{
  /** A cell with ticks, or with ticks taken back only (then `ticks` is empty). */
  select: [row: HygieneMonthRowDto, date: IsoDate, ticks: HygieneMonthTickDto[]]
  add: [row: HygieneMonthRowDto, date: IsoDate]
}>()
const t = de.hygiene

/** Whether the day lies in a period of the row that stayed open. */
const openOn = (row: HygieneMonthRowDto, date: IsoDate) => row.open.some(period => period.from <= date && date <= period.to)
/** The first row of each Häufigkeit names it. */
const firstOfGroup = (index: number) => index === 0 || props.area.rows[index - 1]!.frequency !== props.area.rows[index]!.frequency
const cellTitle = (ticks: HygieneMonthTickDto[]) => ticks.map(hygieneTickText).join('\n')
/** An empty cell with a tick taken back opens its details (on the page). */
const hasRemoved = (row: HygieneMonthRowDto, date: IsoDate) => !props.printing && !!row.removed[date]?.length
/** Per row the empty days that offer „Nachtragen“ (on the page). */
const addDays = computed(() => new Map(props.area.rows.map(row => [row.taskId, props.printing
  ? []
  : props.month.days.map(day => day.date)
      .filter(date => !row.cells[date] && !hasRemoved(row, date) && hygieneCanBackfill(props.month, row, date))])))
const canAdd = (row: HygieneMonthRowDto, date: IsoDate) => addDays.value.get(row.taskId)!.includes(date)
/** The row's one tab stop among its „+“ (the first, or the last one moved to with the arrow keys). */
const focused = reactive<Record<number, IsoDate>>({})
const tabStop = (row: HygieneMonthRowDto, date: IsoDate) => {
  const days = addDays.value.get(row.taskId)!
  return (days.includes(focused[row.taskId] ?? '') ? focused[row.taskId] : days[0]) === date ? 0 : -1
}
function moveAlong(row: HygieneMonthRowDto, date: IsoDate, event: KeyboardEvent) {
  const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[event.key]
  if (step === undefined) return
  const days = addDays.value.get(row.taskId)!
  const index = Math.min(Math.max(days.indexOf(date) + (Number.isFinite(step) ? step : step * days.length), 0), days.length - 1)
  event.preventDefault()
  focused[row.taskId] = days[index]!
  const cell = (event.currentTarget as HTMLElement).closest('tr')?.querySelector<HTMLElement>(`[data-add="${days[index]}"]`)
  cell?.focus()
}
const shorts = (ticks: HygieneMonthTickDto[]) => ticks.map(tick => tick.short).join(' ')
/** Print: the share of the width of a day's column (31 days = 62 %), the rest for Häufigkeit, task and „Offen“. */
const DAY_WIDTH = 2

const th = 'border border-gray-400 px-0.5 py-0.5 text-center font-semibold'
const td = 'border border-gray-400 px-0.5 py-0.5 text-center align-middle'
</script>

<template>
  <table class="w-full border-collapse" :class="printing ? 'table-fixed text-[9px]' : 'text-xs'">
    <!-- Print (A4 landscape, about 270 mm): Häufigkeit 7 %, the task's text the rest, the days 2 % each (about 5.4 mm, a
         Kürzel; two wrap), „Offen“ 10 % (wraps). -->
    <colgroup v-if="printing">
      <col style="width: 7%">
      <col>
      <col v-for="day in month.days" :key="day.date" :style="`width: ${DAY_WIDTH}%`">
      <col style="width: 10%">
    </colgroup>
    <thead class="bg-gray-100">
      <tr>
        <th :class="th" class="text-left">{{ t.frequency }}</th>
        <th :class="[th, printing ? '' : 'sticky left-0 z-10 bg-gray-100']" class="text-left" :style="printing ? undefined : 'min-width: 10rem'">{{ t.task }}</th>
        <th v-for="day in month.days" :key="day.date" :class="[th, day.grey ? 'bg-gray-300' : '']">{{ Number(day.date.slice(8)) }}</th>
        <th :class="th" class="text-left">{{ t.openColumn }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, index) in area.rows" :key="row.taskId" class="break-inside-avoid">
        <td :class="td" class="text-left [overflow-wrap:anywhere] hyphens-auto" :style="firstOfGroup(index) ? undefined : 'border-top-color: transparent'">
          {{ firstOfGroup(index) ? t.frequencies[row.frequency] : '' }}
        </td>
        <th scope="row" :class="[td, printing ? '' : 'sticky left-0 z-10 bg-white']" class="text-left font-medium [overflow-wrap:anywhere]">
          {{ row.text }} <span v-if="row.archived" class="font-normal text-gray-500">{{ t.archived }}</span>
        </th>
        <td
          v-for="day in month.days" :key="day.date"
          :class="[td, day.grey ? 'bg-gray-300' : openOn(row, day.date) ? 'bg-amber-100' : '', printing ? '[overflow-wrap:anywhere]' : '']"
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
          <button
            v-else-if="hasRemoved(row, day.date)" type="button" :aria-label="t.removedCell" :title="cellTitle(row.removed[day.date]!)"
            class="block min-h-5 w-full rounded text-gray-400 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-primary"
            @click="emit('select', row, day.date, [])"
          >
            ↺
          </button>
          <button
            v-else-if="canAdd(row, day.date)" type="button" :data-add="day.date" :tabindex="tabStop(row, day.date)"
            :aria-label="t.backfillLabel(row.text, formatDate(day.date))" :title="t.backfill"
            class="block min-h-5 w-full rounded text-gray-400 opacity-0 hover:bg-sky-50 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary [@media(hover:none)]:opacity-50"
            @click="emit('add', row, day.date)" @keydown="moveAlong(row, day.date, $event)" @focus="focused[row.taskId] = day.date"
          >
            +
          </button>
        </td>
        <!-- „offen: KW 49, KW 50 …“ wraps (in print within its 10 %). -->
        <td :class="td" class="text-left text-amber-800 [overflow-wrap:anywhere]" :style="printing ? undefined : 'min-width: 7rem'">
          {{ row.open.length ? t.openPeriods(row.open.map(period => period.label).join(', ')) : '' }}
        </td>
      </tr>
    </tbody>
  </table>
</template>
