<script setup lang="ts">
import type { IncomingChildDto } from '#shared/domain/childMoves'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * „Kommen aus einer anderen Einrichtung“: the children the Träger planned to move here, on „Planung“ and its printout.
 * No link: the record is in the other facility until it is moved.
 */
defineProps<{ rows: IncomingChildDto[]; print?: boolean }>()
const i = de.childMove.incoming
</script>

<template>
  <section class="space-y-1">
    <h2 :class="print ? 'mb-1 text-lg font-semibold' : 'text-xs font-semibold uppercase tracking-wide text-gray-500'">{{ i.title }} ({{ rows.length }})</h2>
    <p :class="print ? 'text-xs text-gray-600' : 'text-sm text-gray-500'">{{ i.hint }}</p>
    <div :class="print ? '' : 'overflow-x-auto rounded-lg ring-1 ring-gray-200'">
      <table class="w-full" :class="print ? 'text-xs' : 'bg-white text-sm'">
        <thead class="text-left" :class="print ? 'border-b border-gray-400 text-gray-600 print:font-bold print:text-gray-900' : 'bg-gray-100 text-xs text-gray-600'">
          <tr>
            <th class="px-3 py-2">{{ de.children.fields.name }}</th>
            <th class="px-3 py-2">{{ de.children.fields.birthDate }}</th>
            <th class="px-3 py-2">{{ i.date }}</th>
            <th class="px-3 py-2">{{ de.children.fields.group }}</th>
            <th class="px-3 py-2">{{ i.from }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in rows" :key="index" :class="print ? 'break-inside-avoid border-b border-gray-200' : 'border-t border-gray-100'">
            <td class="px-3 py-2 font-medium">{{ row.name }}</td>
            <td class="whitespace-nowrap px-3 py-2">{{ formatDate(row.birthDate) }}</td>
            <td v-if="row.delayed" class="min-w-40 px-3 py-2">{{ i.delayed(formatDate(row.date)) }}</td>
            <td v-else class="whitespace-nowrap px-3 py-2">{{ formatDate(row.date) }}</td>
            <td class="px-3 py-2">{{ row.groupName ?? de.children.noValue }}</td>
            <td class="px-3 py-2">{{ row.fromFacility }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
