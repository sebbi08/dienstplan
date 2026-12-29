<script setup lang="ts">
import type { OnboardingHeadDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/** The head of a started checklist, its „Hinweis zur Nutzung“ and the Anmerkungen (what is empty is left out). */
const props = defineProps<{ head: OnboardingHeadDto; intro: string; remarks: string }>()
const t = de.onboarding.head
const rows = computed(() => [
  [t.group, props.head.groupName], [t.position, props.head.position], [t.since, props.head.employedSince && formatDate(props.head.employedSince)],
  [t.mentor, props.head.mentor && (props.head.mentor.gone ? t.gone(props.head.mentor.name) : props.head.mentor.name)],
  [t.closingTalk, props.head.closingTalkOn && formatDate(props.head.closingTalkOn)],
].filter((row): row is [string, string] => Boolean(row[1])))
</script>

<template>
  <div class="space-y-2 text-sm">
    <dl v-if="rows.length" class="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      <div v-for="[label, value] in rows" :key="label" class="flex flex-wrap gap-x-1.5">
        <dt class="text-gray-500">{{ label }}:</dt>
        <dd class="min-w-0 break-words">{{ value }}</dd>
      </div>
    </dl>
    <p v-if="intro" class="whitespace-pre-line break-words text-gray-600"><span class="font-medium">{{ t.intro }}:</span> {{ intro }}</p>
    <p v-if="remarks" class="whitespace-pre-line break-words rounded-md bg-sky-50 p-2 ring-1 ring-sky-200"><span class="font-medium">{{ t.remarks }}:</span> {{ remarks }}</p>
  </div>
</template>
