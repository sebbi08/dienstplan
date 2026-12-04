<script setup lang="ts">
import type { KnowledgeCategoryDto, KnowledgeEntryDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatSize } from '~/utils/children'
import { formatDate } from '~/utils/format'
import { KNOWLEDGE_OPEN_ANCHOR, knowledgeFileUrl, knowledgePlace, linkHost } from '~/utils/knowledge'
import { berlinDay } from '~/utils/printTemplates'

/**
 * „Dokumente“ → „Wissen“, at the very top: the entries the person still has to confirm, from every category, each with
 * its place („Sicherheit & Hygiene“), „Öffnen“/„Lesen“ and „Gelesen und verstanden“ right there (the parent asks and
 * confirms: `confirm`). The heading „Du hast noch n Einträge zu bestätigen.“ is a link to the list
 * (#knowledge-open, KNOWLEDGE_OPEN_ANCHOR): the start page's „Offen für dich“ opens the page there, and a tap on it
 * brings the list back into view. The entries also stay in their category below.
 */
const props = defineProps<{ entries: KnowledgeEntryDto[]; categories: KnowledgeCategoryDto[]; count: number; busy: boolean }>()
const emit = defineEmits<{ confirm: [entry: KnowledgeEntryDto] }>()
const t = de.knowledge

const listEl = ref<HTMLElement | null>(null)
/** Into view, below the sticky header (scroll-margin), smoothly unless the reader asked for less motion. */
function showList() {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  listEl.value?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
}
// Opened by the start page's link (#knowledge-open): also when the router scrolled before the list was there.
onMounted(() => {
  if (window.location.hash === `#${KNOWLEDGE_OPEN_ANCHOR}`) nextTick(showList)
})

const expanded = ref(new Set<number>())
function toggle(id: number) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}
const place = (entry: KnowledgeEntryDto) => knowledgePlace(props.categories, entry, t.fromProvider)
const day = (timestamp: string) => formatDate(berlinDay(timestamp))
</script>

<template>
  <section
    :id="KNOWLEDGE_OPEN_ANCHOR" ref="listEl" class="scroll-mt-20 space-y-2 rounded-lg bg-sky-50 p-3 ring-1 ring-sky-200 sm:p-4"
    :aria-labelledby="`${KNOWLEDGE_OPEN_ANCHOR}-title`"
  >
    <h2 :id="`${KNOWLEDGE_OPEN_ANCHOR}-title`" class="text-base font-semibold text-sky-900">
      <a
        :href="`#${KNOWLEDGE_OPEN_ANCHOR}`" class="flex min-h-11 items-center gap-2 rounded hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        @click.prevent="showList"
      >
        <UIcon name="i-lucide-book-check" class="size-5 shrink-0" aria-hidden="true" />
        <span>{{ t.openCount(count) }}</span>
      </a>
    </h2>
    <ul class="space-y-2">
      <li v-for="entry in entries" :key="entry.id" class="space-y-2 rounded-lg bg-white p-3 text-sm ring-1 ring-sky-200">
        <div class="min-w-0">
          <p class="font-semibold break-words">{{ entry.title }}</p>
          <p class="text-xs text-gray-600">{{ place(entry) }}</p>
          <p v-if="entry.myConfirmation?.state === 'outdated'" class="mt-1 text-amber-800">{{ t.outdated(day(entry.myConfirmation.confirmedAt!)) }}</p>
        </div>
        <div v-if="entry.kind === 'text' && expanded.has(entry.id)" :id="`knowledge-open-body-${entry.id}`" class="rounded bg-gray-50 p-3 text-gray-800">
          <FormsRichText :value="entry.body" />
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            v-if="entry.kind === 'file'" :to="knowledgeFileUrl(entry.id)" target="_blank" external color="neutral" variant="outline"
            icon="i-lucide-file-text" :label="t.open" class="min-h-10" :title="entry.fileSize ? formatSize(entry.fileSize) : undefined"
          />
          <a
            v-else-if="entry.kind === 'link'" :href="entry.url" target="_blank" rel="noopener noreferrer"
            class="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50"
          >
            <UIcon name="i-lucide-external-link" class="size-4" aria-hidden="true" />{{ t.openLink(linkHost(entry.url)) }}
          </a>
          <UButton
            v-else color="neutral" variant="outline" :icon="expanded.has(entry.id) ? 'i-lucide-chevron-up' : 'i-lucide-book-open'"
            :label="expanded.has(entry.id) ? t.collapse : t.read" class="min-h-10" :aria-expanded="expanded.has(entry.id)"
            :aria-controls="`knowledge-open-body-${entry.id}`" @click="toggle(entry.id)"
          />
          <UButton icon="i-lucide-book-check" :label="t.confirm" :disabled="busy" class="min-h-10" @click="emit('confirm', entry)" />
        </div>
      </li>
    </ul>
  </section>
</template>
