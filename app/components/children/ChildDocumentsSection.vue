<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { ChildDocumentDto, ChildRecordDto, DocumentTypeDto, PrintTemplateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { MAX_DOCUMENT_BYTES, documentFileUrl, formatSize } from '~/utils/children'
import { pickedFile, uploadSizeError } from '~/utils/uploads'
import { formatDate, formatDateTime } from '~/utils/format'
import { resubmitNames } from '~/utils/groupChangeDocuments'
import type { FillTarget } from '~/utils/pdfFill'

/** Documents of a child: upload (PDF, JPG, PNG), open, download, change and delete. Confidential ones are locked for some viewers. */
/** `reload` re-reads the record; the busy flag stays on until it is done, so the next action works on fresh data. */
const props = defineProps<{ child: ChildRecordDto; reload: () => Promise<unknown> }>()
const { busy, run } = useBusyAction(() => props.reload())
const confirm = useConfirm()
const toast = useToast()

const { data: typeList } = useFetch<DocumentTypeDto[]>('/api/document-types', { key: 'document-types', default: () => [] })
const types = computed(() => typeList.value ?? [])
const typeItems = computed(() => types.value.map(type => ({ label: type.name, value: type.id })))

// The documents a group change did not take over: named in the banner and marked „neu einzureichen“ in the list.
const resubmit = computed(() => new Set(props.child.resubmitDocumentIds))
const resubmitDetail = computed(() => {
  const names = props.child.documents.filter(document => resubmit.value.has(document.id)).map(document => document.title || document.typeName)
  // A locked confidential document shows its type only: „Ärztliches Attest (2)“ instead of the name twice.
  return names.length ? de.groupChange.resubmitList(resubmitNames(names)) : undefined
})

// At the tablet documents open in the app (no download, no link to the file) and photos can be taken with the camera.
const { onTablet } = useChildRights()
const viewing = ref<{ id: number; title: string; mimeType: string } | null>(null)
function view(document: ChildDocumentDto) {
  viewing.value = { id: document.id, title: document.title || document.typeName, mimeType: document.mimeType }
}

// Filling PDFs: „Aus Vorlage ausfüllen“ (the facility's templates the viewer sees) into a new document, „Bearbeiten“ of a
// PDF document (fields, text, tick, cross, signature; replaces its file). Same rights as uploading and changing.
const { can } = useCan()
const mayFill = computed(() => props.child.canEdit && (onTablet.value || can('printTemplates.view')))
const { data: templateList } = useFetch<PrintTemplateDto[]>('/api/print-templates', {
  key: 'fill-templates', server: false, lazy: true, default: () => [], immediate: mayFill.value,
})
const fillTemplates = computed(() => (mayFill.value ? templateList.value ?? [] : []))
const fillTarget = computed<FillTarget>(() => ({ kind: 'child', id: props.child.id, name: `${props.child.master.firstName} ${props.child.master.lastName}` }))
const fromTemplateOpen = ref(false)
const refilling = ref<ChildDocumentDto | null>(null)
const refillOpen = ref(false)
function refill(document: ChildDocumentDto) {
  refilling.value = document
  refillOpen.value = true
}
function onRefillOpen(value: boolean) {
  if (!value) refilling.value = null
}
// The saved copy shows in the list once the record is read again.
const afterFill = () => props.reload()

const open = ref(false)
/** null = a new upload, otherwise the document being changed. */
const editingId = ref<number | null>(null)
const file = shallowRef<File | null>(null)
const fromCamera = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const cameraInput = ref<HTMLInputElement | null>(null)
const form = reactive({ typeId: 0, title: '', documentDate: todayIso(), confidential: false })

function openNew() {
  editingId.value = null
  file.value = null
  fromCamera.value = false
  const first = types.value[0]
  Object.assign(form, { typeId: first?.id ?? 0, title: '', documentDate: todayIso(), confidential: first?.confidentialDefault ?? false })
  open.value = true
}
function openEdit(document: ChildDocumentDto) {
  editingId.value = document.id
  Object.assign(form, { typeId: document.typeId, title: document.title, documentDate: document.documentDate, confidential: document.confidential })
  open.value = true
}

/** A new document starts out with the confidentiality of its type; changing an existing one keeps the choice. */
function onType(typeId: number) {
  form.typeId = typeId
  if (editingId.value === null) form.confidential = types.value.find(type => type.id === typeId)?.confidentialDefault ?? false
}

/** The chosen file and the photo feed the same upload; the other input is emptied so only one of them counts. */
function onFile(event: Event, camera = false) {
  file.value = pickedFile(event, toast)
  fromCamera.value = camera && file.value !== null
  const other = camera ? fileInput.value : cameraInput.value
  if (other && file.value) other.value = ''
}

async function save() {
  if (editingId.value === null) {
    const chosen = file.value
    if (!chosen) return void toast.add({ title: de.errors.file_required, color: 'error' })
    // Fail early instead of after a long upload; the server checks the size and the real file type again.
    if (chosen.size > MAX_DOCUMENT_BYTES) return void toast.add({ title: uploadSizeError(chosen.size)!, color: 'error' })
    const body = new FormData()
    body.append('file', chosen)
    body.append('typeId', String(form.typeId))
    body.append('title', form.title)
    body.append('documentDate', form.documentDate)
    body.append('confidential', String(form.confidential))
    if (await run(() => $fetch<unknown>(`/api/children/${props.child.id}/documents`, { method: 'POST', body }), de.common.saved)) open.value = false
    return
  }
  const id = editingId.value
  if (await run(() => $fetch<unknown>(`/api/child-documents/${id}`, { method: 'PUT', body: { ...form } }), de.common.saved)) open.value = false
}

async function remove(document: ChildDocumentDto) {
  if (await confirm(de.childDocuments.confirmDelete)) run(() => $fetch<unknown>(`/api/child-documents/${document.id}`, { method: 'DELETE' }), de.common.deleted)
}

const link = 'text-sky-700 hover:underline'
const iconLink = 'inline-flex size-7 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100'
</script>

<template>
  <ChildrenChildSection :title="de.children.sections.documents" :can-edit="false">
    <template v-if="child.canEdit" #actions>
      <UButton
        v-if="fillTemplates.length" size="xs" color="neutral" variant="outline" icon="i-lucide-pencil-line"
        :label="de.pdfFill.fromTemplate" @click="fromTemplateOpen = true"
      />
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-upload" :label="de.childDocuments.upload" @click="openNew" />
    </template>

    <template #banner>
      <ChildrenReviewBanner :child="child" section="documents" :reload="reload" named :detail="resubmitDetail" />
      <ChildrenReviewBanner :child="child" section="contract" :reload="reload" named />
    </template>

    <p v-if="!child.documents.length" class="text-sm text-gray-500">{{ de.childDocuments.none }}</p>
    <ul v-else class="divide-y divide-gray-100">
      <li v-for="document in child.documents" :key="document.id" class="flex flex-wrap items-start gap-3 py-3 text-sm">
        <UIcon v-if="document.canOpen" name="i-lucide-file-text" class="mt-0.5 size-5 shrink-0 text-gray-500" aria-hidden="true" />
        <UIcon v-else name="i-lucide-lock" class="mt-0.5 size-5 shrink-0 text-gray-500" role="img" :aria-label="de.childDocuments.lockedHint" :title="de.childDocuments.lockedHint" />
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button v-if="document.canOpen && onTablet" type="button" :class="[link, 'text-left font-medium']" @click="view(document)">{{ document.title || document.typeName }}</button>
            <a v-else-if="document.canOpen" :href="documentFileUrl(document.id)" target="_blank" rel="noopener" :class="[link, 'font-medium']">{{ document.title || document.typeName }}</a>
            <span v-else class="font-medium text-gray-700">{{ document.title || document.typeName }}</span>
            <span class="rounded bg-gray-100 px-1.5 py-0.5 text-xs">{{ document.typeName }}</span>
            <span v-if="document.confidential" class="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">{{ de.childDocuments.confidential }}</span>
            <span v-if="resubmit.has(document.id)" class="rounded bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-700">{{ de.groupChange.resubmit }}</span>
          </div>
          <p class="text-gray-600">{{ formatDate(document.documentDate) }} · {{ formatSize(document.size) }}</p>
          <p class="text-xs text-gray-500">{{ de.childDocuments.uploadedBy(document.uploadedBy ?? de.childDocuments.unknownUploader, formatDateTime(document.uploadedAt)) }}</p>
        </div>
        <div class="flex items-center">
          <template v-if="document.canOpen && !onTablet">
            <a :href="documentFileUrl(document.id)" target="_blank" rel="noopener" :class="iconLink" :aria-label="de.childDocuments.open" :title="de.childDocuments.open"><UIcon name="i-lucide-external-link" class="size-4" /></a>
            <a :href="documentFileUrl(document.id, true)" :class="iconLink" :aria-label="de.childDocuments.download" :title="de.childDocuments.download"><UIcon name="i-lucide-download" class="size-4" /></a>
          </template>
          <template v-if="child.canEdit && document.canOpen">
            <UButton
              v-if="document.mimeType === 'application/pdf'" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil-line"
              :label="de.pdfFill.edit" :aria-label="de.pdfFill.editLabel(document.title || document.typeName)" :disabled="busy" @click="refill(document)"
            />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="de.common.edit" :disabled="busy" @click="openEdit(document)" />
            <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" :disabled="busy" @click="remove(document)" />
          </template>
        </div>
      </li>
    </ul>

    <PdfFillStart v-if="child.canEdit" v-model:open="fromTemplateOpen" :target="fillTarget" :templates="fillTemplates" @saved="afterFill" />
    <PdfFillDialog
      v-if="refilling" v-model:open="refillOpen" :source="{ url: documentFileUrl(refilling.id), title: refilling.title || refilling.typeName }"
      :replace="{ kind: 'child', documentId: refilling.id }" @saved="afterFill" @update:open="onRefillOpen"
    />
    <ChildrenDocumentViewer v-if="viewing" :open="true" :document-id="viewing.id" :title="viewing.title" :mime-type="viewing.mimeType" @update:open="viewing = null" />

    <UModal v-model:open="open" :title="editingId === null ? de.childDocuments.upload : de.childDocuments.edit">
      <template #body>
        <p v-if="!types.length" class="text-sm text-gray-600">{{ de.childDocuments.noTypes }}</p>
        <form v-else class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
          <UFormField v-if="editingId === null" :label="de.childDocuments.file" class="sm:col-span-2" required>
            <!-- No `capture` here: it would force the camera and block choosing an existing file; the tablet has its own photo button. -->
            <input
              ref="fileInput" type="file" accept="application/pdf,image/jpeg,image/png" :required="!onTablet"
              class="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm hover:file:bg-gray-200"
              @change="onFile($event)"
            >
            <div v-if="onTablet" class="mt-2 flex flex-wrap items-center gap-2">
              <UButton type="button" color="neutral" variant="outline" icon="i-lucide-camera" :label="de.childDocuments.takePhoto" @click="cameraInput?.click()" />
              <input ref="cameraInput" type="file" accept="image/*" capture="environment" class="hidden" @change="onFile($event, true)">
              <span v-if="fromCamera && file" class="text-sm text-gray-600">{{ de.childDocuments.photoChosen(file.name) }}</span>
            </div>
          </UFormField>
          <UFormField :label="de.childDocuments.type" required>
            <USelect :model-value="form.typeId" :items="typeItems" class="w-full" @update:model-value="onType(Number($event))" />
          </UFormField>
          <UFormField :label="de.childDocuments.date" required><DateTextInput :label="de.childDocuments.date" v-model="form.documentDate" class="w-full" required /></UFormField>
          <UFormField :label="de.childDocuments.title" class="sm:col-span-2"><UInput v-model="form.title" maxlength="200" class="w-full" /></UFormField>
          <UFormField
            :label="de.childDocuments.visibility" class="sm:col-span-2"
            :help="form.confidential && !child.canOpenConfidential ? de.childDocuments.confidentialNotOwn : undefined"
          >
            <USelect
              :model-value="form.confidential ? 'confidential' : 'all'"
              :items="[{ label: de.childDocuments.all, value: 'all' }, { label: de.childDocuments.confidential, value: 'confidential' }]"
              class="w-full" @update:model-value="form.confidential = $event === 'confidential'"
            />
          </UFormField>
          <div class="flex gap-2 sm:col-span-2">
            <UButton type="submit" :label="editingId === null ? de.childDocuments.upload : de.common.save" :loading="busy" :disabled="busy" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          </div>
        </form>
      </template>
    </UModal>
  </ChildrenChildSection>
</template>
