<script setup lang="ts">
import { MIN_BACKUP_PASSWORD_LENGTH } from '#shared/domain/backupEncryption'
import { BACKGROUND_HEADERS } from '#shared/domain/loginSecurity'
import type { BackupJobDto, BackupStatusDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'

/**
 * „Datensicherung“ (the Träger only; the page shows it to the Träger alone): the Sicherungs-Passwort
 * (server/services/backupEncryption.ts) – set once, „Passwort prüfen“, „Passwort ändern“, „altes vergessen“,
 * „Umstellung fortsetzen“ – and the download of the whole database, encrypted with it; without a password the download
 * is disabled. Every route answers with the status. The work on the files runs on the server as a background job: while
 * it runs, the tab asks for the status every 2 seconds, marked as background (x-background), so the polling does not
 * count as activity for the sign-out after 60 minutes. The server checks everything again. The layout's banner reads
 * the same status (key `backup-status`).
 */
const t = de.backupEncryption
const toast = useToast()
const confirm = useConfirm()
const { data: status } = await useFetch<BackupStatusDto>('/api/backup/status', { key: 'backup-status', watch: false })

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
/** Which of the forms of a set password is open. */
const open = ref<'check' | 'change' | 'forgotten' | null>(null)
const form = reactive({
  currentPassword: '', oldPassword: '', password: '', passwordRepeat: '', writtenDown: false, confirmLoss: false, earlierPassword: '',
})

function reset(next: typeof open.value = null) {
  Object.assign(form, {
    currentPassword: '', oldPassword: '', password: '', passwordRepeat: '', writtenDown: false, confirmLoss: false, earlierPassword: '',
  })
  error.value = ''
  open.value = next
}

const job = computed(() => status.value?.job ?? null)
const jobRuns = computed(() => job.value?.running === true)

// ------------------------------------------------------------------------------------------------- polling the job
let timer: ReturnType<typeof setInterval> | null = null
async function poll() {
  try {
    status.value = await $fetch<BackupStatusDto>('/api/backup/status', { headers: BACKGROUND_HEADERS })
  }
  catch { /* the next try, or the session ended (the session plugin handles that) */ }
}
function stopPolling() {
  if (timer) clearInterval(timer)
  timer = null
}
onMounted(() => {
  watch(jobRuns, (runs) => {
    stopPolling()
    if (runs) timer = setInterval(poll, 2000)
  }, { immediate: true })
})
onBeforeUnmount(stopPolling)

/** The two entries of a new password: checked here first for a quick answer (the server checks again). */
function newPasswordProblem(): string {
  if (form.password.length < MIN_BACKUP_PASSWORD_LENGTH) return t.tooShort
  if (form.password !== form.passwordRepeat) return t.mismatch
  if (!form.writtenDown) return de.errors.backup_password_not_written_down
  return ''
}

/** Sends a request of the tab; its answer is the new status. True when it went through. */
async function send(url: string, method: 'POST' | 'PUT', body: Record<string, unknown>): Promise<boolean> {
  busy.value = true
  error.value = ''
  try {
    status.value = await $fetch<BackupStatusDto>(url, { method, body })
    return true
  }
  catch (caught) {
    error.value = errorMessage(caught)
    return false
  }
  finally {
    busy.value = false
  }
}

const newBody = () => ({ currentPassword: form.currentPassword, password: form.password, passwordRepeat: form.passwordRepeat, writtenDown: form.writtenDown })

async function setPassword() {
  error.value = newPasswordProblem()
  if (error.value || !await send('/api/backup/password', 'POST', newBody())) return
  toast.add({ title: t.setDone, color: 'success' })
  reset()
}

async function changePassword() {
  error.value = newPasswordProblem()
  if (error.value || !await send('/api/backup/password', 'PUT', { ...newBody(), oldPassword: form.oldPassword })) return
  toast.add({ title: t.changeDone, color: 'success' })
  reset()
}

async function replaceForgotten() {
  error.value = newPasswordProblem() || (form.confirmLoss ? '' : de.errors.backup_loss_not_confirmed)
  if (error.value) return
  if (!await confirm(t.forgottenConfirm, { confirmLabel: t.forgotten, danger: true })) return
  if (!await send('/api/backup/password-forgotten', 'POST', { ...newBody(), confirmLoss: form.confirmLoss })) return
  toast.add({ title: t.forgottenDone, color: 'success' })
  reset()
}

async function checkPassword() {
  if (await send('/api/backup/check', 'POST', { password: form.password })) reset('check')
}

async function resume() {
  if (await send('/api/backup/resume', 'POST', { password: form.earlierPassword })) form.earlierPassword = ''
}

// ------------------------------------------------------------------------------------------------- texts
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
/** „bis 05.10.2026, 14:35“ of a running lock. */
const lockedText = computed(() => (status.value?.lockedUntil ? t.lockedUntil(formatDateTime(status.value.lockedUntil)) : ''))

/** What the finished job did, in sentences. */
function jobResult(value: BackupJobDto): { text: string; ok: boolean } {
  const title = t.jobs[value.kind]
  if (value.error) {
    const reason = t.reasons[value.error] ?? value.error
    return { text: value.kind === 'forgotten' ? t.forgottenError(reason) : t.jobError(title, reason), ok: false }
  }
  if (value.kind === 'check') {
    const check = value.check
    if (!check?.date) return { text: t.checkOkNoBackup, ok: true }
    return check.readable ? { text: t.checkOk(formatDate(check.date)), ok: true } : { text: t.checkUnreadable(formatDate(check.date)), ok: false }
  }
  const result = value.result
  const parts = [
    result?.created ? t.createdNow : '',
    result?.encrypted ? t.encryptedNow(result.encrypted) : '',
    result?.reencrypted ? t.reencrypted(result.reencrypted) : '',
    result?.deleted ? t.deleted(result.deleted) : '',
    result?.skipped ? t.skipped(result.skipped) : '',
  ].filter(Boolean)
  return { text: [t.jobDone(title), ...parts].join(' '), ok: !result?.skipped && !value.failed.length }
}
const finished = computed(() => (job.value && !job.value.running ? jobResult(job.value) : null))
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

    <!-- The background job: progress while it runs, its result afterwards. -->
    <div v-if="job?.running" class="space-y-1 rounded-md bg-sky-50 p-3 text-sm text-sky-900" role="status" data-testid="backup-job">
      <p class="font-medium">{{ t.jobRunning(t.jobs[job.kind], job.done, job.total) }}</p>
      <UProgress v-if="job.total" :model-value="job.done" :max="job.total" size="sm" />
      <p class="text-xs">{{ t.jobBackground }}</p>
    </div>
    <div
      v-else-if="job && finished" class="space-y-1 rounded-md p-3 text-sm" role="status" data-testid="backup-job"
      :class="finished.ok ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'"
    >
      <p>{{ finished.text }}</p>
      <template v-if="job.failed.length">
        <p>{{ t.failedFiles }}</p>
        <ul class="list-inside list-disc">
          <li v-for="item in job.failed" :key="item.name">{{ item.name }} ({{ t.reasons[item.reason] ?? item.reason }})</li>
        </ul>
      </template>
    </div>

    <!-- The server's setup (for the operator). -->
    <UAlert
      v-for="problem in status?.setup ?? []" :key="problem" color="error" variant="soft" icon="i-lucide-server-crash"
      :description="problem === 'worker_missing' ? t.setupWorkerMissing : t.setupTempUnsafe" data-testid="backup-setup-problem"
    />

    <!-- Plain backups the nightly run could not encrypt. -->
    <div v-if="status?.problems.length" class="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="backup-problems">
      <p>{{ t.problemsTitle }}</p>
      <ul class="list-inside list-disc">
        <li v-for="item in status.problems" :key="item.name">{{ item.name }} ({{ item.reason }})</li>
      </ul>
    </div>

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
      <UButton type="submit" :label="t.set" :loading="busy" :disabled="jobRuns" />
    </form>

    <!-- A set password: check, change, replace a forgotten one, continue an interrupted change. -->
    <div v-else-if="status" class="space-y-3 border-t border-gray-200 pt-4">
      <p v-if="lockedText" class="text-sm text-red-600">{{ lockedText }}</p>

      <form
        v-if="status.otherKey && !jobRuns" class="space-y-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
        data-testid="backup-resume" @submit.prevent="resume"
      >
        <p class="font-medium">{{ t.otherKeyTitle(status.otherKey) }}</p>
        <p>{{ t.otherKeyHint }}</p>
        <UFormField :label="t.earlierPassword">
          <UInput v-model="form.earlierPassword" v-bind="SECRET_INPUT" :minlength="1" name="sicherung-frueher" class="w-full max-w-sm" required />
        </UFormField>
        <p v-if="error && !open" class="text-sm text-red-600" role="alert">{{ error }}</p>
        <UButton type="submit" color="warning" :label="t.resume" :loading="busy" />
      </form>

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
        <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
        <UButton type="submit" :label="t.check" :loading="busy" :disabled="jobRuns" />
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
        <UButton type="submit" :label="t.change" :loading="busy" :disabled="jobRuns" />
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
        <UButton type="submit" color="error" :label="t.forgotten" :loading="busy" :disabled="jobRuns" />
      </form>
    </div>
  </section>
</template>
