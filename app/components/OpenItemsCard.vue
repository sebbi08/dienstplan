<script setup lang="ts">
import { de } from '~/locales/de'
import { openItemsLineText } from '~/utils/openItems'

/**
 * „Offen für dich“: what waits for the signed-in person (their linked employee), one line per kind with its count and a
 * link to the page where it is done – „Gelesen und verstanden“, Zu unterschreiben, Selbstbeurteilung, Rückmeldungen zu
 * Urlaubsanträgen, Hinweis zum Resturlaub, fällige Pflichttermine; for Leitung and Träger the Pflichttermine whose
 * attendance is to be confirmed. Hidden while nothing is open, at the tablet and for accounts with neither a linked
 * employee nor that right (useOpenItems; the plan page shows the same as „Offen (n)“). Phones show one line
 * „6 Dinge zu erledigen ›“ (the same count as the menu button), a tap shows the lines; wider screens show them directly.
 */
const { links } = useOpenItems()
const open = ref(false)
</script>

<template>
  <section
    v-if="links.length" class="rounded-lg bg-sky-50 px-4 py-3 ring-1 ring-sky-200 print:hidden" aria-labelledby="open-items-title"
  >
    <h2 id="open-items-title" class="mb-1.5 hidden text-sm font-semibold text-sky-900 md:block">{{ de.openItems.title }}</h2>
    <button
      type="button" class="-my-1 flex min-h-10 w-full items-center gap-2 text-left text-sm text-sky-900 focus-visible:outline-2 focus-visible:outline-primary md:hidden"
      :aria-expanded="open" aria-controls="open-items-list" @click="open = !open"
    >
      <span class="font-semibold">{{ de.openItems.title }}:</span>
      <span>{{ openItemsLineText(links) }}</span>
      <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="ml-auto size-4 shrink-0 text-sky-600" aria-hidden="true" />
    </button>
    <OpenItemsList id="open-items-list" :links="links" class="flex-wrap gap-2 md:mt-0 md:flex" :class="open ? 'mt-2 flex' : 'hidden'" />
  </section>
</template>
