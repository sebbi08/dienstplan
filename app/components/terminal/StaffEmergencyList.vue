<script setup lang="ts">
import type { TabletStaffEmergencyDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { telHref } from '~/utils/children'

/**
 * The list „Notfallkontakte Team“ at the tablet: the colleagues who agreed, with their contacts as phone links (big
 * touch targets) – nothing but names, relations and numbers. Shown in the unlock bar's dialog and on the start page
 * after name and PIN.
 */
defineProps<{ rows: TabletStaffEmergencyDto[] }>()
const t = de.staffEmergency
const phones = (contact: TabletStaffEmergencyDto['contacts'][number]) => [contact.phone, contact.phone2].filter(number => number !== '')
</script>

<template>
  <p v-if="!rows.length" class="text-gray-600">{{ t.tabletNone }}</p>
  <ul v-else class="divide-y divide-gray-100">
    <li v-for="row in rows" :key="row.employeeId" class="space-y-2 py-3">
      <h3 class="text-lg font-semibold">{{ row.name }}</h3>
      <div v-for="(contact, index) in row.contacts" :key="index" class="flex flex-wrap items-center gap-2">
        <span class="min-w-40 text-base">
          {{ contact.name }}<span v-if="contact.relation" class="text-gray-600"> ({{ contact.relation }})</span>
        </span>
        <a
          v-for="number in phones(contact)" :key="number" :href="telHref(number)" :aria-label="t.call(contact.name)"
          class="inline-flex min-h-12 items-center gap-2 rounded-lg bg-sky-600 px-4 text-lg font-semibold text-white"
        >
          <UIcon name="i-lucide-phone" class="size-5" aria-hidden="true" />{{ number }}
        </a>
      </div>
    </li>
  </ul>
</template>
