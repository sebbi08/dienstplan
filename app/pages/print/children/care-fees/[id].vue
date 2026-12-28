<script setup lang="ts">
import { careFeeLetterParts } from '#shared/domain/careFees'
import type { CareFeeLetterDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * A printed „Betreuungskosten-Bescheinigung“ (docs/BETRIEB.md), A4 portrait, text only for the facility's letterhead
 * paper: the page has no margins of its own; the letter settings' margins (kept with the letter) frame the text, the Kopf
 * stands in the top margin, the Fußzeile small and centred in the bottom one, each only with what was chosen. One page;
 * no page number. Leitung and Träger (children.manage) in the office; the server renders this page for the PDF copy in
 * the child's documents.
 */
definePageMeta({ layout: false })
useHead({
  style: [{
    innerHTML: '@page { size: A4 portrait !important; margin: 0 !important; } @media print { html { font-size: 16px !important; } body { margin: 0; } }',
  }],
})

const route = useRoute()
const id = Number(route.params.id)
const { data, error } = await useFetch<CareFeeLetterDto>(`/api/care-fee-letters/${id}`, { key: `print-care-fee-letter-${id}` })
useHead({ title: de.careFees.print.title })

const parts = computed(() => (data.value ? careFeeLetterParts(data.value.content) : null))
const addressLines = computed(() => (data.value?.content.address ?? '').split('\n'))
const sheetStyle = computed(() => {
  const margins = data.value?.layout.margins
  return margins ? { padding: `${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm` } : {}
})
/**
 * Kopf and Fuß stay inside their margin whatever its size: 12 mm (10 mm) from the edge, less in a narrow margin, and
 * at least a small gap to the text; what does not fit is cut, never printed over the text.
 */
function inMargin(margin: number, edge: number) {
  const offset = Math.min(edge, margin / 4)
  return { offset, height: Math.max(margin - offset - Math.min(4, margin / 4), 1) }
}
const headStyle = computed(() => {
  const margins = data.value?.layout.margins
  if (!margins) return {}
  const { offset, height } = inMargin(margins.top, 12)
  return { top: `${offset}mm`, left: `${margins.left}mm`, right: `${margins.right}mm`, maxHeight: `${height}mm` }
})
const footStyle = computed(() => {
  const margins = data.value?.layout.margins
  if (!margins) return {}
  const { offset, height } = inMargin(margins.bottom, 10)
  return { bottom: `${offset}mm`, left: `${margins.left}mm`, right: `${margins.right}mm`, maxHeight: `${height}mm` }
})
</script>

<template>
  <div class="min-h-screen bg-gray-100 py-6 text-gray-900 print:bg-white print:py-0">
    <div class="mx-auto mb-4 flex w-[210mm] max-w-full print:hidden">
      <PrintActions v-if="data" :file-name="de.careFees.print.fileName(id)" />
    </div>
    <p v-if="error || !data" class="mx-auto w-[210mm] max-w-full text-red-700">{{ errorMessage(error) }}</p>
    <article
      v-else-if="parts" class="relative mx-auto box-border h-[296mm] w-[210mm] overflow-hidden bg-white text-[11pt] leading-snug shadow print:shadow-none"
      :style="sheetStyle"
    >
      <header v-if="data.layout.headLines.length" class="absolute overflow-hidden text-right text-[9pt] leading-tight" :style="headStyle">
        <p v-for="(line, index) in data.layout.headLines" :key="index">{{ line }}</p>
      </header>

      <div class="min-h-[40mm]">
        <p v-if="data.layout.senderLine" class="mb-2 text-[7pt] text-gray-700 underline">{{ data.layout.senderLine }}</p>
        <p v-for="(line, index) in addressLines" :key="index">{{ line }}</p>
      </div>

      <div class="mt-[10mm] font-bold">
        <p>{{ parts.subject }}</p>
        <p>{{ parts.born }}</p>
      </div>

      <p class="mt-[8mm]">{{ data.content.salutation }}</p>
      <p class="mt-4">{{ parts.intro }}</p>
      <div class="my-5 text-center">
        <p class="text-[13pt] font-bold italic">{{ parts.year }}</p>
        <p class="text-[9pt]">{{ parts.range }}</p>
        <p class="mt-2 text-[13pt] font-bold">{{ parts.amount }}</p>
      </div>
      <p>{{ parts.paid }}</p>
      <p class="mt-4">{{ parts.monthly }}</p>
      <p v-if="parts.meals">{{ parts.meals }}</p>
      <p v-if="parts.mealsOnTop">{{ parts.mealsOnTop }}</p>
      <p v-if="parts.total" class="mt-2 font-bold">{{ parts.total }}</p>

      <p class="mt-[10mm]">{{ parts.dateLine }}</p>
      <p class="mt-4">{{ parts.closing }}</p>
      <p v-if="data.content.signer" class="mt-[14mm]">{{ data.content.signer }}</p>

      <footer v-if="data.layout.footLines.length" class="absolute overflow-hidden text-center text-[8pt] leading-tight text-gray-800" :style="footStyle">
        <p v-for="(line, index) in data.layout.footLines" :key="index">{{ line }}</p>
      </footer>
    </article>
  </div>
</template>
