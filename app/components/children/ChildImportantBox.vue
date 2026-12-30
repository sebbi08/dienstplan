<script setup lang="ts">
import { callOrder } from '#shared/domain/callOrder'
import type { ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { beforeParentsText, telHref } from '~/utils/children'

/**
 * "Wichtig" at the top of the record: contact bans (red), allergies, Gesundheitshinweise, medications, whom to call on which
 * number, one after the other (by "Anrufen als Nr.", then the parents' other numbers; see `callOrder`), and the Kinderarzt with the phone and the Krankenkasse.
 */
const props = defineProps<{ child: ChildRecordDto }>()

const bans = computed(() => props.child.contacts.filter(contact => contact.contactBan))
const allergies = computed(() => props.child.health.allergies.trim())
const healthNotes = computed(() => props.child.health.healthNotes.trim())
const medications = computed(() => props.child.health.medications.trim())
const pediatrician = computed(() => ({ name: props.child.health.pediatricianName.trim(), phone: props.child.health.pediatricianPhone.trim() }))
const healthInsurance = computed(() => props.child.health.healthInsurance.trim())
const emergency = computed(() => callOrder(props.child.contacts))
/** Somebody else is called before a parent without an entry. */
const beforeParents = computed(() => beforeParentsText(props.child.contacts))
const empty = computed(() => !bans.value.length && !allergies.value && !healthNotes.value && !medications.value && !emergency.value.length
  && !pediatrician.value.name && !pediatrician.value.phone && !healthInsurance.value)
</script>

<template>
  <section class="space-y-3 rounded-lg border-2 border-amber-300 bg-amber-50 p-4">
    <h2 class="flex items-center gap-2 font-semibold"><UIcon name="i-lucide-triangle-alert" class="size-5 text-amber-600" />{{ de.children.important }}</h2>
    <p v-if="empty" class="text-sm text-gray-600">{{ de.children.noImportant }}</p>

    <ul v-if="bans.length" class="space-y-1">
      <li v-for="ban in bans" :key="ban.id" class="flex items-start gap-2 rounded bg-red-100 px-3 py-2 text-sm font-medium text-red-800">
        <UIcon name="i-lucide-ban" class="mt-0.5 size-4 shrink-0" />
        <span>{{ de.children.contactBan }}: {{ ban.name }} – {{ ban.contactBanNote }}</span>
      </li>
    </ul>

    <div v-if="allergies" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.allergies }}</h3>
      <p class="whitespace-pre-line">{{ allergies }}</p>
    </div>

    <div v-if="healthNotes" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.healthNotes }}</h3>
      <p class="whitespace-pre-line">{{ healthNotes }}</p>
    </div>

    <div v-if="medications" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.medications }}</h3>
      <p class="whitespace-pre-line">{{ medications }}</p>
    </div>

    <div v-if="emergency.length" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.emergencyContacts }}</h3>
      <ol class="space-y-1">
        <li v-for="({ contact, phone, number }, index) in emergency" :key="`${contact.id}-${phone}`" class="flex flex-wrap items-baseline gap-x-3">
          <span>
            <span class="font-medium">{{ index + 1 }}. {{ contact.name }}<template v-if="contact.relation"> ({{ contact.relation }})</template></span>
            – {{ phone === null ? de.children.noPhone : de.children.phoneNames[phone] }}
          </span>
          <a v-if="telHref(number)" :href="telHref(number)" class="text-sky-700 hover:underline">{{ number }}</a>
          <span v-else-if="number">{{ number }}</span>
        </li>
      </ol>
      <p v-if="beforeParents" class="mt-1 flex items-start gap-2 text-amber-900">
        <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0 text-amber-600" />{{ beforeParents }}
      </p>
    </div>

    <div v-if="pediatrician.name || pediatrician.phone" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.pediatrician }}</h3>
      <p class="flex flex-wrap items-baseline gap-x-3">
        <span v-if="pediatrician.name" class="font-medium">{{ pediatrician.name }}</span>
        <a v-if="telHref(pediatrician.phone)" :href="telHref(pediatrician.phone)" class="text-sky-700 hover:underline" :title="de.children.fields.pediatricianPhone">{{ pediatrician.phone }}</a>
        <span v-else-if="pediatrician.phone">{{ pediatrician.phone }}</span>
      </p>
    </div>

    <div v-if="healthInsurance" class="text-sm">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.fields.healthInsurance }}</h3>
      <p>{{ healthInsurance }}</p>
    </div>
  </section>
</template>
