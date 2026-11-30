<script setup lang="ts">
import { pickupLabel, sameName } from '#shared/domain/childAttendance'
import type { IsoDate } from '#shared/domain/types'
import type { AttendanceAnnouncementInput, AttendanceChildDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * "Abholer ankündigen" (spec §3.3): a person who picks the child up on this day only, "angekündigt von" optional.
 * On top the child's contacts with "darf abholen" to choose from (the same persons "Geht" offers, with the relation
 * only for whoever may read the record; nobody with a contact ban), below another person typed by name – a name of a
 * contact without "darf abholen" shows a yellow hint before saving, as in "Geht". Lists the persons announced for the
 * day so far, each removable.
 */
const props = defineProps<{ child: AttendanceChildDto; date: IsoDate; reload: () => Promise<unknown> }>()
const open = defineModel<boolean>('open', { default: false })
const { busy, run } = useBusyAction(() => props.reload())
const s = de.attendance

const form = reactive({ contactId: null as number | null, name: '', announcedBy: '' })
const error = ref('')
watch(open, (value) => {
  if (!value) return
  Object.assign(form, { contactId: null, name: '', announcedBy: '' })
  error.value = ''
}, { immediate: true })

/** The contacts allowed to pick up; one already announced for the day is shown but cannot be chosen again. */
const contacts = computed(() => props.child.pickupOptions.filter(option => option.kind === 'contact'))
const withoutRight = computed(() => (form.contactId === null ? sameName(props.child.noPickupContacts, form.name) : undefined))

function choose(id: number) {
  form.contactId = form.contactId === id ? null : id
  if (form.contactId !== null) form.name = ''
  error.value = ''
}
// Typing another person's name drops the choice from the list.
watch(() => form.name, (name) => {
  if (name.trim() !== '') form.contactId = null
})

async function save() {
  if (form.contactId === null && form.name.trim() === '') {
    error.value = de.errors.name_required
    return
  }
  error.value = ''
  const body: AttendanceAnnouncementInput = {
    childId: props.child.childId, date: props.date, name: form.contactId === null ? form.name : '', announcedBy: form.announcedBy,
    contactId: form.contactId,
  }
  if (await run(() => $fetch<unknown>('/api/attendance/announcements', { method: 'POST', body }), de.common.saved)) open.value = false
}

const remove = (id: number) => run(() => $fetch<unknown>(`/api/attendance/announcements/${id}`, { method: 'DELETE' }), de.common.deleted)
</script>

<template>
  <UModal v-model:open="open" :title="s.announce.title(child.name)">
    <template #body>
      <div class="space-y-4">
        <div v-if="child.announcements.length" class="space-y-2">
          <h3 class="text-sm font-medium">{{ s.announce.current }}</h3>
          <ul class="divide-y divide-gray-100 rounded-lg ring-1 ring-gray-200">
            <li v-for="entry in child.announcements" :key="entry.id" class="flex items-center gap-3 px-3 py-2">
              <div class="min-w-0 flex-1">
                <p class="font-medium">{{ entry.name }}</p>
                <p v-if="entry.announcedBy" class="text-sm text-gray-600">{{ s.announce.by(entry.announcedBy) }}</p>
              </div>
              <UButton size="lg" color="error" variant="ghost" icon="i-lucide-trash-2" :label="s.announce.remove" :disabled="busy" @click="remove(entry.id)" />
            </li>
          </ul>
        </div>
        <form class="space-y-3" @submit.prevent="save">
          <fieldset v-if="contacts.length" class="space-y-2">
            <legend class="mb-1 text-sm font-medium">{{ s.announce.contacts }}</legend>
            <div class="grid gap-2 sm:grid-cols-2" role="radiogroup">
              <UButton
                v-for="option in contacts" :key="option.id" type="button" size="xl" block role="radio"
                :aria-checked="form.contactId === option.id" :disabled="option.announced"
                :variant="form.contactId === option.id ? 'solid' : 'outline'" :color="form.contactId === option.id ? 'primary' : 'neutral'"
                :icon="form.contactId === option.id ? 'i-lucide-circle-check' : 'i-lucide-circle'"
                @click="choose(option.id)"
              >
                {{ pickupLabel(option) }}<span v-if="option.announced" class="text-xs opacity-80">({{ s.leave.announced }})</span>
              </UButton>
            </div>
          </fieldset>
          <UFormField :label="contacts.length ? s.announce.otherName : s.announce.name" :required="!contacts.length">
            <UInput v-model="form.name" size="xl" maxlength="100" class="w-full" />
          </UFormField>
          <p v-if="withoutRight" class="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-300" role="status">
            <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-5 shrink-0" /><span>{{ s.leave.noPickupRight(withoutRight) }}</span>
          </p>
          <UFormField :label="s.announce.announcedBy">
            <UInput v-model="form.announcedBy" size="xl" maxlength="100" :placeholder="s.announce.announcedByPlaceholder" class="w-full" />
          </UFormField>
          <p class="text-sm text-gray-500">{{ s.announce.hint }}</p>
          <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
          <div class="flex gap-2">
            <UButton type="submit" size="xl" icon="i-lucide-user-plus" :label="s.actions.announce" :loading="busy" :disabled="busy" />
            <UButton type="button" size="xl" color="neutral" variant="ghost" :label="de.common.close" :disabled="busy" @click="open = false" />
          </div>
        </form>
      </div>
    </template>
  </UModal>
</template>
