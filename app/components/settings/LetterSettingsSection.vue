<script setup lang="ts">
import { CERTIFICATE_LETTER, CERTIFICATE_OCCASIONS, certificateContext, exampleCertificateFields, type CertificateOccasion } from '#shared/domain/certificateLetter'
import {
  DEFAULT_LETTER_MARGINS, LETTER_ITEMS, LETTER_MARGIN_MAX, LETTER_MARGIN_MIN, LETTER_TEXT_MAX, letterFootLines, letterHeadLines, letterInlineLine,
} from '#shared/domain/careFees'
import {
  CARE_FEE_LETTER, cleanLetterText, exampleLetterContent, EXAMPLE_LETTER_CHILD, letterTemplateProblem, originalLetterTemplate, type ExampleMeals,
  type LetterDefinition, type LetterTemplateLine,
} from '#shared/domain/letterTexts'
import type { LetterSettingsDto, LetterSettingsInput } from '#shared/types/api'
import { de } from '~/locales/de'
import { letterProblemText } from '~/utils/errors'

/**
 * Einstellungen → Einrichtung → „Briefe“ (Leitung and Träger, settings.facility; „Einstellungen für“ applies): the
 * texts the letters may show, which of them go into the Kopf, the Absenderzeile and the Fußzeile and in
 * which order, the place and the signer, and the margins of the text area. Used by the Betreuungskosten-Bescheinigung
 * and „Führungszeugnis anfordern“, whose standard texts are changed here as well (LetterTemplateEditor; null = the
 * original text).
 */
const t = de.careFees.letters
const { data, refresh } = await useFetch<LetterSettingsDto>('/api/letter-settings', { key: 'settings-letters' })
const { busy, run } = useBusyAction(refresh)

type Form = LetterSettingsInput & { careFeeTexts: LetterTemplateLine[] | null; certificateTexts: LetterTemplateLine[] | null }
const emptyForm = (): Form => ({
  name: '', address: '', phone: '', email: '', website: '', bank: '', iban: '', bic: '', extra: '', place: '', signer: '',
  headItems: [], senderItems: [], footItems: [], margins: { top: 50, bottom: 40, left: 25, right: 20 }, careFeeTexts: null, certificateTexts: null,
})
const form = reactive<Form>(emptyForm())
const toForm = (value: LetterSettingsDto): Form => ({
  name: value.name, address: value.address, phone: value.phone, email: value.email, website: value.website, bank: value.bank,
  iban: value.iban, bic: value.bic, extra: value.extra, place: value.place, signer: value.signer, headItems: [...value.headItems],
  senderItems: [...value.senderItems], footItems: [...value.footItems], margins: { ...value.margins }, careFeeTexts: value.careFeeTexts?.map(line => ({ ...line })) ?? null,
  certificateTexts: value.certificateTexts?.map(line => ({ ...line })) ?? null,
})
watch(data, (value) => { if (value) Object.assign(form, toForm(value)) }, { immediate: true })

const dirty = useDirty(() => !!data.value && (!data.value.saved || JSON.stringify(form) !== JSON.stringify(toForm(data.value))))
const marginKeys = ['top', 'bottom', 'left', 'right'] as const
const marginLabels = { top: t.marginTop, bottom: t.marginBottom, left: t.marginLeft, right: t.marginRight }
const marginsValid = computed(() => marginKeys.every((key) => {
  const value = Number(form.margins[key])
  return Number.isInteger(value) && value >= LETTER_MARGIN_MIN && value <= LETTER_MARGIN_MAX
}))
const toast = useToast()
/** The first text that cannot be saved (a misspelled placeholder …), as the server would refuse it. */
function problemOf(texts: LetterTemplateLine[] | null, letter: LetterDefinition) {
  const problem = texts && letterTemplateProblem(texts.map(line => ({ ...line, text: cleanLetterText(line.text) })), letter)
  return problem ? letterProblemText(problem) : null
}
const careFeeProblem = computed(() => problemOf(form.careFeeTexts, CARE_FEE_LETTER))
const certificateProblem = computed(() => problemOf(form.certificateTexts, CERTIFICATE_LETTER))
const textProblem = computed(() => careFeeProblem.value ?? certificateProblem.value)
function save() {
  if (!dirty.value || !marginsValid.value) return
  if (textProblem.value) toast.add({ title: textProblem.value, color: 'error' })
  else store()
}
const store = () => run(() => $fetch('/api/letter-settings', {
  method: 'PUT', body: { ...form, margins: Object.fromEntries(marginKeys.map(key => [key, Number(form.margins[key])])) },
}), de.common.saved)

const preview = computed(() => ({
  head: letterHeadLines(form.headItems, form),
  sender: letterInlineLine(form.senderItems, form),
  foot: letterFootLines(form.footItems, form),
}))
const singleLine = LETTER_ITEMS.filter(item => item !== 'address')

/** The Kopf, Absender, Fußzeile and margins as they are in the form now, for the letters of the examples. */
const layout = computed(() => ({
  headLines: preview.value.head, senderLine: preview.value.sender, footLines: preview.value.foot,
  margins: marginsValid.value ? { ...form.margins } : { ...DEFAULT_LETTER_MARGINS },
}))
const meals = ref<ExampleMeals>('included')
const mealsItems = (['included', 'onTop', 'none'] as const).map(value => ({ value, label: t.exampleMealsItems[value] }))
const careFeeExample = computed(() => ({
  content: exampleLetterContent(form.careFeeTexts ?? originalLetterTemplate(), meals.value, form.place, form.signer), child: EXAMPLE_LETTER_CHILD, layout: layout.value,
}))
const occasion = ref<CertificateOccasion>('new')
const occasionItems = CERTIFICATE_OCCASIONS.map(value => ({ value, label: de.careFees.certificate.occasions[value] }))
const certificateExample = computed(() => certificateContext(exampleCertificateFields(occasion.value, form.name, form.place, form.signer), layout.value))
</script>

<template>
  <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ t.title }}</h2>
    <MoreHint class="text-xs text-gray-500" :text="t.hint" :more="t.hintMore" />
    <p v-if="data && !data.saved" class="rounded bg-amber-50 p-2 text-xs text-amber-900">{{ t.notSaved }}</p>
    <form class="space-y-4" @submit.prevent="save">
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField v-for="item in singleLine" :key="item" :label="t.fields[item]">
          <UInput v-model="form[item]" :maxlength="LETTER_TEXT_MAX" class="w-full" />
        </UFormField>
        <UFormField :label="t.fields.address">
          <UTextarea v-model="form.address" :rows="3" :maxlength="LETTER_TEXT_MAX" autoresize class="w-full" />
        </UFormField>
        <div class="space-y-3">
          <UFormField :label="t.place"><UInput v-model="form.place" :maxlength="LETTER_TEXT_MAX" class="w-full" /></UFormField>
          <UFormField :label="t.signer"><UInput v-model="form.signer" :maxlength="LETTER_TEXT_MAX" class="w-full" /></UFormField>
        </div>
      </div>

      <p class="text-xs text-gray-500">{{ t.partsHint }}</p>
      <div class="grid gap-3 md:grid-cols-3">
        <SettingsLetterItemsPicker v-model="form.headItems" :label="t.head" />
        <SettingsLetterItemsPicker v-model="form.senderItems" :label="t.sender" />
        <SettingsLetterItemsPicker v-model="form.footItems" :label="t.foot" />
      </div>

      <fieldset class="space-y-1">
        <legend class="text-sm font-medium">{{ t.margins }}</legend>
        <div class="flex flex-wrap gap-3">
          <label v-for="key in marginKeys" :key="key" class="flex items-center gap-1 text-sm">
            {{ marginLabels[key] }}
            <input
              v-model.number="form.margins[key]" type="number" :min="LETTER_MARGIN_MIN" :max="LETTER_MARGIN_MAX" step="1"
              class="w-16 rounded border border-gray-300 px-1 py-0.5 text-right"
            > mm
          </label>
        </div>
        <p v-if="!marginsValid" class="text-xs text-red-700">{{ de.errors.letter_margin_invalid }}</p>
      </fieldset>

      <div class="space-y-1 rounded bg-gray-50 p-3 text-xs text-gray-700">
        <p class="font-medium">{{ t.preview }}</p>
        <p v-if="preview.head.length" class="text-right"><template v-for="(line, index) in preview.head" :key="index">{{ line }}<br></template></p>
        <p v-if="preview.sender" class="text-[10px] underline">{{ preview.sender }}</p>
        <p class="text-gray-400">…</p>
        <p v-for="(line, index) in preview.foot" :key="index" class="text-center text-[10px]">{{ line }}</p>
      </div>

      <SettingsLetterTextBlock :title="t.textTitle" :hint="t.textHint" :more="t.textHintMore" :own="form.careFeeTexts !== null" :problem="careFeeProblem" @restore="form.careFeeTexts = null">
        <LetterTemplateEditor v-model="form.careFeeTexts" :letter="CARE_FEE_LETTER" :context="careFeeExample" :notes="t.conditions" :example-title="t.example">
          <USelect v-model="meals" :items="mealsItems" class="w-52" :aria-label="t.exampleMeals" />
        </LetterTemplateEditor>
      </SettingsLetterTextBlock>
      <SettingsLetterTextBlock
        :title="t.certificate.textTitle" :hint="t.certificate.textHint" :more="t.certificate.textHintMore" :own="form.certificateTexts !== null" :problem="certificateProblem"
        @restore="form.certificateTexts = null"
      >
        <LetterTemplateEditor v-model="form.certificateTexts" :letter="CERTIFICATE_LETTER" :context="certificateExample" :notes="t.certificate.conditions" :example-title="t.certificate.example">
          <USelect v-model="occasion" :items="occasionItems" class="w-52" :aria-label="de.careFees.certificate.occasion" />
        </LetterTemplateEditor>
      </SettingsLetterTextBlock>

      <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !dirty || !marginsValid" />
    </form>
  </section>
</template>
