<script setup lang="ts">
import { ageOn } from '#shared/domain/children'
import { todayIso } from '#shared/domain/dates'
import type { ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { recordSectionId } from '~/utils/recordJump'

const route = useRoute()
const id = Number(route.params.id)
// An observation form with unsaved answers asks before the record is left (see useUnsavedGuard for the tablet lock).
useUnsavedGuard()
const { data: child, error, refresh } = await useFetch<ChildRecordDto>(`/api/children/${id}`)
/** The sections wait for this before they accept the next action. */
const reload = () => refresh()
const lookups = useChildLookups()
await lookups.ready

const age = computed(() => (child.value ? ageOn(child.value.master.birthDate, todayIso()) : null))
// „Kinderakte drucken“: only in the office, the tablet prints no child data.
const { onTablet, rights } = useChildRights()
const { can } = useCan()
const printOpen = ref(false)
// „Betreuungskosten-Bescheinigung“: Leitung and Träger (children.manage), only in the office; on a record with a
// Sperrvermerk only the Träger (as every change).
const careFeesOpen = ref(false)
const mayWriteCareFees = computed(() => !onTablet.value && rights.value?.isManager === true
  && (child.value?.restriction === null || child.value?.canRestrict === true))
/** A section's element: hidden while its section shows nothing (no gap), and not under the sticky bars after a jump. */
const sectionClass = 'empty:hidden scroll-mt-32'
</script>

<template>
  <div class="max-w-4xl space-y-4">
    <UButton color="neutral" variant="ghost" size="xs" icon="i-lucide-arrow-left" :label="de.children.back" to="/children" />
    <p v-if="error || !child" class="rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">{{ errorMessage(error) }}</p>
    <template v-else>
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold">{{ child.master.firstName }} {{ child.master.lastName }}</h1>
        <HelpLink topic="childRecord" class="self-center" />
        <span v-if="age" class="text-gray-600">{{ de.children.age(age.years, age.months) }}</span>
        <span v-if="child.master.admissionStatus === 'waitlist'" class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{{ de.children.admission.waitlist }}</span>
        <span v-else-if="child.status === 'planned'" class="rounded bg-gray-200 px-2 py-0.5 text-xs text-gray-700">{{ de.children.planned }}</span>
        <span v-else-if="child.status === 'archived'" class="rounded bg-gray-200 px-2 py-0.5 text-xs text-gray-700">{{ de.children.tabs.archive }}</span>
        <div v-if="!onTablet" class="ml-auto flex flex-wrap justify-end gap-2 self-center">
          <UButton
            v-if="mayWriteCareFees" color="neutral" variant="outline" icon="i-lucide-receipt-euro" :label="de.careFees.dialog.button" @click="careFeesOpen = true"
          />
          <UButton color="neutral" variant="outline" icon="i-lucide-printer" :label="de.childPrint.button" @click="printOpen = true" />
        </div>
      </div>
      <ChildrenChildPrintDialog v-if="!onTablet" v-model:open="printOpen" :child-id="child.id" />
      <ChildrenCareFeeDialog v-if="mayWriteCareFees" v-model:open="careFeesOpen" :child-id="child.id" />

      <p v-if="child.status === 'archived'" class="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">{{ de.childLifecycle.archived }}</p>
      <!-- Sperrvermerk (Art. 18 DSGVO): the banner for everyone who still sees the record, the switch for the Träger. -->
      <RestrictionBanner :restriction="child.restriction" :can-restrict="child.canRestrict && !onTablet" :url="`/api/children/${child.id}/restriction`" kind="child" :reload="reload" />
      <ChildrenChildImportantBox :child="child" />
      <!-- „Verschiebe-Protokoll“ of a record moved to or from another facility; never at the tablet. -->
      <ChildrenChildMovesSection v-if="!onTablet" :child-id="child.id" />
      <!-- The jump bar to the sections below; each sits in an element `recordSectionId(key)` (empty ones are hidden). -->
      <ChildrenChildRecordJumpBar />
      <div :id="recordSectionId('master')" :class="sectionClass"><ChildrenChildMasterForm :child="child" :lookups="lookups" :reload="reload" /></div>
      <div :id="recordSectionId('contacts')" :class="sectionClass"><ChildrenChildContactsSection :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('health')" :class="sectionClass"><ChildrenChildHealthForm :child="child" :reload="reload" /></div>
      <!-- „Familie“: only when the server sends it (Leitung and Träger in the office). -->
      <div :id="recordSectionId('family')" :class="sectionClass"><ChildrenChildFamilySection v-if="child.family" :child="child" :family="child.family" :reload="reload" /></div>
      <!-- „Bankdaten“: with the right of its own (children.bank), never at the tablet; loaded only when opened. -->
      <div :id="recordSectionId('bank')" :class="sectionClass"><ChildrenChildBankSection v-if="!onTablet && can('children.bank')" :key="child.id" :child="child" /></div>
      <div :id="recordSectionId('notes')" :class="sectionClass"><ChildrenChildNotesSection :child="child" :lookups="lookups" :reload="reload" /></div>
      <div :id="recordSectionId('consents')" :class="sectionClass"><ChildrenChildConsentsForm :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('documents')" :class="sectionClass"><ChildrenChildDocumentsSection :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('development')" :class="sectionClass"><ChildrenChildDevelopmentDocSection :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('meetings')" :class="sectionClass"><ChildrenChildMeetingsSection :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('forms')" :class="sectionClass"><ChildrenChildFormsSection :child="child" :reload="reload" /></div>
      <div :id="recordSectionId('accidents')" :class="sectionClass"><ChildrenChildAccidentsSection :child="child" /></div>
      <div :id="recordSectionId('lifecycle')" :class="sectionClass"><ChildrenChildLifecycleSection :child="child" :reload="reload" /></div>
    </template>
  </div>
</template>
