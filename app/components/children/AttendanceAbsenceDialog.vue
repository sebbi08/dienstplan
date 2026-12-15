<script setup lang="ts">
import { absenceRangeProblem, followAbsenceEnd, latestAbsenceEnd, MAX_ABSENCE_DAYS } from '#shared/domain/childAttendance'
import { isValidIsoDate } from '#shared/domain/dates'
import type { IsoDate } from '#shared/domain/types'
import type { AbsenceKind, AttendanceAbsenceInput, AttendanceChildDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { ABSENCE_KINDS } from '~/utils/attendance'
import { formatDate } from '~/utils/format'

/**
 * "Abwesend" (spec §3.5): sick / vacation / excused „Von“ … „Bis einschließlich“ – by default the day open in the list;
 * „Von“ not before it, also ahead (e.g. a planned vacation entered today), „Bis“ not before „Von“ (it follows „Von“
 * while it was the same day), at most MAX_ABSENCE_DAYS days. The same at the tablet and in the office. The server only
 * fills care days without a stay and says how many it changed. An absence of the open day can be removed.
 * With `ifsg`, „krank“ offers to enter a notifiable disease (§ 34 IfSG) instead (`ifsg` event; that dialog books the day).
 */
const props = defineProps<{ child: AttendanceChildDto; date: IsoDate; reload: () => Promise<unknown>; ifsg?: boolean }>()
const emit = defineEmits<{ ifsg: [] }>()
const open = defineModel<boolean>('open', { default: false })
/** The list opens the other dialog first (it still knows the child), then this one closes. */
function toIfsg() {
  emit('ifsg')
  open.value = false
}
const { busy, run } = useBusyAction(() => props.reload())
const toast = useToast()
const s = de.attendance

const form = reactive<{ kind: AbsenceKind | null; from: IsoDate; until: IsoDate }>({ kind: null, from: props.date, until: props.date })
/** The last valid „Von“: the field is empty while its text is retyped, so the watcher's previous value would be ''. */
let lastFrom: IsoDate = props.date
watch(open, (value) => {
  if (!value) return
  Object.assign(form, { kind: props.child.absence, from: props.date, until: props.date })
  lastFrom = props.date
}, { immediate: true })
// „Bis“ follows „Von“ while it was the same day (one day by default), and never stays before it (followAbsenceEnd).
watch(() => form.from, (next) => {
  if (!isValidIsoDate(next)) return
  form.until = followAbsenceEnd(form.until, next, lastFrom)
  lastFrom = next
})

/** The server takes up to MAX_ABSENCE_DAYS days at once. */
const latest = computed(() => (isValidIsoDate(form.from) ? latestAbsenceEnd(form.from) : undefined))
const problem = computed(() => absenceRangeProblem(form.from, form.until, props.date))
const problemText = computed(() => {
  switch (problem.value) {
    case 'from_before_open_day': return s.absent.fromBeforeOpenDay(formatDate(props.date))
    case 'to_before_from': return s.absent.toBeforeFrom
    case 'too_long': return s.absent.tooLong(MAX_ABSENCE_DAYS)
    default: return ''
  }
})
const valid = computed(() => form.kind !== null && problem.value === null)

async function send(kind: AbsenceKind | null, from: IsoDate, to: IsoDate) {
  let changed = 0
  const body: AttendanceAbsenceInput = { childId: props.child.childId, from, to, kind }
  const ok = await run(async () => {
    changed = (await $fetch<{ changed: number }>('/api/attendance/absence', { method: 'PUT', body })).changed
  })
  if (!ok) return
  if (kind === null) toast.add({ title: de.common.saved, color: 'success' })
  else if (changed > 0) toast.add({ title: s.absent.saved(changed), color: 'success' })
  else toast.add({ title: s.absent.nothing, color: 'warning' })
  open.value = false
}

function save() {
  if (valid.value) send(form.kind, form.from, form.until)
}
</script>

<template>
  <UModal v-model:open="open" :title="s.absent.title(child.name)">
    <template #body>
      <form class="space-y-4" @submit.prevent="save">
        <fieldset>
          <legend class="mb-1 text-sm font-medium">{{ s.absent.kind }}</legend>
          <div class="grid grid-cols-3 gap-2" role="radiogroup">
            <UButton
              v-for="kind in ABSENCE_KINDS" :key="kind" type="button" size="xl" block role="radio" :aria-checked="form.kind === kind"
              :variant="form.kind === kind ? 'solid' : 'outline'" :color="form.kind === kind ? 'primary' : 'neutral'"
              :label="s.absence[kind]" @click="form.kind = kind"
            />
          </div>
        </fieldset>
        <div v-if="ifsg && form.kind === 'sick'" class="space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-900 ring-1 ring-red-200">
          <p>{{ de.ifsg.case.fromAbsence }}</p>
          <UButton type="button" size="lg" color="error" variant="outline" icon="i-lucide-shield-alert" :label="de.ifsg.action" @click="toIfsg" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <UFormField :label="s.absent.from">
            <DateTextInput v-model="form.from" :label="s.absent.from" size="xl" :min="date" required />
          </UFormField>
          <UFormField :label="s.absent.until">
            <DateTextInput v-model="form.until" :label="s.absent.until" size="xl" :min="isValidIsoDate(form.from) ? form.from : date" :max="latest" required />
          </UFormField>
        </div>
        <p class="text-sm text-gray-600">{{ s.absent.hint }}</p>
        <p v-if="problemText" class="text-sm text-red-700" role="alert">{{ problemText }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton type="submit" size="xl" :label="de.common.save" :loading="busy" :disabled="busy || !valid" />
          <UButton type="button" size="xl" color="neutral" variant="ghost" :label="de.common.cancel" :disabled="busy" @click="open = false" />
          <UButton
            v-if="child.absence" type="button" size="xl" color="error" variant="outline" class="ml-auto" icon="i-lucide-x"
            :label="s.absent.remove" :disabled="busy" @click="send(null, date, date)"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
