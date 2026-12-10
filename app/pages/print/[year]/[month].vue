<script setup lang="ts">
import { INTERNAL_QUERY, PRINT_QUERY, seesAllEvents } from '#shared/domain/calendarEvents'
import { formatTime } from '#shared/domain/time'
import type { MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { chipClasses } from '~/utils/colors'
import { errorCode, errorMessage } from '~/utils/errors'
import { monthTitle } from '~/utils/format'
import { planBlocks, shownGroup } from '~/utils/groups'
import { planWithoutHidden } from '~/utils/longAbsence'
import { PRINT_HOURS_QUERY, PRINT_SHORT_QUERY, planColumnKinds, printHeadingNotes, printLayout, printSearch } from '~/utils/planPrint'
import { printFileName } from '~/utils/printFileName'

definePageMeta({ layout: false })

const route = useRoute()
const router = useRouter()
const year = Number(route.params.year)
const month = Number(route.params.month)
/**
 * Printouts get hung up: only appointments for „Alle“ and „Für alle sichtbar“ (the server answers `?print=1` so).
 * Leitung, Träger and whoever manages the calendar may tick „Interne Termine mitdrucken“ (`&internal=1`, not remembered;
 * also for the PDF).
 */
const { user } = useUserSession()
const { can } = useCan()
const mayPrintInternal = computed(() => !!user.value && seesAllEvents(user.value.role, can('calendar.edit')))
const internal = computed({
  get: () => mayPrintInternal.value && route.query[INTERNAL_QUERY] === '1',
  set: value => router.replace({ query: { ...route.query, [INTERNAL_QUERY]: value ? '1' : undefined } }),
})
/**
 * The hours (balances, the weeks' Soll/Ist difference, the carry-over, recorded times, the line „Längere Abwesenheit“)
 * are never printed unless a plan editor ticks „Stunden mitdrucken“ (`&hours=1`, not remembered; also for the PDF); the
 * server sends them only then (planHoursFor), and the heading says „mit Stunden – nicht aushängen“.
 */
const mayPrintHours = computed(() => can('plan.edit'))
const hours = computed({
  get: () => mayPrintHours.value && route.query[PRINT_HOURS_QUERY] === '1',
  set: value => router.replace({ query: { ...route.query, [PRINT_HOURS_QUERY]: value ? '1' : undefined } }),
})
/**
 * „Dienste als Kürzel“ (`&short=1`, for everyone who may print, not remembered; also for the PDF): a shift with its
 * Dienst's times prints as the Kürzel, the legend below explains them (printedShift). Only the print view uses it.
 */
const short = computed({
  get: () => route.query[PRINT_SHORT_QUERY] === '1',
  set: value => router.replace({ query: { ...route.query, [PRINT_SHORT_QUERY]: value ? '1' : undefined } }),
})
const { data: plan, error } = await useFetch<MonthPlanDto>(`/api/plan/${year}/${month}`, {
  query: computed(() => ({
    [PRINT_QUERY]: '1', ...(internal.value ? { [INTERNAL_QUERY]: '1' } : {}), ...(hours.value ? { [PRINT_HOURS_QUERY]: '1' } : {}),
  })),
})

// "?group=3": only that group's block, plus the Springer and helpers (as chosen above the plan; the PDF passes it on).
const errorText = computed(() => (errorCode(error.value) === 'month_not_released' ? de.plan.notReleasedMonth(monthTitle(year, month)) : errorMessage(error.value)))
const group = computed(() => (plan.value ? shownGroup(plan.value, Number(route.query.group) || null) : null))
const groupName = computed(() => plan.value?.groups.find(candidate => candidate.id === group.value)?.name ?? null)
// „-intern“ at the end with „Interne Termine mitdrucken“, „-mit-Stunden“ with „Stunden mitdrucken“ (printFileName).
const fileName = computed(() => printFileName(['Dienstplan', year, String(month).padStart(2, '0'), groupName.value], internal.value, hours.value))
/** What the PDF page needs too, in the order PDF_PATH accepts (printSearch): the group, „Interne Termine“, „Stunden“, „Kürzel“. */
const search = computed(() => printSearch({ group: group.value, internal: internal.value, hours: hours.value, short: short.value }))

/**
 * A4 landscape: the plan in its fixed print widths, scaled down to the page width; a plan too wide for that (many people)
 * is printed in parts, each from a new page with the dates again, the Info columns in the last (planPrint.ts).
 */
const printed = computed(() => (plan.value ? planWithoutHidden(plan.value) : null))
const layout = computed(() => (printed.value ? printLayout(planColumnKinds(planBlocks(printed.value, group.value))) : null))
/** The notes of each part's heading: the same on every part, „Teil i von n“ included (printHeadingNotes). */
const partNotes = computed(() => {
  const current = plan.value
  if (!current || !layout.value) return []
  return layout.value.parts.map((_, index) => printHeadingNotes({
    release: current.release, admin: Boolean(current.admin), internal: internal.value, hours: hours.value && Boolean(current.admin),
    part: index + 1, parts: layout.value!.parts.length,
  }))
})
</script>

<template>
  <div class="bg-white p-4 text-gray-900 print:p-0">
    <div class="mb-3 flex flex-wrap items-baseline gap-3 print:mb-1">
      <h1 class="text-2xl font-semibold print:text-lg">
        {{ monthTitle(year, month) }}<template v-if="plan?.facilityName"> – {{ plan.facilityName }}</template><template v-if="groupName"> – {{ groupName }}</template>
      </h1>
      <span v-for="note in partNotes[0] ?? []" :key="note.text" class="text-sm" :class="note.strong ? 'font-semibold text-orange-700' : 'text-gray-600'">
        {{ note.text }}
      </span>
      <UCheckbox
        v-if="mayPrintInternal" v-model="internal" :label="de.calendar.printInternal" :description="de.calendar.printInternalHint"
        class="print:hidden"
      />
      <UCheckbox
        v-if="mayPrintHours" v-model="hours" :label="de.plan.printHours" :description="de.plan.printHoursHint"
        class="print:hidden"
      />
      <UCheckbox v-model="short" :label="de.plan.printShort" :description="de.plan.printShortHint" class="print:hidden" />
      <PrintActions :file-name="fileName" :search="search" />
    </div>
    <p v-if="error" class="text-red-700">{{ errorText }}</p>
    <template v-if="plan">
      <template v-for="(part, index) in layout?.parts ?? []" :key="index">
        <!-- Every part from a new page with the same heading and notes (someone may take only these pages). -->
        <div v-if="index > 0" class="mt-4 mb-1 flex flex-wrap items-baseline gap-x-3 break-before-page print:mt-0">
          <p class="text-sm font-semibold">
            {{ monthTitle(year, month) }}<template v-if="plan.facilityName"> – {{ plan.facilityName }}</template><template v-if="groupName"> – {{ groupName }}</template>
          </p>
          <span
            v-for="note in partNotes[index] ?? []" :key="note.text" class="text-xs"
            :class="note.strong ? 'font-semibold text-orange-700' : 'text-gray-600'"
          >
            {{ note.text }}
          </span>
        </div>
        <PlanGrid :plan="printed ?? plan" :group-filter="group" :print-part="part" :print-zoom="layout!.zoom" :print-short="short" print />
      </template>
      <PlanLongAbsences :plan="plan" :group-filter="group" print class="mt-2 print:mt-1" />
      <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs print:mt-1 print:break-inside-avoid">
        <span class="font-semibold">{{ de.plan.legend }}:</span>
        <span v-for="template in plan.templates" :key="template.id">
          {{ template.shortLabel }} = {{ template.label }} {{ formatTime(template.start) }}–{{ formatTime(template.end) }}
        </span>
        <span v-for="code in plan.codes" :key="code.id" class="inline-flex items-center gap-1">
          <span class="inline-block h-3 w-3 rounded-sm" :class="chipClasses[code.color]" /> {{ code.label }}
        </span>
      </div>
    </template>
  </div>
</template>
