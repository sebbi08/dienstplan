<script setup lang="ts">
import { CARE_FEE_MONTH_MODES, euroInput, formatEuro, parseEuro, type CareFeeMonthMode } from '#shared/domain/careFees'
import { isValidIsoDate } from '#shared/domain/dates'
import { formatTime, parseTime } from '#shared/domain/time'
import type { CareFeeSettingsDto, CareFeeVersionDto, CareTypeDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * „Betreuungsformen und Kosten“ in a facility's card (Einstellungen → Einrichtung → Einrichtungen): the facility's
 * Betreuungsformen (name, booked time window, care days per week – the child's weekly hours for the Personalschlüssel =
 * window × days), the rule for the month of entry and exit and, per Betreuungsform, its prices from a day on
 * (Elternbeitrag and Verpflegung per month, meals included or not). The Betreuungskosten-Bescheinigung of a child is
 * computed from them. Shown to whoever edits it: the Träger in every card, the Leitung in her own facility's card; the
 * routes name the facility (/api/facilities/[id]/care-…) and check the same.
 */
const props = defineProps<{ facilityId: number }>()
const base = `/api/facilities/${props.facilityId}`
const feesKey = `facility-care-fees-${props.facilityId}`
const t = de.careFees.settings
const toast = useToast()
const confirm = useConfirm()
// The prices load while the Betreuungsformen do (awaited below).
const feesFetch = useFetch<CareFeeSettingsDto>(`${base}/care-fees`, { key: feesKey })

// ---- Betreuungsformen ----

interface TypeForm { id: number | null; name: string; start: string; end: string; daysPerWeek: number }
const {
  forms: typeForms, newForm: newType, busy: typesBusy, save: saveType, remove: removeType, isDirty: typeDirty,
} = await useTypeList<CareTypeDto, TypeForm>({
  url: `${base}/care-types`,
  key: `facility-care-types-${props.facilityId}`,
  // The child pages pick from the active facility's list; the prices below list every type: keep them in step.
  refreshKeys: ['care-types', feesKey],
  empty: () => ({ id: null, name: '', start: '', end: '', daysPerWeek: 5 }),
  toForm: type => ({
    id: type.id, name: type.name, start: formatTime(type.start), end: formatTime(type.end), daysPerWeek: type.daysPerWeek,
  }),
  toBody: (form) => {
    const start = parseTime(form.start)
    const end = parseTime(form.end)
    if (start === null || end === null) {
      toast.add({ title: de.settings.invalidTime, color: 'error' })
      return null
    }
    const daysPerWeek = Number(form.daysPerWeek)
    if (!Number.isInteger(daysPerWeek) || daysPerWeek < 1 || daysPerWeek > 7) {
      toast.add({ title: de.errors.care_type_invalid_days, color: 'error' })
      return null
    }
    return { name: form.name, start, end, daysPerWeek }
  },
})

// ---- Prices and the month rule ----

const { data, refresh } = feesFetch
await feesFetch
const { busy, run } = useBusyAction(refresh)

interface Row { validFrom: string; parent: string; meal: string; included: boolean }
const rowOf = (version: CareFeeVersionDto): Row => ({
  validFrom: version.validFrom, parent: euroInput(version.parentFeeCents), meal: euroInput(version.mealFeeCents), included: version.mealsIncluded,
})
const emptyRow = (): Row => ({ validFrom: '', parent: '', meal: '0,00', included: true })

const sameRow = (a: Row, b: Row) => a.validFrom === b.validFrom && parseEuro(a.parent) === parseEuro(b.parent)
  && parseEuro(a.meal) === parseEuro(b.meal) && a.included === b.included

/**
 * The rows of the stored prices (by id) and one new row per care type, rebuilt after every reload – except a row with
 * unsaved changes (saving another row reloads the list and must not throw them away).
 */
const rows = reactive(new Map<number, Row>())
const newRows = reactive(new Map<number, Row>())
let shown = new Map<number, CareFeeVersionDto>()
watch(data, (value) => {
  const versions = new Map((value?.careTypes ?? []).flatMap(type => type.versions.map(version => [version.id, version] as const)))
  for (const id of [...rows.keys()]) if (!versions.has(id)) rows.delete(id)
  for (const [id, version] of versions) {
    const row = rows.get(id)
    const before = shown.get(id)
    const edited = !!row && !!before && !sameRow(row, rowOf(before))
    if (!edited) rows.set(id, rowOf(version))
  }
  shown = versions
  for (const type of value?.careTypes ?? []) if (!newRows.has(type.id)) newRows.set(type.id, emptyRow())
}, { immediate: true })
const isDirty = (version: CareFeeVersionDto) => {
  const row = rows.get(version.id)
  return !!row && !sameRow(row, rowOf(version))
}
const newDirty = (careTypeId: number) => {
  const row = newRows.get(careTypeId)
  return !!row && (row.validFrom !== '' || row.parent !== '')
}
useDirty(() => (data.value?.careTypes ?? []).some(type => type.versions.some(isDirty) || newDirty(type.id)))

/** The request body of a row, or null (with a message) when a date or an amount is not readable. */
function bodyOf(row: Row) {
  const parentFeeCents = parseEuro(row.parent)
  const mealFeeCents = row.meal.trim() === '' ? 0 : parseEuro(row.meal)
  if (!isValidIsoDate(row.validFrom)) {
    toast.add({ title: t.invalidDate, color: 'error' })
    return null
  }
  if (parentFeeCents === null || mealFeeCents === null) {
    toast.add({ title: t.invalidAmount, color: 'error' })
    return null
  }
  return { validFrom: row.validFrom, parentFeeCents, mealFeeCents, mealsIncluded: row.included }
}

async function saveVersion(version: CareFeeVersionDto) {
  const body = bodyOf(rows.get(version.id)!)
  if (body) await run(() => $fetch(`${base}/care-fees/${version.id}`, { method: 'PUT', body }), de.common.saved)
}
async function addVersion(careTypeId: number) {
  const body = bodyOf(newRows.get(careTypeId)!)
  if (body && await run(() => $fetch(`${base}/care-fees`, { method: 'POST', body: { ...body, careTypeId } }), de.common.saved)) {
    newRows.set(careTypeId, emptyRow())
  }
}
async function removeVersion(version: CareFeeVersionDto) {
  if (await confirm(t.confirmDelete)) await run(() => $fetch(`${base}/care-fees/${version.id}`, { method: 'DELETE' }), de.common.deleted)
}

const monthMode = ref<CareFeeMonthMode>('full')
watch(data, (value) => { if (value) monthMode.value = value.monthMode }, { immediate: true })
const modeItems = CARE_FEE_MONTH_MODES.map(mode => ({ value: mode, label: t.modes[mode], description: t.modeHints[mode] }))
async function setMode(mode: CareFeeMonthMode) {
  if (mode === data.value?.monthMode) return
  const saved = await run(() => $fetch(`${base}/care-fees/month-mode`, { method: 'PUT', body: { monthMode: mode } }), de.common.saved)
  // Refused: the choice shows the stored rule again.
  if (!saved && data.value) monthMode.value = data.value.monthMode
}

const cell = 'px-1 py-1 align-middle'
const textInput = 'w-full rounded border border-gray-300 px-1 py-0.5'
const amountInput = 'w-24 rounded border border-gray-300 px-1 py-0.5 text-right'
</script>

<template>
  <div :id="`facility-${facilityId}-care`" class="scroll-mt-20 space-y-4">
    <div class="space-y-1">
      <h4 class="text-sm font-semibold text-gray-700">{{ de.facilityCare.title }}</h4>
      <p class="text-xs text-gray-500">{{ de.facilityCare.hint }}</p>
    </div>

    <div class="space-y-2">
      <h5 class="text-sm font-medium">{{ de.facilityCare.careTypes }}</h5>
      <p class="text-xs text-gray-500">{{ de.facilityCare.careTypesHint }} {{ de.facilityCare.daysPerWeekHint }}</p>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="text-left text-xs text-gray-500">
            <tr>
              <th :class="cell">{{ de.settings.label }}</th><th :class="cell">{{ de.settings.start }}</th><th :class="cell">{{ de.settings.end }}</th>
              <th :class="cell">{{ de.facilityCare.daysPerWeek }}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="form in [...typeForms, newType]" :key="form.id ?? 'new'" class="border-t border-gray-100">
              <td :class="cell"><input v-model="form.name" maxlength="80" :class="textInput" :aria-label="de.settings.label"></td>
              <td :class="cell"><TimeInput v-model="form.start" class="w-20" :aria-label="de.settings.start" @keydown.enter="saveType(form)" /></td>
              <td :class="cell"><TimeInput v-model="form.end" class="w-20" :aria-label="de.settings.end" @keydown.enter="saveType(form)" /></td>
              <td :class="cell">
                <input
                  v-model.number="form.daysPerWeek" type="number" min="1" max="7" step="1" class="w-14 rounded border border-gray-300 px-1 py-0.5"
                  :aria-label="de.facilityCare.daysPerWeek" @keydown.enter="saveType(form)"
                >
              </td>
              <td :class="cell" class="whitespace-nowrap text-right">
                <UButton v-if="!form.id" size="xs" :label="de.common.add" :disabled="typesBusy || !typeDirty(form)" @click="saveType(form)" />
                <UButton v-else-if="typeDirty(form)" size="xs" :label="de.common.save" :disabled="typesBusy" @click="saveType(form)" />
                <UButton
                  v-if="form.id" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete"
                  :disabled="typesBusy" @click="removeType(form)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="space-y-3">
      <h5 class="text-sm font-medium">{{ t.title }}</h5>
      <MoreHint class="text-xs text-gray-500" :text="t.hint" :more="t.hintMore" />

      <UFormField :label="t.monthMode">
        <URadioGroup v-model="monthMode" :items="modeItems" :disabled="busy" @update:model-value="setMode($event as CareFeeMonthMode)" />
      </UFormField>
      <p class="text-xs text-gray-500">{{ t.moveHint }}</p>

      <p v-if="!data?.careTypes.length" class="text-sm text-gray-600">{{ t.noCareTypes }}</p>
      <div v-for="type in data?.careTypes ?? []" :key="type.id" class="space-y-1">
        <h6 class="text-sm font-medium">{{ type.name }}</h6>
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="text-left text-xs text-gray-500">
              <tr>
                <th :class="cell">{{ t.validFrom }}</th><th :class="cell">{{ t.parentFee }}</th><th :class="cell">{{ t.mealFee }}</th>
                <th :class="cell">{{ t.mealsIncluded }}</th><th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="version in type.versions" :key="version.id" class="border-t border-gray-100">
                <template v-if="rows.get(version.id)">
                  <td :class="cell"><DateTextInput v-model="rows.get(version.id)!.validFrom" class="w-36" :aria-label="`${t.validFrom} (${formatDate(version.validFrom)})`" /></td>
                  <td :class="cell"><input v-model="rows.get(version.id)!.parent" inputmode="decimal" :class="amountInput" :aria-label="t.parentFee" @keydown.enter="saveVersion(version)"> €</td>
                  <td :class="cell"><input v-model="rows.get(version.id)!.meal" inputmode="decimal" :class="amountInput" :aria-label="t.mealFee" @keydown.enter="saveVersion(version)"> €</td>
                  <td :class="cell"><UCheckbox v-model="rows.get(version.id)!.included" :label="rows.get(version.id)!.included ? t.included : t.extra" /></td>
                  <td :class="cell" class="whitespace-nowrap text-right">
                    <UButton v-if="isDirty(version)" size="xs" :label="de.common.save" :disabled="busy" @click="saveVersion(version)" />
                    <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" :disabled="busy" @click="removeVersion(version)" />
                  </td>
                </template>
              </tr>
              <tr v-if="newRows.get(type.id)" class="border-t border-gray-100">
                <td :class="cell"><DateTextInput v-model="newRows.get(type.id)!.validFrom" class="w-36" :aria-label="t.validFrom" /></td>
                <td :class="cell"><input v-model="newRows.get(type.id)!.parent" inputmode="decimal" :class="amountInput" :aria-label="t.parentFee" placeholder="0,00" @keydown.enter="addVersion(type.id)"> €</td>
                <td :class="cell"><input v-model="newRows.get(type.id)!.meal" inputmode="decimal" :class="amountInput" :aria-label="t.mealFee" @keydown.enter="addVersion(type.id)"> €</td>
                <td :class="cell"><UCheckbox v-model="newRows.get(type.id)!.included" :label="newRows.get(type.id)!.included ? t.included : t.extra" /></td>
                <td :class="cell" class="text-right">
                  <UButton size="xs" :label="t.addPrice" :disabled="busy || !newDirty(type.id)" @click="addVersion(type.id)" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!type.versions.length" class="text-xs text-gray-500">{{ t.noPrices }}</p>
        <p v-else class="text-xs text-gray-500">
          {{ formatDate(type.versions.at(-1)!.validFrom) }}: {{ formatEuro(type.versions.at(-1)!.parentFeeCents) }}
          <template v-if="type.versions.at(-1)!.mealFeeCents"> · {{ t.mealFee }} {{ formatEuro(type.versions.at(-1)!.mealFeeCents) }} ({{ type.versions.at(-1)!.mealsIncluded ? t.included : t.extra }})</template>
        </p>
      </div>
    </div>
  </div>
</template>
