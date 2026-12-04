<script setup lang="ts">
import { buildDayOverview, type SlotState } from '#shared/domain/dayOverview'
import { formatTime } from '#shared/domain/time'
import type { CalendarEventDto, MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { slotClasses } from '~/utils/colors'
import { overviewTick, usedLegend } from '~/utils/dayOverviewView'
import { formatDate } from '~/utils/format'
import { shownEmployees } from '~/utils/groups'
import { isMarker } from '~/utils/helpOuts'
import { dayOverviewPeople } from '~/utils/longAbsence'
import { parentalLeaveCells } from '~/utils/parentalLeave'

/**
 * groupId: the group chosen above the plan. Then the overview shows the same people as the plan (the group, the
 * Springer and the helpers), plus anyone whose duty of this day counts for that group. `canEditEvents` (whoever manages
 * the calendar): the day's appointments open on click, and „Termin eintragen“ adds one for the day. `embedded`: inside
 * the plan's side panel, which has the title and the close button. `withInfo`: the plan's Info columns are hidden, so the
 * day's Info texts and automatic events stand here too, in the columns' order: Info 1, the appointments, the automatic
 * events, Info 2 (without `withInfo` only the appointments). `canEditPlan` (the plan editor, also at the tablet): „Als
 * Tagesvorlage speichern“ and „Tagesvorlage einsetzen“ for the day.
 */
const props = defineProps<{
  plan: MonthPlanDto; date: string; groupId?: number | null; canEditEvents?: boolean; embedded?: boolean; withInfo?: boolean
  canEditPlan?: boolean
}>()
const emit = defineEmits<{
  close: []; addEvent: [date: string]; eventClick: [event: CalendarEventDto]; saveDay: [date: string]; applyDay: [date: string]
}>()

const names = computed(() => new Map(props.plan.employees.map(employee => [employee.id, employee.name])))
const day = computed(() => props.plan.days.find(candidate => candidate.date === props.date))
// Helpers count with their duties here; a help-out elsewhere counts in the other facility, not here. Someone in a long
// absence that day is not listed unless work is planned for them; work left in an entered one is named apart and does
// not count (dayOverviewPeople).
const inGroup = computed(() => {
  const groupId = props.groupId ?? null
  if (groupId === null) return props.plan.employees
  const shown = new Set(shownEmployees(props.plan, groupId).map(employee => employee.id))
  const helping = new Set(props.plan.entries.filter(entry => entry.date === props.date && entry.groupId === groupId)
    .map(entry => entry.employeeId))
  return props.plan.employees.filter(employee => shown.has(employee.id) || helping.has(employee.id))
})
const split = computed(() => dayOverviewPeople(props.plan, inGroup.value, props.date))
const people = computed(() => split.value.counted)
const overview = computed(() => buildDayOverview(
  people.value.map(employee => ({
    employeeId: employee.id,
    entries: props.plan.entries.filter(entry => entry.employeeId === employee.id && entry.date === props.date
      && !isMarker(entry, props.plan.facilityId)),
  })),
  Boolean(day.value?.holidayKey),
))
/** The legend names only the colours of this day. */
const legend = computed((): SlotState[] => usedLegend(overview.value))
/** A full Elternzeit on the day: „Elternzeit“ or „abwesend“ beside the name, as in the plan (no stored entry). */
const parentalLeave = computed(() => parentalLeaveCells(props.plan))
// In the side panel (about 500 px wide on a laptop) narrower names and slots, so a whole day fits without scrolling sideways;
// on a phone narrower still (the hours as „7“, „8“ …), so 7:00–18:00 fits a phone's width.
const narrow = useNarrow()
const gridStyle = computed(() => ({
  gridTemplateColumns: narrow.value
    ? `4.5rem repeat(${overview.value.slotStarts.length}, minmax(4px, 1fr))`
    : props.embedded
      ? `6rem repeat(${overview.value.slotStarts.length}, minmax(0.5rem, 1fr))`
      : `9rem repeat(${overview.value.slotStarts.length}, minmax(0.9rem, 1fr))`,
}))
/**
 * A day longer than the room scrolls sideways: a line above the grid and a shadow at the cut edge say so, until the end is
 * reached.
 */
const scroller = ref<HTMLElement | null>(null)
const cutOff = ref(false)
function measure() {
  const element = scroller.value
  cutOff.value = !!element && element.scrollLeft + element.clientWidth < element.scrollWidth - 1
}
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && scroller.value) {
    observer = new ResizeObserver(measure)
    observer.observe(scroller.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => [props.date, overview.value.slotStarts.length, narrow.value], () => nextTick(measure))
</script>

<template>
  <section :class="embedded ? '' : 'rounded-lg bg-white p-3 ring-1 ring-gray-200'">
    <div v-if="!embedded || canEditEvents || canEditPlan" class="mb-2 flex flex-wrap items-center gap-1">
      <h2 v-if="!embedded" class="font-semibold">{{ de.overview.title(formatDate(date)) }}</h2>
      <div class="ml-auto flex flex-wrap justify-end gap-1">
        <UButton
          v-if="canEditEvents" size="xs" color="neutral" variant="outline" icon="i-lucide-calendar-plus"
          :label="de.calendar.addEvent" @click="emit('addEvent', date)"
        />
        <!-- Tagesvorlagen (e.g. the Teamsitzung day): save this day as one, or insert one into it. -->
        <template v-if="canEditPlan">
          <UButton
            size="xs" color="neutral" variant="outline" icon="i-lucide-calendar-check" :label="de.dayTemplates.applyDay"
            @click="emit('applyDay', date)"
          />
          <UButton
            size="xs" color="neutral" variant="ghost" icon="i-lucide-save" :label="de.dayTemplates.saveDay"
            @click="emit('saveDay', date)"
          />
        </template>
        <UButton
          v-if="!embedded" size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="de.common.close"
          @click="emit('close')"
        />
      </div>
    </div>
    <dl v-if="withInfo && day?.info1" class="mb-2 text-sm break-words">
      <dt class="inline font-medium">{{ de.plan.info1 }}:</dt>
      <dd class="ml-1 inline">{{ day.info1 }}</dd>
    </dl>
    <PlanDayEvents
      v-if="day?.events.length" :events="day.events" :date="date" :editable="canEditEvents" class="mb-2"
      @event-click="emit('eventClick', $event)"
    />
    <template v-if="withInfo && day">
      <PlanAutoEvents :events="day.autoEvents" class="mb-2" />
      <dl v-if="day.info2" class="mb-2 text-sm break-words">
        <dt class="inline font-medium">{{ de.plan.info2 }}:</dt>
        <dd class="ml-1 inline">{{ day.info2 }}</dd>
      </dl>
    </template>
    <p v-if="cutOff" class="mb-1 flex items-center justify-end gap-1 text-xs text-gray-500">
      {{ de.overview.scrollHint }} <UIcon name="i-lucide-arrow-right" class="size-3.5" aria-hidden="true" />
    </p>
    <div
      ref="scroller" class="overflow-x-auto" :class="cutOff ? 'shadow-[inset_-12px_0_10px_-10px_rgb(0_0_0_/_0.25)]' : ''"
      @scroll.passive="measure"
    >
      <div class="grid gap-px text-xs" :style="gridStyle">
        <div />
        <div v-for="start in overview.slotStarts" :key="start" class="whitespace-nowrap text-[10px] text-gray-500">
          {{ overviewTick(start, narrow === true) }}
        </div>
        <template v-for="row in overview.rows" :key="row.employeeId">
          <div class="truncate pr-2">
            {{ names.get(row.employeeId) }}
            <span v-if="parentalLeave.get(`${row.employeeId}|${date}`)" class="text-gray-500">· {{ parentalLeave.get(`${row.employeeId}|${date}`) }}</span>
          </div>
          <div
            v-for="(state, index) in row.states" :key="index" class="h-5"
            :class="slotClasses[state]" :title="`${formatTime(overview.slotStarts[index]!)} · ${de.overview.legend[state]}`"
          />
        </template>
        <div class="pr-2 font-semibold">{{ de.overview.present }}</div>
        <!-- In the side panel the slots are too narrow for every count: a count stands where it changes (and holds until
             the next one; each slot names its count as tooltip). -->
        <template v-if="embedded">
          <div
            v-for="(count, index) in overview.present" :key="`present-${index}`"
            class="overflow-visible text-[9px] font-semibold tracking-tighter whitespace-nowrap"
            :title="`${formatTime(overview.slotStarts[index]!)} · ${de.overview.present}: ${count}`"
          >
            {{ index === 0 || overview.present[index - 1] !== count ? count : '' }}
          </div>
        </template>
        <template v-else>
          <div v-for="(count, index) in overview.present" :key="`present-${index}`" class="text-center font-semibold">{{ count }}</div>
        </template>
      </div>
    </div>
    <p v-if="split.kept.length" class="mt-2 text-xs text-gray-500">
      {{ de.longAbsence.overviewKept(split.kept.map(employee => employee.name).join(', ')) }}
    </p>
    <div class="mt-3 flex flex-wrap gap-3 text-xs text-gray-600">
      <span v-for="state in legend" :key="state" class="flex items-center gap-1">
        <span class="inline-block h-3 w-3 rounded-sm" :class="slotClasses[state]" />
        {{ de.overview.legend[state] }}
      </span>
    </div>
  </section>
</template>
