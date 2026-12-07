<script setup lang="ts">
import { isTrivialPin, isValidPin } from '#shared/domain/pin'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

const { user, fetch: refreshSession } = useUserSession()
const toast = useToast()
const form = reactive({ currentPassword: '', newPassword: '', repeat: '' })
const error = ref('')

async function submit() {
  error.value = ''
  if (form.newPassword !== form.repeat) {
    error.value = de.password.mismatch
    return
  }
  try {
    await $fetch('/api/auth/password', {
      method: 'POST', body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
    })
    await refreshSession()
    toast.add({ title: de.password.saved, color: 'success' })
    await navigateTo('/')
  }
  catch (caught) {
    error.value = errorMessage(caught)
  }
}

// „Meine Tablet-PIN ändern“: only for an own account linked to an employee record, and not before the first password
// change (the server refuses then as well). The server checks everything again (server/services/ownPin.ts).
const showPin = computed(() => user.value?.employeeId != null && user.value.role !== 'terminal' && !user.value.mustChangePassword)
const pinForm = reactive({ currentPassword: '', pin: '', pinRepeat: '' })
const pinError = ref('')
const pinSaving = ref(false)

async function submitPin() {
  pinError.value = ''
  if (pinForm.pin !== pinForm.pinRepeat) pinError.value = de.password.pinMismatch
  else if (!isValidPin(pinForm.pin)) pinError.value = de.errors.pin_format
  else if (isTrivialPin(pinForm.pin)) pinError.value = de.errors.pin_trivial
  if (pinError.value) return
  pinSaving.value = true
  try {
    await $fetch('/api/my/pin', { method: 'PUT', body: { ...pinForm } })
    Object.assign(pinForm, { currentPassword: '', pin: '', pinRepeat: '' })
    toast.add({ title: de.password.pinSaved, color: 'success' })
  }
  catch (caught) {
    pinError.value = errorMessage(caught)
  }
  finally {
    pinSaving.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-md space-y-6">
    <form class="space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200" @submit.prevent="submit">
      <h1 class="text-xl font-semibold">{{ de.password.title }}</h1>
      <UAlert v-if="user?.mustChangePassword" color="warning" variant="soft" :title="de.password.mustChange" />
      <UFormField :label="de.password.current">
        <UInput v-model="form.currentPassword" type="password" autocomplete="current-password" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.next">
        <UInput v-model="form.newPassword" type="password" autocomplete="new-password" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.repeat">
        <UInput v-model="form.repeat" type="password" autocomplete="new-password" class="w-full" required />
      </UFormField>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
      <UButton type="submit" :label="de.password.submit" />
    </form>

    <form v-if="showPin" class="space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200" data-testid="own-pin" @submit.prevent="submitPin">
      <h2 class="text-lg font-semibold">{{ de.password.pinTitle }}</h2>
      <p class="text-sm text-gray-600">{{ de.password.pinHint }}</p>
      <UFormField :label="de.password.pinPassword">
        <UInput v-model="pinForm.currentPassword" type="password" autocomplete="current-password" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.pinNext">
        <UInput
          v-model="pinForm.pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"
          class="w-full" required
        />
      </UFormField>
      <UFormField :label="de.password.pinRepeat">
        <UInput
          v-model="pinForm.pinRepeat" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"
          class="w-full" required
        />
      </UFormField>
      <p v-if="pinError" class="text-sm text-red-600">{{ pinError }}</p>
      <UButton type="submit" :label="de.password.pinSubmit" :loading="pinSaving" />
    </form>
  </div>
</template>
