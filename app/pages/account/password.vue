<script setup lang="ts">
import { MIN_PASSWORD_LENGTH } from '#shared/domain/loginSecurity'
import { isTrivialPin, isValidPin } from '#shared/domain/pin'
import type { OwnPinStatusDto } from '#shared/types/api'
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

// „Meine Tablet-PIN“: only for an own account linked to an employee record, and not before the first password change
// (the server refuses then as well). The server checks everything again (server/services/ownPin.ts).
const showPin = computed(() => user.value?.employeeId != null && user.value.role !== 'terminal' && !user.value.mustChangePassword)
const { data: pinStatus, refresh: refreshPinStatus } = await useFetch<OwnPinStatusDto>('/api/my/pin', { immediate: showPin.value })
/**
 * The two PIN fields are no password fields for the browser: with type="password" next to the „Dein Passwort“ field
 * the section looks like a password change, and Chrome, Edge, Safari or a password manager would offer to replace the
 * saved login password with the PIN (the next sign-in would then fail and count). autocomplete="off" does not stop that
 * on password fields, so they are text fields, masked with -webkit-text-security, opted out of the common password
 * managers, with a name that has nothing to do with a password and the numeric keyboard on phones.
 */
const PIN_INPUT = {
  type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'off', spellcheck: false, autocapitalize: 'off',
  autocorrect: 'off', 'data-1p-ignore': '', 'data-lpignore': 'true', 'data-bwignore': '', 'data-form-type': 'other',
  style: '-webkit-text-security: disc',
} as const
const pinForm = reactive({ currentPassword: '', pin: '', pinRepeat: '' })
const pinError = ref('')
const pinSaving = ref(false)
const confirm = useConfirm()

async function sendPin(request: () => Promise<unknown>, done: string) {
  pinSaving.value = true
  try {
    await request()
    Object.assign(pinForm, { currentPassword: '', pin: '', pinRepeat: '' })
    toast.add({ title: done, color: 'success' })
  }
  catch (caught) {
    pinError.value = errorMessage(caught)
  }
  finally {
    pinSaving.value = false
    await refreshPinStatus()
  }
}

async function submitPin() {
  pinError.value = ''
  if (pinForm.pin !== pinForm.pinRepeat) pinError.value = de.password.pinMismatch
  else if (!isValidPin(pinForm.pin)) pinError.value = de.errors.pin_format
  else if (isTrivialPin(pinForm.pin)) pinError.value = de.errors.pin_trivial
  if (pinError.value) return
  await sendPin(() => $fetch('/api/my/pin', { method: 'PUT', body: { ...pinForm } }), de.password.pinSaved)
}

/** „PIN zurücksetzen“: the password from the same form, then the confirm dialog; the new PIN fields are not needed. */
async function resetPin() {
  pinError.value = ''
  if (!pinForm.currentPassword) {
    pinError.value = de.password.pinPasswordMissing
    return
  }
  if (!await confirm(de.password.pinResetConfirm, { confirmLabel: de.password.pinReset })) return
  await sendPin(
    () => $fetch('/api/my/pin', { method: 'DELETE', body: { currentPassword: pinForm.currentPassword } }),
    de.password.pinResetDone,
  )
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
        <UInput v-model="form.newPassword" type="password" autocomplete="new-password" :minlength="MIN_PASSWORD_LENGTH" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.repeat">
        <UInput v-model="form.repeat" type="password" autocomplete="new-password" :minlength="MIN_PASSWORD_LENGTH" class="w-full" required />
      </UFormField>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
      <UButton type="submit" :label="de.password.submit" />
    </form>

    <form v-if="showPin" class="space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200" data-testid="own-pin" @submit.prevent="submitPin">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-lg font-semibold">{{ de.password.pinTitle }}</h2>
        <UBadge
          v-if="pinStatus" :color="pinStatus.hasPin ? 'success' : 'warning'" variant="soft" data-testid="own-pin-status"
          :label="pinStatus.hasPin ? de.password.pinIsSet : de.password.pinNotSet"
        />
      </div>
      <p class="text-sm text-gray-600">{{ de.password.pinHint }}</p>
      <UFormField :label="de.password.pinPassword">
        <UInput v-model="pinForm.currentPassword" type="password" autocomplete="current-password" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.pinNext">
        <UInput v-model="pinForm.pin" v-bind="PIN_INPUT" name="tablet-pin" class="w-full" required />
      </UFormField>
      <UFormField :label="de.password.pinRepeat">
        <UInput
          v-model="pinForm.pinRepeat" v-bind="PIN_INPUT" name="tablet-pin-repeat" class="w-full" required
        />
      </UFormField>
      <p v-if="pinError" class="text-sm text-red-600">{{ pinError }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton type="submit" :label="de.password.pinSubmit" :loading="pinSaving" />
        <UButton
          v-if="pinStatus?.hasPin" color="error" variant="ghost" :label="de.password.pinReset" :disabled="pinSaving"
          data-testid="own-pin-reset" @click="resetPin"
        />
      </div>
    </form>
  </div>
</template>
