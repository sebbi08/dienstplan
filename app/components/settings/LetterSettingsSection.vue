<script setup lang="ts">
import {
  LETTER_ITEMS, LETTER_MARGIN_MAX, LETTER_MARGIN_MIN, LETTER_TEXT_MAX, letterFootLines, letterHeadLines, letterInlineLine,
} from '#shared/domain/careFees'
import type { LetterSettingsDto, LetterSettingsInput } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * Einstellungen → Einrichtung → „Briefe“ (Leitung and Träger, settings.facility; „Einstellungen für“ applies): the
 * texts the letters to parents may show, which of them go into the Kopf, the Absenderzeile and the Fußzeile and in
 * which order, the place and the signer, and the margins of the text area. Used by the Betreuungskosten-Bescheinigung
 * (and meant for further letters).
 */
const t = de.careFees.letters
const { data, refresh } = await useFetch<LetterSettingsDto>('/api/letter-settings', { key: 'settings-letters' })
const { busy, run } = useBusyAction(refresh)

const emptyForm = (): LetterSettingsInput => ({
  name: '', address: '', phone: '', email: '', website: '', bank: '', iban: '', bic: '', extra: '', place: '', signer: '',
  headItems: [], senderItems: [], footItems: [], margins: { top: 50, bottom: 40, left: 25, right: 20 },
})
const form = reactive<LetterSettingsInput>(emptyForm())
const toForm = (value: LetterSettingsDto): LetterSettingsInput => ({
  name: value.name, address: value.address, phone: value.phone, email: value.email, website: value.website, bank: value.bank,
  iban: value.iban, bic: value.bic, extra: value.extra, place: value.place, signer: value.signer, headItems: [...value.headItems],
  senderItems: [...value.senderItems], footItems: [...value.footItems], margins: { ...value.margins },
})
watch(data, (value) => { if (value) Object.assign(form, toForm(value)) }, { immediate: true })

const dirty = useDirty(() => !!data.value && (!data.value.saved || JSON.stringify(form) !== JSON.stringify(toForm(data.value))))
const marginKeys = ['top', 'bottom', 'left', 'right'] as const
const marginLabels = { top: t.marginTop, bottom: t.marginBottom, left: t.marginLeft, right: t.marginRight }
const marginsValid = computed(() => marginKeys.every((key) => {
  const value = Number(form.margins[key])
  return Number.isInteger(value) && value >= LETTER_MARGIN_MIN && value <= LETTER_MARGIN_MAX
}))
const save = () => dirty.value && marginsValid.value && run(() => $fetch('/api/letter-settings', {
  method: 'PUT', body: { ...form, margins: Object.fromEntries(marginKeys.map(key => [key, Number(form.margins[key])])) },
}), de.common.saved)

const preview = computed(() => ({
  head: letterHeadLines(form.headItems, form),
  sender: letterInlineLine(form.senderItems, form),
  foot: letterFootLines(form.footItems, form),
}))
const singleLine = LETTER_ITEMS.filter(item => item !== 'address')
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

      <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !dirty || !marginsValid" />
    </form>
  </section>
</template>
