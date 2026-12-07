<script setup lang="ts">
import { de } from '~/locales/de'
import { buildChapter, chapterToc, handbookPrintPath } from '~/utils/handbook'
import { STAFF_GUIDE } from '~/utils/handbookContent'

/**
 * Meins → Anleitung: the short guide for the staff (content/handbuch/mitarbeitende.md), a few screens long, with jump
 * chips to its parts. Accounts with a linked employee open it, Träger and Leitung too (they reach it from
 * the handbook, „So sieht es für Mitarbeitende aus“). Never at the tablet.
 */
// The page guard (app/middleware/handbook.ts): a linked employee, Träger and Leitung, in any spelling of the address.
definePageMeta({ handbook: 'guide', middleware: 'handbook' })
const t = de.handbook
useHead({ title: t.guideTitle })
const guide = buildChapter(STAFF_GUIDE)
// The guide's own heading is the page title.
const blocks = guide.blocks.filter(block => !(block.kind === 'heading' && block.level === 1))
const toc = chapterToc(guide)
const route = useRoute()
onMounted(() => {
  const id = route.hash.slice(1)
  if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' })
})
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ t.guideTitle }}</h1>
      <UButton
        class="ml-auto max-md:hidden" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.guidePrint"
        :to="handbookPrintPath(guide.id)" target="_blank"
      />
    </div>
    <p class="text-sm text-gray-600">{{ t.guideIntro }}</p>
    <InPageToc :label="t.contents" :items="toc" />
    <article class="rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:p-6">
      <HandbookContent :blocks="blocks" />
    </article>
  </div>
</template>
