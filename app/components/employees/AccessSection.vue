<script setup lang="ts">
import type { CountsOnlyStateDto, Role, UserDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDateTime } from '~/utils/format'
import { personRightsMode, providerSetsRights } from '~/utils/rights'
import { suggestUsername } from '~/utils/staffList'
import { MIN_PASSWORD_LENGTH } from '#shared/domain/loginSecurity'
import { accountLock, manageableRoles } from '#shared/domain/roles'

/**
 * The tab „Zugang“ of an employee: the account linked to the person (role, active, password reset) or, without one,
 * „Zugang einrichten“. The same routes and rights as the users page (users.manage; only a Träger may touch Träger).
 */
const props = defineProps<{ employeeId: number; employeeName: string }>()
const LINKED_ROLES: Role[] = ['admin', 'group_lead', 'observer']
const { data: users, refresh: refreshUsers } = await useFetch<UserDto[]>('/api/users')
/**
 * „Nur Kinderzahlen“, a setting of the person with or without an account (the server says whether it is offered: not for
 * a Leitung or Träger account, not for viewers who set no child rights; a Gruppenleitung's only the Träger changes).
 */
const { data: countsOnly, refresh: refreshCountsOnly } = await useFetch<CountsOnlyStateDto>(() => `/api/employees/${props.employeeId}/counts-only`)
const refreshVisibility = useVisibilityRefresh()
// A changed or new account can change whether the setting is offered, and who has a right (the badges on the other tabs).
const refresh = () => Promise.all([refreshUsers(), refreshCountsOnly(), refreshVisibility()])
const run = useAction(refresh)
/** The checkbox; saved on every change, back to the stored state when the server refuses. */
const countsOnlyChecked = ref(false)
watch(countsOnly, state => (countsOnlyChecked.value = state?.countsOnly ?? false), { immediate: true })
async function saveCountsOnly() {
  const value = countsOnlyChecked.value
  const ok = await run(() => $fetch<CountsOnlyStateDto>(`/api/employees/${props.employeeId}/counts-only`, {
    method: 'PUT', body: { countsOnly: value },
  }), value ? de.employees.access.countsOnlyOn : de.employees.access.countsOnlyOff)
  if (!ok) countsOnlyChecked.value = countsOnly.value?.countsOnly ?? false
}
const { can } = useCan()
const canProviderAccounts = computed(() => can('users.providerAccounts'))

/** The account linked to this person, as an editable copy. */
const account = ref<UserDto | null>(null)
watch([users, () => props.employeeId], () => {
  const linked = (users.value ?? []).find(candidate => candidate.employeeId === props.employeeId)
  account.value = linked ? { ...linked } : null
}, { immediate: true })
const { user: sessionUser } = useUserSession()
/** The stored role: the rights belong to the saved account (a changed role is saved first). */
const storedRole = computed(() => (users.value ?? []).find(user => user.id === account.value?.id)?.role)
// As the server: the own account only the Träger changes, a Träger account only a Träger, and a Mitarbeiter with
// „Zugänge verwalten“ only tablet accounts (`accountLock`).
const lock = computed(() => (account.value
  ? accountLock({ id: sessionUser.value?.id, role: sessionUser.value?.role }, can, { id: account.value.id, role: storedRole.value ?? account.value.role })
  : null))
const locked = computed(() => lock.value !== null)
const lockText = computed(() => (lock.value === 'own' ? de.users.ownLocked : lock.value === 'role' ? de.users.roleLocked : de.users.providerLocked))
/**
 * A linked account can be Leitung, Gruppenleitung or Mitarbeiter, as far as the actor manages the role (a Träger
 * account stays Träger for a Träger); never the tablet.
 */
const roleItems = computed(() => ((canProviderAccounts.value && account.value?.role === 'provider' ? ['provider'] : []) as Role[])
  .concat(LINKED_ROLES.filter(role => manageableRoles(sessionUser.value?.role, can).includes(role)))
  .map(role => ({ label: de.users.roles[role], value: role })))

function save() {
  const target = account.value
  if (!target) return
  run(() => $fetch<unknown>(`/api/users/${target.id}`, {
    method: 'PUT', body: { role: target.role, employeeId: props.employeeId, active: target.active },
  }), de.common.saved)
}

/**
 * The person's rights: the Träger every switch, the Leitung „eintragen und Akten ändern“ of a Mitarbeiter; for a
 * Gruppenleitung the Leitung only gets the hint that the Träger sets them (no request, the server answers 403).
 */
const rightsMode = computed(() => (storedRole.value ? personRightsMode({ role: sessionUser.value?.role, can }, storedRole.value) : null))
const rightsByProvider = computed(() => !!storedRole.value && providerSetsRights({ can }, storedRole.value))

const resetOpen = ref(false)
const resetValue = ref('')
function openReset() {
  resetValue.value = ''
  resetOpen.value = true
}
async function submitReset() {
  const target = account.value
  if (!target) return
  const ok = await run(() => $fetch<unknown>(`/api/users/${target.id}/reset-password`, { method: 'POST', body: { password: resetValue.value } }), de.common.saved)
  if (ok) resetOpen.value = false
}

// „Zweiten Anmeldeschritt zurücksetzen“: only who manages the Träger accounts (like the list on Benutzer).
const confirm = useConfirm()
async function resetTwoFactor() {
  const target = account.value
  if (!target || !await confirm(de.users.twoFactorResetConfirm(target.username), { confirmLabel: de.users.twoFactorReset })) return
  await run(() => $fetch<unknown>(`/api/users/${target.id}/two-factor-reset`, { method: 'POST' }), de.users.twoFactorResetDone)
}

// „Zugang einrichten“: the username proposed from the name until it is changed by hand. Only the roles the actor manages
// (none for a Mitarbeiter with „Zugänge verwalten“: tablets have no person).
const createRoleItems = computed(() => (['observer', 'group_lead', 'admin'] as Role[])
  .filter(role => manageableRoles(sessionUser.value?.role, can).includes(role))
  .map(role => ({ label: de.users.roles[role], value: role })))
const form = reactive<{ username: string; password: string; role: Role }>({ username: '', password: '', role: 'observer' })
const usernameEdited = ref(false)
watch([users, () => props.employeeName], () => {
  if (!usernameEdited.value) form.username = suggestUsername(props.employeeName, (users.value ?? []).map(user => user.username))
}, { immediate: true })
async function create() {
  const ok = await run(() => $fetch<unknown>('/api/users', {
    method: 'POST', body: { username: form.username, password: form.password, role: form.role, employeeId: props.employeeId },
  }), de.common.saved)
  if (ok) {
    Object.assign(form, { password: '', role: 'observer' })
    usernameEdited.value = false
  }
}
</script>

<template>
  <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ de.employees.access.title }}</h2>

    <template v-if="account">
      <p class="text-sm text-gray-600">{{ de.employees.access.linked }}</p>
      <form class="grid gap-3 sm:grid-cols-3 sm:items-end" @submit.prevent="save">
        <UFormField :label="de.users.username">
          <p class="py-1.5 text-sm font-medium">{{ account.username }}</p>
        </UFormField>
        <UFormField :label="de.users.role">
          <p v-if="locked" class="py-1.5 text-sm">{{ de.users.roles[account.role] }}</p>
          <USelect v-else v-model="account.role" :items="roleItems" class="w-full" />
        </UFormField>
        <div class="space-y-1.5 text-sm">
          <label class="flex items-center gap-2">
            <input v-model="account.active" type="checkbox" :disabled="locked"> {{ de.users.active }}
          </label>
        </div>
        <div class="space-y-1 text-xs text-gray-500 sm:col-span-3">
          <p v-if="!account.active">{{ de.employees.access.inactiveHint }}</p>
          <p v-if="account.mustChangePassword">{{ de.users.mustChange }}</p>
          <p v-if="account.lockedUntil && account.lockedUntil > new Date().toISOString()">{{ de.users.locked(formatDateTime(account.lockedUntil)) }}</p>
          <p v-if="account.twoFactor && de.users.twoFactor[account.twoFactor]">{{ de.users.twoFactor[account.twoFactor] }}</p>
        </div>
        <p v-if="locked" class="text-xs text-gray-500 sm:col-span-3">{{ lockText }}</p>
        <div v-else class="flex flex-wrap gap-2 sm:col-span-3">
          <UButton type="submit" :label="de.common.save" />
          <UButton color="neutral" variant="outline" icon="i-lucide-key-round" :label="de.users.resetPassword" @click="openReset" />
          <UButton
            v-if="canProviderAccounts && account.twoFactor === 'on' && account.id !== sessionUser?.id" color="neutral"
            variant="outline" icon="i-lucide-shield-off" :label="de.users.twoFactorReset" @click="resetTwoFactor"
          />
        </div>
      </form>
      <!-- The person's rights (exceptions from the role). -->
      <template v-if="rightsMode">
        <UsersRightsExceptions v-if="account.role === storedRole" :key="account.id" :user-id="account.id" :mode="rightsMode" />
        <p v-else class="text-xs text-gray-500">{{ de.rights.roleChangedHint }}</p>
      </template>
      <p v-else-if="rightsByProvider" class="text-xs text-gray-500">
        {{ account.role === storedRole ? de.rights.groupLeadByProvider : de.rights.roleChangedHint }}
      </p>
    </template>

    <template v-else>
      <p class="text-sm text-gray-600">{{ de.employees.access.none }}</p>
      <p v-if="createRoleItems.length === 0" class="text-xs text-gray-500">{{ de.users.roleLocked }}</p>
      <form v-else class="grid gap-3 sm:grid-cols-3 sm:items-start" @submit.prevent="create">
        <UFormField :label="de.users.username" :help="de.employees.access.usernameHint">
          <UInput
            v-model="form.username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="50"
            class="w-full" required @update:model-value="usernameEdited = true"
          />
        </UFormField>
        <UFormField :label="de.users.password">
          <UInput v-model="form.password" type="password" autocomplete="new-password" :minlength="MIN_PASSWORD_LENGTH" maxlength="200" class="w-full" required />
        </UFormField>
        <UFormField :label="de.users.role">
          <USelect v-model="form.role" :items="createRoleItems" class="w-full" />
        </UFormField>
        <p class="text-xs text-gray-500 sm:col-span-3">{{ de.employees.access.passwordHint }}</p>
        <div class="sm:col-span-3"><UButton type="submit" icon="i-lucide-user-plus" :label="de.employees.access.setUp" /></div>
      </form>
    </template>

    <!-- „Nur Kinderzahlen“: with or without an account; not offered for Leitung and Träger accounts. -->
    <div v-if="countsOnly?.offered" class="space-y-1 border-t border-gray-200 pt-3">
      <label class="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input v-model="countsOnlyChecked" type="checkbox" class="size-4" :disabled="!countsOnly.editable" @change="saveCountsOnly">
        {{ de.employees.access.countsOnly }}
      </label>
      <MoreHint class="text-xs text-gray-500" :text="de.employees.access.countsOnlyHint" :more="de.employees.access.countsOnlyHintMore" />
      <p v-if="!countsOnly.editable" class="text-xs text-gray-500">{{ de.employees.access.countsOnlyByProvider }}</p>
      <p v-if="countsOnly.countsOnly && account" class="text-xs text-amber-800">{{ de.employees.access.countsOnlyRightsNote }}</p>
    </div>

    <NuxtLink to="/admin/users" class="inline-block text-sm text-sky-700 hover:underline">{{ de.employees.access.usersPage }}</NuxtLink>

    <UModal v-model:open="resetOpen" :title="`${de.users.resetPassword}: ${account?.username ?? ''}`">
      <template #body>
        <form class="space-y-3" @submit.prevent="submitReset">
          <UFormField :label="de.users.newPassword"><UInput v-model="resetValue" type="password" autocomplete="new-password" :minlength="MIN_PASSWORD_LENGTH" class="w-full" required /></UFormField>
          <p class="text-xs text-gray-500">{{ de.users.resetHint }}</p>
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="resetOpen = false" />
            <UButton type="submit" :label="de.common.save" />
          </div>
        </form>
      </template>
    </UModal>
  </section>
</template>
