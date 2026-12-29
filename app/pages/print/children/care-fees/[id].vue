<script setup lang="ts">
import { letterFits, storedLetterSheet } from '#shared/domain/letterTexts'
import type { CareFeeLetterDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * A printed „Betreuungskosten-Bescheinigung“ (docs/BETRIEB.md), A4 portrait, text only for the facility's letterhead
 * paper: the page has no margins of its own; the sheet (LetterSheet, the same as in the previews) has the margins kept with
 * the letter. The letter's stored texts, or – printed before they were stored – its fixed old wording. One page; no page
 * number. Leitung and Träger (children.manage) in the office; the server renders this page for the PDF copy in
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

const sheet = computed(() => (data.value ? storedLetterSheet(data.value) : null))
/** Checked before the letter was made; another computer's fonts may still run wider (only for letters with their texts). */
const tooLong = ref(false)
</script>

<template>
  <div class="min-h-screen bg-gray-100 py-6 text-gray-900 print:bg-white print:py-0">
    <div class="mx-auto mb-4 flex w-[210mm] max-w-full print:hidden">
      <PrintActions v-if="data" :file-name="de.careFees.print.fileName(id)" />
    </div>
    <p v-if="error || !data" class="mx-auto w-[210mm] max-w-full text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="sheet">
      <p v-if="tooLong && data.texts" class="mx-auto mb-4 w-[210mm] max-w-full rounded bg-red-50 p-2 text-sm text-red-800 print:hidden" role="alert">{{ de.careFees.print.tooLong }}</p>
      <LetterSheet class="mx-auto shadow print:shadow-none" :sheet="sheet" @fit="tooLong = !letterFits($event)" />
    </template>
  </div>
</template>
