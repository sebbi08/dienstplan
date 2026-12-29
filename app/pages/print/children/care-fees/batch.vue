<script setup lang="ts">
import { letterFits, storedLetterSheet } from '#shared/domain/letterTexts'
import type { CareFeeLetterBatchDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * Several printed „Betreuungskosten-Bescheinigungen“ in one go („Bescheinigungen drucken“, docs/BETRIEB.md): `?ids=` names
 * the letters, the server sorts them by name. Each is one page of its own with the sheet and the texts of its single
 * print page ([id].vue), without page margins or numbers; „PDF herunterladen“ gives all pages as one file. Leitung and
 * Träger (children.manage) in the office.
 */
definePageMeta({ layout: false })
useHead({
  title: de.careFees.bulk.printTitle,
  style: [{
    innerHTML: '@page { size: A4 portrait !important; margin: 0 !important; } @media print { html { font-size: 16px !important; } body { margin: 0; } }',
  }],
})

const t = de.careFees.bulk
const route = useRoute()
const ids = String(route.query.ids ?? '')
const { data, error } = await useFetch<CareFeeLetterBatchDto>('/api/care-fee-letters/batch', { query: { ids }, key: `print-care-fee-letters-${ids}` })
const letters = computed(() => (data.value?.letters ?? []).map(letter => ({ id: letter.id, texts: letter.texts, year: letter.year, sheet: storedLetterSheet(letter) })))
/** Another computer's fonts may run wider than where the letters were made (only for letters with their texts, as on the single page). */
const tooLong = ref(new Set<number>())
function onFit(id: number, fits: boolean) {
  const next = new Set(tooLong.value)
  if (fits) next.delete(id)
  else next.add(id)
  tooLong.value = next
}
const tooLongCount = computed(() => letters.value.filter(letter => letter.texts && tooLong.value.has(letter.id)).length)
</script>

<template>
  <div class="min-h-screen bg-gray-100 py-6 text-gray-900 print:min-h-0 print:bg-white print:py-0">
    <div class="mx-auto mb-4 flex w-[210mm] max-w-full flex-wrap items-center gap-3 print:hidden">
      <p v-if="data" class="text-sm">{{ t.pages(letters.length) }}</p>
      <PrintActions v-if="data" :file-name="t.fileName(letters[0]?.year ?? 0)" :search="`?ids=${ids}`" />
    </div>
    <p v-if="error || !data" class="mx-auto w-[210mm] max-w-full text-red-700">{{ errorMessage(error) }}</p>
    <template v-else>
      <p v-if="data.missing" class="mx-auto mb-4 w-[210mm] max-w-full rounded bg-amber-50 p-2 text-sm text-amber-900 print:hidden" role="alert">{{ t.missing(data.missing) }}</p>
      <p v-if="tooLongCount" class="mx-auto mb-4 w-[210mm] max-w-full rounded bg-red-50 p-2 text-sm text-red-800 print:hidden" role="alert">{{ t.tooLongHere(tooLongCount) }}</p>
      <!-- One page each; no break after the last one, or the printer would add an empty sheet. -->
      <div v-for="letter in letters" :key="letter.id" class="mb-6 break-after-page last:mb-0 last:break-after-auto print:mb-0">
        <LetterSheet class="mx-auto shadow print:shadow-none" :sheet="letter.sheet" @fit="onFit(letter.id, letterFits($event))" />
      </div>
    </template>
  </div>
</template>
