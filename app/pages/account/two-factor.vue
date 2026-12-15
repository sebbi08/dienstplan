<script setup lang="ts">
import { twoFactorRequiredRole } from '#shared/domain/loginSecurity'
import type { RecoveryCodesDto, TwoFactorSetupDto, TwoFactorStateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Zweiter Anmeldeschritt“ of the own account (server/services/twoFactor.ts): set it up (QR code or the key by hand, then
 * a code from the app), see how many Wiederherstellungs-Codes are left and make new ones, and „Auf allen anderen Geräten
 * abmelden“. While the step must be set up, this is the only page that opens (app/utils/routeAccess.ts).
 */
const t = de.twoFactor
const { user, fetch: refreshSession } = useUserSession()
const toast = useToast()
const confirm = useConfirm()

const { data: state, refresh } = await useFetch<TwoFactorStateDto>('/api/auth/two-factor', { key: 'two-factor-state' })
const mustSetUp = computed(() => state.value?.status === 'required')
const isOn = computed(() => state.value?.status === 'on')
const required = computed(() => !!user.value && twoFactorRequiredRole(user.value.role))

const setup = ref<TwoFactorSetupDto | null>(null)
const code = ref('')
const busy = ref(false)
const error = ref('')
/** The codes just made (setup or „Neue Codes erstellen“), shown once until „Fertig“. */
const codes = ref<string[] | null>(null)
const written = ref(false)
const wasSetup = ref(false)

async function run(action: () => Promise<void>) {
  busy.value = true
  error.value = ''
  try {
    await action()
  }
  catch (caught) {
    error.value = errorMessage(caught)
  }
  finally {
    busy.value = false
  }
}

const startSetup = () => run(async () => {
  setup.value = await $fetch<TwoFactorSetupDto>('/api/auth/two-factor/setup', { method: 'POST' })
  code.value = ''
})

const confirmSetup = () => run(async () => {
  const result = await $fetch<RecoveryCodesDto>('/api/auth/two-factor/confirm', { method: 'POST', body: { code: code.value } })
  codes.value = result.codes
  written.value = false
  wasSetup.value = true
  setup.value = null
  code.value = ''
})

const renew = () => run(async () => {
  const result = await $fetch<RecoveryCodesDto>('/api/auth/two-factor/recovery-codes', { method: 'POST', body: { code: code.value } })
  codes.value = result.codes
  written.value = false
  wasSetup.value = false
  code.value = ''
})

async function finish() {
  // While the step had to be set up, every other page was closed: now the start page opens.
  const leaving = mustSetUp.value
  codes.value = null
  await refresh()
  await refreshSession()
  if (wasSetup.value) toast.add({ title: t.doneToast, color: 'success' })
  if (leaving) await navigateTo('/')
}

/** The QR code as an image source. */
const qrSource = computed(() => (setup.value ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.value.qrSvg)}` : ''))

/** The key in groups of four, for typing it into the app by hand. */
const groupedSecret = computed(() => setup.value?.secret.replace(/(.{4})(?=.)/g, '$1 ') ?? '')

/** Prints the page: only the codes block shows on paper (print:hidden elsewhere). */
function printCodes() {
  window.print()
}

async function copyCodes() {
  if (!codes.value) return
  await navigator.clipboard.writeText(codes.value.join('\n'))
  toast.add({ title: t.copied, color: 'success' })
}

async function signOutOthers() {
  if (!await confirm(t.signOutOthersConfirm, { confirmLabel: t.signOutOthers, danger: false })) return
  await run(async () => {
    await $fetch('/api/auth/sign-out-others', { method: 'POST' })
    toast.add({ title: t.signedOutOthers, color: 'success' })
  })
}
</script>

<template>
  <div class="mx-auto max-w-xl space-y-6">
    <section class="space-y-4 rounded-lg bg-white p-6 ring-1 ring-gray-200 print:ring-0" data-testid="two-factor">
      <div class="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <h1 class="text-xl font-semibold">{{ t.title }}</h1>
        <UBadge v-if="state?.possible" :color="isOn ? 'success' : 'warning'" variant="soft" :label="isOn ? t.isOn : t.isOff" />
      </div>
      <template v-if="state && !state.possible">
        <p class="text-sm text-gray-600">{{ user?.role === 'terminal' ? t.notPossible : t.switchedOff }}</p>
      </template>

      <!-- The codes just made: shown once, until „Fertig“. -->
      <div v-else-if="codes" class="space-y-3" data-testid="two-factor-codes">
        <h2 class="text-lg font-semibold">{{ t.codesTitle }}</h2>
        <p class="text-sm text-gray-600 print:hidden">{{ t.codesHint }}</p>
        <p class="hidden text-sm print:block">{{ de.appName }} · {{ user?.username }}</p>
        <ol class="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-base">
          <li v-for="item in codes" :key="item">{{ item }}</li>
        </ol>
        <div class="flex flex-wrap gap-2 print:hidden">
          <UButton variant="outline" icon="i-lucide-copy" :label="t.copy" @click="copyCodes" />
          <UButton variant="outline" icon="i-lucide-printer" :label="t.print" @click="printCodes" />
        </div>
        <UCheckbox v-model="written" class="print:hidden" :label="t.written" data-testid="two-factor-written" />
        <UButton class="print:hidden" :disabled="!written" :label="t.done" @click="finish" />
      </div>

      <template v-else>
        <div class="space-y-2 text-sm text-gray-600">
          <p>{{ t.intro }}</p>
          <p>{{ required ? t.requiredRole : t.optional }}</p>
        </div>
        <UAlert v-if="mustSetUp" color="warning" variant="soft" :title="t.mustSetUp" />
        <UAlert
          v-else-if="state?.status === 'due' && state.deadline" color="warning" variant="soft"
          :title="t.banner(formatDate(state.deadline))"
        />

        <!-- Set up: the QR code, the key by hand, then a code from the app. -->
        <template v-if="!isOn">
          <UButton v-if="!setup" :loading="busy" :label="t.start" data-testid="two-factor-start" @click="startSetup" />
          <form v-else class="space-y-4" @submit.prevent="confirmSetup">
            <p class="text-sm">{{ t.step1 }}</p>
            <p class="text-sm">{{ t.step2 }}</p>
            <!-- An image, not v-html: the SVG of server/lib/qrCode.ts never runs as part of the page. -->
            <img class="mx-auto w-56 max-w-full" data-testid="two-factor-qr" :src="qrSource" :alt="t.qrAlt">
            <p class="text-xs text-gray-500">{{ t.onlyLatestQr }}</p>
            <p class="text-sm text-gray-600">{{ t.manual }}</p>
            <p class="select-all break-all rounded bg-gray-50 p-2 text-center font-mono text-base tracking-wider">
              {{ groupedSecret }}
            </p>
            <p class="text-sm">{{ t.step3 }}</p>
            <UFormField :label="de.login.code">
              <UInput v-model="code" autocomplete="one-time-code" inputmode="numeric" maxlength="7" class="w-full" required />
            </UFormField>
            <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
            <UButton type="submit" :loading="busy" :label="t.confirm" />
          </form>
          <p v-if="error && !setup" class="text-sm text-red-600">{{ error }}</p>
        </template>

        <!-- Set up: the state and new Wiederherstellungs-Codes. -->
        <template v-else>
          <p v-if="state?.since" class="text-sm">{{ t.since(formatDate(state.since.slice(0, 10))) }}</p>
          <p class="text-sm" :class="(state?.recoveryCodesLeft ?? 0) <= 3 ? 'text-amber-700' : ''">
            {{ t.codesLeft(state?.recoveryCodesLeft ?? 0) }}
            <template v-if="(state?.recoveryCodesLeft ?? 0) <= 3">{{ t.codesLow }}</template>
          </p>
          <form class="space-y-3 border-t border-gray-100 pt-4" @submit.prevent="renew">
            <h2 class="font-semibold">{{ t.renewTitle }}</h2>
            <p class="text-sm text-gray-600">{{ t.renewHint }}</p>
            <UFormField :label="de.login.code">
              <UInput v-model="code" autocomplete="one-time-code" inputmode="numeric" maxlength="7" class="w-full" required />
            </UFormField>
            <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
            <UButton type="submit" variant="outline" :loading="busy" :label="t.renew" />
          </form>
          <p class="text-sm text-gray-600">{{ user?.role === 'provider' ? t.lostPhoneProvider : t.lostPhone }}</p>
        </template>
      </template>
    </section>

    <section v-if="!codes && user?.role !== 'terminal'" class="space-y-3 rounded-lg bg-white p-6 ring-1 ring-gray-200 print:hidden">
      <h2 class="text-lg font-semibold">{{ t.devicesTitle }}</h2>
      <p class="text-sm text-gray-600">{{ t.devicesHint }}</p>
      <UButton variant="outline" icon="i-lucide-log-out" :disabled="busy" :label="t.signOutOthers" data-testid="sign-out-others" @click="signOutOthers" />
    </section>
  </div>
</template>
