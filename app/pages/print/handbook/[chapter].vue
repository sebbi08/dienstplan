<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { de } from '~/locales/de'
import { buildChapter, HANDBOOK_PRINT_ALL } from '~/utils/handbook'
import { HANDBOOK_CHAPTERS, STAFF_GUIDE } from '~/utils/handbookContent'
import { formatDate } from '~/utils/format'

/**
 * The handbook to print or as a PDF (the PDF route renders this very page; its address /print/handbook/<id> is a plain
 * print path): the whole handbook (/print/handbook/alle), one chapter (/print/handbook/<chapter>) or the staff guide
 * (/print/handbook/mitarbeitende). An unknown name prints the whole handbook. The handbook only for Träger and
 * Leitung, the guide also for a linked employee (shared/domain/handbookAccess.ts; the PDF route asks there too).
 */
// The page guard (app/middleware/handbook.ts) judges the chapter in lower case, like `name` below.
definePageMeta({ layout: false, handbook: 'print', middleware: 'handbook' })
useHead({ style: [{ innerHTML: '@page { size: A4 portrait !important; margin: 14mm !important; }' }] })

const t = de.handbook
const route = useRoute()
const name = computed(() => String(route.params.chapter ?? HANDBOOK_PRINT_ALL).toLowerCase())
const staff = computed(() => name.value === STAFF_GUIDE.id)
const chapters = computed(() => {
  if (staff.value) return [buildChapter(STAFF_GUIDE)]
  const one = HANDBOOK_CHAPTERS.find(chapter => chapter.id === name.value)
  return (one ? [one] : HANDBOOK_CHAPTERS).map(buildChapter)
})
const whole = computed(() => !staff.value && chapters.value.length > 1)
const title = computed(() => (staff.value ? t.guideTitle : whole.value ? t.title : `${t.title}: ${chapters.value[0]!.title}`))
const fileName = computed(() => title.value.replace(/[–:\s]+/g, '-'))
</script>

<template>
  <div class="mx-auto max-w-3xl bg-white p-6 text-gray-900 print:max-w-none print:p-0">
    <div class="mb-4 flex flex-wrap items-baseline gap-3">
      <h1 class="text-2xl font-semibold">{{ whole || staff ? title : t.title }}</h1>
      <PrintActions :file-name="fileName" />
    </div>
    <ol v-if="whole" class="mb-6 list-decimal pl-6 text-sm">
      <li v-for="chapter in chapters" :key="chapter.id">{{ chapter.title }}</li>
    </ol>
    <section v-for="(chapter, index) in chapters" :key="chapter.id" :class="whole && index > 0 ? 'mt-8 print:break-before-page' : ''">
      <HandbookContent :blocks="staff ? chapter.blocks.filter(block => !(block.kind === 'heading' && block.level === 1)) : chapter.blocks" />
    </section>
    <p class="mt-6 text-xs text-gray-500">{{ de.time.printedAt(formatDate(todayIso())) }}</p>
  </div>
</template>
