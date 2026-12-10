<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { movedAwayText } from '~/utils/childMoves'
import { formatDate } from '~/utils/format'

/**
 * Leaving (Abmeldung) – or deleting a child that never attended – and, for the Träger, moving the record to another facility. Managers only; "Sofort löschen"
 * lives in the archive tab. The server decides who may do what as well.
 */
/** `reload` re-reads the record; the busy flag stays on until it is done, so the next action works on fresh data. */
const props = defineProps<{ child: ChildRecordDto; reload: () => Promise<unknown> }>()
const { rights } = useChildRights()
const manager = computed(() => !!rights.value?.isManager)
// Moving to another facility is for the Träger in the office only (never at the tablet).
const isProvider = computed(() => !!rights.value?.canMoveFacility)

const { busy, run } = useBusyAction(() => props.reload())
const confirm = useConfirm()
const toast = useToast()
const showCapacityWarnings = useCapacityWarnings()

const name = computed(() => `${props.child.master.firstName} ${props.child.master.lastName}`)
// Leaving never comes before the record's first day (the entry, or the move day of a record moved in): the form starts
// on that day when it is later than today (a planned child with accident reports, below).
const today = todayIso()
const leftOn = ref(props.child.recordStart !== null && props.child.recordStart > today ? props.child.recordStart : today)

async function leave() {
  if (!leftOn.value) return
  if (await confirm(de.childLifecycle.confirmLeave(name.value, formatDate(leftOn.value)), { confirmLabel: de.childLifecycle.leave })) {
    // A later leaving day lengthens the stay: the server names places and age limits it then takes over.
    run(() => $fetch<unknown>(`/api/children/${props.child.id}/leave`, { method: 'POST', body: { leftOn: leftOn.value } }).then(showCapacityWarnings), de.common.saved)
  }
}
// A waitlist entry cannot leave (the server says 400 waitlist_cannot_leave); it is deleted with everything on it.
const waitlisted = computed(() => props.child.master.admissionStatus === 'waitlist')
// A contract child that has not started yet (no or a future entry day) never attended: it is deleted instead of leaving
// (the server refuses a leaving day before the entry, 400 left_on_before_entry), with the same deletion as „Sofort
// löschen“ in the archive (DELETE /api/children/:id, Leitung and Träger). With accident reports it cannot be deleted
// (kept 5 years, 409 child_has_accident_reports): it leaves from its entry day on and goes through the archive. The
// server also refuses a child with attendance (409 child_has_attendance, its entry day is wrong): the toast says so.
const notStarted = computed(() => !waitlisted.value && props.child.status === 'planned')
const deletable = computed(() => notStarted.value && !props.child.hasAccidentReports)
async function deleteWaitlist() {
  if (!await confirm(de.children.admission.confirmDeleteWaitlist, { confirmLabel: de.children.admission.deleteWaitlist })) return
  await deleteRecord()
}
async function deletePlanned() {
  if (!await confirm(de.childLifecycle.confirmDeletePlanned(name.value), { confirmLabel: de.childLifecycle.deletePlanned })) return
  await deleteRecord()
}
async function deleteRecord() {
  const ok = await run(() => $fetch<unknown>(`/api/children/${props.child.id}`, { method: 'DELETE' }))
  if (ok) {
    toast.add({ title: de.common.deleted, color: 'success' })
    // The record is gone, so the page would only answer "not found" now.
    await navigateTo('/children')
  }
}

// Moving: the Träger works in one facility at a time, so the others are the possible targets.
const { data: facilities } = useFacilities()
const targets = computed(() => (facilities.value?.facilities ?? []).filter(facility => facility.id !== facilities.value?.activeId))
const moveOpen = ref(false)
// The record stays here as a child who left, with its „Verschiebe-Protokoll“: reload it.
async function moved() {
  toast.add({ title: de.childLifecycle.moved, color: 'success' })
  await props.reload()
  await refreshNuxtData(`child-moves-${props.child.id}`)
}
</script>

<template>
  <section v-if="manager" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ de.childLifecycle.title }}</h2>

    <div v-if="waitlisted">
      <UButton color="error" variant="outline" icon="i-lucide-trash-2" :label="de.children.admission.deleteWaitlist" :disabled="busy" @click="deleteWaitlist" />
    </div>
    <div v-else-if="child.leftOn" class="flex flex-wrap items-center gap-3 text-sm">
      <!-- A record moved away before it started never ran here: no leaving day (it lies before its first day). -->
      <span v-if="child.movedTo && child.movedBeforeStart">{{ movedAwayText(child.movedTo, child.movedBeforeStart) }}<template v-if="child.purgeOn"> · {{ de.childLifecycle.purgeOn(formatDate(child.purgeOn)) }}</template></span>
      <span v-else>{{ de.childLifecycle.leavesOn(formatDate(child.leftOn)) }}<template v-if="child.purgeOn"> · {{ de.childLifecycle.purgeOn(formatDate(child.purgeOn)) }}</template></span>
      <span v-if="child.movedTo && !child.movedBeforeStart" class="text-gray-600">{{ movedAwayText(child.movedTo, null) }}</span>
      <!-- Not for a record moved away while its new record exists (the server refuses: child_moved_away). -->
      <ChildrenUnleaveButton v-if="child.canUnleave" :child-id="child.id" :disabled="busy" :refresh="reload" />
    </div>
    <div v-else-if="deletable" class="space-y-2">
      <p class="text-sm text-gray-600">{{ de.childLifecycle.deletePlannedHint }}</p>
      <UButton color="error" variant="outline" icon="i-lucide-trash-2" :label="de.childLifecycle.deletePlanned" :disabled="busy" @click="deletePlanned" />
    </div>
    <div v-else class="space-y-2">
      <p v-if="notStarted" class="text-sm text-gray-600">{{ de.childLifecycle.leavePlannedHint }}</p>
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="leave">
        <!-- Never before the record's first day: the entry, or the move day of a record moved in. -->
        <UFormField :label="de.childLifecycle.leftOn"><DateTextInput :label="de.childLifecycle.leftOn" v-model="leftOn" :min="child.recordStart ?? undefined" required /></UFormField>
        <UButton type="submit" color="error" variant="outline" :label="de.childLifecycle.leave" :disabled="busy || !leftOn" />
      </form>
    </div>

    <div v-if="isProvider && targets.length" class="border-t border-gray-100 pt-3">
      <UButton color="neutral" variant="outline" icon="i-lucide-arrow-right-left" :label="de.childLifecycle.move" :disabled="busy" @click="moveOpen = true" />
      <ChildrenChildMoveDialog v-model:open="moveOpen" :child-id="child.id" :targets="targets" :not-started="child.recordStart !== null && child.recordStart >= today" @moved="moved" />
    </div>
  </section>
</template>
