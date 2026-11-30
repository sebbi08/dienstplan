<script setup lang="ts">
import { todayIso, weekday } from '#shared/domain/dates'
import { isPersonRuleKind, notHideableReason } from '#shared/domain/warningRules'
import type { Warning } from '#shared/domain/warnings'
import type { WarningRuleInput } from '#shared/types/api'
import { de } from '~/locales/de'
import { warningText } from '~/utils/warnings'
import { namedScopeFor, ruleScopeText } from '~/utils/warningRules'

/**
 * „Immer ausblenden…“ of a warning in the plan (whoever may edit it): a person's warning for the person on all days or
 * only on its weekday, a facility or group warning on its weekday with its group and time; an optional last day. A
 * legal hint (or one that asks for a change in the plan) only gets the reason why it cannot be hidden.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ warning: Warning | null; names: Map<number, string> }>()
const emit = defineEmits<{ saved: [] }>()
const t = de.warningRules

const onWeekday = ref<'all' | 'weekday'>('all')
const until = ref('')
watch(open, (isOpen) => {
  if (!isOpen) return
  onWeekday.value = 'all'
  until.value = ''
})

const reason = computed(() => (props.warning ? notHideableReason(props.warning.type) : null))
const personKind = computed(() => props.warning !== null && isPersonRuleKind(props.warning.type))
const scope = computed(() => (props.warning ? namedScopeFor(props.warning, onWeekday.value === 'weekday', props.names) : null))
const scopeItems = computed(() => {
  const warning = props.warning
  if (!warning || !scope.value || scope.value.employeeId === null) return []
  const name = props.names.get(scope.value.employeeId) ?? '?'
  return [
    { label: t.scopeAllDays(name), value: 'all' },
    { label: t.scopeWeekday(name, t.weekdays[weekday(warning.date)]!), value: 'weekday' },
  ]
})

const { busy, run } = useBusyAction()
async function submit() {
  if (!scope.value) return
  const { employeeName: _name, groupName: _group, coverageLabel: _label, ...rest } = scope.value
  const body: WarningRuleInput = { ...rest, until: until.value || null }
  const done = await run(() => $fetch('/api/plan/warning-rules', { method: 'POST', body }), t.saved)
  if (!done) return
  open.value = false
  emit('saved')
}
</script>

<template>
  <UModal v-model:open="open" :title="t.dialogTitle">
    <template #body>
      <div v-if="warning" class="space-y-3 text-sm">
        <p class="rounded bg-gray-50 px-2 py-1.5 text-gray-800 ring-1 ring-gray-200">{{ warningText(warning, names) }}</p>
        <template v-if="reason">
          <p class="text-gray-700">{{ reason === 'legal' ? t.legal : t.other }}</p>
          <div class="flex justify-end">
            <UButton color="neutral" variant="ghost" :label="de.common.close" @click="open = false" />
          </div>
        </template>
        <form v-else-if="scope" class="space-y-3" @submit.prevent="submit">
          <UFormField v-if="personKind" :label="t.scopeLabel">
            <URadioGroup v-model="onWeekday" :items="scopeItems" />
          </UFormField>
          <div v-else>
            <p class="text-gray-600">{{ t.scopeFixed }}</p>
            <p class="font-medium">{{ ruleScopeText(scope) }}</p>
          </div>
          <UFormField :label="t.untilLabel" :help="t.untilHint">
            <DateTextInput v-model="until" :label="t.untilLabel" :min="todayIso()" class="w-full sm:w-48" />
          </UFormField>
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
            <UButton type="submit" icon="i-lucide-eye-off" :label="t.save" :loading="busy" :disabled="busy" />
          </div>
        </form>
      </div>
    </template>
  </UModal>
</template>
