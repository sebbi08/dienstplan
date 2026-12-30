<script setup lang="ts">
import type { LetterSheetData } from '#shared/domain/letterTexts'

/**
 * A letter printed from where it is written, without a page of its own (its contents are in no address and nowhere
 * stored): while mounted, printing prints only this sheet (LetterSheet, A4 portrait, no margins of the browser). It
 * shows nothing on the screen. `title` names the PDF file the browser suggests.
 */
const props = defineProps<{ sheet: LetterSheetData; title: string }>()
const PAGE_STYLE = `
  @page { size: A4 portrait !important; margin: 0 !important; }
  @media screen { body > .letter-print { display: none !important; } }
  @media print {
    html { font-size: 16px !important; }
    body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
    body > *:not(.letter-print) { display: none !important; }
  }`

let pageTitle = ''
onMounted(() => {
  pageTitle = document.title
  document.title = props.title
})
onBeforeUnmount(() => { document.title = pageTitle })
</script>

<template>
  <Teleport to="body">
    <div class="letter-print" aria-hidden="true">
      <component :is="'style'">{{ PAGE_STYLE }}</component>
      <LetterSheet :sheet="sheet" />
    </div>
  </Teleport>
</template>
