<script setup lang="ts">
import type { ChildFormDto } from '#shared/types/api'
import { childSheet } from '~/utils/forms'

/**
 * The printout of a child's observation form (A4 portrait): the child and the meeting data as header, signature lines
 * for the educator and the parents. With the own account only for Leitung and Träger (the middleware keeps Mitarbeiter
 * accounts away); at the tablet while a person has unlocked it, with that person's rights and the unlock bar (the route
 * answers 404 to whoever may not see the form and logs every print).
 */
definePageMeta({ layout: false })
// The app-wide print rule sets A4 landscape; the form is portrait like the paper one, so its rule must win.
useHead({ style: [{ innerHTML: '@page { size: A4 portrait !important; margin: 12mm !important; }' }] })

const route = useRoute()
const { data, error } = await useFetch<ChildFormDto>(`/api/child-forms/${Number(route.params.formId)}`, { query: { print: '1' } })
useHead({ title: () => data.value?.title ?? '' })
</script>

<template>
  <div>
    <TerminalTabletPrintBar />
    <FormsFormPrint :sheet="data ? childSheet(data) : null" :error="error" />
  </div>
</template>
