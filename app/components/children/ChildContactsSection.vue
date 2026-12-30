<script setup lang="ts">
import type { ChildContactDto, ChildContactInput, ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { contactDetailRows, orNull, phonesOf, renamesContact, telHref } from '~/utils/children'
import { numberOrNull } from '~/utils/numberField'
import type { RowAction } from '~/utils/rowActions'
import { RESTRICTED_TINT } from '~/utils/visibility'

/**
 * Contact persons (Bezugspersonen): add, change, delete and re-order (the order is kept, emergency ranks are separate;
 * ▲/▼ after „Reihenfolge ändern“).
 */
/** `reload` re-reads the record; the busy flag stays on until it is done, so the next action works on fresh data. */
const props = defineProps<{ child: ChildRecordDto; reload: () => Promise<unknown> }>()
// One request at a time: no double submit, and moves cannot race each other (the next one waits for the reloaded order).
const { busy, run } = useBusyAction(() => props.reload())
const confirm = useConfirm()
const { onTablet } = useChildRights()
/** Anrede, Anschrift, Geburtsdatum …: Leitung and Träger in the office, as „Familie“ (the server sends them to nobody else). */
const showDetails = computed(() => props.child.family !== null)

const open = ref(false)
const editingId = ref<number | null>(null)
/** The name of the edited person as it was ('' for a new one): another name asks whether another person is meant. */
const nameBefore = ref('')
const emptyForm = () => ({
  name: '', relation: '', phoneHome: '', phoneMobile: '', phoneWork: '', email: '', isGuardian: false, mayPickUp: false,
  emergencyRank: '', contactBan: false, contactBanNote: '', note: '',
  salutation: '', title: '', address: '', birthDate: '', denomination: '', nationality: '', occupation: '',
})
const form = reactive(emptyForm())

function openNew() {
  editingId.value = null
  nameBefore.value = ''
  Object.assign(form, emptyForm())
  open.value = true
}
function openEdit(contact: ChildContactDto) {
  editingId.value = contact.id
  nameBefore.value = contact.name
  Object.assign(form, emptyForm(), { ...contact, emergencyRank: String(contact.emergencyRank ?? ''), birthDate: contact.birthDate ?? '' })
  open.value = true
}

/** A ban excludes pick-up and emergency contact (the server refuses the combination). */
function onBan(banned: boolean) {
  form.contactBan = banned
  if (banned) {
    form.mayPickUp = false
    form.emergencyRank = ''
  }
}

function payload(): ChildContactInput {
  return {
    name: form.name, relation: form.relation, phoneHome: form.phoneHome, phoneMobile: form.phoneMobile, phoneWork: form.phoneWork,
    email: form.email,
    isGuardian: form.isGuardian, mayPickUp: form.mayPickUp, emergencyRank: numberOrNull(form.emergencyRank),
    contactBan: form.contactBan, contactBanNote: form.contactBan ? form.contactBanNote : '', note: form.note,
    ...(showDetails.value && {
      salutation: form.salutation, title: form.title, address: form.address, birthDate: orNull(form.birthDate), denomination: form.denomination,
      nationality: form.nationality, occupation: form.occupation,
    }),
  }
}

async function save() {
  const request = editingId.value === null
    ? () => $fetch<unknown>(`/api/children/${props.child.id}/contacts`, { method: 'POST', body: payload() })
    : () => $fetch<unknown>(`/api/child-contacts/${editingId.value}`, { method: 'PUT', body: payload() })
  if (await run(request, de.common.saved)) open.value = false
}

async function remove(contact: ChildContactDto) {
  if (await confirm(de.children.confirmDeleteContact)) run(() => $fetch<unknown>(`/api/child-contacts/${contact.id}`, { method: 'DELETE' }), de.common.deleted)
}

function move(index: number, delta: -1 | 1) {
  const ids = props.child.contacts.map(contact => contact.id)
  const [id] = ids.splice(index, 1)
  ids.splice(index + delta, 0, id!)
  run(() => $fetch<unknown>(`/api/children/${props.child.id}/contacts/order`, { method: 'POST', body: { ids } }))
}

/** The ▲/▼ show only while „Reihenfolge ändern“ is on (as in the list of Mitarbeiter). */
const reordering = ref(false)
/** „Bearbeiten“ and „Löschen“ as icons from 640 px; on phones „Bearbeiten“ and „⋯“. */
const actionsOf = (contact: ChildContactDto): RowAction[] => [
  { key: 'edit', label: de.common.edit, icon: 'i-lucide-pencil', variant: 'ghost', iconOnly: true, disabled: busy.value, onClick: () => openEdit(contact) },
  {
    key: 'delete', label: de.common.delete, icon: 'i-lucide-trash-2', color: 'error', variant: 'ghost', iconOnly: true, disabled: busy.value,
    onClick: () => remove(contact),
  },
]

const f = de.children.fields
</script>

<template>
  <ChildrenChildSection :title="de.children.sections.contacts" :stamp="child.stamps.contacts" :can-edit="false">
    <template v-if="child.canEdit" #actions>
      <UButton
        v-if="child.contacts.length > 1" size="xs" color="neutral" :variant="reordering ? 'solid' : 'outline'"
        :icon="reordering ? 'i-lucide-check' : 'i-lucide-arrow-up-down'" :label="reordering ? de.common.reorderDone : de.common.reorder"
        :aria-pressed="reordering" @click="reordering = !reordering"
      />
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-plus" :label="de.children.addContact" @click="openNew" />
    </template>

    <template #banner><ChildrenReviewBanner :child="child" section="contacts" :reload="reload" /></template>

    <p v-if="!child.contacts.length" class="text-sm text-gray-500">{{ de.children.noContacts }}</p>
    <ul v-else class="divide-y divide-gray-100">
      <li v-for="(contact, index) in child.contacts" :key="contact.id" class="flex flex-wrap items-start gap-3 py-3 text-sm">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="font-medium">{{ contact.name }}</span>
            <span v-if="contact.relation" class="text-gray-600">({{ contact.relation }})</span>
            <span v-if="contact.isGuardian" class="rounded bg-gray-100 px-1.5 py-0.5 text-xs">{{ de.children.guardian }}</span>
            <span v-if="contact.mayPickUp" class="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">{{ de.children.pickUp }}</span>
            <span v-if="contact.emergencyRank !== null" class="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">{{ de.children.emergency(contact.emergencyRank) }}</span>
            <span v-if="contact.contactBan" class="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800">{{ de.children.contactBan }}</span>
          </div>
          <p v-if="contact.contactBan" class="font-medium text-red-700">{{ contact.contactBanNote }}</p>
          <div v-if="phonesOf(contact).length" class="flex flex-wrap gap-x-4 gap-y-1">
            <a v-for="phone in phonesOf(contact)" :key="phone.label" :href="telHref(phone.number)" class="text-sky-700 hover:underline">
              <span class="text-xs text-gray-500">{{ phone.label }}:</span> {{ phone.number }}
            </a>
          </div>
          <p v-if="contact.email">
            <span class="text-xs text-gray-500">{{ f.email }}:</span>&nbsp;<!-- A link only in the office: the tablet has no mail account. -->
            <span v-if="onTablet" class="break-all">{{ contact.email }}</span>
            <a v-else :href="`mailto:${contact.email}`" class="break-all text-sky-700 hover:underline">{{ contact.email }}</a>
          </p>
          <p v-if="contact.note" class="whitespace-pre-line text-gray-600">{{ contact.note }}</p>
          <div v-if="contactDetailRows(contact).length" class="space-y-1 rounded-md px-2 py-1.5" :class="RESTRICTED_TINT">
            <VisibilityBadge right="children.manage" />
            <dl class="flex flex-wrap gap-x-4 gap-y-1">
              <div v-for="row in contactDetailRows(contact)" :key="row.label">
                <dt class="inline text-xs text-gray-500">{{ row.label }}:</dt>&nbsp;<dd class="inline">{{ row.value }}</dd>
              </div>
            </dl>
          </div>
        </div>
        <div v-if="child.canEdit" class="flex items-center gap-1">
          <!-- ▲/▼ only after „Reihenfolge ändern“; on phones „Löschen“ sits in „⋯“. -->
          <template v-if="reordering">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-up" class="min-h-10 min-w-10 justify-center" :aria-label="de.children.moveUp" :disabled="busy || index === 0" @click="move(index, -1)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-down" class="min-h-10 min-w-10 justify-center" :aria-label="de.children.moveDown" :disabled="busy || index === child.contacts.length - 1" @click="move(index, 1)" />
          </template>
          <RowActions v-else :actions="actionsOf(contact)" :name="contact.name" size="xs" />
        </div>
      </li>
    </ul>

    <UModal v-model:open="open" :title="editingId === null ? de.children.addContact : de.children.editContact">
      <template #body>
        <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
          <UFormField :label="f.name" required><UInput v-model="form.name" maxlength="100" class="w-full" required autofocus /></UFormField>
          <UFormField :label="f.relation">
            <UInput v-model="form.relation" maxlength="100" list="child-relations" class="w-full" />
            <datalist id="child-relations"><option v-for="relation in de.children.relations" :key="relation" :value="relation" /></datalist>
          </UFormField>
          <!-- Said to everyone who may edit, whether or not further details are kept for the person. -->
          <p v-if="renamesContact(nameBefore, form.name)" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200 sm:col-span-2" role="status">
            {{ de.children.renamedContact }}
          </p>
          <UFormField :label="f.phoneMobile"><UInput v-model="form.phoneMobile" type="tel" maxlength="50" class="w-full" /></UFormField>
          <UFormField :label="f.phoneHome"><UInput v-model="form.phoneHome" type="tel" maxlength="50" class="w-full" /></UFormField>
          <UFormField :label="f.phoneWork"><UInput v-model="form.phoneWork" type="tel" maxlength="50" class="w-full" /></UFormField>
          <UFormField :label="f.email"><UInput v-model="form.email" type="email" maxlength="200" class="w-full" /></UFormField>
          <UFormField :label="f.emergencyRank" :help="de.children.emergencyRankHelp">
            <UInput v-model="form.emergencyRank" type="number" min="1" max="20" step="1" :disabled="form.contactBan" class="w-full" />
          </UFormField>
          <div class="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
            <UCheckbox v-model="form.isGuardian" :label="f.isGuardian" />
            <UCheckbox v-model="form.mayPickUp" :label="f.mayPickUp" :disabled="form.contactBan" />
            <UCheckbox :model-value="form.contactBan" :label="de.children.contactBan" @update:model-value="onBan(!!$event)" />
          </div>
          <UFormField v-if="form.contactBan" :label="f.contactBanNote" class="sm:col-span-2" required>
            <UTextarea v-model="form.contactBanNote" :rows="2" maxlength="500" class="w-full" required />
          </UFormField>
          <UFormField :label="f.note" class="sm:col-span-2"><UTextarea v-model="form.note" :rows="2" maxlength="1000" class="w-full" /></UFormField>
          <fieldset v-if="showDetails" class="grid gap-3 rounded-lg p-3 sm:col-span-2 sm:grid-cols-2" :class="RESTRICTED_TINT">
            <legend class="float-left mb-1 flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium sm:col-span-2">
              {{ de.children.restrictedTitle }} <VisibilityBadge right="children.manage" />
            </legend>
            <p class="clear-both text-xs text-gray-500 sm:col-span-2">{{ de.children.restrictedHint }}</p>
            <UFormField :label="f.salutation">
              <UInput v-model="form.salutation" maxlength="50" autocomplete="off" list="contact-salutations" class="w-full" />
              <datalist id="contact-salutations"><option v-for="item in de.children.salutations" :key="item" :value="item" /></datalist>
            </UFormField>
            <UFormField :label="f.title"><UInput v-model="form.title" maxlength="100" autocomplete="off" class="w-full" /></UFormField>
            <UFormField :label="f.address" :help="de.children.contactAddressHint" class="sm:col-span-2">
              <UTextarea v-model="form.address" :rows="2" maxlength="500" class="w-full" />
            </UFormField>
            <UFormField :label="f.birthDate"><DateTextInput :label="f.birthDate" v-model="form.birthDate" class="w-full" /></UFormField>
            <UFormField :label="f.nationality">
              <UInput v-model="form.nationality" maxlength="200" autocomplete="off" list="contact-nationalities" class="w-full" />
              <datalist id="contact-nationalities"><option v-for="item in de.children.nationalities" :key="item" :value="item" /></datalist>
            </UFormField>
            <UFormField :label="f.denomination">
              <UInput v-model="form.denomination" maxlength="100" autocomplete="off" list="contact-denominations" class="w-full" />
              <datalist id="contact-denominations"><option v-for="item in de.children.denominations" :key="item" :value="item" /></datalist>
            </UFormField>
            <UFormField :label="f.occupation"><UInput v-model="form.occupation" maxlength="200" autocomplete="off" class="w-full" /></UFormField>
          </fieldset>
          <div class="flex gap-2 sm:col-span-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          </div>
        </form>
      </template>
    </UModal>
  </ChildrenChildSection>
</template>
