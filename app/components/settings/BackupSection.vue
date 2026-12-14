<script setup lang="ts">
import { MIN_BACKUP_PASSWORD_LENGTH } from '#shared/domain/backupEncryption'
import type { BackupCheckDto, BackupPasswordResultDto, BackupStatusDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'

/**
 * „Datensicherung“ (the Träger only; the page shows it to the Träger alone): the Sicherungs-Passwort
 * (server/services/backupEncryption.ts) – set once, „Passwort prüfen“, „Passwort ändern“, „altes vergessen“ – and the
 * download of the whole database, encrypted with it; without a password the download is disabled. The server checks
 * everything again. The layout's banner reads the same status (key `backup-status`).
 */
const t = de.backupEncryption
const toast = useToast()
const confirm = useConfirm()
const { data: status, refresh } = await useFetch<BackupStatusDto>('/api/backup/status', { key: 'backup-status', watch: false })

/**
 * The Sicherungs-Passwort fields are no password fields for the browser: as type="password" next to the login password
 * field, Chrome, Edge, Safari or a password manager would offer to store the Sicherungs-Passwort as the login password
 * (as on „Meine Tablet-PIN“, app/pages/account/password.vue). So they are text fields, masked, opted out of the common
 * password managers.
 */
const SECRET_INPUT = {
  type: 'text', autocomplete: 'off', spellcheck: false, autocapitalize: 'off', autocorrect: 'off', 'data-1p-ignore': '',
  'data-lpignore': 'true', 'data-bwignore': '', 'data-form-type': 'other', style: '-webkit-text-security: disc',
  minlength: MIN_BACKUP_PASSWORD_LENGTH,
} as const

const busy = ref(false)
const error = ref('')
const checkResult = ref('')
/** Which of the forms of a set password is open. */
const open = ref<'check' | 'change' | 'forgotten' | null>(null)
const form = reactive({ currentPassword: '', oldPassword: '', password: '', passwordRepeat: '', writtenDown: false, confirmLoss: false })

function reset(next: typeof open.value = null) {
  Object.assign(form, { currentPassword: '', oldPassword: '', password: '', passwordRepeat: '', writtenDown: false, confirmLoss: false })
  error.value = ''
  checkResult.value = ''
  open.value = next
}

/** The two entries of a new password: checked here first for a quick answer (the server checks again). */
function newPasswordProblem(): string {
  if (form.password.length < MIN_BACKUP_PASSWORD_LENGTH) return t.tooShort
  if (form.password !== form.passwordRepeat) return t.mismatch
  if (!form.writtenDown) return de.errors.backup_password_not_written_down
  return ''
}

async function send<T>(request: () => Promise<T>): Promise<T | null> {
  busy.value = true
  error.value = ''
  try {
    return await request()
  }
  catch (caught) {
    error.value = errorMessage(caught)
    return null
  }
  finally {
    busy.value = false
    await refresh()
  }
}

const body = () => ({ currentPassword: form.currentPassword, password: form.password, passwordRepeat: form.passwordRepeat, writtenDown: form.writtenDown })

function counts(result: BackupPasswordResultDto): string {
  return [
    result.encrypted ? t.encryptedNow(result.encrypted) : '',
    result.reencrypted ? t.reencrypted(result.reencrypted) : '',
    result.skipped ? t.skipped(result.skipped) : '',
  ].filter(Boolean).join(' ')
}

async function setPassword() {
  error.value = newPasswordProblem()
  if (error.value) return
  const result = await send(() => $fetch<BackupPasswordResultDto>('/api/backup/password', { method: 'POST', body: body() }))
  if (!result) return
  toast.add({ title: t.setDone, description: counts(result) || undefined, color: 'success' })
  reset()
}

async function changePassword() {
  error.value = newPasswordProblem()
  if (error.value) return
  const result = await send(() => $fetch<BackupPasswordResultDto>('/api/backup/password', {
    method: 'PUT', body: { ...body(), oldPassword: form.oldPassword },
  }))
  if (!result) return
  toast.add({ title: t.changeDone, description: counts(result) || undefined, color: result.skipped ? 'warning' : 'success' })
  reset()
}

async function replaceForgotten() {
  error.value = newPasswordProblem() || (form.confirmLoss ? '' : de.errors.backup_loss_not_confirmed)
  if (error.value) return
  if (!await confirm(t.forgottenConfirm, { confirmLabel: t.forgotten, danger: true })) return
  const result = await send(() => $fetch<BackupPasswordResultDto>('/api/backup/password-forgotten', {
    method: 'POST', body: { ...body(), confirmLoss: form.confirmLoss },
  }))
  if (!result) return
  toast.add({ title: t.forgottenDone, color: 'success' })
  reset()
}

async function checkPassword() {
  checkResult.value = ''
  const result = await send(() => $fetch<BackupCheckDto>('/api/backup/check', { method: 'POST', body: { password: form.password } }))
  if (!result) return
  form.password = ''
  checkResult.value = result.date ? t.checkOk(formatDate(result.date)) : t.checkOkNoBackup
}

const nightlyText = computed(() => {
  const value = status.value
  if (!value) return ''
  if (!value.nightly) return t.noNightly
  const total = value.encrypted + value.plain
  if (!total || !value.newest) return t.noBackupYet
  return t.nightly(total, formatDate(value.newest))
})
/** The day the password was set or changed (Berlin time). */
const setAtDay = computed(() => (status.value?.setAt ? formatDateTime(status.value.setAt).split(',')[0] ?? '' : ''))
/** „ab 14:35 Uhr“ of a running lock. */
const lockedText = computed(() => status.value?.lockedUntil ? t.lockedUntil(formatDateTime(status.value.lockedUntil).split(' ').at(-1) ?? '') : '')
</script>

<template>
  <section class="space-y-4 rounded-lg bg-white p-4 ring-1 ring-gray-200" data-testid="backup-section">
    <h2 class="font-semibold">{{ t.title }}</h2>
    <p class="text-sm text-gray-600">{{ t.intro }}</p>

    <UAlert
      v-if="status && !status.passwordSet" color="warning" variant="soft" icon="i-lucide-shield-alert"
      :title="t.missingTitle" :description="t.missing" data-testid="backup-password-missing"
    />
    <p v-else-if="status?.setAt" class="flex items-center gap-1 text-sm text-green-700">
      <UIcon name="i-lucide-shield-check" /> {{ t.isSet(setAtDay) }}
    </p>
    <p v-if="status" class="text-sm text-gray-600">
      {{ nightlyText }}
      <template v-if="status.passwordSet && status.plain">{{ t.plainLeft(status.plain) }}</template>
    </p>

    <div class="space-y-1">
      <a
        v-if="status?.passwordSet" href="/api/backup" download data-testid="backup-download"
        class="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700"
      >
        <UIcon name="i-lucide-download" /> {{ t.download }}
      </a>
      <UButton v-else icon="i-lucide-download" :label="t.download" disabled data-testid="backup-download" />
      <p class="text-xs text-gray-500">{{ status?.passwordSet ? t.downloadHint : t.downloadDisabled }}</p>
    </div>

    <!-- The first password. -->
    <form v-if="status && !status.passwordSet" class="space-y-3 border-t border-gray-200 pt-4" data-testid="backup-password-set" @submit.prevent="setPassword">
      <h3 class="font-medium">{{ t.setTitle }}</h3>
      <p class="text-sm text-gray-600">{{ t.setHint }}</p>
      <UFormField :label="t.password">
        <UInput v-model="form.password" v-bind="SECRET_INPUT" name="sicherung-neu" class="w-full max-w-sm" required />
      </UFormField>
      <UFormField :label="t.passwordRepeat">
        <UInput v-model="form.passwordRepeat" v-bind="SECRET_INPUT" name="sicherung-neu-wiederholen" class="w-full max-w-sm" required />
      </UFormField>
      <UCheckbox v-model="form.writtenDown" :label="t.writtenDown" />
      <UFormField :label="t.loginPassword">
        <UInput v-model="form.currentPassword" type="password" autocomplete="current-password" class="w-full max-w-sm" required />
      </UFormField>
      <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
      <UButton type="submit" :label="t.set" :loading="busy" />
    </form>

    <!-- A set password: check, change, replace a forgotten one. -->
    <div v-else-if="status" class="space-y-3 border-t border-gray-200 pt-4">
      <p v-if="lockedText" class="text-sm text-red-600">{{ lockedText }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton :variant="open === 'check' ? 'solid' : 'outline'" icon="i-lucide-check-check" :label="t.checkTitle" @click="reset(open === 'check' ? null : 'check')" />
        <UButton :variant="open === 'change' ? 'solid' : 'outline'" icon="i-lucide-key-round" :label="t.changeTitle" @click="reset(open === 'change' ? null : 'change')" />
        <UButton
          color="error" :variant="open === 'forgotten' ? 'solid' : 'ghost'" :label="t.forgottenTitle"
          @click="reset(open === 'forgotten' ? null : 'forgotten')"
        />
      </div>

      <form v-if="open === 'check'" class="space-y-3" data-testid="backup-password-check" @submit.prevent="checkPassword">
        <p class="text-sm text-gray-600">{{ t.checkHint }}</p>
        <UFormField :label="t.password">
          <UInput v-model="form.password" v-bind="SECRET_INPUT" :minlength="1" name="sicherung-pruefen" class="w-full max-w-sm" required />
        </UFormField>
        <p v-if="checkResult" class="flex items-center gap-1 text-sm text-green-700" role="status"><UIcon name="i-lucide-circle-check" /> {{ checkResult }}</p>
        <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
        <UButton type="submit" :label="t.check" :loading="busy" />
      </form>

      <form v-else-if="open === 'change'" class="space-y-3" data-testid="backup-password-change" @submit.prevent="changePassword">
        <UAlert color="info" variant="soft" :description="t.changeHint" />
        <UFormField :label="t.oldPassword">
          <UInput v-model="form.oldPassword" v-bind="SECRET_INPUT" :minlength="1" name="sicherung-alt" class="w-full max-w-sm" required />
        </UFormField>
        <UFormField :label="t.newPassword">
          <UInput v-model="form.password" v-bind="SECRET_INPUT" name="sicherung-neu" class="w-full max-w-sm" required />
        </UFormField>
        <UFormField :label="t.newPasswordRepeat">
          <UInput v-model="form.passwordRepeat" v-bind="SECRET_INPUT" name="sicherung-neu-wiederholen" class="w-full max-w-sm" required />
        </UFormField>
        <UCheckbox v-model="form.writtenDown" :label="t.writtenDown" />
        <UFormField :label="t.loginPassword">
          <UInput v-model="form.currentPassword" type="password" autocomplete="current-password" class="w-full max-w-sm" required />
        </UFormField>
        <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
        <UButton type="submit" :label="t.change" :loading="busy" />
      </form>

      <form v-else-if="open === 'forgotten'" class="space-y-3" data-testid="backup-password-forgotten" @submit.prevent="replaceForgotten">
        <UAlert color="error" variant="soft" icon="i-lucide-triangle-alert" :description="t.forgottenWarning" />
        <UFormField :label="t.newPassword">
          <UInput v-model="form.password" v-bind="SECRET_INPUT" name="sicherung-neu" class="w-full max-w-sm" required />
        </UFormField>
        <UFormField :label="t.newPasswordRepeat">
          <UInput v-model="form.passwordRepeat" v-bind="SECRET_INPUT" name="sicherung-neu-wiederholen" class="w-full max-w-sm" required />
        </UFormField>
        <UCheckbox v-model="form.writtenDown" :label="t.writtenDown" />
        <UCheckbox v-model="form.confirmLoss" :label="t.confirmLoss" />
        <UFormField :label="t.loginPassword">
          <UInput v-model="form.currentPassword" type="password" autocomplete="current-password" class="w-full max-w-sm" required />
        </UFormField>
        <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
        <UButton type="submit" color="error" :label="t.forgotten" :loading="busy" />
      </form>
    </div>
  </section>
</template>
