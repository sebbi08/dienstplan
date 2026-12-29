<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { EMPLOYEE_DOCUMENT_FOLDERS } from '#shared/domain/personnel'
import { REQUIRED_DOCUMENT_FOLDER } from '#shared/domain/requiredDocuments'
import type { EmployeeDocumentDto, EmployeeDocumentMeta, EmployeeRequiredDocumentDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { MAX_DOCUMENT_BYTES } from '~/utils/children'
import { formatDate, formatDateTime } from '~/utils/format'
import { employeeDocumentUrl } from '~/utils/personnel'
import {
  boxView, inspectionForm, inspectionInput, linkableTypes, requiredBoxFiles, storedFileDocuments, type RequiredRowFiles,
} from '~/utils/requiredDocuments'
import { pickedFile, uploadSizeError } from '~/utils/uploads'

/**
 * Nachweise → „Pflichtdokumente“ of a person: each Pflichtdokument of the facility that applies to them, in a folder the
 * viewer may see (others are not shown at all), with its status – „vorhanden“ (the newest linked document, to open),
 * „fehlt“, „läuft ab am …“ (within 2 months of the end of validity), „abgelaufen“. „Hochladen“ files a new document into
 * the type's folder and links it; „Vorhandenes Dokument zuordnen“ links one of that folder (asking first if it is another
 * type's); „Ausfüllen“ fills the type's template, saved into its folder and linked in the same request; „Zum
 * Unterschreiben senden“ sends the template to the
 * person (signRequests.manage), its signed copy linked by itself. A type „nur Einsicht vermerken“ (the Führungszeugnis,
 * § 72a Abs. 5 SGB VIII) has none of these: „Einsicht vermerken“ records the certificate's date, optionally the day of
 * inspection, and the result – „keine einschlägige Eintragung“ or „einschlägige Eintragung vorhanden“ („Eintragung
 * vorhanden – bitte prüfen“), nothing preset, also not on „Neu vermerken“, saving only once one is chosen; a file kept for
 * it is shown with „Datei jetzt löschen“; who recorded, changed or deleted the record when is listed. A record left after
 * the type was switched back to „Datei“ stays read only with „Vermerk löschen“; so does one whose type no longer asks for
 * it („Art nicht mehr aktiv“ / „gilt nicht mehr für diese Person“, listed last, with its result). The § 72a texts only for a type flagged
 * „§ 72a SGB VIII (Führungszeugnis)“, neutral ones otherwise. Loaded once the tab is opened.
 *
 * The box also shows the files of the folder „Pflichtdokumente“ (the section „Personalakte“ below leaves it out), from
 * the same documents route, so exactly the files the viewer saw there before (requiredBoxFiles): under each row of a type
 * filed in that folder its linked documents – the one that counts, earlier ones collapsed – with „Öffnen“ and „⋯“ for
 * every other action of the folder list (Herunterladen, „Im PDF bearbeiten“, „Zum Unterschreiben senden“, Ändern,
 * Löschen – same dialogs and questions); a type filed in another folder keeps its „Öffnen“ and says „Datei im Fach …“
 * (the file is listed there). At the bottom „Weitere Dateien im Fach“, every other file of the folder, also with „Einem
 * Pflichtdokument zuordnen“ (the type chosen in the link dialog), and „Datei hochladen“ (unlinked) whenever the viewer
 * may use the folder. Every action needs the folder's key on the server, as before.
 */
const props = defineProps<{ employeeId: number; employeeName: string; active: boolean }>()
const t = de.requiredDocuments
const { can } = useCan()
const toast = useToast()
const confirm = useConfirm()

const { data: rows, refresh: refreshRows, execute, status: rowsStatus } = useFetch<EmployeeRequiredDocumentDto[]>(() => `/api/employees/${props.employeeId}/required-documents`, {
  immediate: false, watch: false, default: () => [],
})
const { data: documents, refresh: refreshDocuments, load: loadDocuments } = useEmployeeDocuments(props.employeeId)
watch(() => props.active, (active) => {
  if (!active) return
  void execute()
  // The documents only in the browser, as the section „Personalakte“ always loaded them.
  if (import.meta.client) loadDocuments()
}, { immediate: true })
// Both lists after an action here; a change in the section „Personalakte“ (it refreshes the shared documents) reloads
// the rows too, as a file moved into or out of the folder changes their status.
let refreshing = false
async function refresh() {
  refreshing = true
  try {
    await Promise.all([refreshRows(), refreshDocuments()])
  } finally {
    refreshing = false
  }
}
watch(documents, (_now, before) => { if (before && !refreshing) void refreshRows() }, { flush: 'sync' })
const { busy, run } = useBusyAction(() => refresh())

/**
 * The files of the box (boxView): per row and „Weitere Dateien im Fach“ once both lists are there (the rows' default []
 * is not loaded yet: every file would show under „Weitere Dateien“ for a moment; a refresh keeps the loaded lists). If
 * the rows request failed, every file of the folder is listed under „Weitere Dateien“ from the documents alone, with the
 * error and „Erneut versuchen“ – no file of the folder goes out of sight.
 */
const rowsLoaded = ref(false)
watch(rowsStatus, (status) => { if (status === 'success') rowsLoaded.value = true }, { immediate: true })
/** „Datei hochladen“ and „Weitere Dateien“ whenever the viewer may use the folder (the server sent it). */
const mayUseFolder = computed(() => documents.value?.[REQUIRED_DOCUMENT_FOLDER] !== undefined)
const view = computed(() => boxView({
  rowsStatus: rowsStatus.value, rowsLoaded: rowsLoaded.value, documentsLoaded: !!documents.value, mayUseFolder: mayUseFolder.value,
}))
const files = computed(() => {
  if (!documents.value || view.value.source === 'wait') return null
  return requiredBoxFiles(view.value.source === 'rows' ? rows.value ?? [] : [], documents.value)
})
const retryRows = () => void refreshRows()
const NO_FILES: RequiredRowFiles = { current: null, earlier: [] }
const filesOf = (row: EmployeeRequiredDocumentDto): RequiredRowFiles => files.value?.rows.get(row.typeId) ?? NO_FILES
/** The file that counts, as a list of none or one (a v-for keeps the template free of non-null assertions). */
const currentOf = (row: EmployeeRequiredDocumentDto) => {
  const current = filesOf(row).current
  return current ? [current] : []
}
const titleOf = (document: Pick<EmployeeDocumentDto, 'title'>) => document.title || de.personnel.documents.untitled
const fileLine = (document: EmployeeDocumentDto) => `${titleOf(document)} · ${formatDate(document.documentDate)}`

const tone: Record<EmployeeRequiredDocumentDto['state'], 'success' | 'warning' | 'error'> = {
  present: 'success', expiring: 'warning', expired: 'error', missing: 'error', entry: 'error',
}
/** A type „§ 72a SGB VIII (Führungszeugnis)“ gets the texts naming the law, any other type „nur Einsicht“ neutral ones. */
const certificate = (row: EmployeeRequiredDocumentDto) => row.certificate
function stateText(row: EmployeeRequiredDocumentDto): string {
  if (row.state === 'missing') return t.states.missing
  if (row.state === 'entry') return certificate(row) ? t.entryState : t.entryStateGeneric
  if (row.state === 'expired') return t.expiredOn(formatDate(row.expiresOn!))
  if (row.state === 'expiring') return t.expiresOn(formatDate(row.expiresOn!))
  return t.presentOn(formatDate(row.date!))
}
/** „Führungszeugnis vom … · eingesehen am … · vermerkt von … am …“ under the name of the type. */
function inspectionText(row: EmployeeRequiredDocumentDto): string {
  const record = row.inspection
  if (!record) return ''
  const at = formatDateTime(record.recordedAt)
  return [
    (certificate(row) ? t.certificateOn : t.certificateOnGeneric)(formatDate(record.certificateDate)),
    record.inspectedOn ? t.inspectedOn(formatDate(record.inspectedOn)) : '',
    record.recordedBy ? t.recordedBy(record.recordedBy, at) : t.recordedByUnknown(at),
  ].filter(Boolean).join(' · ')
}
/** A retired row's result, said in words (the badge alone could read as the type's status). */
function resultText(row: EmployeeRequiredDocumentDto): string {
  if (!row.inspection) return ''
  const named = certificate(row)
  return t.resultLine(row.inspection.noRelevantEntry
    ? (named ? t.noRelevantEntry : t.noRelevantEntryGeneric)
    : (named ? t.relevantEntry : t.relevantEntryGeneric))
}
/** The audit lines: who recorded, changed or deleted the record and when. */
const historyText = (row: EmployeeRequiredDocumentDto) =>
  row.history.map(line => t.historyLine(line.action, line.by, formatDateTime(line.at))).join(' · ')
const templateUrl = (templateId: number) => `/api/print-templates/${templateId}/file`

// „Hochladen“ of a row: the date, an optional title (else the type's name), a note and the file, linked to the type.
// „Datei hochladen“ under „Weitere Dateien im Fach“ (uploading null): the same into the folder „Pflichtdokumente“ without
// a link – the route and title rule of the folder list (a title is required there).
const uploading = ref<EmployeeRequiredDocumentDto | null>(null)
const uploadOpen = ref(false)
const upload = reactive({ title: '', documentDate: todayIso(), note: '' })
const file = ref<File | null>(null)
function openUpload(row: EmployeeRequiredDocumentDto | null) {
  uploading.value = row
  Object.assign(upload, { title: '', documentDate: todayIso(), note: '' })
  file.value = null
  uploadOpen.value = true
}
function pick(event: Event) {
  file.value = pickedFile(event, toast, MAX_DOCUMENT_BYTES)
}
async function saveUpload() {
  const row = uploading.value
  const chosen = file.value
  if (!chosen) return void toast.add({ title: de.errors.file_required, color: 'error' })
  if (chosen.size > MAX_DOCUMENT_BYTES) return void toast.add({ title: uploadSizeError(chosen.size)!, color: 'error' })
  const body = new FormData()
  body.append('file', chosen)
  if (!row) body.append('folder', REQUIRED_DOCUMENT_FOLDER)
  body.append('title', upload.title)
  body.append('documentDate', upload.documentDate)
  body.append('note', upload.note)
  const url = row ? `/api/employees/${props.employeeId}/required-documents/${row.typeId}` : `/api/employees/${props.employeeId}/documents`
  const ok = await run(() => $fetch<unknown>(url, { method: 'POST', body }), t.uploaded)
  if (ok) uploadOpen.value = false
}

// „Im PDF bearbeiten“ (replaces the PDF, like „Bearbeiten“ in the folder list) and „Zum Unterschreiben senden“ of a file.
const canSend = computed(() => can('signRequests.manage'))
const refilling = ref<EmployeeDocumentDto | null>(null)
const refillOpen = ref(false)
function refill(document: EmployeeDocumentDto) {
  refilling.value = document
  refillOpen.value = true
}
function onRefillOpen(value: boolean) {
  if (!value) refilling.value = null
}
const sendingFile = ref<{ kind: 'document'; id: number; title: string; url: string } | null>(null)
const sendFileOpen = ref(false)
function sendFile(document: EmployeeDocumentDto) {
  sendingFile.value = { kind: 'document', id: document.id, title: titleOf(document), url: employeeDocumentUrl(document.id) }
  sendFileOpen.value = true
}

// „Vorhandenes Dokument zuordnen“ (a row: choose one of the person's documents in the type's folder) or „Einem
// Pflichtdokument zuordnen“ (a file of „Weitere Dateien im Fach“: choose the type) – one dialog, one request.
const linking = ref<EmployeeRequiredDocumentDto | null>(null)
const linkingFile = ref<EmployeeDocumentDto | null>(null)
const linkOpen = ref(false)
const candidates = ref<EmployeeDocumentDto[]>([])
const chosenDocument = ref(0)
const chosenType = ref(0)
const linkLoading = ref(false)
async function openLink(row: EmployeeRequiredDocumentDto) {
  linking.value = row
  linkingFile.value = null
  candidates.value = []
  chosenDocument.value = 0
  linkOpen.value = true
  // The shared list, current after every change here or in the section „Personalakte“; loaded first if it is not there
  // yet (or a refresh failed), so the dialog never says „kein Dokument“ before it knows.
  if (!documents.value) {
    linkLoading.value = true
    try {
      await refreshDocuments()
    } finally {
      linkLoading.value = false
    }
  }
  candidates.value = documents.value?.[row.folder] ?? []
  chosenDocument.value = candidates.value.find(document => document.requiredTypeId === null)?.id ?? candidates.value[0]?.id ?? 0
}
function openLinkFile(document: EmployeeDocumentDto) {
  linking.value = null
  linkingFile.value = document
  chosenType.value = 0
  linkOpen.value = true
}
/** The Pflichtdokument a document is linked to: its name if it is one of the box, else „einem anderen“. */
const typeName = (typeId: number) => rows.value?.find(other => other.typeId === typeId)?.name ?? t.otherType
const linkItems = computed(() => candidates.value.map(document => ({
  value: document.id,
  label: [
    titleOf(document), formatDate(document.documentDate),
    document.requiredTypeId === null ? '' : t.linkedTo(typeName(document.requiredTypeId)),
  ].filter(Boolean).join(' · '),
})))
/** The types a file of „Weitere Dateien im Fach“ can count for, with their status. */
const typeItems = computed(() => (linkingFile.value ? linkableTypes(rows.value ?? [], linkingFile.value.folder) : [])
  .map(row => ({ value: row.typeId, label: `${row.name} · ${stateText(row)}` })))
/**
 * A file of „Weitere Dateien im Fach“: with the type it is still linked to (one the box does not ask for) – not while the
 * rows failed to load (every linked file would read „anderes Pflichtdokument“).
 */
const otherLine = (document: EmployeeDocumentDto) =>
  [fileLine(document), document.requiredTypeId === null || view.value.source !== 'rows' ? '' : t.linkedTo(typeName(document.requiredTypeId))]
    .filter(Boolean).join(' · ')
/** Never a file marked „nicht aufbewahren“ (the server refuses it), and only with a type it could count for. */
const mayLinkFile = (document: EmployeeDocumentDto) => !document.inspectionFile && linkableTypes(rows.value ?? [], document.folder).length > 0
const linkTitle = computed(() => (linkingFile.value ? t.linkFileTitle(titleOf(linkingFile.value)) : linking.value ? t.linkTitle(linking.value.name) : t.link))
const linkReady = computed(() => (linkingFile.value ? chosenType.value > 0 : chosenDocument.value > 0))
async function saveLink() {
  const file = linkingFile.value
  const row = file ? rows.value?.find(entry => entry.typeId === chosenType.value) : linking.value
  const document = file ?? candidates.value.find(entry => entry.id === chosenDocument.value)
  if (!row || !document) return
  // One document counts for one Pflichtdokument: taking it from another type asks first.
  const other = document.requiredTypeId
  if (other !== null && other !== row.typeId && !await confirm(t.relinkConfirm(typeName(other), row.name))) return
  const ok = await run(() => $fetch<{ ok: boolean }>(`/api/employee-documents/${document.id}/required-type`, { method: 'PUT', body: { typeId: row.typeId } }), t.linked)
  if (ok) linkOpen.value = false
}

// The files of the box: „Ändern“ (as the pencil in the folder list: title, date, note, folder – only folders the viewer
// may use) and „Löschen“ (the same question as there). Both with the folder's key on the server.
const editing = ref<EmployeeDocumentDto | null>(null)
const editOpen = ref(false)
const editForm = reactive<EmployeeDocumentMeta>({ folder: 'required', title: '', documentDate: todayIso(), note: '' })
const folderItems = computed(() => EMPLOYEE_DOCUMENT_FOLDERS.filter(folder => documents.value?.[folder] !== undefined)
  .map(folder => ({ label: de.personnel.folders[folder], value: folder })))
function openEdit(document: EmployeeDocumentDto) {
  editing.value = document
  Object.assign(editForm, { folder: document.folder, title: document.title, documentDate: document.documentDate, note: document.note })
  editOpen.value = true
}
async function saveEdit() {
  const document = editing.value
  if (!document) return
  if (await run(() => $fetch<unknown>(`/api/employee-documents/${document.id}`, { method: 'PUT', body: { ...editForm } }), de.common.saved)) editOpen.value = false
}
async function removeDocument(document: EmployeeDocumentDto) {
  if (!await confirm(de.personnel.documents.confirmDelete(titleOf(document)))) return
  await run(() => $fetch<unknown>(`/api/employee-documents/${document.id}`, { method: 'DELETE' }), de.common.deleted)
}

// „Ausfüllen“: the template in the fill view, saved into the type's folder (preset) and linked in the same request;
// saved into another folder there, it is not linked (said so).
const filling = ref<EmployeeRequiredDocumentDto | null>(null)
const fillOpen = ref(false)
function openFill(row: EmployeeRequiredDocumentDto) {
  filling.value = row
  fillOpen.value = true
}
function afterFill(result: { id: number | null; linked: boolean }) {
  if (!result.linked) toast.add({ title: t.fillNotLinked, color: 'warning' })
  void refresh()
}

// „Einsicht vermerken“: the certificate's date, optionally the day of inspection (neither in the future), and the result
// – one of two, nothing preset (also not on „Neu vermerken“), so it is always confirmed actively; nothing else is stored.
const recording = ref<EmployeeRequiredDocumentDto | null>(null)
const recordOpen = ref(false)
const record = reactive(inspectionForm('', todayIso()))
function openRecord(row: EmployeeRequiredDocumentDto) {
  recording.value = row
  Object.assign(record, inspectionForm(row.inspection?.certificateDate ?? '', row.inspection?.inspectedOn ?? todayIso()))
  recordOpen.value = true
}
const choiceItems = computed(() => {
  const named = !!recording.value && certificate(recording.value)
  return [
    { value: 'none', label: named ? t.noRelevantEntry : t.noRelevantEntryGeneric },
    { value: 'entry', label: named ? t.relevantEntry : t.relevantEntryGeneric },
  ]
})
const recordBody = computed(() => inspectionInput(record, todayIso()))
async function saveRecord() {
  const row = recording.value
  const body = recordBody.value
  if (!row || !body) return
  const ok = await run(() => $fetch<{ ok: boolean }>(`/api/employees/${props.employeeId}/required-inspections/${row.typeId}`, {
    method: 'PUT', body,
  }), t.recorded)
  if (ok) recordOpen.value = false
}
async function removeRecord(row: EmployeeRequiredDocumentDto) {
  if (!await confirm(row.retired ? t.removeRetiredConfirm(row.name) : t.removeRecordConfirm(row.name))) return
  await run(() => $fetch<{ ok: boolean }>(`/api/employees/${props.employeeId}/required-inspections/${row.typeId}`, { method: 'DELETE' }), t.recordRemoved)
}
/** „Datei jetzt löschen“: a file kept from before for a type „nur Einsicht vermerken“ (the folder's key, as every delete). */
async function deleteFile(file: EmployeeRequiredDocumentDto['storedFiles'][number]) {
  if (!await confirm(t.deleteFileConfirm(file.title || de.personnel.documents.untitled), { danger: true })) return
  await run(() => $fetch<unknown>(`/api/employee-documents/${file.id}`, { method: 'DELETE' }), t.fileDeleted)
}

// „Zum Unterschreiben senden“: the type's template to this person, the signed copy filed as the type.
const sending = ref<EmployeeRequiredDocumentDto | null>(null)
const sendOpen = ref(false)
function openSend(row: EmployeeRequiredDocumentDto) {
  sending.value = row
  sendOpen.value = true
}
</script>

<template>
  <section id="employee-section-required-documents" class="scroll-mt-32 space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ t.title }}</h2>
    <p class="text-xs text-gray-500">{{ t.boxHint }}</p>
    <!-- The rows could not be loaded: say so, offer a retry; the folder's files still show below („Weitere Dateien“). -->
    <div v-if="view.rowsError" role="alert" class="flex flex-wrap items-center gap-2 rounded-md bg-red-50 p-2 text-sm text-red-800 ring-1 ring-red-200">
      <span class="min-w-0 flex-1 basis-48">{{ view.showOthers ? `${t.rowsError} ${t.rowsErrorFiles}` : t.rowsError }}</span>
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-refresh-cw" :label="t.rowsRetry" @click="retryRows" />
    </div>
    <p v-else-if="!rows?.length" class="text-sm text-gray-500">{{ t.boxNone }}</p>
    <ul v-if="!view.rowsError && rows?.length" class="divide-y divide-gray-100">
      <li v-for="row in rows" :key="row.typeId" class="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
        <!-- Never narrower than its name: with the action buttons beside it the block would shrink to nothing and the
             name would run under the state badge. -->
        <div class="min-w-48 flex-1">
          <div class="font-medium break-words">{{ row.name }}</div>
          <div class="text-xs text-gray-500">
            {{ de.personnel.folders[row.folder] }}<template v-if="row.mode === 'inspection'"> · {{ t.inspectionOnly }}</template>
          </div>
          <div v-if="row.inspection" class="text-xs text-gray-600">{{ inspectionText(row) }}</div>
          <template v-if="row.retired">
            <div class="text-xs text-gray-600">{{ resultText(row) }}</div>
            <div class="text-xs text-amber-800">{{ t.retiredRecord(t.retiredReasons[row.retired]) }}</div>
          </template>
          <div v-else-if="row.mode === 'file' && row.inspection" class="text-xs text-amber-800">{{ t.readOnlyRecord }}</div>
          <div v-if="row.history.length" class="text-xs text-gray-500">{{ t.historyTitle }}: {{ historyText(row) }}</div>
          <!-- A type filed in another folder: its file is listed there (section „Personalakte“), not a second time here. -->
          <div v-if="row.mode === 'file' && !row.retired && row.documentId !== null && row.folder !== REQUIRED_DOCUMENT_FOLDER" class="text-xs text-gray-500">
            {{ t.fileInFolder(de.personnel.folders[row.folder]) }}
          </div>
        </div>
        <UBadge size="sm" variant="soft" :color="tone[row.state]" :label="stateText(row)" class="shrink-0" />
        <div v-if="row.mode === 'inspection' || row.inspection" class="flex flex-wrap gap-1">
          <UButton
            v-if="row.mode === 'inspection' && !row.retired" size="xs" color="neutral" variant="outline" icon="i-lucide-eye" :label="row.inspection ? t.recordAgain : t.record"
            :disabled="busy" @click="openRecord(row)"
          />
          <UButton v-if="row.inspection" size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :label="t.removeRecord" :disabled="busy" @click="removeRecord(row)" />
        </div>
        <div v-if="row.storedFiles.length" class="w-full space-y-1 rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">
          <p>{{ certificate(row) ? t.storedFile : t.storedFileGeneric }}</p>
          <!-- With its document: the folder list's actions in „⋯“ (Herunterladen, Ändern – also moving it), besides „Datei jetzt löschen“. -->
          <template v-for="entry in storedFileDocuments(row, documents)" :key="entry.stored.id">
            <EmployeesRequiredFileLine
              v-if="entry.document" :document="entry.document" :label="fileLine(entry.document)" :busy="busy" :can-send="canSend" :removable="false"
              @edit="openEdit"
            >
              <UButton size="xs" color="error" variant="outline" icon="i-lucide-trash-2" :label="t.deleteFile" :disabled="busy" @click="deleteFile(entry.stored)" />
            </EmployeesRequiredFileLine>
            <div v-else class="flex flex-wrap items-center gap-2">
              <span class="min-w-0 break-words">{{ entry.stored.title || de.personnel.documents.untitled }} · {{ formatDate(entry.stored.documentDate) }}</span>
              <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-external-link" :label="t.openFile" :to="employeeDocumentUrl(entry.stored.id)" target="_blank" />
              <UButton size="xs" color="error" variant="outline" icon="i-lucide-trash-2" :label="t.deleteFile" :disabled="busy" @click="deleteFile(entry.stored)" />
            </div>
          </template>
        </div>
        <div v-if="row.mode === 'file' && !row.retired" class="flex flex-wrap gap-1">
          <!-- Only while its file line below is not there (the documents not loaded): that line has „Öffnen“ itself. -->
          <UButton
            v-if="row.documentId !== null && !filesOf(row).current" size="xs" color="neutral" variant="outline" icon="i-lucide-external-link" :label="t.open"
            :to="employeeDocumentUrl(row.documentId)" target="_blank"
          />
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-upload" :label="t.upload" :disabled="busy" @click="openUpload(row)" />
          <UButton v-if="row.templateId !== null" size="xs" color="neutral" variant="outline" icon="i-lucide-pencil-line" :label="t.fill" :disabled="busy" @click="openFill(row)" />
          <UButton
            v-if="row.templateId !== null && can('signRequests.manage')" size="xs" color="neutral" variant="outline" icon="i-lucide-signature"
            :label="t.sign" :disabled="busy" @click="openSend(row)"
          />
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-link" :label="t.link" :disabled="busy" @click="openLink(row)" />
        </div>
        <!-- Its files: the one that counts, the earlier ones collapsed. -->
        <div v-if="filesOf(row).current || filesOf(row).earlier.length" class="w-full space-y-1 pl-3">
          <EmployeesRequiredFileLine
            v-for="document in currentOf(row)" :key="document.id" :document="document" :label="fileLine(document)"
            :busy="busy" :can-send="canSend" @edit="openEdit" @remove="removeDocument" @refill="refill" @send="sendFile"
          />
          <details v-if="filesOf(row).earlier.length" class="text-xs">
            <summary class="cursor-pointer text-gray-600">{{ t.earlierFiles(filesOf(row).earlier.length) }}</summary>
            <div class="mt-1 space-y-1">
              <EmployeesRequiredFileLine
                v-for="document in filesOf(row).earlier" :key="document.id" :document="document" :label="fileLine(document)"
                :busy="busy" :can-send="canSend" @edit="openEdit" @remove="removeDocument" @refill="refill" @send="sendFile"
              />
            </div>
          </details>
        </div>
      </li>
    </ul>

    <!-- „Einarbeitungs-Checkliste“: nothing for a person without one while there is no Vorlage to start. -->
    <EmployeesOnboardingBox :employee-id="employeeId" :active="active" @changed="refresh()" />

    <!-- The other files of the folder „Pflichtdokumente“ (not counting for a row here) and „Datei hochladen“ (unlinked):
         whenever the viewer may use the folder, without files just the button. -->
    <div v-if="files && view.showOthers" class="space-y-1 border-t border-gray-100 pt-3">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="text-sm font-semibold">{{ t.othersTitle }}</h3>
        <UButton
          class="ml-auto" size="xs" color="neutral" variant="outline" icon="i-lucide-upload" :label="t.uploadFile"
          :title="t.uploadFileTitle" :disabled="busy" @click="openUpload(null)"
        />
      </div>
      <template v-if="files.others.length">
        <p class="text-xs text-gray-500">{{ t.othersHint }}</p>
        <EmployeesRequiredFileLine
          v-for="document in files.others" :key="document.id" :document="document" :label="otherLine(document)"
          :busy="busy" :can-send="canSend" :linkable="mayLinkFile(document)"
          @edit="openEdit" @remove="removeDocument" @link="openLinkFile" @refill="refill" @send="sendFile"
        />
      </template>
    </div>

    <UModal v-model:open="uploadOpen" :title="uploading ? t.uploadTitle(uploading.name) : t.uploadFileTitle">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveUpload">
          <UFormField :label="t.file" required>
            <input type="file" accept="application/pdf,image/jpeg,image/png" class="block w-full text-sm" @change="pick">
          </UFormField>
          <UFormField :label="t.documentDate" required>
            <DateTextInput v-model="upload.documentDate" :label="t.documentDate" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.documents.title" :required="!uploading">
            <UInput v-model="upload.title" maxlength="200" :placeholder="uploading?.name" :required="!uploading" class="w-full" />
          </UFormField>
          <UFormField :label="t.note">
            <UTextarea v-model="upload.note" :rows="2" maxlength="1000" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="t.upload" :loading="busy" :disabled="busy || !file" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="uploadOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="linkOpen" :title="linkTitle">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveLink">
          <UFormField v-if="linkingFile" :label="t.linkFileChoose" required>
            <URadioGroup v-model="chosenType" :items="typeItems" />
          </UFormField>
          <template v-else>
            <p v-if="linkLoading" class="text-sm text-gray-500">{{ de.personnel.documents.loading }}</p>
            <p v-else-if="!linkItems.length" class="text-sm text-gray-500">{{ t.linkNone }}</p>
            <URadioGroup v-else v-model="chosenDocument" :items="linkItems" />
          </template>
          <div class="flex gap-2">
            <UButton type="submit" :label="linkingFile ? t.linkFile : t.link" :loading="busy" :disabled="busy || !linkReady" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="linkOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="editOpen" :title="de.personnel.documents.edit">
      <template #body>
        <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="saveEdit">
          <UFormField :label="de.personnel.documents.folder" required>
            <USelect v-model="editForm.folder" :items="folderItems" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.documents.date" required>
            <DateTextInput v-model="editForm.documentDate" :label="de.personnel.documents.date" class="w-full" required />
          </UFormField>
          <UFormField :label="de.personnel.documents.title" class="sm:col-span-2" required>
            <UInput v-model="editForm.title" maxlength="200" class="w-full" required />
          </UFormField>
          <UFormField :label="de.personnel.documents.note" class="sm:col-span-2">
            <UTextarea v-model="editForm.note" :rows="3" maxlength="1000" class="w-full" />
          </UFormField>
          <div class="flex gap-2 sm:col-span-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="editOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="recordOpen" :title="recording ? t.recordTitle(recording.name) : t.record">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveRecord">
          <p class="text-xs text-gray-500">{{ recording && certificate(recording) ? t.recordHint : t.recordHintGeneric }}</p>
          <UFormField
            :label="recording && certificate(recording) ? t.certificateDate : t.certificateDateGeneric" :description="t.certificateDateHint" required
          >
            <DateTextInput
              v-model="record.certificateDate" :label="recording && certificate(recording) ? t.certificateDate : t.certificateDateGeneric"
              :max="todayIso()" class="w-full"
            />
          </UFormField>
          <UFormField :label="t.inspectionDate" :description="t.inspectionDateHint">
            <DateTextInput v-model="record.inspectedOn" :label="t.inspectionDate" :max="todayIso()" class="w-full" />
          </UFormField>
          <UFormField :label="t.choice" :description="recording?.inspection ? t.choiceAgainHint : t.choiceHint" required>
            <URadioGroup
              :model-value="record.choice ?? undefined" :items="choiceItems"
              @update:model-value="(value: string | undefined) => record.choice = value === 'none' || value === 'entry' ? value : null"
            />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="t.record" :loading="busy" :disabled="busy || !recordBody" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="recordOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <PdfFillDialog
      v-if="filling && filling.templateId !== null && fillOpen" v-model:open="fillOpen"
      :source="{ url: templateUrl(filling.templateId), title: filling.name }"
      :target="{ kind: 'employee', id: employeeId, name: employeeName, folder: filling.folder, requiredTypeId: filling.typeId }"
      @saved="afterFill"
    />
    <SignRequestsSendDialog
      v-if="sending && sending.templateId !== null" v-model:open="sendOpen"
      :source="{ kind: 'template', id: sending.templateId, title: sending.name, url: templateUrl(sending.templateId) }"
      :recipient="{ id: employeeId, name: employeeName }" :required-type="{ id: sending.typeId, folder: sending.folder }"
      @sent="refresh()"
    />
    <!-- A file of the box: „Im PDF bearbeiten“ and „Zum Unterschreiben senden“, as in the folder list. -->
    <PdfFillDialog
      v-if="refilling" v-model:open="refillOpen" :source="{ url: employeeDocumentUrl(refilling.id), title: titleOf(refilling) }"
      :replace="{ kind: 'employee', documentId: refilling.id }" @saved="refresh()" @update:open="onRefillOpen"
    />
    <SignRequestsSendDialog v-if="sendingFile" v-model:open="sendFileOpen" :source="sendingFile" :recipient="{ id: employeeId, name: employeeName }" />
  </section>
</template>
