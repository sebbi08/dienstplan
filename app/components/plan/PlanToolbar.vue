<script setup lang="ts">
import { formatDuration, formatTime } from '#shared/domain/time'
import { shiftBreakCheck } from '#shared/domain/timeRecords'
import type { CodeDto, TemplateDto } from '#shared/types/api'
import type { DropdownMenuItem } from '@nuxt/ui'
import { de } from '~/locales/de'
import { buttonCodes, codeButtonLabel } from '~/utils/codes'
import { type CellScope, codesForScope, takesAbsences } from '~/utils/helpOuts'
import {
  OVERLAY_ARM_MS, TOOLBAR_FOLDED_ATTRIBUTE, deleteActions, prefoldScript, selectionBadge, foldAfterSelection, foldView, readToolbarCollapsed, splitToolbarCodes, toggleFold,
  writeToolbarCollapsed, type ToolbarFold,
} from '~/utils/planToolbar'

/**
 * Buttons for the selected cells (those that do not fit the selection's scope are disabled) and "Aushilfe hinzufügen".
 * `inline`: the plan's editing view – no box of its own, the buttons flow in the header row (PlanHeader) and the long
 * selection hint becomes an info icon with the hint as tooltip and name; there the
 * buttons are a named group among the row's other buttons (a group, not an ARIA toolbar: no arrow-key navigation).
 * Inline it is also shorter: the frequent codes as buttons, the others and „Sonderdienst…“ in „Weitere ▾“, „Leeren“ and
 * „Nur Dienste löschen“ in „Löschen ▾“, and a chevron „Leiste einklappen“ (remembered per device) that leaves only the
 * selection info and „Aushilfe hinzufügen“; while cells are selected the buttons then float over the plan below the
 * header (not on phones), so the plan never moves under the pointer (planToolbar.ts). The week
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
const DELETE_ITEMS: Record<'clear' | 'clearDuties', DropdownMenuItem> = {
  clear: { label: de.plan.clear, description: de.plan.clearShort, icon: 'i-lucide-eraser', color: 'error', onSelect: () => emit('clear') },
  clearDuties: {
    label: de.plan.clearDuties, description: de.plan.clearDutiesShort, icon: 'i-lucide-calendar-x', color: 'error',
    onSelect: () => emit('clearDuties'),
  },
}
const deleteItems = computed(() => deleteActions(props.clearDuties).map(action => DELETE_ITEMS[action]))

/**
 * „Leiste einklappen“ (inline only). Read before the first render where that is safe (a client-side navigation), after
 * hydration otherwise; on a full page load a head script (prefoldScript, same key and attribute as here) marks <html>
 * for a folded choice before the body paints, so the header does not render two rows first and the plan does not jump
 * (the attribute is dropped once mounted).
 */
const fold = ref<ToolbarFold>({ collapsed: false, held: false })
const mounted = ref(false)
if (props.inline && import.meta.client && !useNuxtApp().isHydrating) fold.value = { collapsed: readToolbarCollapsed(), held: false }
if (props.inline && import.meta.server) useHead({ script: [{ innerHTML: prefoldScript(), key: 'plan-toolbar-prefold' }] })
/** Phones (below 768 px): a selection does not show the buttons over the plan (they would cover several rows). */
const auto = ref(true)
let wide: MediaQueryList | null = null
const onWide = () => { auto.value = wide?.matches ?? true }
onMounted(() => {
  if (!props.inline) return
  fold.value = { collapsed: readToolbarCollapsed(), held: false }
  wide = window.matchMedia('(min-width: 768px)')
  onWide()
  wide.addEventListener('change', onWide)
  mounted.value = true
  document.documentElement.removeAttribute(TOOLBAR_FOLDED_ATTRIBUTE)
})
onBeforeUnmount(() => wide?.removeEventListener('change', onWide))
watch(() => [props.selection, props.selectedCount], () => {
  fold.value = foldAfterSelection(fold.value)
})
const view = computed(() => (props.inline ? foldView(fold.value, props.selectedCount, auto.value) : 'expanded'))
/** The overlay takes clicks only OVERLAY_ARM_MS after it appears (a double click's second click goes to the cell). */
const armed = ref(true)
let armTimer: ReturnType<typeof setTimeout> | undefined
watch(view, (next, previous) => {
  if (next !== 'overlay' || previous === 'overlay') return
  armed.value = false
  clearTimeout(armTimer)
  armTimer = setTimeout(() => { armed.value = true }, OVERLAY_ARM_MS)
})
onBeforeUnmount(() => clearTimeout(armTimer))
function toggleToolbar() {
  fold.value = toggleFold(fold.value, props.selectedCount, auto.value)
  writeToolbarCollapsed(fold.value.collapsed)
}
const foldLabel = computed(() => (view.value !== 'collapsed' ? de.plan.toolbarCollapse : de.plan.toolbarExpand))
</script>

<template>
  <!-- The plan's editing view: flows in the header row (see above). -->
  <div v-if="inline" class="contents print:hidden" role="group" :aria-label="de.plan.toolbarLabel">
    <!--
      One slot of a fixed width for the hint icon or the number of selected cells (full text as tooltip and name): the
      first click must not change the row's width, or the header could wrap and move the plan under a double click.
    -->
    <span class="inline-flex w-10 shrink-0 items-center" data-selection-slot aria-live="polite">
      <template v-if="selectedCount">
        <span
          class="rounded-full bg-sky-100 px-1.5 text-xs font-medium tabular-nums text-sky-800" :title="de.plan.selected(selectedCount)"
          aria-hidden="true"
        >{{ selectionBadge(selectedCount) }}</span>
        <span class="sr-only">{{ de.plan.selected(selectedCount) }}</span>
      </template>
      <UIcon
        v-else name="i-lucide-mouse-pointer-click" class="size-4 text-gray-400" role="img"
        :aria-label="de.plan.selectHint" :title="de.plan.selectHint"
      />
    </span>
    <!--
      Expanded: the buttons flow in the header row. Overlay (folded, cells selected): the same buttons float over the plan
      right below the header (PlanHeader is `relative`), so nothing moves under the pointer.
    -->
    <div
      v-if="view !== 'collapsed'" data-toolbar-extra :data-ready="mounted || undefined"
      :class="view === 'overlay'
        ? ['absolute inset-x-0 top-full z-40 mt-1 flex flex-nowrap overflow-x-auto items-center gap-1 rounded-lg bg-white p-1.5 shadow-lg ring-1 ring-gray-200 *:shrink-0', armed ? '' : 'pointer-events-none']
        : 'contents'"
    >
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
          :aria-label="clearDuties ? de.plan.toolbarDeleteLabel : de.plan.toolbarDelete"
          :title="clearDuties ? de.plan.toolbarDeleteLabel : de.plan.toolbarDelete"
        />
      </UDropdownMenu>
    </div>
    <UButton
      v-if="severalFacilities" size="xs" color="neutral" variant="outline" icon="i-lucide-user-plus"
      :label="de.plan.addHelper" @click="emit('addHelper')"
    />
    <UButton
      size="xs" color="neutral" variant="ghost" :icon="view !== 'collapsed' ? 'i-lucide-chevrons-left' : 'i-lucide-chevrons-right'"
      :aria-label="foldLabel" :aria-expanded="view !== 'collapsed'" :title="`${foldLabel} – ${de.plan.toolbarCollapseHint}`" @click="toggleToolbar"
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

<style>
/* A folded choice before the toolbar is mounted (full page load): the buttons stay hidden, no two-row flash. */
html[data-plan-toolbar-folded] [data-toolbar-extra]:not([data-ready]) {
  display: none;
}
</style>
