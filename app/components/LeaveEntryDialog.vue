<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { SPECIAL_LEAVE_REASONS, SPECIAL_LEAVE_TEXT_MAX, isSpecialLeaveReason } from '#shared/domain/specialLeave'
import type { AbsenceEntryKind, LeaveEditResultDto, LeaveEntryRange, LeaveEntryResultDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import {
  dayModeItems, dayModeOf, leaveEditQuestion, leaveEditToast, leaveEntryToast, rangeFor, switchDayMode, type DayMode,
} from '~/utils/leaveEntry'
import { RESTRICTED_TINT } from '~/utils/visibility'

/**
 * „Abwesenheit eintragen“ for one employee (employee page, „Kalender & Urlaub“): the kind (Urlaub, Sonderurlaub, ÜF,
 * Fortbildung, Schule), „Ein Tag“ (one date „Am“, sent as from = to) or „Mehrere Tage“ (Von, Bis; the default), past
 * days too. The server books only the person's working days; duties on the days are replaced only after asking
 * (cells_occupied), Krank, Fortbildung and the like always stay. Fortbildung and Schule are whole days without time.
 * `min`/`max` limit the dates (e.g. the coming year's block). Sonderurlaub asks for the „Begründung“ (a reason of the
 * list, „Sonstiges“ with a text; a text with any reason).
 * `editing` („Bearbeiten“ of a listed period): opens with its kind and dates („Ein Tag“ for a single day) and replaces
 * the period with the new one in one go (PUT); dropping days before today asks first.
 */
const props = defineProps<{ employeeId: number; name: string; min?: string; max?: string; editing?: LeaveEntryRange | null }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [] }>()
const confirm = useConfirm()
const toast = useToast()

const KINDS: AbsenceEntryKind[] = ['vacation', 'special_leave', 'overtime_off', 'training', 'school']
const kindItems = KINDS.map(kind => ({ label: de.leaveEntry.kinds[kind], value: kind }))
const form = reactive<{ mode: DayMode; day: string; from: string; to: string; kind: AbsenceEntryKind; reason: string; reasonText: string }>({
  mode: 'range', day: '', from: '', to: '', kind: 'vacation', reason: 'none', reasonText: '',
})
/** The period sent, whatever the mode. */
const period = computed(() => rangeFor(form.mode, form))
function setMode(mode: DayMode) {
  if (mode !== form.mode) Object.assign(form, switchDayMode(mode, form), { mode })
}
const reasonItems = [
  { label: de.specialLeave.reasonNone, value: 'none' },
  ...SPECIAL_LEAVE_REASONS.map(reason => ({ label: de.specialLeave.reasons[reason], value: reason })),
]
const isSpecial = computed(() => form.kind === 'special_leave')
const isDayKind = computed(() => form.kind === 'training' || form.kind === 'school')
const reasonMissing = computed(() => isSpecial.value && form.reason === 'other' && !form.reasonText.trim())
const saving = ref(false)
watch(open, (isOpen) => {
  if (!isOpen) return
  const range = props.editing
  if (!range) {
    Object.assign(form, { mode: 'range', day: '', from: '', to: '', kind: 'vacation', reason: 'none', reasonText: '' })
    return
  }
  const key = range.reason?.key
  Object.assign(form, {
    mode: dayModeOf(range.from, range.to), day: range.from, from: range.from, to: range.to, kind: range.kind,
    reason: key && isSpecialLeaveReason(key) ? key : 'none', reasonText: range.reason?.text ?? '',
  })
})

function send(overwrite: boolean) {
  const old = props.editing
  return $fetch<LeaveEntryResultDto | LeaveEditResultDto>(`/api/employees/${props.employeeId}/leave-entries`, {
    method: old ? 'PUT' : 'POST',
    body: {
      ...period.value, kind: form.kind, overwrite,
      ...(old ? { old: { from: old.from, to: old.to, kind: old.kind } } : {}),
      ...(isSpecial.value ? { specialLeaveReason: form.reason === 'none' ? null : form.reason, specialLeaveText: form.reasonText.trim() || null } : {}),
    },
  })
}

function failed(failure: unknown) {
  if (errorCode(failure) !== 'facility_changed') toast.add({ title: errorMessage(failure), color: 'error' })
}

async function save() {
  if (!period.value.from || !period.value.to || saving.value || reasonMissing.value) return
  const old = props.editing
  const pastQuestion = old
    ? leaveEditQuestion(old, { ...period.value, kind: form.kind }, de.leaveEntry.kindNames[old.kind], todayIso(), formatDate)
    : null
  if (pastQuestion && !await confirm(pastQuestion, { confirmLabel: de.leaveEntry.saveEdit })) return
  saving.value = true
  try {
    let result: LeaveEntryResultDto | LeaveEditResultDto
    try {
      result = await send(false)
    }
    catch (failure) {
      const data = (failure as { data?: { data?: { code?: string; details?: { days?: number; entries?: boolean } } } }).data?.data
      if (data?.code !== 'cells_occupied') return failed(failure)
      const question = de.leavePlanning.overwriteConfirm(data.details?.days ?? 0, de.leaveEntry.kinds[form.kind], data.details?.entries)
      if (!await confirm(question, { confirmLabel: de.leaveEntry.overwrite, danger: false })) return
      try {
        result = await send(true)
      }
      catch (again) {
        return failed(again)
      }
    }
    const kind = de.leaveEntry.kindNames[form.kind]
    toast.add('freed' in result ? leaveEditToast(result, kind) : leaveEntryToast(result, kind))
    open.value = false
    emit('saved')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="editing ? de.leaveEntry.editTitle(name) : de.leaveEntry.title(name)">
    <template #body>
      <form class="space-y-3" @submit.prevent="save">
        <p class="text-sm text-gray-500">{{ de.leaveEntry.hint }}</p>
        <UFormField :label="de.leaveEntry.kind" :help="isDayKind ? de.leaveEntry.dayKindHint : undefined">
          <URadioGroup v-model="form.kind" orientation="horizontal" :items="kindItems" :ui="{ fieldset: 'flex-wrap gap-y-1' }" />
        </UFormField>
        <UFormField :label="de.dayMode.label">
          <URadioGroup :model-value="form.mode" orientation="horizontal" :items="dayModeItems" @update:model-value="setMode($event as DayMode)" />
        </UFormField>
        <UFormField v-if="form.mode === 'single'" :label="de.dayMode.day" class="sm:w-1/2 sm:pr-1.5">
          <DateTextInput v-model="form.day" :label="de.dayMode.day" :min="min" :max="max" class="w-full" required />
        </UFormField>
        <div v-else class="grid gap-3 sm:grid-cols-2">
          <UFormField :label="de.leaveEntry.from">
            <DateTextInput v-model="form.from" :label="de.leaveEntry.from" :min="min" :max="max" class="w-full" required />
          </UFormField>
          <UFormField :label="de.leaveEntry.to">
            <DateTextInput v-model="form.to" :label="de.leaveEntry.to" :min="form.from || min" :max="max" class="w-full" required />
          </UFormField>
        </div>
        <div v-if="isSpecial" class="space-y-3 rounded-lg p-3" :class="RESTRICTED_TINT">
          <VisibilityBadge right="employees.sickness" self />
          <UFormField :label="de.specialLeave.reason">
            <USelect v-model="form.reason" :items="reasonItems" class="w-full" />
          </UFormField>
          <UFormField :label="de.specialLeave.text" :help="de.specialLeave.textHint" :required="form.reason === 'other'">
            <UInput v-model="form.reasonText" :maxlength="SPECIAL_LEAVE_TEXT_MAX" class="w-full" />
          </UFormField>
        </div>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton
            type="submit" :icon="editing ? 'i-lucide-check' : 'i-lucide-calendar-plus'" :label="editing ? de.leaveEntry.saveEdit : de.leaveEntry.save"
            :loading="saving" :disabled="!period.from || !period.to || reasonMissing"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
