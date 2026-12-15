<script setup lang="ts">
import type { PrivacyNotice } from '#shared/domain/privacyNotice'
import { DEFAULT_PRIVACY_NOTICE_LABEL, PRIVACY_NOTICE_LABEL_MAX, PRIVACY_NOTICE_URL_MAX } from '#shared/domain/privacyNotice'
import { PRIVACY_TEMPLATE_KINDS } from '#shared/domain/privacyTemplates'
import { de } from '~/locales/de'
import { privacyPrintPath } from '~/utils/privacyPrint'

/**
 * „Datenschutz & Löschen“ → Datenschutzhinweise (the Träger, settings.retention; one for all facilities): the link to
 * the Träger's privacy notice – shown on the login page, the tablet's start page and in the menu once an address is set
 * (https only, the server checks it) – and the print templates of the Datenschutzinformation (Art. 13 DSGVO) for parents,
 * staff, applicants and info visits, each in a new tab, filled with the active facility's retention periods, and the
 * draft of the Verzeichnis der Verarbeitungstätigkeiten (Art. 30 DSGVO).
 */
const t = de.privacyNotice
const { data, refresh } = await useFetch<PrivacyNotice>('/api/privacy-notice', { key: 'privacy-notice-settings' })
const form = reactive({ url: '', label: '' })
watch(data, (value) => {
  if (!value) return
  form.url = value.url ?? ''
  // The default text is not stored as the Träger's own.
  form.label = value.label === DEFAULT_PRIVACY_NOTICE_LABEL ? '' : value.label
}, { immediate: true })
const stored = computed(() => ({ url: data.value?.url ?? '', label: data.value?.label === DEFAULT_PRIVACY_NOTICE_LABEL ? '' : data.value?.label ?? '' }))
const dirty = useDirty(() => !!data.value && (form.url.trim() !== stored.value.url || form.label.trim() !== stored.value.label))

const { busy, guard } = useBusy()
const act = useAction(async () => {
  // The layout's and the login page's link read the same address.
  await Promise.all([refresh(), refreshNuxtData('privacy-notice')])
})
const save = () => guard(async () => {
  if (!dirty.value) return false
  return act(async () => {
    await $fetch('/api/privacy-notice', { method: 'PUT', body: { url: form.url, label: form.label } })
  }, de.common.saved)
})
</script>

<template>
  <div class="space-y-4">
    <section class="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ t.linkTitle }}</h2>
      <MoreHint class="text-sm text-gray-600" :text="t.linkHint" :more="t.linkHintMore" />
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="save">
        <UFormField :label="t.url" class="w-full sm:w-96">
          <UInput v-model="form.url" type="url" inputmode="url" :maxlength="PRIVACY_NOTICE_URL_MAX" :placeholder="t.urlPlaceholder" class="w-full" />
        </UFormField>
        <UFormField :label="t.label" class="w-full sm:w-64">
          <UInput v-model="form.label" :maxlength="PRIVACY_NOTICE_LABEL_MAX" :placeholder="t.labelPlaceholder" class="w-full" />
        </UFormField>
        <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !dirty" />
      </form>
    </section>

    <section class="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ t.templatesTitle }}</h2>
      <MoreHint class="text-sm text-gray-600" :text="t.templatesHint" :more="t.templatesHintMore" />
      <ul class="space-y-1 text-sm">
        <li v-for="kind in PRIVACY_TEMPLATE_KINDS" :key="kind">
          <NuxtLink :to="privacyPrintPath(kind)" target="_blank" class="inline-flex items-center gap-1.5 font-medium text-sky-700 hover:underline">
            <UIcon name="i-lucide-printer" class="size-4" aria-hidden="true" />{{ t.templates[kind] }}
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section class="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ t.recordsTitle }}</h2>
      <MoreHint class="text-sm text-gray-600" :text="t.recordsHint" :more="t.recordsHintMore" />
      <NuxtLink :to="privacyPrintPath('records')" target="_blank" class="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline" data-testid="privacy-records-link">
        <UIcon name="i-lucide-printer" class="size-4" aria-hidden="true" />{{ t.recordsOpen }}
      </NuxtLink>
    </section>
  </div>
</template>
