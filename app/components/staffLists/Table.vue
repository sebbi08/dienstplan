<script setup lang="ts">
import type { StaffListTable } from '#shared/domain/staffLists'
import { de } from '~/locales/de'

/**
 * The table of an opened list (page and printout): the cells as the server built them for the viewer; a column the
 * viewer may not see holds only „—“ and is greyed. Who left is marked.
 */
defineProps<{ table: StaffListTable }>()
const t = de.staffLists
</script>

<template>
  <table class="w-full border-collapse text-sm">
    <thead>
      <tr class="border-b-2 border-gray-400 text-left">
        <th
          v-for="column in table.columns" :key="column.key" class="px-2 py-1 align-bottom font-semibold"
          :class="column.hidden ? 'text-gray-400' : ''"
        >
          {{ column.label }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in table.rows" :key="row.id" class="break-inside-avoid border-b border-gray-200">
        <td
          v-for="(cell, index) in row.cells" :key="table.columns[index]!.key" class="px-2 py-1 align-top"
          :class="table.columns[index]!.hidden ? 'text-gray-400' : ''"
        >
          {{ cell }}<span v-if="index === 0 && row.left" class="ml-1 text-xs text-gray-500">({{ t.leftMark }})</span>
        </td>
      </tr>
    </tbody>
  </table>
</template>
