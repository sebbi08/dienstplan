<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { WarningRuleDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDateTime } from '~/utils/format'
import { ruleLine, ruleText } from '~/utils/warningRules'

/**
 * Einstellungen → Dienstplan → Ausgeblendete Warnungen: the facility's rules „Immer ausblenden…“ (made at a warning in the
 * plan), each with who made it when and its end; deleting one shows its warnings again. For whoever may edit the plan.
 */
const t = de.warningRules
const { data: rules, refresh } = await useFetch<WarningRuleDto[]>('/api/plan/warning-rules', { key: 'warning-rules', default: () => [] })
const confirm = useConfirm()
const { busy, run } = useBusyAction(refresh)
const today = todayIso()

function untilText(rule: WarningRuleDto): string {
  if (rule.until === null) return t.noEnd
  return rule.until < today ? `${t.until(formatDate(rule.until))} (${t.ended})` : t.until(formatDate(rule.until))
}

async function remove(rule: WarningRuleDto) {
  if (!await confirm(t.removeConfirm(ruleText(rule, formatDate)), { confirmLabel: t.remove })) return
  run(() => $fetch(`/api/plan/warning-rules/${rule.id}`, { method: 'DELETE' }), t.removed)
}
</script>

<template>
  <section class="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ t.title }}</h2>
    <p class="text-xs text-gray-500">{{ t.intro }}</p>
    <p v-if="!rules.length" class="text-sm text-gray-500">{{ t.empty }}</p>
    <ul v-else class="divide-y divide-gray-100">
      <li v-for="rule in rules" :key="rule.id" class="flex flex-wrap items-start justify-between gap-2 py-2">
        <div class="min-w-0 flex-1 text-sm" :class="rule.until !== null && rule.until < today ? 'text-gray-400' : ''">
          <p class="font-medium break-words">{{ ruleLine(rule) }}</p>
          <p class="text-xs text-gray-500">
            {{ untilText(rule) }} · {{ t.createdBy }} {{ rule.createdByName || '?' }}, {{ formatDateTime(rule.createdAt) }}<template v-if="rule.changedAt">
              · {{ t.changedBy }} {{ rule.changedByName || '?' }}, {{ formatDateTime(rule.changedAt) }}</template>
          </p>
        </div>
        <UButton
          size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :label="t.remove" :disabled="busy"
          :aria-label="`${t.remove}: ${ruleLine(rule)}`" @click="remove(rule)"
        />
      </li>
    </ul>
  </section>
</template>
