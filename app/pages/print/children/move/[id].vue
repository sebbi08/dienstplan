<script setup lang="ts">
import type { ChildMovesResponse } from '#shared/domain/childMoves'
import { de } from '~/locales/de'
import { moveItemText } from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'

/**
 * „Verschiebe-Protokoll“ of one record (docs/BETRIEB.md, Kinder: verschieben) on A4 portrait: each move with what was
 * taken, not taken, cleared and is still to do; the footer „Vertraulich – nicht aushängen“ with date and who printed
 * repeats on every page, the page number comes from the print stylesheet. Like the other child printouts only for
 * accounts with children.ownAccount (the middleware); the route refuses the tablet and answers 404 for a record the
 * account may not see. The PDF route takes it as every page under /print/children (no query).
 */
definePageMeta({ layout: false })
useHead({
  style: [{
    innerHTML: '@page { size: A4 portrait !important; margin: 12mm !important; } @media print { html { font-size: 12.5px !important; } }',
  }],
})

const m = de.childMove
const route = useRoute()
const id = Number(route.params.id)
const { data, error } = await useFetch<ChildMovesResponse>(`/api/children/${id}/moves`, { key: `print-child-moves-${id}` })
const first = computed(() => data.value?.moves[0] ?? null)
useHead({ title: () => (first.value ? `${m.printTitle} – ${first.value.childName}` : m.printTitle) })
const printedAt = new Date().toISOString()
const lists = [['taken', m.taken], ['notTaken', m.notTaken], ['cleared', m.clearedTitle], ['todo', m.todo]] as const
const h2 = 'mb-1.5 border-b border-gray-400 pb-0.5 text-base font-semibold'
</script>

<template>
  <div class="mx-auto max-w-3xl bg-white p-6 text-sm text-gray-900 print:max-w-none print:p-0">
    <div class="mb-4 flex flex-wrap items-baseline gap-3 print:hidden">
      <PrintActions v-if="data && first" :file-name="m.fileName(id)" />
    </div>
    <p v-if="error || !data" class="text-red-700">{{ errorMessage(error) }}</p>
    <p v-else-if="!first" class="text-gray-600">{{ m.nothing }}</p>
    <!-- A table, so the footer (tfoot) repeats at the bottom of every printed page. -->
    <table v-else class="w-full border-collapse">
      <tbody>
        <tr>
          <td class="p-0 align-top">
            <header class="mb-3">
              <h1 class="text-xl font-bold">{{ m.printTitle }}: {{ first.childName }}</h1>
              <p class="text-xs text-gray-700">{{ de.children.fields.birthDate }}: {{ formatDate(first.birthDate) }}</p>
            </header>
            <section v-for="move in data.moves" :key="move.id" class="mb-5">
              <h2 :class="h2">
                {{ move.direction === 'out' ? m.wentTo(move.toFacilityName, formatDate(move.date)) : m.cameFrom(move.fromFacilityName, formatDate(move.date)) }}
              </h2>
              <p v-if="move.movedByName" class="mb-2 text-xs text-gray-700">{{ m.movedBy(move.movedByName) }}</p>
              <div v-for="[key, title] in lists" :key="key" class="mb-2 break-inside-avoid">
                <h3 class="font-semibold">{{ title }}</h3>
                <ul v-if="move.protocol[key].length" class="list-disc pl-5">
                  <li v-for="(item, index) in move.protocol[key]" :key="index" :class="item.kind === 'contactBan' ? 'font-bold text-red-800' : ''">
                    {{ moveItemText(item) }}
                  </li>
                </ul>
                <p v-else class="text-gray-600">{{ m.nothing }}</p>
              </div>
            </section>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td class="p-0 pt-3 text-xs text-gray-600">{{ m.footer(first.childName, formatDate(first.birthDate), formatDateTime(printedAt), data.viewerName) }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
