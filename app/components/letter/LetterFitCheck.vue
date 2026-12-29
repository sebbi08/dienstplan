<script setup lang="ts">
import { letterFits, type LetterSheetData } from '#shared/domain/letterTexts'

/**
 * Lays letters out unseen, on the same sheet as the print (LetterSheet), and says which fit on their page: for a list of
 * many letters that are not shown. In the browser only; nothing for screen readers, the keyboard or the printer.
 */
defineProps<{ letters: readonly { id: number; sheet: LetterSheetData }[] }>()
const emit = defineEmits<{ fit: [id: number, fits: boolean] }>()
</script>

<template>
  <ClientOnly>
    <div class="pointer-events-none invisible fixed top-0 left-0 size-0 overflow-hidden print:hidden" aria-hidden="true" inert>
      <LetterSheet v-for="letter in letters" :key="letter.id" :sheet="letter.sheet" @fit="emit('fit', letter.id, letterFits($event))" />
    </div>
  </ClientOnly>
</template>
