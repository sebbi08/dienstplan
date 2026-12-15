<script setup lang="ts">
import { formatDate } from '~/utils/format'
import { RESTRICTION_REASON_MAX, type RestrictionDto } from '#shared/domain/restriction'
import { de } from '~/locales/de'

/**
 * Sperrvermerk „Verarbeitung eingeschränkt“ (Art. 18 DSGVO) of a child record or a personnel file: a clear banner while
 * it is set – „nur lesen“ for everyone but the Träger, who alone changes the record then (staff and the tablet keep
 * reading a child's record for its supervision) – and for the Träger the switch with a reason
 * (PUT `url`, server/api/children/[id]/restriction.put.ts and server/api/employees/[id]/restriction.put.ts).
 */
const props = defineProps<{
  restriction: RestrictionDto | null
  canRestrict: boolean
  /** The route of the record's Sperrvermerk. */
  url: string
  /** 'child' or 'employee': which texts. */
  kind: 'child' | 'employee'
  reload: () => Promise<unknown>
}>()

const t = de.restriction
const editing = ref(false)
const reason = ref('')
const { busy, guard } = useBusy()
const act = useAction(props.reload)

function startEdit() {
  reason.value = props.restriction?.reason ?? ''
  editing.value = true
}

const send = (restricted: boolean) => guard(() => act(async () => {
  await $fetch(props.url, { method: 'PUT', body: { restricted, reason: restricted ? reason.value : '' } })
  editing.value = false
}, restricted ? t.saved : t.lifted))
</script>

<template>
  <div v-if="restriction || canRestrict" data-testid="restriction-banner">
    <div v-if="restriction" class="space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-900 ring-1 ring-red-200" role="status">
      <p class="flex items-center gap-2 font-semibold">
        <UIcon name="i-lucide-lock" class="size-4 shrink-0" />
        {{ canRestrict ? t.title : t.readOnlyTitle }}
      </p>
      <p>{{ t.since(formatDate(restriction.on), restriction.by) }}</p>
      <p><span class="font-medium">{{ t.reason }}:</span> {{ restriction.reason }}</p>
      <p>{{ kind === 'child' ? t.childHint : t.employeeHint }}</p>
      <div v-if="canRestrict && !editing" class="flex flex-wrap gap-2">
        <UButton size="sm" color="neutral" variant="outline" :label="t.changeReason" :disabled="busy" @click="startEdit" />
        <UButton size="sm" color="error" variant="outline" icon="i-lucide-lock-open" :label="t.lift" :loading="busy" :disabled="busy" @click="send(false)" />
      </div>
    </div>
    <div v-else-if="canRestrict && !editing">
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-lock" :label="t.set" @click="startEdit" />
    </div>
    <form v-if="canRestrict && editing" class="mt-2 space-y-2 rounded-lg bg-white p-3 ring-1 ring-gray-200" @submit.prevent="send(true)">
      <MoreHint class="text-sm text-gray-600" :text="t.formHint" :more="t.formHintMore" />
      <UFormField :label="t.reason" required>
        <UTextarea v-model="reason" :maxlength="RESTRICTION_REASON_MAX" :rows="2" :placeholder="t.reasonPlaceholder" class="w-full" autoresize />
      </UFormField>
      <div class="flex flex-wrap gap-2">
        <UButton type="submit" size="sm" :label="restriction ? de.common.save : t.set" :loading="busy" :disabled="busy || reason.trim() === ''" />
        <UButton size="sm" color="neutral" variant="ghost" :label="de.common.cancel" :disabled="busy" @click="editing = false" />
      </div>
    </form>
  </div>
</template>
