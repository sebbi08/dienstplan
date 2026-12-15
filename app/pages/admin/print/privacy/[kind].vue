<script setup lang="ts">
import { isPrivacyPrintKind, privacyDocument } from '#shared/domain/processingRecords'
import { PRIVACY_TEMPLATE_HINT, type PrivacyTemplate, type PrivacyTemplateFacts } from '#shared/domain/privacyTemplates'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * Mehr → Datenschutz & Löschen → Datenschutzhinweise → a template of the Datenschutzinformation (Art. 13 DSGVO) for
 * parents, staff, applicants or info visits (the Träger, settings.retention): built from shared/domain/privacyTemplates.ts
 * with what the installation knows – the facility's name and retention periods, the Löschfrist of the child records, the
 * link to the privacy notice – the rest left as [Platzhalter]. The hint on top (printed as well) says it is a template to
 * adapt, no legal advice. The kind `records` is the draft of the Verzeichnis der Verarbeitungstätigkeiten (Art. 30 DSGVO,
 * shared/domain/processingRecords.ts) with the same hint. Nothing is stored; „PDF herunterladen“ renders this page.
 */
definePageMeta({ layout: false })
useHead({ style: [{ innerHTML: '@page { size: A4 portrait !important; margin: 15mm !important; } @media print { html { font-size: 12.5px !important; } }' }] })

const route = useRoute()
const kind = computed(() => (isPrivacyPrintKind(route.params.kind) ? route.params.kind : null))
const { data: facts, error } = await useFetch<PrivacyTemplateFacts>('/api/privacy-templates')
const template = computed<PrivacyTemplate | null>(() => (kind.value && facts.value ? privacyDocument(kind.value, facts.value) : null))
useHead({ title: () => template.value?.title ?? de.privacy.title })
const t = de.privacyNotice
</script>

<template>
  <div class="mx-auto max-w-3xl bg-white p-6 text-gray-900 print:max-w-none print:p-0">
    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <p v-else-if="!kind" class="text-red-700">{{ t.unknownKind }}</p>
    <article v-else-if="template" class="space-y-4">
      <div class="flex flex-wrap items-baseline gap-3">
        <h1 class="text-2xl font-semibold">{{ template.title }}</h1>
        <PrintActions :file-name="template.title" />
      </div>
      <p class="rounded border-2 border-amber-400 bg-amber-50 p-3 font-semibold text-amber-900" data-testid="privacy-template-hint">
        {{ PRIVACY_TEMPLATE_HINT }}
      </p>
      <p class="text-gray-700">{{ template.audience }}</p>
      <section v-for="section in template.sections" :key="section.heading" class="break-inside-avoid-page space-y-1.5">
        <h2 class="text-lg font-semibold">{{ section.heading }}</h2>
        <p v-for="(paragraph, index) in section.paragraphs" :key="index">{{ paragraph }}</p>
        <ul v-if="section.items?.length" class="list-disc space-y-1 pl-6">
          <li v-for="(item, index) in section.items" :key="index">{{ item }}</li>
        </ul>
      </section>
      <p class="text-xs text-gray-500 print:hidden">{{ t.printedFor(facts?.facilityName ?? '') }}</p>
    </article>
  </div>
</template>
