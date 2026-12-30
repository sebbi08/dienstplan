<script setup lang="ts">
import type { ChildRecordDto, SchoolDistrictMatchDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * Under the field „Schulbezirk“ of the record: the school of the child's district by the street list. When it stands in
 * the address book and the child has no „künftige Schule“ yet, whoever may edit the record can take it over with one
 * click („Als künftige Schule übernehmen“) – it is never set without that.
 */
const props = defineProps<{ child: ChildRecordDto; match: SchoolDistrictMatchDto; reload?: () => Promise<unknown> }>()
const t = de.schoolDistricts.record
/** The district's school that no longer is for the facility („Gilt für“ changed): named with the hint. */
const outOfScope = computed(() => (props.match.status === 'match' && props.match.contactOutOfScope ? props.match.contactName ?? '' : null))
const adoptable = computed(() => props.match.status === 'match' && props.match.canAdopt && props.child.canEdit && !!props.reload ? props.match : null)
const run = useAction(async () => { await props.reload?.() })
const { busy, guard } = useBusy()
function adopt() {
  const match = adoptable.value
  if (!match || match.contactId === null) return
  void guard(() => run(() => $fetch<{ ok: boolean }>(`/api/children/${props.child.id}/adopt-school`, {
    method: 'POST', body: { contactId: match.contactId },
  }), t.adopted))
}
</script>

<template>
  <div v-if="outOfScope !== null || adoptable" class="mt-1 space-y-1">
    <p v-if="outOfScope !== null" class="text-xs text-amber-800">{{ t.schoolOutOfScope(outOfScope) }}</p>
    <UButton
      v-if="adoptable" size="xs" color="neutral" variant="outline" icon="i-lucide-arrow-down-to-line" :label="t.adopt"
      :title="t.adoptHint(adoptable.contactName ?? adoptable.name)" :aria-label="t.adoptHint(adoptable.contactName ?? adoptable.name)"
      :loading="busy" :disabled="busy" @click="adopt"
    />
  </div>
</template>
