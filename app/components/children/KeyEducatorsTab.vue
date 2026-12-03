<script setup lang="ts">
import { keyEducatorsInGroup } from '#shared/domain/keyEducators'
import type { KeyEducatorChildrenDto, KeyEducatorsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Bezugserzieher“ (Kinder → Kinder), read only: per Bezugserzieher the current children and those still to come, then
 * the children without one and those whose Bezugserzieher is no longer there. The server sends what the viewer sees in
 * the list (never at the tablet); the group filter and the printout work on that.
 */
const k = de.children.keyEducators
const { data, error } = useFetch<KeyEducatorsDto>('/api/children/key-educators', { key: 'children-key-educators' })

/** -1 = all groups, otherwise the group id. */
const groupFilter = ref(-1)
const groupItems = computed(() => [
  { label: de.children.allGroups, value: -1 },
  ...(data.value?.groups ?? []).map(group => ({ label: group.name, value: group.id })),
])
const shown = computed(() => (data.value ? keyEducatorsInGroup(data.value, groupFilter.value === -1 ? null : groupFilter.value) : null))
const printLink = computed(() => `/print/children/key-educators${groupFilter.value === -1 ? '' : `?group=${groupFilter.value}`}`)

const hints = computed(() => {
  if (!shown.value) return []
  return [
    { key: 'without', title: k.without, text: null, entry: shown.value.without },
    { key: 'gone', title: k.gone, text: k.goneHint, entry: shown.value.gone },
  ].filter(hint => hint.entry.current.length + hint.entry.upcoming.length > 0)
})
const sectionsOf = (entry: KeyEducatorChildrenDto) => [
  { key: 'current', title: k.current, children: entry.current, current: true },
  { key: 'upcoming', title: k.upcoming, children: entry.upcoming, current: false },
]
</script>

<template>
  <p v-if="error" class="rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">{{ errorMessage(error) }}</p>
  <div v-else-if="shown" class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <USelect v-if="groupItems.length > 1" v-model="groupFilter" :items="groupItems" class="w-48" :aria-label="de.children.fields.group" />
      <p class="text-sm text-gray-500">{{ k.hint }}</p>
      <UButton class="ml-auto" color="neutral" variant="outline" icon="i-lucide-printer" :label="k.print" :to="printLink" target="_blank" />
    </div>

    <p v-if="!shown.educators.length && !hints.length" class="text-sm text-gray-500">{{ k.empty }}</p>

    <section v-for="block in shown.educators" :key="block.employeeId" class="space-y-2 rounded-lg bg-white p-3 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ k.heading(block.name, block.groupName, block.current.length, block.upcoming.length) }}</h2>
      <div class="grid gap-3 md:grid-cols-2">
        <div v-for="section in sectionsOf(block)" :key="section.key">
          <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{{ section.title }}</h3>
          <p v-if="!section.children.length" class="text-sm text-gray-500">{{ k.none }}</p>
          <ul v-else class="divide-y divide-gray-100 text-sm">
            <li v-for="child in section.children" :key="child.id" class="flex flex-wrap items-baseline gap-x-2 py-1">
              <NuxtLink :to="`/children/${child.id}`" class="font-medium text-sky-700 hover:underline">{{ child.lastName }}, {{ child.firstName }}</NuxtLink>
              <span v-if="section.current && child.age" class="text-gray-600">{{ de.children.age(child.age.years, child.age.months) }}</span>
              <span v-else class="text-gray-600">{{ child.start ? formatDate(child.start) : k.noStart }}</span>
              <span v-if="child.groupName" class="text-gray-500">· {{ child.groupName }}</span>
              <UBadge v-if="child.waitlist" color="neutral" variant="subtle" size="sm" :label="k.waitlist" />
            </li>
          </ul>
        </div>
      </div>
    </section>

    <section v-for="hint in hints" :key="hint.key" class="space-y-2 rounded-lg bg-amber-50 p-3 ring-1 ring-amber-200">
      <h2 class="font-semibold text-amber-900">{{ hint.title }} – {{ k.count(hint.entry.current.length + hint.entry.upcoming.length) }}</h2>
      <p v-if="hint.text" class="text-sm text-amber-900">{{ hint.text }}</p>
      <div class="grid gap-3 md:grid-cols-2">
        <div v-for="section in sectionsOf(hint.entry)" :key="section.key">
          <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-800">{{ section.title }}</h3>
          <p v-if="!section.children.length" class="text-sm text-gray-600">{{ k.none }}</p>
          <ul v-else class="divide-y divide-amber-100 text-sm">
            <li v-for="child in section.children" :key="child.id" class="flex flex-wrap items-baseline gap-x-2 py-1">
              <NuxtLink :to="`/children/${child.id}`" class="font-medium text-sky-700 hover:underline">{{ child.lastName }}, {{ child.firstName }}</NuxtLink>
              <span v-if="section.current && child.age" class="text-gray-700">{{ de.children.age(child.age.years, child.age.months) }}</span>
              <span v-else class="text-gray-700">{{ child.start ? formatDate(child.start) : k.noStart }}</span>
              <span v-if="child.groupName" class="text-gray-600">· {{ child.groupName }}</span>
              <UBadge v-if="child.waitlist" color="neutral" variant="subtle" size="sm" :label="k.waitlist" />
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>
