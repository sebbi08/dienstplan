<script setup lang="ts">
import type { HandbookInline } from '~/utils/handbookMarkdown'

/**
 * The inline parts of a handbook paragraph: text, bold and links – rendered as Vue text, never as HTML. Links are only
 * anchors of the page or addresses of the app (safeHandbookHref).
 */
defineProps<{ parts: readonly HandbookInline[] }>()
</script>

<template>
  <template v-for="(part, index) in parts" :key="index">
    <template v-if="part.kind === 'text'">{{ part.text }}</template>
    <strong v-else-if="part.kind === 'strong'" class="font-semibold"><HandbookInlines :parts="part.children" /></strong>
    <a
      v-else-if="part.href.startsWith('#')" :href="part.href"
      class="text-primary underline underline-offset-2 hover:no-underline print:text-gray-900 print:no-underline"
    ><HandbookInlines :parts="part.children" /></a>
    <NuxtLink
      v-else :to="part.href"
      class="text-primary underline underline-offset-2 hover:no-underline print:text-gray-900 print:no-underline"
    ><HandbookInlines :parts="part.children" /></NuxtLink>
  </template>
</template>
