<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { HygieneMonthDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, monthTitle } from '~/utils/format'

/**
 * The Hygieneplan of a month for printing or as PDF („Hygieneplan bearbeiten“): A4 landscape, one Bereich per page with
 * the header „Hygieneplan: <Bereich> – <Monat Jahr> – <Einrichtung>“, the table of the page (components/hygiene/MonthTable.vue)
 * and the legend of the Kürzel.
 */
definePageMeta({ layout: false })
useHead({ style: [{ innerHTML: '@page { size: A4 landscape; margin: 8mm; }' }] })

const route = useRoute()
const year = Number(route.params.year)
const month = Number(route.params.month)
const { data, error } = await useFetch<HygieneMonthDto>('/api/hygiene/month', { query: { year, month }, key: `print-hygiene-${year}-${month}` })
const t = de.hygiene
const title = monthTitle(year, month)
useHead({ title: `${t.title} ${title}` })
</script>

<template>
  <div class="bg-white p-4 text-gray-900">
    <div class="mb-2 flex flex-wrap items-baseline gap-3 print:hidden">
      <PrintActions :file-name="`Hygieneplan-${year}-${String(month).padStart(2, '0')}`" />
    </div>
    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="data">
      <p v-if="!data.areas.length" class="text-sm text-gray-600">{{ t.noAreas }}</p>
      <section
        v-for="(area, index) in data.areas" :key="area.id" :class="index < data.areas.length - 1 ? 'break-after-page' : ''" class="mb-6"
      >
        <h1 class="mb-1 text-lg font-semibold">{{ t.printTitle(area.name, title, data.facilityName) }}</h1>
        <HygieneMonthTable :month="data" :area="area" printing />
        <p class="mt-2 text-[10px]">
          <span class="font-semibold">{{ t.legend }}:</span>
          {{ data.legend.length ? data.legend.map(entry => t.legendEntry(entry.short, entry.name)).join(' · ') : t.noLegend }}
        </p>
        <p class="mt-1 text-[10px] text-gray-500">{{ de.time.printedAt(formatDate(todayIso())) }}</p>
      </section>
    </template>
  </div>
</template>
