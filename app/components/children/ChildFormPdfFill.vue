<script setup lang="ts">
import { isValidIsoDate, todayIso } from '#shared/domain/dates'
import type { ChildRecordDto, PrintTemplateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { searchTargets } from '~/utils/pdfFill'
import { templateFileUrl, templatePath } from '~/utils/printTemplates'

/**
 * A PDF template filled as an observation of the child („Bogen anlegen“ → „PDF-Vorlage“, „PDF ausfüllen“ at a parent
 * meeting): first the template (the facility's templates the person sees, searchable) and the day (today; from a
 * meeting its day, not asked), then the fill view; „Speichern“ stores the PDF in „Beobachtungen“ (linked to the
 * meeting). The tablet never prints child data, so the fill view has no „Drucken“ there.
 */
const props = defineProps<{
  child: ChildRecordDto
  templates: PrintTemplateDto[]
  /** From a parent meeting: its id and day (the PDF is linked to it). */
  meeting?: { id: number; date: string; headline: string }
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ saved: [id: number]; failed: [error: unknown] }>()
const c = de.childForms
const toast = useToast()
const { onTablet } = useChildRights()

const date = ref(todayIso())
const query = ref('')
const dateError = ref('')
const chosen = ref<{ id: number; title: string } | null>(null)
const filling = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  date.value = todayIso()
  query.value = ''
  dateError.value = ''
})

interface Entry { id: number; name: string; note: string | null }
const entries = computed<Entry[]>(() => props.templates.map(template => ({ id: template.id, name: template.title, note: templatePath(template) || null })))
const shown = computed(() => searchTargets(entries.value, query.value))

function pick(entry: Entry) {
  if (!props.meeting && !isValidIsoDate(date.value)) {
    dateError.value = c.dateInvalid
    return
  }
  chosen.value = { id: entry.id, title: entry.name }
  open.value = false
  filling.value = true
}

const day = computed(() => props.meeting?.date ?? date.value)
const name = computed(() => `${props.child.master.firstName} ${props.child.master.lastName}`)
const source = computed(() => (chosen.value ? { url: templateFileUrl(chosen.value.id), title: chosen.value.title } : null))

/** The filled copy goes to the child's „Beobachtungen“ (the server checks the rights, the template and the meeting). */
async function save(pdf: Blob) {
  const template = chosen.value
  if (!template) return
  const body = new FormData()
  body.append('file', pdf, 'Beobachtung.pdf')
  body.append('templateId', String(template.id))
  if (props.meeting) body.append('parentMeetingId', String(props.meeting.id))
  else body.append('date', date.value)
  try {
    const { id } = await $fetch<{ id: number }>(`/api/children/${props.child.id}/form-pdfs`, { method: 'POST', body })
    toast.add({ title: c.pdfSaved, color: 'success' })
    emit('saved', id)
  }
  catch (error) {
    // The fill view shows the error and stays open with the input; the parent may re-read. A meeting someone else
    // linked meanwhile takes no PDF at all, so the view closes (the error says the meeting has an item already).
    emit('failed', error)
    if (errorCode(error) === 'child_form_meeting_taken') filling.value = false
    throw error
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="meeting ? c.fillPdf : c.pdfPickTitle" :description="meeting?.headline ?? name">
    <template #body>
      <div class="space-y-3">
        <UFormField v-if="!meeting" :label="c.date" required>
          <DateTextInput v-model="date" :label="c.date" size="lg" class="w-full" required />
        </UFormField>
        <p v-else class="text-sm text-gray-600">{{ c.fillPdfHint }}</p>
        <p v-if="dateError" class="text-sm text-red-600" role="alert">{{ dateError }}</p>
        <p v-if="!templates.length" class="text-sm text-gray-600">{{ de.pdfFill.noTemplates }}</p>
        <template v-else>
          <UInput v-model="query" icon="i-lucide-search" class="w-full" :placeholder="de.pdfFill.search.template" :aria-label="de.pdfFill.search.template" />
          <p v-if="!shown.length" class="text-sm text-gray-500">{{ de.pdfFill.noMatch }}</p>
          <ul v-else class="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg ring-1 ring-gray-200">
            <li v-for="entry in shown" :key="entry.id">
              <button type="button" class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 focus-visible:bg-sky-50 focus-visible:outline-none" @click="pick(entry)">
                <span class="min-w-0 flex-1 truncate font-medium">{{ entry.name }}</span>
                <span v-if="entry.note" class="shrink-0 text-xs text-gray-500">{{ entry.note }}</span>
              </button>
            </li>
          </ul>
        </template>
      </div>
    </template>
  </UModal>

  <PdfFillDialog
    v-if="filling && source" v-model:open="filling" :source="source" :subtitle="c.pdfSubtitle(name, formatDate(day))" :no-print="onTablet"
    :submit="{ label: de.pdfFill.save, icon: 'i-lucide-save', handler: save }"
  />
</template>
