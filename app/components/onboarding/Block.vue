<script setup lang="ts">
import { de } from '~/locales/de'

/** An Abschnitt of a checklist: in a long list a button that opens and closes it, else just its heading. */
defineProps<{ title: string; done: number; total: number; collapsible: boolean }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <div>
    <button
      v-if="collapsible" type="button" class="flex min-h-11 w-full items-center gap-2 rounded-md bg-gray-50 px-2 py-1.5 text-left ring-1 ring-gray-200 hover:bg-gray-100"
      :aria-expanded="open" @click="open = !open"
    >
      <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
      <span class="min-w-0 flex-1 font-semibold break-words text-gray-800">{{ title || de.onboarding.noSection }}</span>
      <span class="shrink-0 text-xs" :class="done === total ? 'text-green-700' : 'text-gray-600'">{{ de.onboarding.count(done, total) }}</span>
    </button>
    <h3 v-else-if="title" class="pt-2 font-semibold text-gray-800">{{ title }}</h3>
    <slot v-if="open || !collapsible" />
  </div>
</template>
