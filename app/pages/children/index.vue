<script setup lang="ts">
import { CHILD_SORTS, type ChildSort } from '#shared/domain/childSort'
import { parseIsoDate } from '#shared/domain/dates'
import type { BirthdayDto, ChildListItemDto } from '#shared/types/api'
import { de } from '~/locales/de'
import {
  areaOfTab, childrenTabVisible, defaultChildrenTab, readChildrenTabMemory, requestedChildrenTab, tabForArea, visibleChildrenAreas,
  writeChildrenTabMemory, type ChildrenArea, type ChildrenTab, type ChildrenTabMemory, type ChildrenViewer,
} from '~/utils/childrenAreas'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate, monthTitle } from '~/utils/format'

// In the office the account's rights, at the tablet those of the person who unlocked it.
const { rights, onTablet } = useChildRights()
const canCreate = computed(() => !!rights.value?.canEdit)
const isLeader = computed(() => !!rights.value?.isManager)
// Without both switches the tablet shows no planned children for people without manager rights.
const showPlanned = computed(() => !!rights.value && (rights.value.showWaitlist || rights.value.showFutureContracts))
// The facility's order of the children inside each group: only Leitung and Träger (settings.facility, as the server
// checks) see the select, never the tablet; everyone else just sees the lists in that order.
const { can } = useCan()
const canSort = computed(() => !onTablet.value && can('settings.facility'))
const SORT_TABS: ChildrenTab[] = ['attendance', 'list', 'overview']
const sortItems = CHILD_SORTS.map(value => ({ label: de.children.sort.options[value], value }))
const sort = ref<ChildSort | null>(null)
const SORT_KEYS = ['children-active', 'children-overview', 'children-open', 'attendance-day', 'attendance-month']
const { busy: sorting, run: runSort } = useBusyAction(() => refreshNuxtData(SORT_KEYS))
async function loadSort() {
  if (!canSort.value || sort.value) return
  try { sort.value = (await $fetch<{ sort: ChildSort }>('/api/children/sort')).sort } catch { /* the select stays hidden */ }
}
// Also when the rights arrive or change after mounting (the select would otherwise stay hidden until a reload).
onMounted(() => watch(canSort, loadSort, { immediate: true }))
async function changeSort(next: ChildSort) {
  const previous = sort.value
  sort.value = next
  const ok = await runSort(() => $fetch<{ sort: ChildSort }>('/api/children/sort', { method: 'PUT', body: { sort: next } }), de.common.saved)
  if (!ok) sort.value = previous
}
const lookups = useChildLookups()
const { groupName, staff } = lookups

const { data: active, error } = await useFetch<ChildListItemDto[]>('/api/children', { query: { status: 'active' }, key: 'children-active' })
const { data: birthdayList } = await useFetch<BirthdayDto[]>('/api/children/birthdays', { key: 'children-birthdays' })
await lookups.ready

// The areas Heute, Wochenübersicht, Kinder and Planung with their sub-tabs (app/utils/childrenAreas.ts): the Planung is for Leitung
// and Träger only (the server answers 403 to everybody else), the Personalschlüssel never at the tablet; without manager
// rights the planned children follow „Offen“ in Kinder, as far as the tablet's switches allow.
// „Infogespräche“ in Planung: whoever keeps them (visits.manage), never at the tablet. „Unfälle“ in Kinder: whoever sees
// the facility's accident reports (accidents.manage), never at the tablet.
const viewer = computed<ChildrenViewer>(() => ({
  isManager: isLeader.value, onTablet: onTablet.value, showPlanned: showPlanned.value, infoVisits: can('visits.manage'),
  accidents: can('accidents.manage'),
}))
const areas = computed(() => visibleChildrenAreas(viewer.value))
const shown = (key: ChildrenTab) => childrenTabVisible(key, viewer.value)

// The page opens with Heute → Anwesenheit (spec Anwesenheit §3.1), with `?tab=` (an old tab key or an area) on that
// sub-tab, otherwise with the one this device used last.
const route = useRoute()
const fromAddress = () => requestedChildrenTab(route.query.tab, viewer.value)
const tab = ref<ChildrenTab>(fromAddress() ?? defaultChildrenTab(viewer.value))
const area = computed(() => areaOfTab(tab.value, viewer.value))
const areaTabs = computed(() => areas.value.find(entry => entry.area === area.value)?.tabs ?? [])
let memory: ChildrenTabMemory = { tab: null, last: {} }
function restore() {
  memory = readChildrenTabMemory()
  if (fromAddress()) return
  const remembered = requestedChildrenTab(memory.tab, viewer.value)
  if (remembered) tab.value = remembered
}
// The device's memory is read after mounting on a full page load (so the server's page matches), at once otherwise.
if (import.meta.client && !useNuxtApp().isHydrating) restore()
else onMounted(restore)

function selectTab(next: ChildrenTab) {
  tab.value = next
  memory = { tab: next, last: { ...memory.last, [areaOfTab(next, viewer.value)]: next } }
  writeChildrenTabMemory(memory)
}
// A link on this page to another sub-tab (`?tab=ifsg` from the reminders) opens it without a reload.
watch(() => route.query.tab, () => {
  const requested = fromAddress()
  if (requested) selectTab(requested)
})
function selectArea(next: ChildrenArea) {
  const target = tabForArea(next, viewer.value, memory.last)
  if (target) selectTab(target)
}
// A keep-alive at the tablet (or another person unlocking) can hide the open sub-tab: the area's first visible one, else
// the default.
watch(viewer, (current) => {
  if (!childrenTabVisible(tab.value, current)) tab.value = tabForArea(area.value, current) ?? defaultChildrenTab(current)
})

const TAB_LABELS: Record<ChildrenTab, string> = {
  attendance: de.attendance.tab, week: de.groupBook.tab, list: de.children.tabs.list, overview: de.children.tabs.overview,
  keyEducators: de.children.keyEducators.tab,
  planned: de.children.tabs.planned, infoVisits: de.visits.tabs.info, birthdays: de.children.tabs.birthdays, documents: de.children.tabs.documents,
  open: de.groupChange.openTab, accidents: de.nav.accidents, occupancy: de.occupancy.tab, staffing: de.staffing.tab, ifsg: de.ifsg.tab, archive: de.children.tabs.archive,
}
const AREA_ICONS: Record<ChildrenArea, string> = {
  today: 'i-lucide-sun', week: 'i-lucide-notebook-pen', children: 'i-lucide-users', planning: 'i-lucide-calendar-range',
}
// Four areas sit two by two on a phone and in one row from the small breakpoint on.
const AREA_GRID: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-2 sm:grid-cols-4' }

/** Arrow keys, Home and End move between the tabs of a row (and open the one reached), as in a tab list. */
function onTabKey<T extends string>(event: KeyboardEvent, keys: readonly T[], current: T, select: (key: T) => void, idPrefix: string) {
  const index = keys.indexOf(current)
  const last = keys.length - 1
  const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key]
  if (next === undefined || !keys[next]) return
  event.preventDefault()
  select(keys[next])
  nextTick(() => document.getElementById(`${idPrefix}${keys[next]}`)?.focus())
}
const areaKeys = computed(() => areas.value.map(entry => entry.area))

const search = ref('')
/** -1 = all groups, 0 = no group, otherwise the group id. */
const groupFilter = ref(-1)
/** -1 = all key educators, otherwise the employee id. */
const keyEducatorFilter = ref(-1)

const groupItems = computed(() => {
  const ids: (number | null)[] = []
  for (const child of active.value ?? []) if (!ids.includes(child.groupId)) ids.push(child.groupId)
  return [
    { label: de.children.allGroups, value: -1 },
    ...ids.map(id => ({ label: groupName(id), value: id ?? 0 })),
  ]
})
const keyEducatorItems = computed(() => [
  { label: de.children.allKeyEducators, value: -1 },
  ...staff.value.map(person => ({ label: person.name, value: person.id })),
])
// Offering the filter only makes sense when at least one child has a group.
const showGroups = computed(() => (active.value ?? []).some(child => child.groupId !== null))

const matches = (child: Pick<ChildListItemDto, 'firstName' | 'lastName'>, term: string) =>
  `${child.firstName} ${child.lastName}`.toLowerCase().includes(term) || `${child.lastName} ${child.firstName}`.toLowerCase().includes(term)

const blocks = computed(() => {
  const term = search.value.trim().toLowerCase()
  const result: { key: string; label: string | null; children: ChildListItemDto[] }[] = []
  for (const child of active.value ?? []) {
    if (groupFilter.value !== -1 && (child.groupId ?? 0) !== groupFilter.value) continue
    if (keyEducatorFilter.value !== -1 && child.keyEducatorId !== keyEducatorFilter.value) continue
    if (term && !matches(child, term)) continue
    const key = String(child.groupId)
    let block = result.find(entry => entry.key === key)
    if (!block) {
      block = { key, label: showGroups.value ? groupName(child.groupId) : null, children: [] }
      result.push(block)
    }
    block.children.push(child)
  }
  return result
})

/** The next birthday of every child, soonest first, under its month („Januar 2027“); the first month may return at the end. */
const birthdayMonths = computed(() => {
  const months: { key: string; label: string; entries: BirthdayDto[] }[] = []
  for (const entry of birthdayList.value ?? []) {
    const key = entry.date.slice(0, 7)
    if (months.at(-1)?.key !== key) {
      const { year, month } = parseIsoDate(entry.date)
      months.push({ key, label: monthTitle(year, month), entries: [] })
    }
    months.at(-1)!.entries.push(entry)
  }
  return months
})

const th = 'px-3 py-2'
const td = 'px-3 py-2'
</script>

<template>
  <div class="space-y-3" :class="tab === 'occupancy' || tab === 'staffing' || tab === 'attendance' || tab === 'overview' || tab === 'ifsg' ? 'max-w-7xl' : 'max-w-5xl'">
    <div class="flex items-center gap-3">
      <h1 class="text-xl font-semibold">{{ de.children.title }}</h1>
      <!-- The planned tab has its own buttons for creating. -->
      <div v-if="canCreate && tab !== 'planned'" class="ml-auto flex flex-wrap justify-end gap-2">
        <!-- The parents' yearly „Betreuungskosten-Bescheinigungen“ of many children: Leitung and Träger in the office only. -->
        <UButton
          v-if="area === 'children' && isLeader && !onTablet" class="min-h-11" size="md" color="neutral" variant="outline" icon="i-lucide-printer"
          :label="de.careFees.bulk.button" to="/children/care-fees"
        />
        <!-- Many children at once from an Excel list: Leitung and Träger in the office only (the server checks it again). -->
        <UButton
          v-if="isLeader && !onTablet" class="min-h-11" size="md" color="neutral" variant="outline" icon="i-lucide-file-spreadsheet"
          :label="de.childImport.button" to="/children/import"
        />
        <UButton class="min-h-11" size="md" icon="i-lucide-plus" :label="de.children.create" to="/children/new" />
      </div>
    </div>

    <!-- The colleagues' emergency contacts (only those who agreed): at the unlocked tablet only; the server checks the unlock again. -->
    <TerminalStaffEmergencyContacts v-if="onTablet && rights" />

    <p v-if="error" class="rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">{{ errorCode(error) === 'no_facility' ? de.errors.no_facility : errorMessage(error) }}</p>
    <template v-else>
      <!-- The groups' age limits exceeded in the coming twelve months: Leitung and Träger, never at the tablet. -->
      <ChildrenAgeLimitHints v-if="isLeader && !onTablet" />
      <!-- The areas as big buttons, the sub-tabs of the open one below them. -->
      <div role="tablist" :aria-label="de.children.areas.label" class="grid gap-2" :class="AREA_GRID[areas.length] ?? 'grid-cols-2'">
        <button
          v-for="entry in areas" :id="`children-area-${entry.area}`" :key="entry.area" type="button" role="tab"
          :aria-selected="area === entry.area" :tabindex="area === entry.area ? 0 : -1" aria-controls="children-area-panel"
          class="flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-xl px-2 text-base font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="area === entry.area ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-gray-700 ring-gray-300 hover:bg-gray-50'"
          @click="selectArea(entry.area)" @keydown="onTabKey($event, areaKeys, area, selectArea, 'children-area-')"
        >
          <UIcon :name="AREA_ICONS[entry.area]" class="size-5 shrink-0" aria-hidden="true" />
          <span class="truncate">{{ de.children.areas[entry.area] }}</span>
        </button>
      </div>

      <div id="children-area-panel" role="tabpanel" :aria-labelledby="`children-area-${area}`" class="space-y-3">
        <!-- The reminders belong to the day: on top of Heute only. -->
        <ChildrenRemindersBox v-if="area === 'today'" />

        <div v-if="canSort && sort && SORT_TABS.includes(tab)" class="flex items-center gap-2">
          <label for="children-sort" class="text-sm text-gray-600">{{ de.children.sort.label }}</label>
          <USelect
            id="children-sort" :model-value="sort" :items="sortItems" class="w-72" :disabled="sorting"
            :aria-label="de.children.sort.label" @update:model-value="changeSort($event as ChildSort)"
          />
        </div>
        <div v-if="areaTabs.length > 1" role="tablist" :aria-label="de.children.areas[area]" class="flex flex-wrap gap-1.5">
          <button
            v-for="key in areaTabs" :id="`children-tab-${key}`" :key="key" type="button" role="tab"
            :aria-selected="tab === key" :tabindex="tab === key ? 0 : -1" aria-controls="children-tab-panel"
            class="min-h-11 rounded-full px-4 text-sm ring-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            :class="tab === key ? 'bg-sky-50 font-semibold text-sky-800 ring-sky-400' : 'bg-white text-gray-700 ring-gray-200 hover:bg-gray-50'"
            @click="selectTab(key)" @keydown="onTabKey($event, areaTabs, tab, selectTab, 'children-tab-')"
          >
            {{ TAB_LABELS[key] }}
          </button>
        </div>

        <div
          id="children-tab-panel" role="tabpanel" :aria-labelledby="areaTabs.length > 1 ? `children-tab-${tab}` : `children-area-${area}`"
          class="space-y-4"
        >
          <ChildrenAttendanceTab v-if="tab === 'attendance'" />
          <ChildrenWeekOverviewTab v-else-if="tab === 'week'" />

          <template v-else-if="tab === 'list'">
            <div class="flex flex-wrap items-center gap-3">
              <UInput v-model="search" :placeholder="de.children.search" :aria-label="de.children.search" icon="i-lucide-search" class="w-64" />
              <USelect v-if="showGroups" v-model="groupFilter" :items="groupItems" class="w-48" :aria-label="de.children.fields.group" />
              <USelect
                v-if="staff.length" v-model="keyEducatorFilter" :items="keyEducatorItems" class="w-56"
                :aria-label="de.children.fields.keyEducator"
              />
            </div>

            <p v-if="!blocks.length" class="text-sm text-gray-500">{{ de.children.empty }}</p>
            <div v-for="block in blocks" :key="block.key" class="space-y-1">
              <h2 v-if="block.label" class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ block.label }}</h2>
              <!-- On a phone the table scrolls sideways in its box, never the page. -->
              <div class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200">
                <table class="w-full text-sm">
                  <thead class="bg-gray-100 text-left text-xs text-gray-600">
                    <tr>
                      <th :class="th">{{ de.children.fields.lastName }}, {{ de.children.fields.firstName }}</th>
                      <th :class="th">{{ de.children.ageAt }}</th>
                      <th :class="th">{{ de.children.fields.careType }}</th>
                      <th :class="th">{{ de.children.fields.keyEducator }}</th>
                      <th :class="th">{{ de.children.entry }}</th>
                      <th :class="th" />
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="child in block.children" :key="child.id" class="border-t border-gray-100">
                      <td :class="td"><NuxtLink :to="`/children/${child.id}`" class="font-medium text-sky-700 hover:underline">{{ child.lastName }}, {{ child.firstName }}</NuxtLink></td>
                      <td :class="td">{{ de.children.age(child.age.years, child.age.months) }}</td>
                      <td :class="td">{{ child.careTypeName ?? '–' }}</td>
                      <td :class="td">{{ child.keyEducatorName ?? '–' }}</td>
                      <td :class="td">{{ child.entryDate ? formatDate(child.entryDate) : '–' }}</td>
                      <td :class="[td, 'text-right']">
                        <span class="inline-flex items-center gap-2">
                          <UTooltip v-if="child.hasAllergies" :text="de.children.allergies">
                            <UIcon name="i-lucide-triangle-alert" class="size-5 text-amber-500" tabindex="0" :aria-label="de.children.allergies" />
                          </UTooltip>
                          <UTooltip v-if="child.hasHealthNotes" :text="de.children.healthNotes">
                            <UIcon name="i-lucide-heart-pulse" class="size-5 text-amber-500" tabindex="0" :aria-label="de.children.healthNotes" />
                          </UTooltip>
                          <UTooltip v-if="child.hasMedications" :text="de.children.medications">
                            <UIcon name="i-lucide-pill" class="size-5 text-amber-500" tabindex="0" :aria-label="de.children.medications" />
                          </UTooltip>
                          <UTooltip v-if="child.contactBans.length">
                            <UIcon name="i-lucide-ban" class="size-5 text-red-600" tabindex="0" :aria-label="de.children.contactBan" />
                            <template #content>
                              <ul class="space-y-0.5 p-1 text-sm">
                                <li v-for="(ban, index) in child.contactBans" :key="index">{{ de.children.contactBan }}: {{ ban.name }} – {{ ban.note }}</li>
                              </ul>
                            </template>
                          </UTooltip>
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </template>

          <ChildrenOverviewTab v-else-if="tab === 'overview'" />
          <ChildrenKeyEducatorsTab v-else-if="tab === 'keyEducators' && shown('keyEducators')" />
          <ChildrenPlannedTab v-else-if="tab === 'planned' && shown('planned')" />
          <VisitsInfoList v-else-if="tab === 'infoVisits' && shown('infoVisits')" />

          <template v-else-if="tab === 'birthdays'">
            <div class="flex flex-wrap items-center gap-3">
              <p class="text-sm text-gray-500">{{ de.children.birthdaysHint }}</p>
              <!-- No printouts at the tablet. -->
              <UButton v-if="!onTablet" class="ml-auto" color="neutral" variant="outline" icon="i-lucide-printer" :label="de.year.print" to="/print/children/birthdays" target="_blank" />
            </div>
            <p v-if="!birthdayMonths.length" class="text-sm text-gray-500">{{ de.children.noBirthdays }}</p>
            <div v-else class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200">
              <table class="w-full text-sm">
                <thead class="bg-gray-100 text-left text-xs text-gray-600">
                  <tr>
                    <th :class="th">{{ de.children.birthdayOn }}</th>
                    <th :class="th">{{ de.children.fields.name }}</th>
                    <th :class="th">{{ de.children.ageAt }}</th>
                    <th v-if="showGroups" :class="th">{{ de.children.fields.group }}</th>
                  </tr>
                </thead>
                <tbody v-for="block in birthdayMonths" :key="block.key">
                  <tr class="border-t border-gray-200 bg-gray-50">
                    <th :colspan="showGroups ? 4 : 3" scope="rowgroup" class="px-3 py-1.5 text-left text-xs font-semibold text-gray-700">{{ block.label }}</th>
                  </tr>
                  <tr v-for="entry in block.entries" :key="entry.childId" class="border-t border-gray-100">
                    <td :class="td">{{ formatDate(entry.date) }}</td>
                    <td :class="td"><NuxtLink :to="`/children/${entry.childId}`" class="font-medium text-sky-700 hover:underline">{{ entry.name }}</NuxtLink></td>
                    <td :class="td">{{ de.children.turns(entry.turns) }}</td>
                    <td v-if="showGroups" :class="td">{{ groupName(entry.groupId) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>

          <ChildrenDocumentOverviewTab v-else-if="tab === 'documents'" />
          <ChildrenOpenTab v-else-if="tab === 'open'" />
          <AccidentsYearList v-else-if="tab === 'accidents' && shown('accidents')" subject="child" />
          <ChildrenOccupancyTab v-else-if="tab === 'occupancy' && shown('occupancy')" />
          <ChildrenStaffingTab v-else-if="tab === 'staffing' && shown('staffing')" />
          <ChildrenIfsgTab v-else-if="tab === 'ifsg' && shown('ifsg')" />
          <ChildrenArchiveTab v-else-if="tab === 'archive' && shown('archive')" />
        </div>
      </div>
    </template>
  </div>
</template>
