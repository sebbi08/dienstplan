<script setup lang="ts">
import { de } from '~/locales/de'
import type { HandbookBlock, NoteTone } from '~/utils/handbookMarkdown'

/**
 * The blocks of a handbook chapter or of the staff guide (app/utils/handbookMarkdown.ts), as plain Vue templates. The
 * headings move one level down (the page has its own title): „#“ becomes h2, „##“ h3, „###“ h4. Each heading carries its
 * anchor; scroll-mt keeps it below the sticky header after a jump.
 */
defineProps<{ blocks: readonly HandbookBlock[] }>()

const headingClass: Record<1 | 2 | 3, string> = {
  1: 'mt-2 text-xl font-semibold',
  // The first block of the staff guide (its title is the page's): no rule and no gap above it.
  2: 'mt-6 border-t border-gray-200 pt-4 text-lg font-semibold first:mt-0 first:border-t-0 first:pt-0 print:break-after-avoid',
  3: 'mt-4 font-semibold print:break-after-avoid',
}
const noteClass: Record<NoteTone, string> = {
  tip: 'bg-sky-50 ring-sky-200 text-sky-950',
  warning: 'bg-amber-50 ring-amber-300 text-amber-950',
  provider: 'bg-violet-50 ring-violet-200 text-violet-950',
}
const noteIcon: Record<NoteTone, string> = { tip: 'i-lucide-lightbulb', warning: 'i-lucide-triangle-alert', provider: 'i-lucide-building-2' }
</script>

<template>
  <div class="space-y-3 text-[15px] leading-relaxed text-gray-800 print:text-[12px] print:text-gray-900">
    <template v-for="(block, index) in blocks" :key="index">
      <component :is="`h${block.level + 1}`" v-if="block.kind === 'heading'" :id="block.id" class="scroll-mt-20 text-gray-900" :class="headingClass[block.level]">
        {{ block.text }}
      </component>
      <p v-else-if="block.kind === 'paragraph'"><HandbookInlines :parts="block.inlines" /></p>
      <ol v-else-if="block.kind === 'list' && block.ordered" class="ml-6 list-decimal space-y-1">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex"><HandbookInlines :parts="item" /></li>
      </ol>
      <ul v-else-if="block.kind === 'list'" class="ml-6 list-disc space-y-1">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex"><HandbookInlines :parts="item" /></li>
      </ul>
      <aside
        v-else-if="block.kind === 'note'" class="flex gap-2 rounded-lg p-3 text-sm ring-1 break-inside-avoid print:bg-white print:ring-gray-400"
        :class="noteClass[block.tone]" :aria-label="de.handbook.notes[block.tone]"
      >
        <UIcon :name="noteIcon[block.tone]" class="mt-0.5 size-4 shrink-0 print:hidden" aria-hidden="true" />
        <div class="space-y-1">
          <p v-for="(paragraph, paragraphIndex) in block.paragraphs" :key="paragraphIndex"><HandbookInlines :parts="paragraph" /></p>
        </div>
      </aside>
    </template>
  </div>
</template>
