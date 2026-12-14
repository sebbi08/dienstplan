<script setup lang="ts">
import type { ShownCellEntry } from '#shared/domain/cells'
import { formatTime } from '#shared/domain/time'
import type { EntryDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { chipClasses } from '~/utils/colors'
import { chipCreditNotes } from '~/utils/planCells'
import type { ShiftShortLabel } from '~/utils/shortLabels'

/**
 * `editable`: a click on the chip opens the edit dialog (the parent handles the click). `groupName`: the duty counts for
 * this group instead of the person's home group (shown as a small tag).
 */
const props = defineProps<{
  /**
   * As shownCellEntries passes it: closureDayTraining – a Fortbildung on a Schließtag, shown with its time only;
   * fullCreditCounts – counted in full, „(volle Dauer)“.
   */
  entry: ShownCellEntry<EntryDto>; removable?: boolean; editable?: boolean; cellTitle?: string; groupName?: string | null
  /**
   * „Dienste als Kürzel“ (plan page switch or print view, shiftShortLabel): the Dienst's Kürzel instead of the times,
   * the break line only if it differs; the tooltip still names the times and the break.
   */
  short?: ShiftShortLabel | null
}>()
const emit = defineEmits<{ remove: [id: number] }>()

/** Additional breaks carry "[h:mm–h:mm]" as label; show them as "Pause h:mm–h:mm". */
const text = computed(() => {
  if (props.short) return props.short.shortLabel
  return props.entry.kind === 'break' ? de.plan.breakEntry(props.entry.label.slice(1, -1)) : props.entry.label
})
/** The shift's own break as text („Pause h:mm–h:mm“), null without one. */
const shiftBreak = computed(() => {
  const { breakStart, breakEnd } = props.entry
  return breakStart !== null && breakEnd !== null ? de.plan.breakEntry(`${formatTime(breakStart)}–${formatTime(breakEnd)}`) : null
})
/** The break inside a shift (fixed or changed), shown as its own red line under the shift time. */
const breakText = computed(() => (props.short && !props.short.showBreak ? null : shiftBreak.value))
/** With the Kürzel shown, the tooltip names the times (and break) it stands for: „F 7:00–15:00, Pause 12:00–12:30“. */
const shortTitle = computed(() => (props.short
  ? [`${props.short.shortLabel} ${props.entry.label}`, shiftBreak.value].filter(Boolean).join(', ')
  : props.entry.shortLabel))
/** „Volle Dauer anrechnen“: the small line „(volle Dauer)“ and the tooltip lines (also „Fortbildung an einem Schließtag“). */
const credit = computed(() => chipCreditNotes(props.entry))
const title = computed(() => {
  const own = [
    ...credit.value.titleLines, shortTitle.value, props.entry.homeOffice ? de.plan.homeOffice : '', props.entry.note,
    props.groupName ? de.groups.tagHint(props.groupName) : '',
  ].filter(Boolean).join(' · ')
  return [own, props.editable ? de.plan.editEntryHint : '', props.cellTitle].filter(Boolean).join('\n') || undefined
})
</script>

<template>
  <span
    class="group inline-flex max-w-full items-start gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs print:whitespace-normal print:break-words"
    :class="[chipClasses[entry.color], editable ? 'cursor-pointer ring-1 ring-sky-400 hover:ring-2' : '']" :title="title"
  >
    <span class="flex flex-col">
      <span class="inline-flex items-center gap-0.5 print:leading-[1.1]!">
        <!-- A Kürzel is read out with the times it stands for (screen readers do not read the tooltip reliably). -->
        <span :aria-hidden="short ? 'true' : undefined">{{ text }}</span>
        <span v-if="short" class="sr-only">{{ shortTitle }}</span>
        <!-- „Homeoffice – zählt ohne Stempeln“: the time counts as if stamped. -->
        <UIcon
          v-if="entry.homeOffice" name="i-lucide-house" class="size-3 shrink-0" role="img"
          :title="de.plan.homeOffice" :aria-label="de.plan.homeOffice"
        />
      </span>
      <!-- „(volle Dauer)“ under the time, printed small and grey like the break line (fits the narrow cells). -->
      <span v-if="credit.mark" class="text-[11px] leading-tight print:text-[0.65rem] print:leading-none! print:text-gray-500">{{ credit.mark }}</span>
      <!-- Printed small and grey: the shift time stays the main information. -->
      <span v-if="breakText" class="text-[11px] leading-tight text-red-700 print:text-[0.65rem] print:leading-none! print:text-gray-500">{{ breakText }}</span>
      <span v-if="groupName" class="text-[11px] font-medium leading-tight text-violet-800">{{ de.groups.tag(groupName) }}</span>
    </span>
    <button
      v-if="removable" type="button" class="hidden leading-none opacity-60 hover:opacity-100 focus-visible:inline group-hover:inline [@media(hover:none)]:inline print:hidden"
      :aria-label="de.plan.removeEntry" @click.stop="emit('remove', entry.id)"
    >×</button>
  </span>
</template>
