<script setup lang="ts">
import { de } from '~/locales/de'
import { countChipClass, type CountChipGroups } from '~/utils/countChips'

/**
 * The day's numbers as chips in two groups, „Anwesenheit“ and „Essen“ (utils/countChips.ts): a big number and a small
 * label each, a 0 in grey. `md` is the attendance list's summary line (inside its button, so only phrasing content;
 * the groups side by side from `lg`, below each other on phones and tablets upright); `lg` is „Kinder heute“ with the
 * groups' headings and the meals' times. A screen reader hears "Da: 12" etc., not the number and label apart.
 */
const props = withDefaults(defineProps<{ groups: CountChipGroups; size?: 'md' | 'lg' }>(), { size: 'md' })
const t = de.attendance.countChips
const large = computed(() => props.size === 'lg')

const rootClass = computed(() => (large.value ? 'flex flex-col gap-4' : 'flex min-w-0 flex-col gap-1.5 lg:flex-row lg:items-center lg:gap-3'))
const groupClass = computed(() => (large.value ? 'flex flex-wrap items-center gap-2' : 'flex min-w-0 flex-wrap items-center gap-1.5'))
const chipClass = computed(() => (large.value
  ? 'inline-flex min-w-28 flex-col items-center rounded-xl px-4 py-2 text-center ring-1 ring-inset'
  : 'inline-flex items-baseline gap-1 rounded-lg px-2 py-1 ring-1 ring-inset'))
const numberClass = computed(() => (large.value ? 'text-4xl font-bold tabular-nums' : 'text-lg leading-none font-bold tabular-nums'))
const labelClass = computed(() => (large.value ? 'text-base font-medium' : 'text-sm font-medium'))
</script>

<template>
  <span :class="rootClass">
    <span :class="groupClass">
      <span :class="large ? 'w-full text-lg font-semibold' : 'sr-only'">{{ t.attendance }}</span>
      <span v-for="chip in groups.attendance" :key="chip.key" :class="[chipClass, countChipClass(chip)]" :data-dim="chip.dim || undefined">
        <span :class="numberClass" aria-hidden="true">{{ chip.value }}</span>
        <span :class="labelClass" aria-hidden="true">{{ chip.label }}</span>
        <span class="sr-only">{{ chip.ariaLabel }}</span>
      </span>
    </span>
    <span v-if="groups.meals.length" :class="[groupClass, large ? '' : 'lg:border-l lg:border-gray-300 lg:pl-3']">
      <span :class="large ? 'flex w-full items-center gap-2 text-lg font-semibold' : 'inline-flex items-center'">
        <UIcon name="i-lucide-utensils" :class="large ? 'size-5 text-gray-600' : 'size-4 text-gray-500'" aria-hidden="true" />
        <span :class="large ? '' : 'sr-only'">{{ large ? t.mealsToday : t.meals }}</span>
      </span>
      <span v-for="chip in groups.meals" :key="chip.key" :class="[chipClass, countChipClass(chip)]" :data-dim="chip.dim || undefined">
        <span :class="numberClass" aria-hidden="true">{{ chip.value }}</span>
        <span :class="labelClass" aria-hidden="true">{{ chip.label }}</span>
        <span v-if="chip.hint" class="text-sm" aria-hidden="true">{{ chip.hint }}</span>
        <span class="sr-only">{{ chip.ariaLabel }}</span>
      </span>
    </span>
  </span>
</template>
