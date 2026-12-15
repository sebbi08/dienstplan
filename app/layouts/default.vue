<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import type { BackupStatusDto, LeaveSettingsDto, MySignRequestCountDto, SignRequestCountsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { HANDBOOK_PATH, helpMenu, STAFF_GUIDE_PATH } from '~/utils/handbook'
import { pathAfterFacilitySwitch } from '~/utils/facilitySwitch'
import { isEntryActive, isGroupActive, navMenu, navLabelWithCount, type NavEntry, type NavMenu } from '~/utils/navMenu'
import { menuButtonLabel } from '~/utils/openItems'
import { isPlanEditorView, TWO_FACTOR_PATH } from '~/utils/routeAccess'
import { formatDate } from '~/utils/format'
import { PRIVACY_PATH, privacyPath } from '~/utils/settingsAreas'
import { TABLET_START_PATH } from '~/utils/tabletBack'
import { unlockBarShown } from '~/utils/tabletLock'
import type { DropdownMenuItem } from '@nuxt/ui'

const { user, loggedIn, clear } = useUserSession()
const today = parseIsoDate(todayIso())
// Sticky on every screen; on phones it slides away while scrolling down and returns when scrolling up.
const headerHidden = useHideOnScroll()

// Unread messages about changed duties show as a count on "Mein Dienstplan"; checked again on every page change.
const notifications = useMyNotifications()
// The phone's menu button counts what „Offen für dich“ counts – everything waiting, one number (the layout loads it once
// per page, only where it is shown).
useOpenItemsLoader()
const openItems = useOpenItems()
// Leave requests: planners see „Kalender & Urlaub“ with the number of open requests (module switched on by the Träger).
const signedIn = computed(() => !!user.value && user.value.role !== 'terminal')
const { data: leave, refresh: refreshLeave } = useFetch<LeaveSettingsDto>('/api/leave-settings', {
  key: 'leave-settings', immediate: signedIn.value, watch: false,
})
// Facility switcher: the Träger picks the facility they work in, the Leitung only sees theirs.
const { data: facilities, refresh: refreshFacilities, activeName } = useFacilities()
const { can } = useCan()
// „Kontakte“ for accounts that do not maintain the address book: only once the facility has contacts for the staff (a
// staff account belongs to a facility through its employee), and never without „Kontakte: ansehen“ (the route refuses).
const { data: staffContacts } = useFetch<{ count: number }>('/api/contacts/staff-count', {
  key: 'contacts-staff-count', watch: false,
  immediate: signedIn.value && can('contacts.view') && !can('contacts.manage') && (user.value?.employeeId != null || user.value?.role === 'admin'),
})
// „Dokumente (2)“: the entries of „Wissen“ the account's employee still has to confirm.
const { data: knowledgeOpen } = useFetch<{ count: number }>('/api/knowledge/open-count', {
  key: 'knowledge-open-count', watch: false,
  immediate: signedIn.value && can('knowledge.view') && user.value?.employeeId != null,
})
// „Zu unterschreiben (1)“: the requests to sign the account's employee still has open; checked again on every page change.
const { data: signOpen, refresh: refreshSignOpen } = useFetch<MySignRequestCountDto>('/api/my/sign-requests/count', {
  key: 'sign-open-count', watch: false, immediate: signedIn.value && user.value?.employeeId != null,
})
// „Mitarbeitende (1)“ and its tab „Unterschriften (1)“ for the senders: requests to sign that are overdue (someone has not
// signed by the due date) and what came back (signed, declined) since the account last opened the tab (one fetch).
const { data: signOverdue, refresh: refreshSignOverdue } = useFetch<SignRequestCountsDto>('/api/sign-requests/overdue-count', {
  key: 'sign-overdue-count', watch: false, immediate: signedIn.value && can('signRequests.manage'),
})
// Switching the facility is the Träger's (PUT /api/facilities/active needs facilities.manage).
const canSwitchFacility = computed(() => can('facilities.manage'))
const facilityItems = computed(() => (facilities.value?.facilities ?? []).map(facility => ({ label: facility.name, value: facility.id })))
const toast = useToast()
async function switchFacility(facilityId: number) {
  if (facilityId === facilities.value?.activeId) return
  try {
    await $fetch<unknown>('/api/facilities/active', { method: 'PUT', body: { facilityId } })
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
    return
  }
  // Every page shows data of the active facility, so start over with fresh data on the same page; a page of one record of
  // the old facility (e.g. an employee, which would 404) goes to the list of its area.
  await reloadNuxtApp({ path: pathAfterFacilitySwitch(route.fullPath), ttl: 0 })
}

const route = useRoute()
watch(() => route.fullPath, () => {
  if (notifications.enabled.value) notifications.refresh()
  if (signedIn.value) refreshLeave()
  if (signedIn.value && user.value?.employeeId != null) refreshSignOpen()
  if (signedIn.value && can('signRequests.manage')) refreshSignOverdue()
  if (can('settings.facility')) refreshFacilities()
})

// The entries, grouped: Leitung/Träger see the everyday pages directly and the rest under "Mehr" (and their own pages
// under "Meins" when linked to an employee); Mitarbeiter have a short row and their own lists under "Meins", the tablet
// its short list.
const menu = computed<NavMenu>(() => navMenu({
  role: user.value?.role ?? 'observer',
  can,
  employeeId: user.value?.employeeId ?? null,
  isPlanner: !!leave.value?.isPlanner,
  openCount: leave.value?.openCount ?? 0,
  unread: notifications.unread.value.length,
  today,
  staffContacts: (staffContacts.value?.count ?? 0) > 0,
  knowledgeOpen: knowledgeOpen.value?.count ?? 0,
  signOpen: signOpen.value?.count ?? 0,
  signOverdue: signOverdue.value?.overdue ?? 0,
  signReturns: (signOverdue.value?.signReturned ?? 0) + (signOverdue.value?.signDeclined ?? 0),
}))
const isTerminal = computed(() => user.value?.role === 'terminal')
// The Leitung/Träger header has many entries; on mid-size screens it gets tighter so it stays on one line.
const tight = computed(() => menu.value.more.length > 0)
const toItems = (entries: NavEntry[]): DropdownMenuItem[] =>
  entries.map(entry => ({ label: entry.label, to: entry.to, active: isEntryActive(route.path, entry) }))
// Passwort ändern sits under "Mehr" for Leitung/Träger, set apart from the pages ("Mehr" is active on it, too).
const passwordEntry: NavEntry = { label: de.nav.password, to: '/account/password', match: '/account/password' }
// „Anmeldung & Geräte“ beside it: the second sign-in step and „Auf allen anderen Geräten abmelden“ (never the tablet).
const twoFactorEntry: NavEntry = { label: de.nav.twoFactor, to: TWO_FACTOR_PATH, match: TWO_FACTOR_PATH }
// „Handbuch“ (Träger, Leitung) beside it under "Mehr", „Anleitung“ (with a linked employee) set apart under "Meins";
// on phones both sit in the panel's footer with „Passwort ändern“ (app/utils/handbook.ts helpMenu).
const help = computed(() => helpMenu({ role: user.value?.role ?? 'observer', employeeId: user.value?.employeeId ?? null }))
const handbookEntry: NavEntry = { label: de.nav.handbook, to: HANDBOOK_PATH, match: HANDBOOK_PATH }
const guideEntry: NavEntry = { label: de.nav.guide, to: STAFF_GUIDE_PATH, match: STAFF_GUIDE_PATH }
// „Datenschutzhinweise“: the Träger's privacy notice (once an address is set), in a new tab, beside the help entries –
// under "Mehr" and "Meins" and in the phone panel's footer. The tablet shows it on its start page.
const privacyNotice = usePrivacyNotice()
const privacyItems = computed<DropdownMenuItem[]>(() => (privacyNotice.value
  ? [{ label: privacyNotice.value.label, to: privacyNotice.value.url, target: '_blank', rel: 'noopener noreferrer', external: true, icon: 'i-lucide-shield' }]
  : []))
const moreItems = computed<DropdownMenuItem[][]>(() => [
  toItems(menu.value.more),
  [
    ...(help.value.handbook ? toItems([handbookEntry]).map(item => ({ ...item, icon: 'i-lucide-book-open' })) : []),
    ...toItems([passwordEntry]).map(item => ({ ...item, icon: 'i-lucide-key-round' })),
    ...toItems([twoFactorEntry]).map(item => ({ ...item, icon: 'i-lucide-shield-check' })),
    ...privacyItems.value,
  ],
].filter(group => group.length))
const moreEntries = computed(() => [...menu.value.more, ...(help.value.handbook ? [handbookEntry] : []), passwordEntry, twoFactorEntry])
const mineItems = computed<DropdownMenuItem[][]>(() => [
  toItems(menu.value.mine),
  ...(help.value.guide ? [toItems([guideEntry]).map(item => ({ ...item, icon: 'i-lucide-life-buoy' }))] : []),
  // Without "Mehr" (the Mitarbeiter) the link sits here.
  ...(privacyItems.value.length && !menu.value.more.length && !help.value.handbook ? [privacyItems.value] : []),
])
const mineEntries = computed(() => [...menu.value.mine, ...(help.value.guide ? [guideEntry] : [])])
const linkClass = (entry: NavEntry) => (isEntryActive(route.path, entry) ? 'bg-gray-100 font-medium' : '')
const groupClass = (entries: NavEntry[]) => (isGroupActive(route.path, entries) ? 'bg-gray-100 font-medium' : '')

// Phones: one header line with a "Menü" button that opens a panel with every entry; it closes after a tap or page change.
const menuOpen = ref(false)
watch(() => route.fullPath, () => { menuOpen.value = false })
const phoneGroups = computed(() => [
  { title: '', entries: menu.value.main },
  { title: navLabelWithCount(de.nav.mine, menu.value.mineCount), entries: menu.value.mine },
  { title: navLabelWithCount(de.nav.more, menu.value.moreCount), entries: menu.value.more },
].filter(group => group.entries.length))

// At the tablet, a child page shows who unlocked it and the lock button instead of the menu; that bar never slides away,
// so "Sperren" stays in reach on a narrow tablet.
// So does the plan editor at the tablet („Dienstplan bearbeiten“), which runs with the same unlock; the bar stays until
// the tablet has left the plan pages after a lock (the bar takes it to the start page).
// And so does the start page while a person has unlocked it: going back there keeps the unlock, with „Sperren (‹Name›)“.
// Never while a lock is queued: the lock wins (useChildRights).
const { editingPlan, unlock, lockQueued } = useChildRights()
const planEditorOpen = ref(false)
watch([() => isPlanEditorView(route.path, route.query), editingPlan], ([editorView, editing]) => {
  if (!editorView) planEditorOpen.value = false
  else if (editing) planEditorOpen.value = true
}, { immediate: true })
const tabletChildren = computed(() => user.value?.role === 'terminal'
  && unlockBarShown({ path: route.path, unlocked: unlock.value?.unlocked === true && !lockQueued.value, planEditorOpen: planEditorOpen.value }))
// „← Zurück“ and „Start“ at the top left of every tablet page but the start page (a home-screen app has no back button);
// they take the place of the header's small „Start“. The lock bar shows them too.
const tabletNav = computed(() => isTerminal.value && route.path !== TABLET_START_PATH)

const pageFacility = usePageFacility()
// „Bitte lege ein Sicherungs-Passwort fest“: for the Träger (backup.download) on every page until one is set, but on the
// tab „Datensicherung“ itself, which says it there (app/components/settings/BackupSection.vue, same key).
const { data: backupStatus } = useFetch<BackupStatusDto>('/api/backup/status', {
  key: 'backup-status', watch: false, immediate: signedIn.value && can('backup.download'),
})
const backupBanner = computed(() => signedIn.value && can('backup.download') && backupStatus.value?.passwordSet === false
  && !(route.path === PRIVACY_PATH && route.query.tab === 'backup'))

/** The deadline of the second step's transition period as „TT.MM.JJJJ“ while the account has not set it up yet. */
const twoFactorBanner = computed(() => (user.value?.twoFactor === 'due' && user.value.twoFactorDeadline && route.path !== TWO_FACTOR_PATH
  ? formatDate(user.value.twoFactorDeadline)
  : null))

async function logout() {
  await clear()
  // The next login in this tab must not send the previous account's facility.
  pageFacility.value = null
  await navigateTo('/login')
}
</script>

<template>
  <div class="min-h-screen bg-gray-50 text-gray-900">
    <!-- data-app-header: the child record's jump bar sticks right below it. -->
    <header
      v-if="loggedIn" data-app-header class="sticky top-0 z-40 border-b border-gray-200 bg-white transition-transform duration-200 print:hidden"
      :class="headerHidden && !tabletChildren ? 'max-md:-translate-y-full' : ''"
    >
      <TerminalTabletUnlockBar v-if="tabletChildren" />
      <!-- The tablet keeps its header exactly as before; the spacing below only applies to the other accounts. -->
      <div
        v-else class="mx-auto flex max-w-[1800px] items-center px-4 py-2"
        :class="isTerminal ? 'flex-wrap gap-3' : 'gap-x-3 gap-y-2 md:flex-wrap md:max-xl:gap-x-2'"
      >
        <TerminalTabletNav v-if="tabletNav" />
        <NuxtLink to="/" class="font-semibold" :class="isTerminal ? '' : 'shrink-0'">{{ de.appName }}</NuxtLink>
        <USelect
          v-if="canSwitchFacility && facilityItems.length" :model-value="facilities?.activeId ?? undefined" :items="facilityItems"
          size="sm" class="min-w-0 max-md:max-w-48 max-md:flex-1 md:w-32 xl:w-48" :aria-label="de.facilities.active"
          @update:model-value="switchFacility(Number($event))"
        />
        <span
          v-else-if="activeName" class="rounded bg-gray-100 px-2 py-0.5 text-sm text-gray-700"
          :class="isTerminal ? '' : 'min-w-0 truncate'" :title="isTerminal ? de.facilities.active : `${de.facilities.active}: ${activeName}`"
        >{{ activeName }}</span>
        <!-- Wide screens (and always at the tablet): the entries in the header line. -->
        <nav v-if="!tabletNav" :aria-label="de.nav.mainMenu" class="flex-wrap" :class="isTerminal ? 'flex gap-1' : 'hidden items-center gap-0.5 md:flex'">
          <NuxtLink
            v-for="link in menu.main" :key="link.to" :to="link.to"
            class="rounded py-1 text-sm hover:bg-gray-100"
            :class="[linkClass(link), isTerminal ? 'px-2' : tight ? 'whitespace-nowrap px-1.5 xl:px-2' : 'whitespace-nowrap px-2']"
          >
            {{ link.label }}
          </NuxtLink>
          <UDropdownMenu v-if="menu.more.length || help.handbook" :items="moreItems" :content="{ align: 'start' }">
            <UButton
              color="neutral" variant="ghost" size="sm" :label="navLabelWithCount(de.nav.more, menu.moreCount)" trailing-icon="i-lucide-chevron-down"
              class="px-1.5 py-1 text-sm font-normal text-gray-900 xl:px-2" :class="groupClass(moreEntries)"
            />
          </UDropdownMenu>
          <UDropdownMenu v-if="menu.mine.length" :items="mineItems" :content="{ align: 'start' }">
            <UButton
              color="neutral" variant="ghost" size="sm" :label="navLabelWithCount(de.nav.mine, menu.mineCount)" trailing-icon="i-lucide-chevron-down"
              class="whitespace-nowrap px-1.5 py-1 text-sm font-normal text-gray-900 xl:px-2" :class="groupClass(mineEntries)"
            />
          </UDropdownMenu>
        </nav>
        <div class="ml-auto items-center gap-2 text-sm" :class="isTerminal ? 'flex' : 'hidden md:flex'">
          <span class="text-gray-500" :class="tight ? 'hidden 2xl:inline' : ''">{{ user?.username }}</span>
          <UButton v-if="!isTerminal && !tight" size="xs" color="neutral" variant="ghost" to="/account/password" :label="de.nav.password" />
          <UButton v-if="!isTerminal && !tight" size="xs" color="neutral" variant="ghost" :to="TWO_FACTOR_PATH" :label="de.nav.twoFactor" />
          <UButton
            size="xs" color="neutral" variant="outline" :label="de.nav.logout" :title="`${de.nav.signedInAs} ${user?.username ?? ''}`"
            :class="tight ? 'hidden 2xl:inline-flex' : ''" @click="logout"
          />
          <!-- Leitung/Träger below 2xl: only the icon, so the header of a laptop stays on one line. -->
          <UButton
            v-if="tight" size="xs" color="neutral" variant="outline" icon="i-lucide-log-out" class="2xl:hidden"
            :aria-label="de.nav.logout" :title="`${de.nav.logout} (${de.nav.signedInAs} ${user?.username ?? ''})`" @click="logout"
          />
        </div>
        <!-- Phones: one line, everything else in the panel behind "Menü". -->
        <UButton
          v-if="!isTerminal" color="neutral" variant="outline" size="sm" icon="i-lucide-menu"
          :label="menuButtonLabel(openItems.links.value)" class="ml-auto shrink-0 md:hidden" @click="menuOpen = true"
        />
      </div>
    </header>
    <!-- From the left and narrower than the screen: the close button never lies outside a phone's screen (no sideways
         scrolling), and a tap on the visible page beside the panel closes it too. -->
    <USlideover
      v-if="loggedIn && !isTerminal" v-model:open="menuOpen" :title="de.nav.menu" side="left"
      :description="`${de.nav.signedInAs} ${user?.username ?? ''}`" class="print:hidden"
      :ui="{ content: 'w-[85vw] max-w-xs overflow-x-hidden', close: 'size-11 justify-center' }"
    >
      <template #body>
        <nav :aria-label="de.nav.mainMenu" class="flex flex-col gap-4">
          <div v-for="group in phoneGroups" :key="group.title">
            <p v-if="group.title" class="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{{ group.title }}</p>
            <NuxtLink
              v-for="link in group.entries" :key="link.to" :to="link.to"
              class="block rounded px-2 py-2 hover:bg-gray-100" :class="linkClass(link)" @click="menuOpen = false"
            >
              {{ link.label }}
            </NuxtLink>
          </div>
        </nav>
      </template>
      <template #footer>
        <div class="flex w-full flex-col gap-2">
          <UButton v-if="help.handbook" color="neutral" variant="ghost" icon="i-lucide-book-open" :to="HANDBOOK_PATH" :label="de.nav.handbook" @click="menuOpen = false" />
          <UButton v-if="help.guide" color="neutral" variant="ghost" icon="i-lucide-life-buoy" :to="STAFF_GUIDE_PATH" :label="de.nav.guide" @click="menuOpen = false" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-key-round" to="/account/password" :label="de.nav.password" @click="menuOpen = false" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-shield-check" :to="TWO_FACTOR_PATH" :label="de.nav.twoFactor" @click="menuOpen = false" />
          <UButton
            v-if="privacyNotice" color="neutral" variant="ghost" icon="i-lucide-shield" :to="privacyNotice.url" target="_blank"
            rel="noopener noreferrer" external :label="privacyNotice.label" data-testid="privacy-notice-menu"
          />
          <UButton color="neutral" variant="outline" icon="i-lucide-log-out" :label="de.nav.logout" @click="logout" />
        </div>
      </template>
    </USlideover>
    <!-- The transition period of the second sign-in step: on every page until it is set up (or the deadline is over). -->
    <div v-if="twoFactorBanner" class="mx-auto max-w-[1800px] px-4 pt-4 print:hidden" data-testid="two-factor-banner">
      <UAlert
        color="warning" variant="soft" icon="i-lucide-shield-alert" :title="de.twoFactor.banner(twoFactorBanner)"
        :actions="[{ label: de.twoFactor.bannerButton, to: TWO_FACTOR_PATH, color: 'warning', variant: 'solid' }]"
      />
    </div>
    <div v-if="backupBanner" class="mx-auto max-w-[1800px] px-4 pt-4 print:hidden" data-testid="backup-password-banner">
      <UAlert
        color="warning" variant="soft" icon="i-lucide-shield-alert" :title="de.backupEncryption.missingTitle"
        :actions="[{ label: de.backupEncryption.bannerButton, to: privacyPath('backup'), color: 'warning', variant: 'solid' }]"
      />
    </div>
    <main class="mx-auto max-w-[1800px] p-4">
      <slot />
    </main>
    <IdleWarning v-if="loggedIn && user?.idleLogout" />
  </div>
</template>
