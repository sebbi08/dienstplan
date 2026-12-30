<script setup lang="ts">
import { CERTIFICATE_LETTER, CERTIFICATE_OCCASIONS, certificateContext, type CertificateLetterFields } from '#shared/domain/certificateLetter'
import { todayIso } from '#shared/domain/dates'
import {
  finalLetter, hasHandChanges, letterViews, startLetterEntries, type LetterEntry, type LetterSheetData,
} from '#shared/domain/letterTexts'
import type { CertificateLetterDraftDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * „Führungszeugnis anfordern“ (Leitung and Träger, office only): the letter for the Meldebehörde, for an employee filled
 * from the record as far as the viewer may see it, for a new person (`employeeId` left out) typed. Below the fields the
 * letter as it prints with every text changeable (LetterEditor), printed from here (LetterPrint). What is typed stays in
 * this window: it is sent nowhere, stored nowhere and gone once the window closes.
 */
const props = defineProps<{ employeeId?: number }>()
const open = defineModel<boolean>('open', { required: true })
const t = de.careFees.certificate
const toast = useToast()
const confirm = useConfirm()

const draft = ref<CertificateLetterDraftDto | null>(null)
const loadError = ref<unknown>(null)
const emptyForm = (): CertificateLetterFields => ({
  occasion: 'new', name: '', birthDate: '', address: '', job: '', facility: '', place: '', letterDate: '', signer: '',
})
const form = reactive<CertificateLetterFields>(emptyForm())
/** The form as the draft filled it. */
const filled = shallowRef<CertificateLetterFields>(emptyForm())
const entries = ref<LetterEntry[]>([])
const fits = ref(true)

async function load() {
  draft.value = null
  loadError.value = null
  try {
    const value = await $fetch<CertificateLetterDraftDto>(
      props.employeeId === undefined ? '/api/certificate-letter' : `/api/employees/${props.employeeId}/certificate-letter`,
    )
    const { facility, place, signer, letterDate, person } = value
    filled.value = {
      occasion: person ? 'renewal' : 'new', name: person?.name ?? '', birthDate: person?.birthDate ?? '', address: person?.address ?? '', job: person?.job ?? '', facility, place, signer, letterDate,
    }
    Object.assign(form, filled.value)
    entries.value = startLetterEntries(value.template, CERTIFICATE_LETTER)
    draft.value = value
  }
  catch (error) {
    loadError.value = error
  }
}
watch(open, (value) => { if (value) load() }, { immediate: true })

/** What the record did not give and is not typed yet. */
const missing = computed(() => (props.employeeId === undefined
  ? ''
  : [
      ...(draft.value?.person?.fullName === false && form.name === filled.value.name ? [t.name] : []),
      ...(['birthDate', 'address', 'job'] as const).filter(field => !filled.value[field] && !form[field].trim()).map(field => t[field]),
    ].join(', ')))

const context = computed(() => (draft.value ? certificateContext(form, draft.value.layout) : null))
const sheet = computed<LetterSheetData | null>(() => (context.value
  ? { ...finalLetter(entries.value, context.value), margins: context.value.layout.margins }
  : null))
/** Texts changed by hand whose fields have changed since. */
const toCheck = computed(() => (context.value ? letterViews(entries.value, context.value).filter(view => view.outdated).length : 0))

const changed = () => !!draft.value && (!sameValue({ ...form }, filled.value) || hasHandChanges(entries.value, draft.value.template))
let closing = false
async function setOpen(value: boolean) {
  if (value || closing) return
  closing = true
  if (!changed() || await confirm(t.closeConfirm, { confirmLabel: t.close })) open.value = false
  closing = false
}

/**
 * The letter being printed. It stays until something is changed or the window closes: some mobile browsers open their
 * print view only after window.print() has returned.
 */
const printed = shallowRef<LetterSheetData | null>(null)
watch([sheet, open], () => { printed.value = null })
const fields = useTemplateRef<HTMLFormElement>('fields')
const printing = ref(false)
async function print() {
  // A half-typed date would silently be missing in the letter: its field says so.
  if (!sheet.value || !fields.value?.reportValidity()) return
  printing.value = true
  try {
    // Only the entry in the Zugriffsprotokoll; the letter itself is not sent.
    if (props.employeeId !== undefined) await $fetch(`/api/employees/${props.employeeId}/certificate-letter`, { method: 'POST' })
    printed.value = sheet.value
    await nextTick()
    await document.fonts?.ready
    window.print()
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    printing.value = false
  }
}

const occasionItems = CERTIFICATE_OCCASIONS.map(value => ({ value, label: t.occasions[value] }))
</script>

<template>
  <UModal :open="open" :title="t.title" :ui="{ content: 'sm:max-w-6xl' }" @update:open="setOpen">
    <template #body>
      <div class="space-y-4 text-sm">
        <p class="text-gray-600">{{ t.intro }}</p>
        <p v-if="loadError" class="text-red-700" role="alert">{{ errorMessage(loadError) }}</p>
        <template v-if="draft && context">
          <p v-if="missing" class="rounded bg-amber-50 p-2 text-amber-900" role="status">{{ t.missing(missing) }}</p>
          <form ref="fields" class="grid gap-3 sm:grid-cols-2" autocomplete="off" @submit.prevent>
            <UFormField :label="t.occasion"><USelect v-model="form.occasion" :items="occasionItems" class="w-full" /></UFormField>
            <UFormField :label="t.name"><UInput v-model="form.name" maxlength="200" class="w-full" /></UFormField>
            <UFormField :label="t.birthDate"><DateTextInput v-model="form.birthDate" :label="t.birthDate" :max="todayIso()" /></UFormField>
            <UFormField :label="t.job"><UInput v-model="form.job" maxlength="200" :placeholder="t.jobPlaceholder" class="w-full" /></UFormField>
            <UFormField :label="t.address"><UTextarea v-model="form.address" :rows="2" maxlength="300" autoresize class="w-full" /></UFormField>
            <UFormField :label="t.facility"><UInput v-model="form.facility" maxlength="300" class="w-full" /></UFormField>
            <UFormField :label="t.place"><UInput v-model="form.place" maxlength="300" class="w-full" /></UFormField>
            <UFormField :label="t.letterDate" :help="t.letterDateHint"><DateTextInput v-model="form.letterDate" :label="t.letterDate" /></UFormField>
            <UFormField :label="t.signer"><UInput v-model="form.signer" maxlength="300" class="w-full" /></UFormField>
          </form>

          <section class="space-y-3 border-t border-gray-200 pt-4">
            <h3 class="font-medium">{{ t.letter }}</h3>
            <MoreHint class="text-xs text-gray-600" :text="t.letterHint" :more="t.letterHintMore" />
            <LetterEditor v-model="entries" v-model:fits="fits" :context="context" :outdated-text="t.outdated" />
          </section>
          <p v-if="!fits" class="rounded bg-red-50 p-2 font-medium text-red-800" role="alert">{{ de.careFees.dialog.tooLong }}</p>
          <p v-if="toCheck" class="rounded bg-amber-50 p-2 text-amber-900" role="status">{{ de.careFees.dialog.checkTexts(toCheck) }}</p>
        </template>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <p class="basis-full text-right text-xs text-gray-600">{{ draft && !form.name.trim() ? t.nameMissing : t.printHint }}</p>
          <UButton color="neutral" variant="ghost" class="min-h-11" :label="de.common.cancel" @click="setOpen(false)" />
          <UButton class="min-h-11" icon="i-lucide-printer" :label="t.print" :loading="printing" :disabled="!draft || !fits || !form.name.trim()" @click="print" />
        </div>
      </div>
      <LetterPrint v-if="printed" :sheet="printed" :title="t.printTitle" />
    </template>
  </UModal>
</template>
