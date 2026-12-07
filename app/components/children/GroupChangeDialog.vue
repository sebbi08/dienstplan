<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { KEEP_SECTIONS } from '#shared/types/api'
import type { ChildRecordDto, DocumentTypeDto, GroupChangeInput, KeepSection } from '#shared/types/api'
import { de } from '~/locales/de'
import { allEntryKeys, documentGroups } from '~/utils/childMoves'
import { documentsBoxKept, documentsChoice, isWholeSection, keptDocumentKeys } from '~/utils/groupChangeDocuments'

/**
 * Plans a group change of a child (new group, day, and per section whether it is kept) or, with `child.pendingGroupChange`
 * set, changes that planned one. Stays open when saving fails; closes once the record is reloaded. The documents are
 * chosen per document type (as in „In andere Einrichtung verschieben“): the unticked ones are to be submitted again;
 * a child without documents has the one box „Dokumente“ (the whole section: every required type).
 */
/** `reload` re-reads the record; the busy flag stays on until it is done. */
const props = defineProps<{ child: ChildRecordDto; groups: { id: number; name: string; forSchoolChildren: boolean }[]; reload: () => Promise<unknown> }>()
const open = defineModel<boolean>('open', { default: false })
const { busy, run } = useBusyAction(() => props.reload())
const showCapacityWarnings = useCapacityWarnings()

const allKept = (): Record<KeepSection, boolean> => Object.fromEntries(KEEP_SECTIONS.map(section => [section, true])) as Record<KeepSection, boolean>
const form = reactive({ groupId: 0, date: todayIso(), keep: allKept(), newContract: false })
const pending = computed(() => props.child.pendingGroupChange)

// The child's documents by document type; `keptDocuments` holds the ticked ones („document:12“), i.e. those taken over.
const docGroups = computed(() => documentGroups(props.child.documents.map(document => ({
  id: document.id, title: document.title, typeName: document.typeName, date: document.documentDate, otherType: false, confidential: document.confidential,
}))))
const allDocumentKeys = computed(() => allEntryKeys(docGroups.value))
const keptDocuments = ref(new Set<string>())
/** A planned change from before the choice per document (whole section) stays one until the documents are changed. */
const documentsTouched = ref(false)
const keptModel = computed({
  get: () => keptDocuments.value,
  set: (value: Set<string>) => {
    keptDocuments.value = value
    documentsTouched.value = true
  },
})

// The documents of a required type: what a whole-section change asks for, shown unticked when it is edited.
const { data: typeList } = useFetch<DocumentTypeDto[]>('/api/document-types', { key: 'document-types', default: () => [] })
const requiredDocumentKeys = computed(() => {
  const required = new Set((typeList.value ?? []).filter(type => type.required).map(type => type.id))
  return new Set(props.child.documents.filter(document => required.has(document.typeId)).map(document => `document:${document.id}`))
})
/** An old change for the whole section, not touched yet: the dialog says what it asks for. */
const wholeSection = computed(() => isWholeSection(pending.value) && !documentsTouched.value)

// Every time the dialog opens it starts from the planned change (edit) or from scratch (new).
watch(open, (value) => {
  if (!value) return
  const change = pending.value
  Object.assign(form, change
    ? { groupId: change.groupId, date: change.date, keep: { ...change.keep, documents: documentsBoxKept(change) }, newContract: change.newContract }
    : { groupId: 0, date: todayIso(), keep: allKept(), newContract: false })
  keptDocuments.value = new Set(keptDocumentKeys(change, allDocumentKeys.value, requiredDocumentKeys.value))
  documentsTouched.value = false
})
// The document types may arrive after opening: an untouched whole-section change follows them.
watch(requiredDocumentKeys, (keys) => {
  if (open.value && wholeSection.value) keptDocuments.value = new Set(keptDocumentKeys(pending.value, allDocumentKeys.value, keys))
})
const documentsPart = () => (docGroups.value.length
  ? documentsChoice(allDocumentKeys.value, keptDocuments.value, pending.value, documentsTouched.value)
  : { documents: form.keep.documents })

// The new group must differ from the current one (the server answers `same_group` otherwise); the target of the planned
// change stays selectable so that the pre-filled value has an item.
const groupItems = computed(() => props.groups
  .filter(group => group.id !== props.child.master.groupId || group.id === pending.value?.groupId)
  .map(group => ({ label: group.name, value: group.id })))
// A change into a group for school children starts a further care contract; the server refuses it without the confirmation.
const forSchoolChildren = computed(() => props.groups.find(group => group.id === form.groupId)?.forSchoolChildren === true)
const valid = computed(() => form.groupId > 0 && form.date !== '' && (!forSchoolChildren.value || form.newContract))

async function save() {
  if (!valid.value) return
  const { documents, ...documentList } = documentsPart()
  const body: GroupChangeInput = {
    groupId: form.groupId, date: form.date, keep: { ...form.keep, documents }, ...documentList, newContract: forSchoolChildren.value && form.newContract,
  }
  const change = pending.value
  const request = change
    ? () => $fetch<unknown>(`/api/child-group-changes/${change.id}`, { method: 'PUT', body }).then(showCapacityWarnings)
    : () => $fetch<unknown>(`/api/children/${props.child.id}/group-change`, { method: 'POST', body }).then(showCapacityWarnings)
  if (await run(request, de.common.saved)) open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :title="pending ? de.groupChange.editTitle : de.groupChange.plan">
    <template #body>
      <form class="space-y-4" @submit.prevent="save">
        <div class="grid gap-3 sm:grid-cols-2">
          <UFormField :label="de.groupChange.group" required>
            <USelect v-model="form.groupId" :items="groupItems" :placeholder="de.groupChange.choose" class="w-full" />
          </UFormField>
          <UFormField :label="de.groupChange.date" required><DateTextInput :label="de.groupChange.date" v-model="form.date" class="w-full" required /></UFormField>
        </div>
        <UCheckbox v-if="forSchoolChildren" v-model="form.newContract" :label="de.schoolChildren.newContract" />
        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">{{ de.groupChange.keepTitle }}</legend>
          <p class="text-xs text-gray-500">{{ de.groupChange.keepHint }}</p>
          <div class="grid gap-2 sm:grid-cols-2">
            <template v-for="section in KEEP_SECTIONS" :key="section">
              <UCheckbox v-if="section !== 'documents' || !docGroups.length" v-model="form.keep[section]" :label="de.groupChange.sections[section]" />
            </template>
          </div>
        </fieldset>
        <fieldset v-if="docGroups.length" class="space-y-1">
          <legend class="text-sm font-medium">{{ de.groupChange.sections.documents }}</legend>
          <p class="text-xs text-gray-500">{{ de.groupChange.documentsHint }}</p>
          <p v-if="wholeSection" class="rounded bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200" role="note">{{ de.groupChange.wholeSectionHint }}</p>
          <div class="flex flex-wrap gap-2 pt-1">
            <UButton type="button" size="xs" color="neutral" variant="outline" :label="de.childMove.all" @click="keptModel = new Set(allDocumentKeys)" />
            <UButton type="button" size="xs" color="neutral" variant="outline" :label="de.childMove.noneTicked" @click="keptModel = new Set()" />
          </div>
          <ChildrenCategoryPicker v-model:selected="keptModel" :groups="docGroups" />
        </fieldset>
        <div class="flex gap-2">
          <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !valid" />
          <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" :disabled="busy" @click="open = false" />
        </div>
      </form>
    </template>
  </UModal>
</template>
