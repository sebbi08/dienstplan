<script setup lang="ts">
import type { ChildMovesResponse } from '#shared/domain/childMoves'
import { de } from '~/locales/de'
import { moveItemText } from '~/utils/childMoves'
import { formatDate } from '~/utils/format'

/**
 * „Verschiebe-Protokoll“ of a record moved to or from another facility: in the old record „Gewechselt nach …“, in the
 * new one „Gekommen aus …“, each with „Übernommen“, „Nicht übernommen“, „Geleert“ and „Zum Nacharbeiten“, and
 * „Drucken“. Only in the office (the route refuses the tablet); nothing shows for a record that was never moved.
 */
const props = defineProps<{ childId: number }>()
const m = de.childMove
const { data } = useFetch<ChildMovesResponse>(`/api/children/${props.childId}/moves`, { key: `child-moves-${props.childId}` })
const moves = computed(() => data.value?.moves ?? [])
const lists = [['taken', m.taken], ['notTaken', m.notTaken], ['cleared', m.clearedTitle], ['todo', m.todo]] as const
</script>

<template>
  <section v-if="moves.length" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="font-semibold">{{ m.protocolTitle }}</h2>
      <UButton
        class="ml-auto" size="sm" color="neutral" variant="outline" icon="i-lucide-printer" :label="m.print"
        :to="`/print/children/move/${childId}`" target="_blank"
      />
    </div>
    <div v-for="move in moves" :key="move.id" class="space-y-2 border-t border-gray-100 pt-2 first-of-type:border-0 first-of-type:pt-0">
      <p class="font-medium">
        {{ move.direction === 'out' ? m.wentTo(move.toFacilityName, formatDate(move.date)) : m.cameFrom(move.fromFacilityName, formatDate(move.date)) }}
        <span v-if="move.movedByName" class="text-sm font-normal text-gray-600">· {{ m.movedBy(move.movedByName) }}</span>
      </p>
      <div class="grid gap-3 sm:grid-cols-2">
        <div v-for="[key, title] in lists" :key="key">
          <h3 class="text-sm font-semibold text-gray-800">{{ title }}</h3>
          <ul v-if="move.protocol[key].length" class="list-disc pl-5 text-sm text-gray-700">
            <li v-for="(item, index) in move.protocol[key]" :key="index" :class="item.kind === 'contactBan' ? 'font-semibold text-red-800' : ''">
              {{ moveItemText(item) }}
            </li>
          </ul>
          <p v-else class="text-sm text-gray-500">{{ m.nothing }}</p>
        </div>
      </div>
    </div>
  </section>
</template>
