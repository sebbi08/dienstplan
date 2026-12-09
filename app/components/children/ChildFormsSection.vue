<script setup lang="ts">
import { isValidIsoDate, todayIso } from '#shared/domain/dates'
import { formatTime, parseTime } from '#shared/domain/time'
import type { ChildFormEditorDto, ChildFormListItemDto, ChildFormPdfDto, ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formPdfFileUrl } from '~/utils/children'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'
import { comparableGroups, observationEntries, templatePickerItems } from '~/utils/forms'

/**
 * „Beobachtungen“ in the record: the child's observation forms and its PDF observations (filled PDF templates, badge
 * „PDF“) newest first by their date (date, template, „zuletzt geändert“). Who may start one (managers; with „Bögen der
 * eigenen Gruppe“ the staff whose home group it is, at the tablet and with the own account; the key educator at the
 * tablet) gets „Bogen anlegen“, which first asks „Bogen“ or „PDF-Vorlage“ when PDF templates are there to pick; each
 * form opens here to fill in or to read, as the API says per form. A PDF opens (office: in the browser, also to print
 * or download; tablet: in the app, never as a download) and whoever edits it fills it further („Bearbeiten“, replaces
 * the file). Leitung and Träger also unlock employees for a Bogen or a PDF („Mitarbeiter freischalten“) and delete Bögen and
 * PDFs; deleting re-reads the record too (a meeting's „Bogen öffnen“ / „PDF öffnen“ goes). One form is open at a time;
 * closing it, opening another, deleting it or leaving the page asks first while it has unsaved answers. Printing is in
 * the office only (the tablet never prints child data). With two forms or more of the same template, „Vergleichen“
 * shows two of them side by side (the PDFs are not compared).
 */
const props = defineProps<{ child: ChildRecordDto; reload: () => Promise<unknown> }>()
const c = de.childForms
const { data, refresh, error: listError, openRequest, openPdfRequest } = useChildForms(props.child.id)
const { templates: pdfTemplates, ensure: ensurePdfTemplates } = useObservationTemplates(props.child.id)
const { onTablet } = useChildRights()
const lookups = useChildLookups()
const toast = useToast()
const run = useAction(refresh)
// Deleting also re-reads the record: a meeting's „Bogen öffnen“ / „PDF öffnen“ must go with the deleted item.
const runAndReload = useAction(() => Promise.all([refresh(), props.reload()]))
const confirm = useConfirm()
const forms = computed(() => data.value?.forms ?? [])
const pdfs = computed(() => data.value?.pdfs ?? [])
const entries = computed(() => observationEntries(forms.value, pdfs.value))
const archived = computed(() => props.child.status === 'archived')
// „Vergleichen“ once the child has two forms of the same template.
const canCompare = computed(() => comparableGroups(forms.value).length > 0)
const compareOpen = ref(false)

// One form is open at a time. Closing it, or opening another one, asks first while it has unsaved answers.
const openFormId = ref<number | null>(null)
const openDirty = ref(false)
const isOpen = (formId: number) => openFormId.value === formId
/** Asks before the open form's unsaved answers would go; changes nothing. */
async function askLeaveOpen(): Promise<boolean> {
  if (openFormId.value === null || !openDirty.value) return true
  return await confirm(de.forms.closeConfirm, { confirmLabel: de.forms.closeDiscard })
}
/** Asks, and once agreed the open form counts as given up (nothing unsaved any more). */
async function mayLeaveOpen(): Promise<boolean> {
  if (!await askLeaveOpen()) return false
  openDirty.value = false
  return true
}
async function toggleForm(formId: number) {
  if (!await mayLeaveOpen()) return
  openFormId.value = isOpen(formId) ? null : formId
}
/** Opens the form (unless it is open already) and brings it into view. */
async function showForm(formId: number) {
  if (!isOpen(formId)) {
    if (!await mayLeaveOpen()) return
    openFormId.value = formId
  }
  await nextTick()
  document.getElementById(`child-form-${formId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
/**
 * The meetings section asks to open a form („Bogen öffnen“, or the one „Bogen ausfüllen“ just made) or a PDF („PDF
 * öffnen“). One that is gone meanwhile (deleted while the page was open) says so, and the record is read again so the
 * meeting offers „Bogen ausfüllen“ / „PDF ausfüllen“ again. When the list could not be read (e.g. no network), that
 * error shows instead – the form may well still be there.
 */
watch(openRequest, async (formId) => {
  if (formId === null) return
  openRequest.value = null
  if (!await refreshed()) return
  if (!forms.value.some(form => form.id === formId)) return void gone(de.errors.form_not_found)
  await showForm(formId)
})
watch(openPdfRequest, async (pdfId) => {
  if (pdfId === null) return
  openPdfRequest.value = null
  if (!await refreshed()) return
  const pdf = pdfs.value.find(entry => entry.id === pdfId)
  if (!pdf) return void gone(de.errors.form_pdf_not_found)
  await nextTick()
  document.getElementById(`child-form-pdf-${pdf.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  view(pdf)
})
/** Reads the list again; false (after showing the error) when that failed. */
async function refreshed(): Promise<boolean> {
  await refresh()
  if (!listError.value) return true
  toast.add({ title: errorMessage(listError.value), color: 'error' })
  return false
}
async function gone(message: string) {
  toast.add({ title: message, color: 'error' })
  await props.reload()
}

function titleLine(form: ChildFormListItemDto): string {
  const day = form.date ? formatDate(form.date) : ''
  return form.start === null ? day : `${day} ${c.atTime(formatTime(form.start))}`
}

// „Bogen anlegen“: only what there is to pick – with Bogen templates and PDF templates first „Bogen“ or „PDF-Vorlage“,
// with only one of them straight to it (without any, the Bogen dialog says there are no templates). The PDF templates
// are waited for (they load in the background).
const chooseOpen = ref(false)
const pdfStartOpen = ref(false)
const starting = ref(false)
async function startCreate() {
  starting.value = true
  try {
    await ensurePdfTemplates()
  }
  finally {
    starting.value = false
  }
  const hasForms = (data.value?.templates.length ?? 0) > 0
  const hasPdfs = pdfTemplates.value.length > 0
  if (hasForms && hasPdfs) chooseOpen.value = true
  else if (hasPdfs) pdfStartOpen.value = true
  else openCreate()
}
function choose(kind: 'form' | 'pdf') {
  chooseOpen.value = false
  if (kind === 'form') openCreate()
  else pdfStartOpen.value = true
}
const createOpen = ref(false)
const createError = ref('')
const draft = reactive({ templateId: undefined as number | undefined, date: todayIso(), start: '', participants: '' })
const templateItems = computed(() => templatePickerItems(data.value?.templates ?? []))
function openCreate() {
  Object.assign(draft, { templateId: data.value?.templates[0]?.id, date: todayIso(), start: '', participants: '' })
  createError.value = ''
  createOpen.value = true
}
async function create() {
  createError.value = ''
  const start = draft.start.trim() ? parseTime(draft.start) : null
  if (!isValidIsoDate(draft.date)) createError.value = c.dateInvalid
  else if (draft.start.trim() && (start === null || start > 1439)) createError.value = de.common.invalidTimeAnyMinute
  if (createError.value || draft.templateId === undefined) return
  // Asked first, but the open form stays unsaved (and guarded) until the new one is really there.
  if (!await askLeaveOpen()) return
  let createdId: number | null = null
  const body = { templateId: draft.templateId, date: draft.date, start, participants: draft.participants }
  const ok = await run(async () => {
    createdId = (await $fetch<{ id: number }>(`/api/children/${props.child.id}/forms`, { method: 'POST', body })).id
  }, c.created)
  if (!ok || createdId === null) return
  createOpen.value = false
  openDirty.value = false
  await showForm(createdId)
}
const afterPdfSaved = () => refresh()

// The PDFs: open (office in the browser, tablet in the app), fill further („Bearbeiten“), delete.
const viewing = ref<ChildFormPdfDto | null>(null)
function view(pdf: ChildFormPdfDto) {
  viewing.value = pdf
}
const refilling = ref<ChildFormPdfDto | null>(null)
const refillOpen = ref(false)
/** The last change of the PDF the save builds on (`expectedUpdatedAt`). */
const refillStamp = ref('')
function refill(pdf: ChildFormPdfDto) {
  refilling.value = pdf
  refillStamp.value = pdf.updatedAt
  refillOpen.value = true
}
function onRefillOpen(value: boolean) {
  if (!value) refilling.value = null
}
/**
 * Saves the PDF filled further. Someone who saved in between is not overwritten (409 form_pdf_changed): the fill view
 * says so and stays open with the input; the list is read again and the save builds on that newer state, so saving
 * once more replaces it on purpose.
 */
async function saveRefill(file: Blob) {
  const pdf = refilling.value
  if (!pdf) return
  const body = new FormData()
  body.append('file', file, 'Beobachtung.pdf')
  body.append('expectedUpdatedAt', refillStamp.value)
  try {
    await $fetch<unknown>(`/api/child-form-pdfs/${pdf.id}/file`, { method: 'PUT', body })
  }
  catch (error) {
    if (errorCode(error) === 'form_pdf_changed' && await refreshed()) {
      const fresh = pdfs.value.find(entry => entry.id === pdf.id)
      if (fresh) refillStamp.value = fresh.updatedAt
    }
    throw error
  }
  toast.add({ title: de.common.saved, color: 'success' })
  await refresh()
}
async function removePdf(pdf: ChildFormPdfDto) {
  if (!await confirm(c.pdfDeleteConfirm(pdf.title, formatDate(pdf.date)), { confirmLabel: c.delete, danger: true })) return
  await runAndReload(() => $fetch<unknown>(`/api/child-form-pdfs/${pdf.id}`, { method: 'DELETE' }), de.common.deleted)
}

// „Mitarbeiter freischalten“ (Leitung and Träger), for a Bogen or a PDF.
interface EditorsTarget { base: string; label: string }
const editorsOpen = ref(false)
const editorsForm = ref<EditorsTarget | null>(null)
const editorsCurrent = ref<ChildFormEditorDto[]>([])
const editorsPicked = ref<number[]>([])
const editorsBusy = ref(false)
/** The facility's staff, plus whoever is unlocked already but no longer among them (so they can be revoked). */
const editorChoices = computed(() => {
  const staff = lookups.staff.value.map(person => ({ id: person.id, name: person.name }))
  const extra = editorsCurrent.value.filter(editor => !staff.some(person => person.id === editor.employeeId))
    .map(editor => ({ id: editor.employeeId, name: editor.name }))
  return [...staff, ...extra]
})
const isKeyEducator = (employeeId: number) => props.child.master.keyEducatorId === employeeId
async function openEditors(form: ChildFormListItemDto) {
  await openEditorsFor({ base: `/api/child-forms/${form.id}`, label: `${titleLine(form)} · ${form.title}` })
}
async function openPdfEditors(pdf: ChildFormPdfDto) {
  await openEditorsFor({ base: `/api/child-form-pdfs/${pdf.id}`, label: `${formatDate(pdf.date)} · ${pdf.title} (${c.pdfBadge})` })
}
async function openEditorsFor(target: EditorsTarget) {
  editorsForm.value = target
  const ok = await run(async () => {
    editorsCurrent.value = await $fetch<ChildFormEditorDto[]>(`${target.base}/editors`)
  })
  if (!ok) return
  editorsPicked.value = editorsCurrent.value.map(editor => editor.employeeId)
  editorsOpen.value = true
}
function togglePicked(employeeId: number, on: boolean) {
  editorsPicked.value = on ? [...new Set([...editorsPicked.value, employeeId])] : editorsPicked.value.filter(id => id !== employeeId)
}
async function saveEditors() {
  const form = editorsForm.value
  if (!form) return
  editorsBusy.value = true
  const ok = await run(async () => {
    editorsCurrent.value = await $fetch<ChildFormEditorDto[]>(`${form.base}/editors`, {
      method: 'PUT', body: { employeeIds: editorsPicked.value },
    })
  }, c.editorsSaved)
  editorsBusy.value = false
  if (ok) editorsOpen.value = false
}

async function remove(form: ChildFormListItemDto) {
  const lost = openDirty.value && isOpen(form.id) ? ` ${c.unsavedLost}` : ''
  if (!await confirm(`${c.deleteConfirm(form.title, form.date ? formatDate(form.date) : '')}${lost}`, { confirmLabel: c.delete, danger: true })) return
  if (await runAndReload(() => $fetch<unknown>(`/api/child-forms/${form.id}`, { method: 'DELETE' }), de.common.deleted) && isOpen(form.id)) {
    openFormId.value = null
    openDirty.value = false
  }
}

const link = 'text-sky-700 hover:underline'
</script>

<template>
  <ChildrenChildSection :title="c.section" :can-edit="false">
    <template v-if="data?.canCreate || canCompare" #actions>
      <UButton
        v-if="canCompare" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-columns-2" :label="de.formHistory.compare"
        @click="compareOpen = true"
      />
      <UButton v-if="data?.canCreate" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-plus" :label="c.create" :loading="starting" @click="startCreate" />
    </template>

    <p v-if="!entries.length" class="text-sm text-gray-500">{{ c.none }}</p>
    <ul v-else class="space-y-2">
      <template v-for="entry in entries" :key="`${entry.type}-${entry.item.id}`">
        <li
          v-if="entry.type === 'form'" :id="`child-form-${entry.item.id}`"
          class="min-w-0 scroll-mt-20 space-y-2 rounded-md bg-gray-50 p-2 ring-1 ring-gray-200 sm:p-3"
        >
          <div class="flex flex-wrap items-start gap-2">
            <div class="min-w-0 flex-1 basis-56 space-y-0.5">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span class="font-medium break-words">{{ titleLine(entry.item) }} · {{ entry.item.title }}</span>
                <span v-if="entry.item.infoVisit" class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">{{ de.visits.infoVisitBadge }}</span>
                <span v-if="entry.item.parentMeetingId !== null" class="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800">{{ c.fromMeeting }}</span>
                <span v-if="entry.item.right === 'read'" class="rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-700">{{ c.readOnlyBadge }}</span>
              </div>
              <p v-if="entry.item.participants" class="text-sm break-words text-gray-600">{{ c.participants }}: {{ entry.item.participants }}</p>
              <p class="text-xs text-gray-500">{{ de.forms.lastChanged(entry.item.updatedBy, formatDateTime(entry.item.updatedAt)) }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <UButton
                class="min-h-11" color="neutral" variant="outline" :icon="isOpen(entry.item.id) ? 'i-lucide-chevron-up' : 'i-lucide-file-pen-line'"
                :label="isOpen(entry.item.id) ? c.close : c.open" :aria-expanded="isOpen(entry.item.id)" @click="toggleForm(entry.item.id)"
              />
              <UButton
                v-if="!onTablet" class="min-h-11" color="neutral" variant="ghost" icon="i-lucide-printer" :label="c.print"
                :to="`/print/children/forms/${entry.item.id}`" target="_blank"
              />
              <template v-if="entry.item.canManage">
                <UButton class="min-h-11" color="neutral" variant="ghost" icon="i-lucide-user-check" :label="c.editors" @click="openEditors(entry.item)" />
                <UButton class="min-h-11 min-w-11 justify-center" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="c.delete" @click="remove(entry.item)" />
              </template>
            </div>
          </div>
          <ChildrenChildFormPanel v-if="isOpen(entry.item.id)" :form-id="entry.item.id" :archived="archived" :refresh-list="refresh" @dirty="openDirty = $event" />
        </li>
        <li
          v-else :id="`child-form-pdf-${entry.item.id}`"
          class="min-w-0 scroll-mt-20 space-y-2 rounded-md bg-gray-50 p-2 ring-1 ring-gray-200 sm:p-3"
        >
          <div class="flex flex-wrap items-start gap-2">
            <div class="min-w-0 flex-1 basis-56 space-y-0.5">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span class="font-medium break-words">{{ formatDate(entry.item.date) }} · {{ entry.item.title }}</span>
                <span class="rounded bg-violet-100 px-1.5 py-0.5 text-xs font-medium text-violet-800">{{ c.pdfBadge }}</span>
                <span v-if="entry.item.parentMeetingId !== null" class="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800">{{ c.fromMeeting }}</span>
                <span v-if="entry.item.right === 'read'" class="rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-700">{{ c.readOnlyBadge }}</span>
              </div>
              <p class="text-xs text-gray-500">{{ de.forms.lastChanged(entry.item.updatedBy, formatDateTime(entry.item.updatedAt)) }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <UButton
                v-if="onTablet" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-file-text" :label="c.open"
                @click="view(entry.item)"
              />
              <template v-else>
                <UButton
                  class="min-h-11" color="neutral" variant="outline" icon="i-lucide-external-link" :label="c.open"
                  :to="formPdfFileUrl(entry.item.id)" target="_blank" external
                />
                <a :href="formPdfFileUrl(entry.item.id, true)" :class="[link, 'inline-flex min-h-11 items-center gap-1 px-2 text-sm']">
                  <UIcon name="i-lucide-download" class="size-4" aria-hidden="true" />{{ c.pdfDownload }}
                </a>
              </template>
              <UButton
                v-if="entry.item.right === 'edit' && !archived" class="min-h-11" color="neutral" variant="ghost" icon="i-lucide-pencil-line"
                :label="de.pdfFill.edit" :aria-label="de.pdfFill.editLabel(entry.item.title)" @click="refill(entry.item)"
              />
              <template v-if="entry.item.canManage">
                <UButton class="min-h-11" color="neutral" variant="ghost" icon="i-lucide-user-check" :label="c.editors" @click="openPdfEditors(entry.item)" />
                <UButton
                  class="min-h-11 min-w-11 justify-center" color="error" variant="ghost" icon="i-lucide-trash-2"
                  :aria-label="c.delete" @click="removePdf(entry.item)"
                />
              </template>
            </div>
          </div>
        </li>
      </template>
    </ul>

    <ChildrenChildFormCompareDialog v-if="canCompare" v-model:open="compareOpen" :forms="forms" :on-tablet="onTablet" />

    <UModal v-model:open="chooseOpen" :title="c.create" :description="c.chooseKind">
      <template #body>
        <div class="grid gap-2 sm:grid-cols-2">
          <button
            type="button" class="flex min-h-11 flex-col items-start gap-0.5 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-gray-200 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-primary"
            @click="choose('form')"
          >
            <span class="font-semibold">{{ c.kindForm }}</span>
            <span class="text-xs text-gray-600">{{ c.kindFormHint }}</span>
          </button>
          <button
            type="button" class="flex min-h-11 flex-col items-start gap-0.5 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-gray-200 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-primary"
            @click="choose('pdf')"
          >
            <span class="font-semibold">{{ c.kindPdf }}</span>
            <span class="text-xs text-gray-600">{{ c.kindPdfHint }}</span>
          </button>
        </div>
      </template>
    </UModal>
    <ChildrenChildFormPdfFill v-if="data?.canCreate" v-model:open="pdfStartOpen" :child="child" :templates="pdfTemplates" @saved="afterPdfSaved" />
    <PdfFillDialog
      v-if="refilling" v-model:open="refillOpen" :source="{ url: formPdfFileUrl(refilling.id), title: refilling.title }"
      :subtitle="de.pdfFill.editing" :hint="c.pdfReplaceHint" :no-print="onTablet"
      :submit="{ label: de.pdfFill.save, icon: 'i-lucide-save', handler: saveRefill }" @update:open="onRefillOpen"
    />
    <ChildrenDocumentViewer
      v-if="viewing" :open="true" :document-id="viewing.id" :title="viewing.title" mime-type="application/pdf"
      :url="formPdfFileUrl(viewing.id)" @update:open="viewing = null"
    />

    <UModal v-model:open="createOpen" :title="c.create">
      <template #body>
        <p v-if="!templateItems.length" class="text-sm text-gray-600">{{ c.noTemplates }}</p>
        <form v-else class="grid gap-3 sm:grid-cols-2" @submit.prevent="create">
          <UFormField :label="c.template" required class="sm:col-span-2">
            <USelect v-model="draft.templateId" :items="templateItems" size="lg" class="w-full" :placeholder="c.templatePick" />
          </UFormField>
          <UFormField :label="c.date" required><DateTextInput v-model="draft.date" :label="c.date" size="lg" class="w-full" required /></UFormField>
          <UFormField :label="c.start" :hint="c.startHint"><TimeInput v-model="draft.start" any-minute size="lg" /></UFormField>
          <UFormField :label="c.participants" class="sm:col-span-2">
            <UInput v-model="draft.participants" maxlength="300" size="lg" :placeholder="c.participantsPlaceholder" class="w-full" />
          </UFormField>
          <p v-if="createError" class="text-sm text-red-600 sm:col-span-2" role="alert">{{ createError }}</p>
          <div class="flex gap-2 sm:col-span-2">
            <UButton type="submit" class="min-h-11" :label="c.create" :disabled="draft.templateId === undefined" />
            <UButton type="button" class="min-h-11" color="neutral" variant="ghost" :label="de.common.cancel" @click="createOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="editorsOpen" :title="c.editors" :description="editorsForm?.label">
      <template #body>
        <div class="space-y-3">
          <MoreHint class="text-sm text-gray-600" :text="c.editorsHint" :more="c.editorsHintMore" />
          <ul class="max-h-80 space-y-1 overflow-y-auto">
            <li v-for="person in editorChoices" :key="person.id">
              <UCheckbox
                class="min-h-11 items-center" :model-value="editorsPicked.includes(person.id) || isKeyEducator(person.id)"
                :disabled="isKeyEducator(person.id)" :label="isKeyEducator(person.id) ? `${person.name} (${de.groupChange.sections.keyEducator})` : person.name"
                @update:model-value="togglePicked(person.id, !!$event)"
              />
            </li>
          </ul>
          <div class="flex gap-2">
            <UButton class="min-h-11" :label="de.common.save" :loading="editorsBusy" @click="saveEditors" />
            <UButton class="min-h-11" color="neutral" variant="ghost" :label="de.common.cancel" @click="editorsOpen = false" />
          </div>
        </div>
      </template>
    </UModal>
  </ChildrenChildSection>
</template>
