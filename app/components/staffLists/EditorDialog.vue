<script setup lang="ts">
import { mayViewColumn, STAFF_LIST_AUDIENCES, STAFF_LIST_SORTS, SPRINGER_GROUP, type StaffListColumnKey } from '#shared/domain/staffLists'
import { todayIso } from '#shared/domain/dates'
import type { EmployeeListItemDto, StaffListDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { splitLeavers } from '~/utils/leavers'
import {
  columnLabel, columnPicker, emptyStaffListForm, moveColumn, staffListBody, staffListFormOf, staffListFormValid, toggleColumn,
} from '~/utils/staffLists'

/**
 * „Neue Liste“, „Bearbeiten“ and „Kopieren“ of Mitarbeitende → „Listen“: the name, the columns (ticked from the
 * catalogue the viewer may see, ordered with „Nach oben“ / „Nach unten“), who is on it, „mit Ausgeschiedenen“ and the
 * sorting. A copy is saved as a new list. `saved` answers the list's id.
 */
const props = defineProps<{ list: StaffListDto | null; mode: 'new' | 'edit' | 'copy' }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [id: number] }>()
const t = de.staffLists
const toast = useToast()
const { can } = useCan()

const form = reactive(emptyStaffListForm())
const saving = ref(false)
watch(open, (isOpen) => {
  if (!isOpen) return
  Object.assign(form, props.list
    ? staffListFormOf(props.list, can, props.mode === 'copy' ? t.copyName(props.list.name) : undefined)
    : emptyStaffListForm())
}, { immediate: true })

const picker = computed(() => columnPicker(can))
const hidden = (key: StaffListColumnKey) => !mayViewColumn(key, can)
const hasHidden = computed(() => form.columns.some(hidden))
const copyDropsColumns = computed(() => props.mode === 'copy' && !!props.list?.columns.some(hidden))
const valid = computed(() => staffListFormValid(form))

const { data: staff } = useFetch<EmployeeListItemDto[]>('/api/employees', { key: 'staff-lists-employees', default: () => [] })
const people = computed(() => {
  const split = splitLeavers(staff.value ?? [], todayIso())
  return [...split.active, ...split.archived]
})
const isLeft = (person: EmployeeListItemDto) => person.leftOn !== null && person.leftOn < todayIso()
const { data: groups } = useGroups()
const groupChoices = computed(() => [
  ...(groups.value ?? []).map(group => ({ id: group.id, name: group.name })),
  { id: SPRINGER_GROUP, name: t.springer },
])
const hasGroups = computed(() => (groups.value?.length ?? 0) > 0)
const audienceItems = computed(() => STAFF_LIST_AUDIENCES
  .filter(audience => audience !== 'groups' || hasGroups.value)
  .map(audience => ({ label: t.audiences[audience], value: audience })))
const sortItems = STAFF_LIST_SORTS.map(sort => ({ label: t.sorts[sort], value: sort }))

function setColumn(key: StaffListColumnKey, on: boolean | 'indeterminate') {
  form.columns = toggleColumn(form.columns, key, on === true)
}
function setId(list: 'groupIds' | 'employeeIds', id: number, on: boolean | 'indeterminate') {
  form[list] = on === true ? [...new Set([...form[list], id])] : form[list].filter(other => other !== id)
}

async function save() {
  if (!valid.value || saving.value) return
  saving.value = true
  try {
    const body = staffListBody(form)
    let id = props.list?.id ?? 0
    if (props.mode === 'edit' && props.list) await $fetch<{ ok: true }>(`/api/staff-lists/${props.list.id}`, { method: 'PUT', body })
    else id = (await $fetch<{ id: number }>('/api/staff-lists', { method: 'POST', body })).id
    toast.add({ title: de.common.saved, color: 'success' })
    open.value = false
    emit('saved', id)
  }
  catch (failure) {
    if (errorCode(failure) !== 'facility_changed') toast.add({ title: errorMessage(failure), color: 'error' })
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="mode === 'edit' ? t.editTitle : t.newTitle" :ui="{ content: 'sm:max-w-3xl' }">
    <template #body>
      <form class="space-y-4" @submit.prevent="save">
        <UFormField :label="t.name" required>
          <UInput v-model="form.name" maxlength="100" :placeholder="t.namePlaceholder" class="w-full" required />
        </UFormField>

        <div class="grid gap-4 sm:grid-cols-2">
          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">{{ t.columns }}</legend>
            <p class="text-xs text-gray-500">{{ t.columnsHint }}</p>
            <p v-if="copyDropsColumns" class="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">{{ t.copyDroppedHint }}</p>
            <div v-for="group in picker" :key="group.category" class="space-y-1">
              <p class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ t.categories[group.category] }}</p>
              <UCheckbox
                v-for="def in group.columns" :key="def.key" :model-value="form.columns.includes(def.key)" :label="def.label"
                :description="t.columnHelp[def.key]" @update:model-value="setColumn(def.key, $event)"
              />
            </div>
          </fieldset>
          <div class="space-y-2">
            <p class="text-sm font-medium">{{ t.order }}</p>
            <p v-if="!form.columns.length" class="text-sm text-gray-500">{{ t.noColumns }}</p>
            <ol v-else class="space-y-1">
              <li v-for="(key, index) in form.columns" :key="key" class="flex items-center gap-1 rounded-md bg-gray-50 px-2 py-1 text-sm">
                <span class="w-5 text-right text-gray-500">{{ index + 1 }}.</span>
                <span class="flex-1">
                  {{ columnLabel(key) }}
                  <UBadge v-if="hidden(key)" color="neutral" variant="subtle" size="sm" :label="t.hiddenColumn" />
                </span>
                <UButton
                  size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-up" :aria-label="t.up" :title="t.up"
                  :disabled="index === 0" @click="form.columns = moveColumn(form.columns, index, -1)"
                />
                <UButton
                  size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-down" :aria-label="t.down" :title="t.down"
                  :disabled="index === form.columns.length - 1" @click="form.columns = moveColumn(form.columns, index, 1)"
                />
                <UButton
                  size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="t.remove" :title="t.remove"
                  @click="form.columns = toggleColumn(form.columns, key, false)"
                />
              </li>
            </ol>
            <p v-if="hasHidden" class="text-xs text-gray-500">{{ t.hiddenKeptHint }}</p>
          </div>
        </div>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">{{ t.who }}</legend>
          <URadioGroup v-model="form.audience" :items="audienceItems" orientation="horizontal" />
          <div v-if="form.audience === 'groups'" class="flex flex-wrap gap-x-4 gap-y-1">
            <UCheckbox
              v-for="group in groupChoices" :key="group.id" :model-value="form.groupIds.includes(group.id)" :label="group.name"
              @update:model-value="setId('groupIds', group.id, $event)"
            />
          </div>
          <div v-if="form.audience === 'persons'" class="grid max-h-56 gap-1 overflow-y-auto rounded-md p-2 ring-1 ring-gray-200 sm:grid-cols-2">
            <UCheckbox
              v-for="person in people" :key="person.id" :model-value="form.employeeIds.includes(person.id)"
              :label="isLeft(person) ? `${person.name} (${t.leftMark})` : person.name"
              @update:model-value="setId('employeeIds', person.id, $event)"
            />
          </div>
          <UCheckbox v-model="form.withLeft" :label="t.withLeft" :description="t.withLeftHint" />
        </fieldset>

        <UFormField :label="t.sort" :help="form.sort === 'firstColumn' ? t.sortHint : undefined">
          <URadioGroup v-model="form.sort" :items="sortItems" orientation="horizontal" />
        </UFormField>

        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" icon="i-lucide-save" :label="de.common.save" :loading="saving" :disabled="!valid" />
        </div>
      </form>
    </template>
  </UModal>
</template>
