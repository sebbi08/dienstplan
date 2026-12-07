<script setup lang="ts">
import { de } from '~/locales/de'
import { STAFF_GUIDE_PATH } from '~/utils/handbook'

/** The handbook's table of contents: each chapter with its headings „##“, as jump links; the staff guide at the end. */
defineProps<{ toc: readonly { id: string; title: string; entries: readonly { id: string; title: string }[] }[] }>()
const emit = defineEmits<{ jump: [id: string] }>()
</script>

<template>
  <ol class="space-y-2 text-sm">
    <li v-for="(chapter, index) in toc" :key="chapter.id">
      <a :href="`#${chapter.id}`" class="font-medium text-gray-900 hover:text-primary" @click.prevent="emit('jump', chapter.id)">
        {{ index + 1 }}. {{ chapter.title }}
      </a>
      <ul v-if="chapter.entries.length" class="mt-1 space-y-0.5 border-l border-gray-200 pl-3">
        <li v-for="entry in chapter.entries" :key="entry.id">
          <a :href="`#${entry.id}`" class="block py-0.5 text-gray-600 hover:text-primary" @click.prevent="emit('jump', entry.id)">{{ entry.title }}</a>
        </li>
      </ul>
    </li>
    <li class="border-t border-gray-200 pt-2">
      <NuxtLink :to="STAFF_GUIDE_PATH" class="font-medium text-primary hover:underline">{{ de.handbook.staffGuideLink }}</NuxtLink>
    </li>
  </ol>
</template>
