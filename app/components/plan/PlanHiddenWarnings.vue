<script setup lang="ts">
import { weekday } from '#shared/domain/dates'
import { applyWarningRules } from '#shared/domain/warningRules'
import type { MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDayShort } from '~/utils/format'
import { warningText } from '~/utils/warnings'
import { ruleText } from '~/utils/warningRules'

/**
 * Below the plan (Leitung and Träger): „5 Warnungen durch Regeln ausgeblendet“ – the month's warnings a rule „Immer
 * ausblenden…“ hides from the cells and the day icons; a click shows them grey, each with its day and its rule. Nothing
 * without such warnings; never printed.
 */
const props = defineProps<{ plan: MonthPlanDto }>()
const t = de.warningRules
const names = computed(() => new Map(props.plan.employees.map(employee => [employee.id, employee.name])))
const hidden = computed(() => {
  const admin = props.plan.admin
  if (!admin) return []
  return applyWarningRules(admin.warnings, admin.warningRules).hidden.map(({ warning, rule }, index) => ({
    key: `${warning.date}-${index}`,
    day: formatDayShort(warning.date, weekday(warning.date)),
    text: warningText(warning, names.value),
    rule: t.hiddenBy(ruleText(rule, formatDate)),
  }))
})
const open = ref(false)
const id = useId()
</script>

<template>
  <div v-if="hidden.length" class="text-xs text-gray-600 print:hidden">
    <button
      type="button" class="inline-flex max-w-full items-start gap-1 rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-sky-500"
      :aria-expanded="open" :aria-controls="id" :title="open ? t.hiddenHide : t.hiddenShow" @click="open = !open"
    >
      <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 shrink-0" aria-hidden="true" />
      <UIcon name="i-lucide-eye-off" class="size-3.5 shrink-0" aria-hidden="true" />
      <span class="min-w-0">{{ t.hiddenCount(hidden.length) }}</span>
    </button>
    <ul v-show="open" :id="id" class="mt-1 space-y-1 pl-5 text-gray-400">
      <li v-for="item in hidden" :key="item.key">
        <span class="font-medium">{{ item.day }}</span> · {{ item.text }}
        <span class="italic">({{ item.rule }})</span>
      </li>
    </ul>
  </div>
</template>
