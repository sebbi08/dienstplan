<script setup lang="ts">
import { formatDuration, formatTime } from '#shared/domain/time'
import { shiftBreakCheck } from '#shared/domain/timeRecords'
import type { CodeDto, TemplateDto } from '#shared/types/api'
import type { DropdownMenuItem } from '@nuxt/ui'
import { de } from '~/locales/de'
import { buttonCodes, codeButtonLabel } from '~/utils/codes'
import { type CellScope, codesForScope, takesAbsences } from '~/utils/helpOuts'
import {
  foldAfterSelection, foldExpanded, readToolbarCollapsed, splitToolbarCodes, toggleFold, writeToolbarCollapsed, type ToolbarFold,
} from '~/utils/planToolbar'

/**
 * Buttons for the selected cells (those that do not fit the selection's scope are disabled) and "Aushilfe hinzufügen".
 * `inline`: the plan's editing view – no box of its own, the buttons flow in the header row (PlanHeader) and the long
 * selection hint becomes an info icon with the hint as tooltip and name; there the
 * buttons are a named group among the row's other buttons (a group, not an ARIA toolbar: no arrow-key navigation).
 * Inline it is also shorter: the frequent codes as buttons, the others and „Sonderdienst…“ in „Weitere ▾“, „Leeren“ and
 * „Nur Dienste löschen“ in „Löschen ▾“, and a chevron „Leiste einklappen“ (remembered per device) that leaves only the
 * selection info and „Aushilfe hinzufügen“; selecting cells opens it again for that selection (planToolbar.ts). The week
 * template editor keeps the full two rows, without „Nur Dienste löschen“ (it only applies to a plan month).
 */
const props = withDefaults(defineProps<{
  templates: TemplateDto[]
  codes: CodeDto[]
  selectedCount: number
  scope?: CellScope
  /** Helpers come from other facilities: the button only exists with several of them. */
  severalFacilities?: boolean
  /** „Krank melden“ for an editor without the sick days right (the private codes are not among `codes`). */
  reportSick?: boolean
  inline?: boolean
  /** „Nur Dienste löschen“: only where the parent handles it (the plan; the week and day template editor does not). */
  clearDuties?: boolean
  /** The selected cells (a new set on every change): another selection opens a hand-folded toolbar again. */
  selection?: ReadonlySet<string>
}>(), { scope: 'normal', severalFacilities: false, reportSick: false, inline: false, clearDuties: false, selection: undefined })
const codeButtons = computed(() => buttonCodes(props.codes))
const allowedCodes = computed(() => new Set(codesForScope(codeButtons.value, props.scope).map(code => code.id)))
/** Tooltip of a shift button: its name plus the working time of its fixed times and whether its break meets the law. */
function templateTitle(template: TemplateDto) {
  const { worked, required, ok } = shiftBreakCheck(template)
  const home = template.homeOffice ? ` · ${de.plan.homeOffice}` : ''
  return `${template.shortLabel} · ${template.label}${home} – ${de.modal.templateWorkTime(formatDuration(worked), required, ok)}`
}
const withShifts = computed(() => props.scope === 'normal' || props.scope === 'helper')
const emit = defineEmits<{
  template: [template: TemplateDto]; code: [code: CodeDto]; special: []; clear: []; clearDuties: []; addHelper: []; reportSick: []
}>()

const split = computed(() => splitToolbarCodes(codeButtons.value))
/** „Weitere ▾“: the rarer and custom codes (disabled like their buttons were), then „Sonderdienst…“. */
const extraItems = computed<DropdownMenuItem[][]>(() => [
  split.value.more.map(code => ({
    label: codeButtonLabel(code), disabled: !allowedCodes.value.has(code.id), onSelect: () => emit('code', code),
  })),
  [{ label: de.plan.special, disabled: !withShifts.value, onSelect: () => emit('special') }],
].filter(group => group.length > 0))
/** „Löschen ▾“: the same events (and so the same confirmations) as the two buttons before. */
const deleteItems = computed<DropdownMenuItem[]>(() => [
  { label: de.plan.clear, description: de.plan.clearShort, icon: 'i-lucide-eraser', color: 'error', onSelect: () => emit('clear') },
  ...(props.clearDuties ? [{
    label: de.plan.clearDuties, description: de.plan.clearDutiesShort, icon: 'i-lucide-calendar-x', color: 'error' as const,
    onSelect: () => emit('clearDuties'),
  }] : []),
])

/** „Leiste einklappen“ (inline only): read after mounting, like the page's other per-device choices. */
const fold = ref<ToolbarFold>({ collapsed: false, held: false })
onMounted(() => {
  if (props.inline) fold.value = { collapsed: readToolbarCollapsed(), held: false }
})
watch(() => [props.selection, props.selectedCount], () => {
  fold.value = foldAfterSelection(fold.value)
})
const expanded = computed(() => !props.inline || foldExpanded(fold.value, props.selectedCount))
function toggleToolbar() {
  fold.value = toggleFold(fold.value, props.selectedCount)
  writeToolbarCollapsed(fold.value.collapsed)
}
const foldLabel = computed(() => (expanded.value ? de.plan.toolbarCollapse : de.plan.toolbarExpand))
</script>

<template>
  <!-- The plan's editing view: flows in the header row (see above). -->
  <div v-if="inline" class="contents print:hidden" role="group" :aria-label="de.plan.toolbarLabel">
    <span v-if="selectedCount" class="mr-2 text-xs font-medium text-sky-800">{{ de.plan.selected(selectedCount) }}</span>
    <!-- Only the icon, also on wide screens: the page is at most 1800 px wide, the text would cost the row. -->
    <UIcon
      v-else name="i-lucide-mouse-pointer-click" class="size-4 shrink-0 text-gray-400" role="img"
      :aria-label="de.plan.selectHint" :title="de.plan.selectHint"
    />
    <template v-if="expanded">
      <UButton
        v-for="template in templates" :key="template.id" size="xs" color="neutral" variant="outline"
        :title="templateTitle(template)" :disabled="!withShifts"
        :label="`${formatTime(template.start)}–${formatTime(template.end)}`"
        :icon="template.homeOffice ? 'i-lucide-house' : undefined"
        @click="emit('template', template)"
      />
      <UButton
        v-for="code in split.visible" :key="code.id" size="xs" color="neutral" variant="soft"
        :disabled="!allowedCodes.has(code.id)" :label="codeButtonLabel(code)" @click="emit('code', code)"
      />
      <UButton
        v-if="reportSick" size="xs" color="neutral" variant="soft" icon="i-lucide-thermometer"
        :disabled="!takesAbsences(scope)" :label="de.plan.reportSick" :title="de.plan.reportSickHint" @click="emit('reportSick')"
      />
      <UDropdownMenu :items="extraItems">
        <UButton
          size="xs" color="neutral" variant="soft" trailing-icon="i-lucide-chevron-down" :label="de.plan.toolbarExtra"
          :aria-label="de.plan.toolbarExtraLabel" :title="de.plan.toolbarExtraLabel"
        />
      </UDropdownMenu>
      <!-- „Nur Dienste löschen“ without a selection offers the whole shown month (the page asks first, naming the range). -->
      <UDropdownMenu :items="deleteItems" :disabled="!withShifts">
        <UButton
          size="xs" color="error" variant="ghost" icon="i-lucide-eraser" trailing-icon="i-lucide-chevron-down"
          :disabled="!withShifts" :label="de.plan.toolbarDelete"
          :aria-label="clearDuties ? de.plan.toolbarDeleteLabel : de.plan.toolbarDelete" :title="clearDuties ? de.plan.clearDutiesHint : undefined"
        />
      </UDropdownMenu>
    </template>
    <UButton
      v-if="severalFacilities" size="xs" color="neutral" variant="outline" icon="i-lucide-user-plus"
      :label="de.plan.addHelper" @click="emit('addHelper')"
    />
    <UButton
      size="xs" color="neutral" variant="ghost" :icon="expanded ? 'i-lucide-chevrons-left' : 'i-lucide-chevrons-right'"
      :aria-label="foldLabel" :aria-expanded="expanded" :title="`${foldLabel} – ${de.plan.toolbarCollapseHint}`" @click="toggleToolbar"
    />
  </div>
  <div v-else class="block space-y-2 rounded-lg bg-white p-2 ring-1 ring-gray-200 print:hidden">
    <div class="flex flex-wrap items-center gap-1">
      <span class="mr-2 text-xs text-gray-500">
        {{ selectedCount ? de.plan.selected(selectedCount) : de.plan.selectHint }}
      </span>
      <UButton
        v-for="template in templates" :key="template.id" size="xs" color="neutral" variant="outline"
        :title="templateTitle(template)" :disabled="!withShifts"
        :label="`${formatTime(template.start)}–${formatTime(template.end)}`"
        :icon="template.homeOffice ? 'i-lucide-house' : undefined"
        @click="emit('template', template)"
      />
      <UButton
        v-if="severalFacilities" size="xs" color="neutral" variant="outline" icon="i-lucide-user-plus" class="ml-auto"
        :label="de.plan.addHelper" @click="emit('addHelper')"
      />
    </div>
    <div class="flex flex-wrap items-center gap-1">
      <UButton
        v-for="code in codeButtons" :key="code.id" size="xs" color="neutral" variant="soft"
        :disabled="!allowedCodes.has(code.id)" :label="codeButtonLabel(code)" @click="emit('code', code)"
      />
      <UButton
        v-if="reportSick" size="xs" color="neutral" variant="soft" icon="i-lucide-thermometer"
        :disabled="!takesAbsences(scope)" :label="de.plan.reportSick" :title="de.plan.reportSickHint" @click="emit('reportSick')"
      />
      <UButton size="xs" color="neutral" variant="soft" :disabled="!withShifts" :label="de.plan.special" @click="emit('special')" />
      <UButton
        size="xs" color="error" variant="ghost" icon="i-lucide-eraser" :disabled="!withShifts"
        :label="de.plan.clear" @click="emit('clear')"
      />
      <!-- Without a selection it offers the whole shown month (the page asks first, naming the range and the count). -->
      <UButton
        v-if="clearDuties" size="xs" color="error" variant="ghost" icon="i-lucide-calendar-x" :disabled="!withShifts"
        :label="de.plan.clearDuties" :title="de.plan.clearDutiesHint" @click="emit('clearDuties')"
      />
    </div>
  </div>
</template>
