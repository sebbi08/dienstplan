<script setup lang="ts">
import { formatDuration } from '#shared/domain/time'
import type { CodeDto, EntryInput } from '#shared/types/api'
import { de } from '~/locales/de'
import { allowsFullCredit, allowsFullDay, allowsHomeOffice, timeEntryInput } from '~/utils/timeEntry'
import type { LawEntry } from '#shared/domain/workingTimeLaw'
import { exceedsMaxDailyWith, secondBreakProblem, workTime } from '~/utils/workTime'

/** `dayEntries`: per selected cell the entries it already holds (for the § 3 ArbZG hint); missing = no such hint. */
const props = defineProps<{ code: CodeDto | null; dayEntries?: LawEntry[][] }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ submit: [entry: EntryInput] }>()

const form = reactive({ start: '', end: '', breakStart: '', breakEnd: '', break2Start: '', break2End: '', note: '', homeOffice: false, fullCredit: false })
/** „+ zweite Pause“ pressed: the „2. Pause“ fields show. */
const secondShown = ref(false)
/** What is wrong with the typed „2. Pause“ (outside the times, overlapping the first break), live. */
const secondProblem = computed(() => {
  const problem = secondBreakProblem(form)
  return problem ? de.spanErrors[problem] : null
})
const error = ref('')
const hint = computed(() => workTime(form))
/** More than 10 hours with the cell's other entries (one of several cells is enough). */
const overMaxDaily = computed(() => exceedsMaxDailyWith(
  form,
  props.code ? { kind: 'code', creditMode: props.code.creditMode, codeKey: props.code.key } : { kind: 'special', creditMode: 'timed' },
  props.dayEntries ?? [],
))
const title = computed(() => (props.code ? de.modal.codeTitle(props.code.label) : de.modal.specialTitle))
/** „Homeoffice – zählt ohne Stempeln“ fits working time only: a special shift or a timed code (Büro, VZ), with or without times. */
const homeOfficeAllowed = computed(() => allowsHomeOffice(props.code))
/** A timed code (Büro, VZ) may stay without times: the whole day. */
const fullDayAllowed = computed(() => allowsFullDay(props.code))
/** „Volle Dauer anrechnen“: a Fortbildung with times. */
const fullCreditAllowed = computed(() => allowsFullCredit(props.code))

watch(open, (isOpen) => {
  if (!isOpen) return
  Object.assign(form, { start: '', end: '', breakStart: '', breakEnd: '', break2Start: '', break2End: '', note: '', homeOffice: false, fullCredit: false })
  secondShown.value = false
  error.value = ''
})

function submit() {
  const result = timeEntryInput(form, props.code)
  if ('error' in result) {
    error.value = result.error
    return
  }
  emit('submit', result.entry)
  open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :title="title">
    <template #body>
      <form class="grid grid-cols-2 gap-3" @submit.prevent="submit">
        <UFormField :label="de.modal.start"><TimeInput v-model="form.start" autofocus /></UFormField>
        <UFormField :label="de.modal.end"><TimeInput v-model="form.end" /></UFormField>
        <p v-if="fullDayAllowed" class="col-span-2 text-sm text-gray-600">{{ de.modal.fullDayHint }}</p>
        <UFormField :label="de.modal.breakStart"><TimeInput v-model="form.breakStart" /></UFormField>
        <UFormField :label="de.modal.breakEnd"><TimeInput v-model="form.breakEnd" /></UFormField>
        <PlanSecondBreakFields v-model:start="form.break2Start" v-model:end="form.break2End" v-model:shown="secondShown" :problem="secondProblem" />
        <p v-if="hint" class="col-span-2 text-sm text-gray-700" aria-live="polite">
          {{ de.modal.workTime(formatDuration(hint.present), formatDuration(hint.worked)) }} ·
          <span :class="hint.ok ? 'text-green-700' : 'text-amber-700'">{{ de.modal.legalBreak(hint.required, hint.ok) }}</span>
        </p>
        <p v-if="overMaxDaily" class="col-span-2 text-sm text-amber-700" aria-live="polite">{{ de.modal.maxDailyHours }}</p>
        <UFormField :label="de.modal.note" class="col-span-2"><UInput v-model="form.note" maxlength="200" class="w-full" /></UFormField>
        <UCheckbox
          v-if="homeOfficeAllowed" v-model="form.homeOffice" class="col-span-2" :label="de.modal.homeOffice"
          :description="de.modal.homeOfficeHint"
        />
        <UCheckbox
          v-if="fullCreditAllowed" v-model="form.fullCredit" class="col-span-2" :label="de.modal.fullCredit"
          :description="de.modal.fullCreditHint"
        />
        <p v-if="error" class="col-span-2 text-sm text-red-600">{{ error }}</p>
        <div class="col-span-2 flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" :label="de.modal.save" />
        </div>
      </form>
    </template>
  </UModal>
</template>
