<script setup lang="ts">
import type { ArchivedChildDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { movedAwayText } from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * Managers only: the archived children with their deletion date and, for a record moved to another facility, where to
 * and when; take the leaving back (not for such a move while the new record exists), and for the Träger delete the
 * record right away (the server refuses the Leitung, spec Löschübersicht §1).
 */
const { can } = useCan()
const canDeleteNow = computed(() => can('children.deleteArchived'))
const { data, error, refresh } = useFetch<ArchivedChildDto[]>('/api/children/archive', { key: 'children-archive' })
// A child that left the archive is back in (or gone from) the other lists.
const reloadAll = async () => {
  await Promise.all([refresh(), refreshNuxtData(['children-active', 'children-planned', 'children-birthdays', 'child-documents-overview', 'children-school-children', 'children-occupancy', 'children-age-limit-warnings'])])
}
const { busy, run } = useBusyAction(reloadAll)
const confirm = useConfirm()

/**
 * A move still planned would go with the record: the question says so. Accident reports still to be kept (5 years after
 * the accident) need a second, explicit „Trotzdem löschen“.
 */
async function deleteNow(child: ArchivedChildDto) {
  const l = de.childLifecycle
  const move = child.plannedMove
  const question = l.confirmDelete
    + (!child.movesAway ? '' : move ? l.deleteEndsPlannedMove(formatDate(move.date), move.facilityName) : l.deleteEndsPlannedMoveNoDate)
  if (!await confirm(question, { confirmLabel: de.childLifecycle.deleteNow })) return
  const hold = child.accidentHold
  if (hold && !await confirm(
    de.childLifecycle.confirmDeleteAccidents(child.name, hold.reports, formatDate(hold.until)),
    { confirmLabel: de.childLifecycle.deleteAnyway },
  )) return
  run(() => $fetch<unknown>(`/api/children/${child.id}`, { method: 'DELETE' }), de.common.deleted)
}

const th = 'px-3 py-2'
const td = 'px-3 py-2'
</script>

<template>
  <p v-if="error" class="rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">{{ errorMessage(error) }}</p>
  <div v-else-if="data" class="space-y-3">
    <p class="text-sm text-gray-500">{{ de.childLifecycle.archiveHint }}</p>
    <p v-if="!data.length" class="text-sm text-gray-500">{{ de.childLifecycle.archiveEmpty }}</p>
    <div v-else class="overflow-x-auto rounded-lg ring-1 ring-gray-200">
      <table class="w-full bg-white text-sm">
        <thead class="bg-gray-100 text-left text-xs text-gray-600">
          <tr>
            <th :class="th">{{ de.children.fields.name }}</th>
            <th :class="th">{{ de.childLifecycle.leftOn }}</th>
            <th :class="th" />
            <th :class="th" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="child in data" :key="child.id" class="border-t border-gray-100">
            <td :class="td">
              <NuxtLink :to="`/children/${child.id}`" class="font-medium text-sky-700 hover:underline">{{ child.name }}</NuxtLink>
              <p v-if="child.movedTo" class="text-xs text-gray-600">{{ movedAwayText(child.movedTo, child.movedBeforeStart) }}</p>
              <p v-if="child.plannedMove" class="text-xs text-gray-600">{{ de.childLifecycle.movesOn(formatDate(child.plannedMove.date), child.plannedMove.facilityName) }}</p>
            </td>
            <!-- A record moved away before it started never ran here: its leaving day (before its first day) would read as a nonsense period. -->
            <td :class="td">{{ child.movedBeforeStart ? de.children.noValue : formatDate(child.leftOn) }}</td>
            <td :class="[td, 'text-gray-600']">{{ de.childLifecycle.purgeOn(formatDate(child.purgeOn)) }}</td>
            <td :class="[td, 'whitespace-nowrap text-right']">
              <!-- Not for a record moved away while its new record exists (the server refuses: child_moved_away). -->
              <ChildrenUnleaveButton v-if="child.canUnleave" :child-id="child.id" :aria-label="`${de.childLifecycle.unleave}: ${child.name}`" :disabled="busy" :refresh="reloadAll" />
              <UButton v-if="canDeleteNow" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.childLifecycle.deleteNow" :aria-label="`${de.childLifecycle.deleteNow}: ${child.name}`" :disabled="busy" @click="deleteNow(child)" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
