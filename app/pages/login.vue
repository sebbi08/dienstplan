<script setup lang="ts">
import type { LoginResultDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'

definePageMeta({ layout: false })

const { fetch: refreshSession } = useUserSession()
const route = useRoute()
const form = reactive({ username: '', password: '' })
const error = ref('')
const loading = ref(false)
/**
 * The second step (server/services/twoFactor.ts): after the right password the server asks for the code of the
 * authenticator app – or, with „Wiederherstellungs-Code verwenden“, one of the recovery codes – within a few minutes.
 */
const codeStep = ref(false)
const recovery = ref(false)
const code = ref('')
/** Why the session ended (app/plugins/sessionEnd.client.ts sends ?ende=session_idle …). */
const ended = computed(() => {
  const reason = route.query.ende
  return typeof reason === 'string' ? de.login.ended[reason] ?? '' : ''
})

async function signedIn() {
  await refreshSession()
  await navigateTo('/')
}

async function submit() {
  loading.value = true
  error.value = ''
  try {
    const result = await $fetch<LoginResultDto>('/api/auth/login', { method: 'POST', body: form })
    // Only `true` means „the code follows“: a successful sign-in answers with the account itself, whose `twoFactor` is
    // its status ('off', 'due', …) – a non-empty string, which must not open the code step.
    if (result.twoFactor === true) {
      codeStep.value = true
      recovery.value = false
      code.value = ''
      form.password = ''
      return
    }
    await signedIn()
  }
  catch (caught) {
    error.value = errorMessage(caught)
  }
  finally {
    loading.value = false
  }
}

async function submitCode() {
  loading.value = true
  error.value = ''
  try {
    await $fetch('/api/auth/login-code', { method: 'POST', body: { code: code.value } })
    await signedIn()
  }
  catch (caught) {
    error.value = errorMessage(caught)
    // The waiting sign-in is over (too late, locked): start again with the password.
    if (['login_code_expired', 'login_locked', 'login_locked_hour', 'login_locked_day', 'account_left'].includes(errorCode(caught) ?? '')) codeStep.value = false
  }
  finally {
    loading.value = false
  }
}

function backToPassword() {
  codeStep.value = false
  error.value = ''
  code.value = ''
}
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center gap-3 bg-gray-50 p-4">
    <form
      v-if="!codeStep" class="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200" data-testid="login-password"
      @submit.prevent="submit"
    >
      <h1 class="text-xl font-semibold">{{ de.appName }} · {{ de.login.title }}</h1>
      <UAlert v-if="ended" color="warning" variant="soft" :title="ended" data-testid="login-ended" />
      <UFormField :label="de.login.username">
        <UInput v-model="form.username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" class="w-full" required />
      </UFormField>
      <UFormField :label="de.login.password">
        <UInput v-model="form.password" type="password" autocomplete="current-password" class="w-full" required />
      </UFormField>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
      <UButton type="submit" block :loading="loading" :label="de.login.submit" />
    </form>

    <form
      v-else class="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200" data-testid="login-code"
      @submit.prevent="submitCode"
    >
      <h1 class="text-xl font-semibold">{{ de.appName }} · {{ de.login.codeTitle }}</h1>
      <p class="text-sm text-gray-600">{{ recovery ? de.login.recoveryHint : de.login.codeHint }}</p>
      <UFormField :label="recovery ? de.login.recoveryCode : de.login.code">
        <UInput
          v-if="recovery" v-model="code" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
          class="w-full" required
        />
        <UInput
          v-else v-model="code" autocomplete="one-time-code" inputmode="numeric" maxlength="7" pattern="[0-9 ]*"
          class="w-full" required autofocus
        />
      </UFormField>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
      <UButton type="submit" block :loading="loading" :label="de.login.codeSubmit" />
      <div class="flex flex-col gap-1">
        <UButton variant="link" class="px-0" :label="recovery ? de.login.useApp : de.login.useRecovery" @click="recovery = !recovery; code = ''" />
        <UButton variant="link" color="neutral" class="px-0" :label="de.login.back" @click="backToPassword" />
      </div>
    </form>
    <!-- The Träger's privacy notice (Mehr → Datenschutz & Löschen → Datenschutzhinweise), when an address is set. -->
    <PrivacyNoticeLink />
  </div>
</template>
