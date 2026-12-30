<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { isPlausibleProbationUntil, probationHint, suggestedProbationUntil } from '#shared/domain/probation'
import type { Qualification } from '#shared/domain/staffing/types'
import {
  isLegacyPayGroup, JOB_KEYS, levelBySeniority, levelYearsStart, PAY_GROUPS, SUGGESTED_PAY_GROUP, type JobKey, type StoredPayGroup,
} from '#shared/domain/tvoed'
import type { EmployeeContractDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'
import { askRecognitionYear, contractSummary, levelYearsNote, payGroupLabel } from '~/utils/contract'
import { RESTRICTED_TINT } from '~/utils/visibility'

/**
 * Contract data of one employee (TVöD SuE): editable by the Träger, read-only for the Leitung when shared. The
 * qualification (master data) decides the Probezeit suggestion and hints (trainees: BBiG § 20).
 */
const props = defineProps<{
  employeeId: number; contract: EmployeeContractDto; qualification?: Qualification | null; editable: boolean
}>()
const emit = defineEmits<{ saved: [] }>()
const run = useAction(async () => emit('saved'))
const ask = useQuestion()
/** While the question is open or the save runs: „Speichern“ is disabled (no double save). */
const { busy, guard } = useBusy()

const form = reactive<EmployeeContractDto>({
  personnelNumber: null, employedSince: null, jobKey: null, jobOther: null, payGroup: null, payLevel: null, fixedTermUntil: null,
  probationUntil: null, trainingUntil: null, recognitionYearCounts: false, levelOneSince: null,
})

/** The Probezeit suggestion for the start in the form (null without a valid start). */
function probationSuggestion(employedSince: string | null): string | null {
  return employedSince && isPlausibleProbationUntil(employedSince) ? suggestedProbationUntil(employedSince, props.qualification) : null
}

/**
 * The stored contract into the form. An empty „Probezeit bis“ is prefilled with the suggestion while that period has
 * not ended yet (a new employee); it is stored only with „Speichern“.
 */
watch(() => props.contract, (value) => {
  Object.assign(form, value)
  if (form.probationUntil === null) {
    const suggestion = probationSuggestion(form.employedSince)
    if (suggestion !== null && suggestion >= todayIso()) form.probationUntil = suggestion
  }
}, { immediate: true })

/** A changed start (or qualification) moves the suggestion along while the field is empty or still holds the old suggestion. */
watch([() => form.employedSince, () => props.qualification], ([since, qualification], [oldSince, oldQualification]) => {
  const previous = oldSince && isPlausibleProbationUntil(oldSince) ? suggestedProbationUntil(oldSince, oldQualification) : null
  if (form.probationUntil === null || form.probationUntil === previous) form.probationUntil = probationSuggestion(since)
})

const isSuggestion = computed(() => form.probationUntil !== null && form.probationUntil !== props.contract.probationUntil
  && form.probationUntil === probationSuggestion(form.employedSince))
const probationWarning = computed(() => {
  const hint = probationHint(form.employedSince, form.probationUntil, props.qualification)
  return hint ? de.contract.probationHints[hint] : null
})

const jobItems = [{ label: de.contract.none, value: null }, ...JOB_KEYS.map(key => ({ label: de.contract.jobs[key], value: key }))]
/** The table's pay groups; an old one still stored (S 10) stays in the list, marked, until another one is picked. */
const groupItems = computed(() => [
  { label: de.contract.none, value: null as StoredPayGroup | null },
  ...(isLegacyPayGroup(props.contract.payGroup) ? [{ label: payGroupLabel(props.contract.payGroup), value: props.contract.payGroup }] : []),
  ...PAY_GROUPS.map(group => ({ label: group, value: group as StoredPayGroup | null })),
])
const levelItems = [{ label: de.contract.none, value: null }, ...[1, 2, 3, 4, 5, 6].map(level => ({ label: String(level), value: level }))]

/** Choosing a job proposes its usual pay group (only while none is chosen or the old one was the proposal). */
function onJob(key: JobKey | null) {
  const previous = form.jobKey ? SUGGESTED_PAY_GROUP[form.jobKey] : null
  form.jobKey = key
  const suggested = key ? SUGGESTED_PAY_GROUP[key] : null
  if (suggested && (form.payGroup === null || form.payGroup === previous)) form.payGroup = suggested
}

/** The suggested level, by the level years (after a training in the facility or from „Stufe 1 beginnt am“, see levelYearsStart). */
const suggestedLevel = computed(() => {
  const since = levelYearsStart(form)
  return since === null ? null : levelBySeniority(since, todayIso())
})

const levelHint = computed(() => {
  if (!suggestedLevel.value) return null
  const { level, nextLevel, nextOn } = suggestedLevel.value
  return de.contract.levelHint(level, nextLevel, nextOn ? formatDate(nextOn) : null)
})

function useSuggestedLevel() {
  if (suggestedLevel.value) form.payLevel = suggestedLevel.value.level
}

/**
 * A valid training end entered or changed: ask whether the recognition year counts as level 1, then save the answer
 * too (not with „Stufe 1 beginnt am“: the recognition year then has no say). Closing the question without an answer saves
 * nothing (the form keeps what was typed).
 */
function save() {
  return guard(async () => {
    const trainingUntil = form.trainingUntil || null
    if (form.levelOneSince === null && askRecognitionYear(props.contract.trainingUntil, trainingUntil, todayIso())) {
      const answer = await ask(de.contract.recognitionQuestion, {
        confirmLabel: de.contract.recognitionYes, cancelLabel: de.contract.recognitionNo, danger: false,
      })
      if (answer === null) return false
      form.recognitionYearCounts = answer
    }
    return run(() => $fetch<unknown>(`/api/employees/${props.employeeId}/contract`, {
      method: 'PUT',
      body: {
        ...form, employedSince: form.employedSince || null, fixedTermUntil: form.fixedTermUntil || null,
        probationUntil: form.probationUntil || null, trainingUntil, recognitionYearCounts: trainingUntil !== null && form.recognitionYearCounts,
      },
    }), de.common.saved)
  })
}
</script>

<template>
  <section class="space-y-3 rounded-lg p-4" :class="RESTRICTED_TINT">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h2 class="font-semibold">{{ de.contract.title }}</h2>
      <VisibilityBadge :right="['employees.contractView', 'accidents.manage']" self />
    </div>
    <p class="text-xs text-gray-500">{{ de.contract.accidentHint }}</p>
    <p v-if="!editable" class="text-sm">{{ contractSummary(contract, todayIso()) || de.contract.empty }}</p>
    <form v-else class="grid gap-3 sm:grid-cols-4 sm:items-start" @submit.prevent="save">
      <UFormField :label="de.contract.personnelNumber">
        <UInput :model-value="form.personnelNumber ?? ''" maxlength="30" class="w-full" @update:model-value="form.personnelNumber = String($event) || null" />
      </UFormField>
      <UFormField :label="de.contract.employedSince">
        <DateTextInput :model-value="form.employedSince ?? ''" :label="de.contract.employedSince" class="w-full" @update:model-value="form.employedSince = $event || null" />
      </UFormField>
      <UFormField :label="de.contract.trainingUntil" :help="de.contract.trainingUntilHint">
        <DateTextInput :model-value="form.trainingUntil ?? ''" :label="de.contract.trainingUntil" class="w-full" @update:model-value="form.trainingUntil = $event || null" />
      </UFormField>
      <UFormField :label="de.contract.levelOneSince" :help="de.contract.levelOneSinceHint">
        <DateTextInput :model-value="form.levelOneSince ?? ''" :label="de.contract.levelOneSince" class="w-full" @update:model-value="form.levelOneSince = $event || null" />
      </UFormField>
      <div v-if="form.trainingUntil && !form.levelOneSince" class="sm:col-span-2 sm:col-start-3">
        <UCheckbox v-model="form.recognitionYearCounts" :label="de.contract.recognitionYearCounts" />
      </div>
      <UFormField :label="de.contract.job" class="sm:col-span-2 sm:col-start-1">
        <USelect :model-value="form.jobKey" :items="jobItems" class="w-full" @update:model-value="onJob($event as JobKey | null)" />
      </UFormField>
      <UFormField v-if="form.jobKey === 'other'" :label="de.contract.jobOther">
        <UInput :model-value="form.jobOther ?? ''" maxlength="100" class="w-full" @update:model-value="form.jobOther = String($event) || null" />
      </UFormField>
      <UFormField
        :label="de.contract.payGroup" class="sm:col-start-1"
        :help="isLegacyPayGroup(form.payGroup) ? de.contract.payGroupLegacyHint : undefined"
      >
        <USelect v-model="form.payGroup" :items="groupItems" class="w-full" />
      </UFormField>
      <UFormField :label="de.contract.payLevel">
        <USelect v-model="form.payLevel" :items="levelItems" class="w-full" />
      </UFormField>
      <div v-if="levelHint" class="space-y-1 text-xs text-gray-600 sm:col-span-2 sm:pt-6">
        <p>{{ levelHint }}</p>
        <p v-if="levelYearsNote(form)">{{ levelYearsNote(form) }}</p>
        <UButton size="xs" color="neutral" variant="outline" :label="de.contract.useLevel" @click="useSuggestedLevel" />
      </div>
      <UFormField :label="de.contract.probationUntil" :help="isSuggestion ? de.contract.probationSuggested : de.contract.probationUntilHint" class="sm:col-span-2 sm:col-start-1">
        <DateTextInput :model-value="form.probationUntil ?? ''" :label="de.contract.probationUntil" class="w-full sm:w-44" @update:model-value="form.probationUntil = $event || null" />
      </UFormField>
      <p v-if="probationWarning" class="rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-300 sm:col-span-2 sm:mt-6">{{ probationWarning }}</p>
      <UFormField :label="de.contract.fixedTermUntil" :help="de.contract.fixedTermUntilHint" class="sm:col-span-2 sm:col-start-1">
        <DateTextInput :model-value="form.fixedTermUntil ?? ''" :label="de.contract.fixedTermUntil" class="w-full sm:w-44" @update:model-value="form.fixedTermUntil = $event || null" />
      </UFormField>
      <MoreHint class="text-xs text-gray-500 sm:col-span-4" :text="de.contract.hint" :more="de.contract.hintMore" />
      <div class="sm:col-span-4"><UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" /></div>
    </form>
  </section>
</template>
