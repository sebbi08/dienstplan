<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { keyEducatorGroupQuery, keyEducatorsInGroup } from '#shared/domain/keyEducators'
import type { KeyEducatorChildrenDto, KeyEducatorsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Bezugserzieher“ printed (Kinder → Kinder → „Drucken“): compact on A4 portrait, one block per Bezugserzieher (never
 * split over two pages), then „Ohne Bezugserzieher“ and „Bezugserzieher nicht mehr da“; `?group=` prints the tab's
 * group filter. The footer „Vertraulich – nicht aushängen“ with the date repeats on every page, the page number comes
 * from the shared print rule. Like the other child printouts only for accounts with children.ownAccount (the
 * middleware); the route refuses the tablet and sends only what the account sees in the children list.
 */
definePageMeta({ layout: false })
useHead({
  style: [{
    innerHTML: '@page { size: A4 portrait !important; margin: 12mm !important; } @media print { html { font-size: 12px !important; } }',
  }],
})

const k = de.children.keyEducators
const route = useRoute()
const groupId = keyEducatorGroupQuery(route.query.group)
const search = groupId === null ? '' : `?group=${groupId}`
const { data, error } = await useFetch<KeyEducatorsDto>('/api/children/key-educators', { key: 'print-children-key-educators' })
const shown = computed(() => (data.value ? keyEducatorsInGroup(data.value, groupId) : null))
const groupName = computed(() => (groupId === null ? null : data.value?.groups.find(group => group.id === groupId)?.name ?? null))
useHead({ title: k.printTitle })

const blocks = computed(() => {
  if (!shown.value) return []
  const count = (entry: KeyEducatorChildrenDto) => entry.current.length + entry.upcoming.length
  return [
    ...shown.value.educators.map(block => ({
      key: `educator-${block.employeeId}`, title: k.heading(block.name, block.groupName, block.current.length, block.upcoming.length),
      entry: block as KeyEducatorChildrenDto, hint: false,
    })),
    ...[{ key: 'without', title: k.without, entry: shown.value.without }, { key: 'gone', title: k.gone, entry: shown.value.gone }]
      .filter(hint => count(hint.entry) > 0)
      .map(hint => ({ ...hint, title: `${hint.title} – ${k.count(count(hint.entry))}`, hint: true })),
  ]
})
const sectionsOf = (entry: KeyEducatorChildrenDto) => [
  { key: 'current', title: k.current, children: entry.current, current: true },
  { key: 'upcoming', title: k.upcoming, children: entry.upcoming, current: false },
]
const printedOn = formatDate(todayIso())
</script>

<template>
  <div class="mx-auto max-w-3xl bg-white p-6 text-gray-900 print:max-w-none print:p-0">
    <div class="mb-4 flex flex-wrap items-baseline gap-3 print:hidden">
      <PrintActions :file-name="k.fileName" :search="search" />
    </div>
    <p v-if="error || !shown" class="text-red-700">{{ errorMessage(error) }}</p>
    <!-- A table, so the footer (tfoot) repeats at the bottom of every printed page. -->
    <table v-else class="w-full border-collapse">
      <tbody>
        <tr>
          <td class="p-0 align-top">
            <h1 class="mb-3 text-xl font-bold">{{ k.printTitle }}<template v-if="groupName"> – {{ groupName }}</template></h1>
            <p v-if="!blocks.length" class="text-sm text-gray-600">{{ k.empty }}</p>
            <section v-for="block in blocks" :key="block.key" class="mb-3 break-inside-avoid border-t border-gray-400 pt-1">
              <h2 class="text-sm font-bold">{{ block.title }}</h2>
              <div class="grid grid-cols-2 gap-x-4">
                <div v-for="section in sectionsOf(block.entry)" :key="section.key">
                  <h3 class="text-xs font-semibold text-gray-600">{{ section.title }}</h3>
                  <p v-if="!section.children.length" class="text-xs text-gray-500">{{ k.none }}</p>
                  <!-- Fixed column widths, so the columns line up in every block. -->
                  <table v-else class="w-full table-fixed text-xs">
                    <colgroup>
                      <col class="w-[55%]">
                      <col class="w-[22%]">
                      <col class="w-[23%]">
                    </colgroup>
                    <thead class="text-left text-gray-600">
                      <tr>
                        <th class="py-0.5 pr-2 font-normal">{{ de.children.fields.name }}</th>
                        <th class="py-0.5 pr-2 font-normal">{{ section.current ? k.age : k.start }}</th>
                        <th class="py-0.5 font-normal">{{ k.group }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="child in section.children" :key="child.id" class="border-b border-gray-200 align-top">
                        <td class="break-words py-0.5 pr-2">{{ child.lastName }}, {{ child.firstName }}<template v-if="child.waitlist"> ({{ k.waitlist }})</template></td>
                        <td class="whitespace-nowrap py-0.5 pr-2">
                          {{ section.current && child.age ? de.children.age(child.age.years, child.age.months) : child.start ? formatDate(child.start) : k.noStart }}
                        </td>
                        <td class="break-words py-0.5">{{ child.groupName ?? '' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td class="p-0 pt-3 text-xs text-gray-600">{{ k.printFooter(printedOn) }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
