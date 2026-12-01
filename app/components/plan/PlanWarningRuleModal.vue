<script setup lang="ts">
import { todayIso, weekday } from '#shared/domain/dates'
import { isPersonRuleKind, notHideableReason, ruleHides, ruleMatches, ruleToEdit } from '#shared/domain/warningRules'
import type { Warning } from '#shared/domain/warnings'
import type { WarningRuleDto, WarningRuleInput } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDateTime } from '~/utils/format'
import { warningText } from '~/utils/warnings'
import { namedScopeFor, ruleScopeText, ruleText } from '~/utils/warningRules'

/**
 * „Immer ausblenden…“ of a warning in the plan (whoever may edit it, also at the tablet): a person's warning for the person
 * on all days or only on its weekday, a facility or group warning on its weekday with its group, hidden while it is no
 * worse than now; an optional last day. A warning a rule is about (one that ended, or one the warning is worse than) opens
 * that rule for editing with who made it – never a second rule, never overwritten unseen; `rule` opens a given rule (a
 * hidden warning's). Editing also deletes. A legal hint (or one that asks for a change in the plan) only gets the reason
 * why it cannot be hidden.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ warning: Warning | null; names: Map<number, string>; rules: WarningRuleDto[]; rule?: WarningRuleDto | null }>()
const emit = defineEmits<{ saved: [] }>()
const t = de.warningRules
const today = todayIso()

const reason = computed(() => (props.warning ? notHideableReason(props.warning.type) : null))
const existing = computed(() => {
  if (!props.warning || reason.value) return null
  return props.rule ?? ruleToEdit(props.rules, props.warning)
})
/** Why the existing rule does not hide the warning: it ended, or the warning is worse; null = it hides it. */
const existingState = computed<'ended' | 'worse' | null>(() => {
  const rule = existing.value
  const warning = props.warning
  if (!rule || !warning || ruleHides(rule, warning)) return null
  return rule.until !== null && (rule.until < warning.date || rule.until < today) ? 'ended' : 'worse'
})

const onWeekday = ref<'all' | 'weekday'>('all')
const until = ref('')
watch(open, (isOpen) => {
  if (!isOpen) return
  const rule = existing.value
  onWeekday.value = rule && rule.weekday !== null ? 'weekday' : 'all'
  // Always the stored end, also of an ended rule (saving it unchanged is refused – not before today): „ohne Ende“ only
  // when the field is cleared on purpose.
  until.value = rule?.until ?? ''
})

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
  if (!scope.value || !props.warning) return
  const { employeeName: _name, groupName: _group, coverageLabel: _label, ...rest } = scope.value
  const rule = existing.value
  // A given rule the warning is not about (should not happen): a new rule rather than a wrong edit.
  const id = rule && ruleMatches(rule, props.warning) ? rule.id : null
  // The warning's day: the server takes the numbers from that warning as the plan has it now.
  const body: WarningRuleInput = { ...rest, date: props.warning.date, until: until.value || null, id }
  const done = await run(() => $fetch('/api/plan/warning-rules', { method: 'POST', body }), id === null ? t.saved : t.savedEdit)
  if (!done) return
  open.value = false
  emit('saved')
}

const confirm = useConfirm()
async function remove() {
  const rule = existing.value
  if (!rule) return
  if (!await confirm(t.removeConfirm(ruleText(rule, formatDate)), { confirmLabel: t.remove })) return
  const done = await run(() => $fetch(`/api/plan/warning-rules/${rule.id}`, { method: 'DELETE' }), t.removed)
  if (!done) return
  open.value = false
  emit('saved')
}
</script>

<template>
  <UModal v-model:open="open" :title="existing ? t.editTitle : t.dialogTitle">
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
          <div v-if="existing" class="space-y-1 rounded bg-amber-50 px-2 py-1.5 ring-1 ring-amber-200">
            <p class="text-gray-700">{{ t.existing }}</p>
            <p class="font-medium break-words">{{ ruleText(existing, formatDate) }}</p>
            <p class="text-xs text-gray-600">
              {{ t.createdLine(existing.createdByName || '?', formatDateTime(existing.createdAt)) }}<template v-if="existing.changedAt">;
                {{ t.changedLine(existing.changedByName || '?', formatDateTime(existing.changedAt)) }}</template>
            </p>
            <p v-if="existingState === 'worse'" class="text-amber-800">{{ t.existingWorse }}</p>
            <p v-else-if="existingState === 'ended'" class="text-amber-800">{{ t.existingEnded }}</p>
          </div>
          <UFormField v-if="personKind" :label="t.scopeLabel">
            <URadioGroup v-model="onWeekday" :items="scopeItems" />
          </UFormField>
          <div v-else>
            <p class="text-gray-600">{{ t.scopeFixed }}</p>
            <p class="font-medium">{{ ruleScopeText(scope) }}</p>
            <p class="mt-1 text-xs text-gray-500">{{ t.worseNote }}</p>
          </div>
          <UFormField :label="t.untilLabel" :help="t.untilHint">
            <DateTextInput v-model="until" :label="t.untilLabel" :min="today" class="w-full sm:w-48" />
          </UFormField>
          <div class="flex flex-wrap justify-end gap-2">
            <UButton
              v-if="existing" color="error" variant="ghost" icon="i-lucide-trash-2" :label="t.removeRule" :disabled="busy"
              class="mr-auto" @click="remove"
            />
            <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
            <UButton type="submit" icon="i-lucide-eye-off" :label="existing ? t.saveEdit : t.save" :loading="busy" :disabled="busy" />
          </div>
        </form>
      </div>
    </template>
  </UModal>
</template>
