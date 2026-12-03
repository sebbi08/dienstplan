<script setup lang="ts">
import { TABLET_ABILITIES } from '#shared/domain/tabletAbilities'
import { de } from '~/locales/de'

/**
 * „Kita-Tablet“ on the rights page: what the facility's tablet can do, read only (its rights are fixed, not switches):
 * without unlocking, after unlocking with the own PIN, never. The list is shared/domain/tabletAbilities.ts.
 */
const t = de.rights.tablet
const parts = TABLET_ABILITIES
</script>

<template>
  <section class="space-y-3 rounded-lg bg-gray-50 p-4 ring-1 ring-gray-200" :aria-label="t.title">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="font-semibold text-gray-700">{{ t.title }}</h2>
      <UBadge color="neutral" variant="subtle" size="sm" icon="i-lucide-lock" :label="t.badge" />
    </div>
    <p class="text-xs text-gray-500">{{ t.hint }}</p>
    <div class="grid gap-4 md:grid-cols-3">
      <div v-for="part in parts" :key="part.id" class="space-y-1.5">
        <h3 class="text-sm font-semibold text-gray-700">{{ part.title }}</h3>
        <p class="text-xs text-gray-500">{{ part.hint }}</p>
        <ul class="space-y-1.5 text-sm text-gray-600">
          <li v-for="entry in part.abilities" :key="entry.id">
            <span class="font-medium" :class="part.id === 'never' ? 'text-gray-500' : 'text-gray-800'">{{ entry.title }}</span>
            <span class="block text-xs text-gray-500">{{ entry.detail }}</span>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
