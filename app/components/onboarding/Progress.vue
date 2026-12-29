<script setup lang="ts">
import type { OnboardingProgressDto } from '#shared/types/api'
import { de } from '~/locales/de'

/** „7 von 20 erledigt“ with a bar. */
const props = defineProps<{ progress: OnboardingProgressDto }>()
const percent = computed(() => (props.progress.total === 0 ? 0 : Math.round(props.progress.done / props.progress.total * 100)))
</script>

<template>
  <div class="flex items-center gap-3">
    <div class="h-2 max-w-60 flex-1 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
      <div class="h-full rounded-full bg-green-600" :style="{ width: `${percent}%` }" />
    </div>
    <span class="shrink-0 text-sm text-gray-700">{{ de.onboarding.progress(progress.done, progress.total) }}</span>
  </div>
</template>
