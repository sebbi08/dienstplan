<script setup lang="ts">
import { de } from '~/locales/de'
import { onboardingPersonLabel } from '~/utils/onboarding'

/** „Ansprechperson / Pat*in“ (0 = none) and „Geplantes Abschlussgespräch“ ('' = none), when starting and later. */
const props = defineProps<{ people: { id: number; name: string; noAccess?: boolean }[] }>()
const mentorId = defineModel<number>('mentorId', { required: true })
const closingTalkOn = defineModel<string>('closingTalkOn', { required: true })
const t = de.onboarding.head
const items = computed(() => [{ value: 0, label: t.noMentor }, ...props.people.map(person => ({ value: person.id, label: onboardingPersonLabel(person) }))])
</script>

<template>
  <div class="grid gap-3 sm:grid-cols-2">
    <UFormField :label="t.mentor" :help="t.mentorHint">
      <USelectMenu v-model="mentorId" :items="items" value-key="value" class="w-full" :search-input="{ placeholder: de.onboarding.sign.searchPerson }" />
    </UFormField>
    <UFormField :label="t.closingTalk">
      <DateTextInput v-model="closingTalkOn" :label="t.closingTalk" class="w-full" />
    </UFormField>
  </div>
</template>
