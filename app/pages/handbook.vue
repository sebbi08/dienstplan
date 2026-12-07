<script setup lang="ts">
import { de } from '~/locales/de'
import {
  buildChapter, chapterToc, handbookPrintPath, handbookSections, HANDBOOK_PRINT_ALL, searchHandbook, STAFF_GUIDE_PATH,
} from '~/utils/handbook'
import { HANDBOOK_CHAPTERS } from '~/utils/handbookContent'

/**
 * Mehr → Handbuch (Träger and Leitung only: route middleware and PDF route ask shared/domain/handbookAccess.ts): the
 * chapters of content/handbuch one below the other, the table of contents with jump links (beside the text on wide
 * screens, folded above it on phones), a search over the whole text and „Drucken / als PDF“ for all or one chapter.
 */
// The page guard (app/middleware/handbook.ts): Träger and Leitung only, in any spelling of the address.
definePageMeta({ handbook: 'handbook', middleware: 'handbook' })
const t = de.handbook
useHead({ title: t.title })
const chapters = HANDBOOK_CHAPTERS.map(buildChapter)
const sections = handbookSections(chapters)
const toc = chapters.map(chapter => ({ id: chapter.id, title: chapter.title, entries: chapterToc(chapter) }))

const query = ref('')
const hits = computed(() => searchHandbook(sections, query.value))
const searching = computed(() => query.value.trim().length >= 2)

const route = useRoute()
const router = useRouter()
/** Jumps to an anchor of the page and puts it into the address (so the link can be shared); closes the search. */
async function jump(id: string) {
  query.value = ''
  if (route.hash !== `#${id}`) await router.replace({ hash: `#${id}` })
  await nextTick()
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
// A „?“ of another page opens this page with an anchor: scroll there once the page stands.
onMounted(() => {
  const id = route.hash.slice(1)
  if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' })
})
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ t.title }}</h1>
      <UButton
        class="ml-auto" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.printAll"
        :to="handbookPrintPath(HANDBOOK_PRINT_ALL)" target="_blank"
      />
    </div>
    <p class="max-w-3xl text-sm text-gray-600">{{ t.intro }}</p>
    <div class="max-w-xl">
      <UInput v-model="query" icon="i-lucide-search" :placeholder="t.searchPlaceholder" :aria-label="t.search" class="w-full" type="search" />
    </div>
    <section v-if="searching" class="max-w-3xl rounded-lg bg-white p-3 ring-1 ring-gray-200" aria-live="polite">
      <p class="mb-2 text-sm text-gray-500">{{ hits.length ? t.results(hits.length) : t.noResults }}</p>
      <ul class="divide-y divide-gray-100">
        <li v-for="hit in hits" :key="hit.section.id">
          <a :href="`#${hit.section.id}`" class="block rounded px-2 py-2 hover:bg-gray-50" @click.prevent="jump(hit.section.id)">
            <span class="block text-xs text-gray-500">{{ hit.section.chapterTitle }}</span>
            <span class="block font-medium text-primary">{{ hit.section.title }}</span>
            <span class="block text-sm text-gray-600">{{ hit.snippet }}</span>
          </a>
        </li>
      </ul>
    </section>

    <div class="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <!-- The table of contents: folded above the text on phones, beside it (sticky) on wide screens. -->
      <nav :aria-label="t.contents" class="lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:self-start lg:overflow-y-auto">
        <details class="rounded-lg bg-white ring-1 ring-gray-200 lg:hidden">
          <summary class="cursor-pointer px-4 py-3 font-medium">{{ t.contents }}</summary>
          <HandbookToc :toc="toc" class="px-4 pb-3" @jump="jump" />
        </details>
        <div class="hidden rounded-lg bg-white p-3 ring-1 ring-gray-200 lg:block">
          <p class="mb-2 font-medium">{{ t.contents }}</p>
          <HandbookToc :toc="toc" @jump="jump" />
        </div>
      </nav>

      <div class="min-w-0 space-y-6">
        <article v-for="chapter in chapters" :key="chapter.id" class="rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:p-6">
          <div class="flex justify-end">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-printer" :label="t.printChapter" :to="handbookPrintPath(chapter.id)" target="_blank" />
          </div>
          <HandbookContent :blocks="chapter.blocks" />
        </article>
        <section class="rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:p-6">
          <h2 class="text-xl font-semibold">
            <NuxtLink :to="STAFF_GUIDE_PATH" class="text-primary underline underline-offset-2 hover:no-underline">{{ t.staffGuideLink }}</NuxtLink>
          </h2>
          <p class="mt-1 text-sm text-gray-600">{{ t.staffGuideLinkHint }}</p>
        </section>
      </div>
    </div>
  </div>
</template>
