<script setup lang="ts">
import type {
  CriminalRecordNoteDto, InspectionCleanupDto, RetentionDeleteResult, RetentionItemDeleteResult, RetentionItemDto, RetiredInspectionDto,
} from '#shared/types/api'
import { addDays } from '#shared/domain/dates'
import { de } from '~/locales/de'
import { plannedMoveText } from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'
import { areaPath, privacyPath, requestedPrivacyTab, sectionAnchor, visiblePrivacyTabs, type PrivacyTab } from '~/utils/settingsAreas'

/**
 * „Datenschutz & Löschen“ (Mehr, the Träger; the Leitung reads her own facility's staff periods, reached from
 * Einstellungen → Mitarbeitende) – one page with up to four tabs, each with its own right:
 * - „Jetzt löschbar“ (retention.delete, spec Löschübersicht §2): every item of every facility that may be deleted after
 *   its retention period, with a button per row and „Alle fälligen löschen“ (exactly the rows shown, so the facility
 *   filter counts), „Später löschbar“ by date without buttons. The server sorts and checks due-ness again before
 *   deleting. A cash box asks for its name, like the cash page did before. The old Anwesenheiten, Zeiterfassung,
 *   Teamsitzungen and Gruppenbuch of a facility are one row each with their count (only while due); a click deletes them
 *   for a while, the rest goes with the next click (the toast says so). A Vormerkung with attendance shows why it stays.
 * - „Fristen“ (settings.facility): the Löschfrist of children (one for all facilities, the Träger) and the Löschfristen
 *   of staff, applicants and cash boxes of ONE facility – the one chosen in „Einstellungen für“ (this page counts as a
 *   settings page for it, so a choice made in the settings is kept and sent along), named above them; links to the other
 *   privacy-relevant settings.
 *   Above it, what § 72a Abs. 5 SGB VIII does not let the Träger keep, for deleting by hand: files of a Pflichtdokument
 *   „nur Einsicht vermerken“ (the Führungszeugnis), with links to the person and the file – only files in folders the
 *   viewer may use, so only for those who may delete them – and notes on entries of the Pflichttermin „Erweitertes
 *   Führungszeugnis“ with „Notiz löschen“. Every facility the viewer may see, as the list; a row of another facility than
 *   the active one names it (its links work only there). An inspection record shows its deadline („spätestens bis“), in
 *   red once passed. Records of a type that no longer asks for them (inactive, or not for the person any more) are listed
 *   with their result and „Vermerk löschen“ – at the person they stay read only.
 * - „Datenschutzhinweise“ (settings.retention, one for all, Art. 12–14 DSGVO): the link to the Träger's privacy notice
 *   and the print templates of the Datenschutzinformation (SettingsPrivacyNoticeSection).
 * - „Datensicherung“ (backup.download, one for all): the Sicherungs-Passwort and the encrypted download (SettingsBackupSection).
 * - „Datenauskunft“ (retention.delete, Art. 15/20 DSGVO): the data of one child or employee of any facility as a ZIP
 *   (SettingsDataExportSection, server/services/dataExport.ts).
 * `?tab=periods` / `?tab=notices` / `?tab=backup` / `?tab=export` open a tab; the old settings anchors lead here (MOVED_SECTIONS). Unsaved edits ask
 * before the page or a tab is left, as on the settings pages.
 */
const t = de.retentionPage
const p = de.privacy
useHead({ title: p.title })
const route = useRoute()
const router = useRouter()
const { can } = useCan()
const canDeleteDue = computed(() => can('retention.delete'))
const tabs = computed(() => visiblePrivacyTabs(can))
/** A tab's panel; with a single tab (the Leitung) there is no tab bar, so no tab to point to. */
const panelAttrs = (key: string) => (tabs.value.length > 1
  ? { id: `privacy-panel-${key}`, role: 'tabpanel', 'aria-labelledby': `privacy-tab-${key}` }
  : {})
if (!tabs.value.length) await navigateTo('/', { replace: true })
const tab = computed<PrivacyTab>(() => requestedPrivacyTab(route.query.tab, tabs.value))
useUnsavedGuard()
/** The tabs are separate forms: unsaved edits ask first (switching unmounts them). */
async function selectTab(next: PrivacyTab) {
  if (next === tab.value) return
  if (hasUnsavedChanges() && !await confirm(de.settingsAreas.unsavedConfirm, { confirmLabel: de.settingsAreas.unsavedLeave, danger: true })) return
  await router.replace({ query: next === tabs.value[0] ? {} : { tab: next } })
}
/** Arrow keys, Home and End move between the tabs (and open the one reached), as in a tab list. */
async function onTabKey(event: KeyboardEvent) {
  const keys = tabs.value
  const index = keys.indexOf(tab.value)
  const last = keys.length - 1
  const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key]
  if (next === undefined || !keys[next]) return
  event.preventDefault()
  const target = keys[next]
  await selectTab(target)
  if (tab.value === target) nextTick(() => document.getElementById(`privacy-tab-${target}`)?.focus())
}

// The staff periods are per facility: „Einstellungen für“ as in the settings (the Träger with more than one facility).
const { data: facilities } = useFacilities()
const chosenFacility = useSettingsFacility()
const shownFacility = useSettingsFacilityId()
const facilityItems = computed(() => (facilities.value?.facilities ?? []).map(facility => ({ label: facility.name, value: facility.id })))
const showFacilityChoice = computed(() => can('settings.otherFacility') && facilityItems.value.length > 1)
const shownFacilityName = computed(() => facilities.value?.facilities.find(facility => facility.id === shownFacility.value)?.name ?? '')
async function chooseFacility(facilityId: number) {
  if (!Number.isInteger(facilityId) || facilityId === shownFacility.value) return
  if (hasUnsavedChanges() && !await confirm(de.settingsAreas.unsavedConfirm, { confirmLabel: de.settingsAreas.unsavedSwitch, danger: true })) return
  chosenFacility.value = facilityId === facilities.value?.activeId ? null : facilityId
  await refreshNuxtData()
}

const { data, error, refresh } = await useFetch<RetentionItemDto[]>('/api/retention', {
  key: 'retention-overview', default: () => [], immediate: canDeleteDue.value,
})

// Kept against § 72a Abs. 5 SGB VIII: files of a type „nur Einsicht vermerken“ and notes on the Pflichttermin.
const { data: cleanup, refresh: refreshCleanup } = await useFetch<InspectionCleanupDto>('/api/required-inspection-files', {
  key: 'required-inspection-files', default: () => ({ files: [], notes: [], history: [], records: [] }), immediate: canDeleteDue.value,
})
const inspectionFiles = computed(() => cleanup.value.files)
const criminalNotes = computed(() => cleanup.value.notes)
/** Audit lines of inspection records whose type is gone: who and when only, deleted with the person's data. */
const orphanHistory = computed(() => cleanup.value.history ?? [])
/** Records of a type that no longer asks for them: only read and deleted any more. */
const retiredRecords = computed(() => cleanup.value.records ?? [])
const allCertificates = computed(() => inspectionFiles.value.every(file => file.certificate))
const anyCertificate = computed(() => inspectionFiles.value.some(file => file.certificate))
const activeFacility = computed(() => facilities.value?.activeId ?? null)
const rd = de.requiredDocuments

const ALL = 'all'
const facilityFilter = ref(ALL)
const filterItems = computed(() => {
  const names = new Map<number, string>()
  for (const item of data.value) names.set(item.facilityId, item.facilityName)
  return [
    { label: t.allFacilities, value: ALL },
    ...[...names].sort((a, b) => a[1].localeCompare(b[1], 'de')).map(([id, name]) => ({ label: name, value: String(id) })),
  ]
})
// A facility that no longer has items (all deleted) falls back to „Alle Einrichtungen“.
watch(filterItems, (items) => {
  if (!items.some(item => item.value === facilityFilter.value)) facilityFilter.value = ALL
})
const shown = computed(() => data.value.filter(item => facilityFilter.value === ALL || String(item.facilityId) === facilityFilter.value))
const due = computed(() => shown.value.filter(item => item.due))
const later = computed(() => shown.value.filter(item => !item.due))

/**
 * „‹Name› – ‹Datenart›“; BEM and Mutterschutz records also say when the BEM ended and whether the person is still
 * employed, a Vormerkung the day its months count from. The old rows of a facility name no person: „Anwesenheiten älter
 * als 3 Jahre (120 Einträge bis 30.11.2023)“.
 */
const whatOf = (item: RetentionItemDto) => {
  if (item.oldRows) {
    const { count, before, years } = item.oldRows
    return t.oldRows(t.categories[item.kind as keyof typeof t.categories], years, count, formatDate(addDays(before, -1)))
  }
  if (item.waitlist) {
    const detail = [t.waitlistDetail(item.waitlist.from, formatDate(item.waitlist.date)), item.accidentHold ? t.accidentHold : null, item.attendanceHold ? t.attendanceHold : null]
      .filter(Boolean).join('; ')
    return t.itemLabel(item.name, `${t.categories.waitlist} (${detail})`)
  }
  if (item.applicantState === 'open') return t.itemLabel(item.name, `${t.kinds.applicant} (${t.openApplicant(item.quietMonths ?? 12)})`)
  const what = t.itemLabel(item.name, item.kind === 'employee' ? t.categories[item.category ?? 'record'] : t.categories[item.kind as keyof typeof t.categories])
  if (item.bem) return `${what} (${t.bemDetail(formatDate(item.bem.endedOn), item.bem.employed)})`
  if (item.kind === 'child') {
    const details = [item.accidentHold && t.accidentHold, item.plannedMove && plannedMoveText(item.plannedMove)].filter(Boolean)
    return details.length ? `${what} (${details.join('; ')})` : what
  }
  return item.maternity ? `${what} (${t.maternityDetail(formatDate(item.maternity.endedOn), item.maternity.employed)})` : what
}

/**
 * The date, or without one: at once (cash box without entries, a record whose other data is gone) or after the rest. An
 * inspection record also shows its legal deadline (§ 72a Abs. 5 SGB VIII): „spätestens bis …“, past it „Frist
 * überschritten – …“; never started: „sofort löschen (Tätigkeit nicht aufgenommen)“ once due (highlighted all the same).
 * A Sperrvermerk: „gesperrt (Sperrvermerk) – nicht löschbar“ in place of the date (never due, the Träger lifts it first).
 */
function fromOf(item: RetentionItemDto): string {
  if (item.restrictionHold) return t.restrictionHold
  const from = item.deletableFrom ? t.fromDate(formatDate(item.deletableFrom)) : item.due ? t.fromNow : t.fromAfterRest
  if (!item.inspection) return from
  if (!item.inspection.deleteBy) return item.inspection.overdue ? t.deleteNowDue : `${from}, ${t.deleteNow}`
  const deadline = t.deleteBy(formatDate(item.inspection.deleteBy))
  return item.inspection.overdue ? t.overdue(deadline) : `${from}, ${deadline}`
}

/** „Notiz löschen“ of a note on the Pflichttermin „Erweitertes Führungszeugnis“ (the day stays). */
async function deleteNote(note: CriminalRecordNoteDto) {
  if (busy.value || !await confirm(de.requirements.deleteNoteConfirm(formatDate(note.date)))) return
  await guard(async () => {
    try {
      await $fetch(`/api/employee-requirements/${note.id}/note`, { method: 'DELETE' })
      toast.add({ title: de.requirements.noteDeleted, color: 'success' })
      return true
    }
    catch (failure) {
      toast.add({ title: errorMessage(failure), color: 'error' })
      return false
    }
    finally {
      await refreshCleanup()
    }
  })
}

/** „Vermerk löschen“ of a record whose type no longer asks for it (only in the active facility, like the person's box). */
async function deleteRetired(record: RetiredInspectionDto) {
  if (busy.value || !await confirm(rd.removeRetiredConfirm(record.typeName))) return
  await guard(async () => {
    try {
      await $fetch(`/api/employees/${record.employeeId}/required-inspections/${record.typeId}`, { method: 'DELETE' })
      toast.add({ title: rd.recordRemoved, color: 'success' })
      return true
    }
    catch (failure) {
      toast.add({ title: errorMessage(failure), color: 'error' })
      return false
    }
    finally {
      await refreshCleanup()
    }
  })
}
/** „keine einschlägige Eintragung“ / „einschlägige Eintragung vorhanden“ (neutral words without „§ 72a“). */
const retiredResult = (record: RetiredInspectionDto) => (record.noRelevantEntry
  ? (record.certificate ? rd.noRelevantEntry : rd.noRelevantEntryGeneric)
  : (record.certificate ? rd.relevantEntry : rd.relevantEntryGeneric))

const toast = useToast()
const confirm = useConfirm()
const { busy, guard } = useBusy()
/** The row whose „Löschen“ runs (its button shows the spinner). */
const pendingKey = ref<string | null>(null)
const bulkPending = ref(false)
/** The cash box whose name is asked for. */
const purging = ref<RetentionItemDto | null>(null)

function removeItem(item: RetentionItemDto): Promise<boolean> {
  return guard(async () => {
    pendingKey.value = item.key
    try {
      // Old rows send the day their count ran to: a month due since is refused (the count changed).
      const result = await $fetch<RetentionItemDeleteResult>('/api/retention/items', { method: 'DELETE', body: { key: item.key, before: item.oldRows?.before } })
      toast.add(result.remaining
        ? { title: t.remaining, color: 'warning' }
        : { title: t.deletedOne(whatOf(item)), color: 'success' })
      return true
    }
    catch (failure) {
      toast.add({ title: errorMessage(failure), color: 'error' })
      return false
    }
    finally {
      pendingKey.value = null
      // Also after an error: the row may be gone or changed meanwhile.
      await refresh()
    }
  })
}

async function deleteOne(item: RetentionItemDto) {
  if (busy.value) return
  if (item.kind === 'cash') {
    purging.value = item
    return
  }
  if (await confirm([t.confirmOne(whatOf(item)), ...warningsOf([item])].join(' '))) await removeItem(item)
}

/** What the confirmation adds: planned moves that go with child records; for old rows: the hours account stays (Zeiterfassung), proofs may be needed (Anwesenheiten). */
function warningsOf(items: readonly RetentionItemDto[]): string[] {
  const moving = items.filter(item => item.plannedMove).map(item => item.name)
  return [
    ...moving.length ? [t.plannedMoveConfirm(moving)] : [],
    ...items.some(item => item.kind === 'attendance') ? [t.attendanceConfirm] : [],
    ...items.some(item => item.kind === 'staffTime') ? [t.staffTimeConfirm] : [],
  ]
}

async function confirmPurge() {
  const item = purging.value
  if (item && await removeItem(item)) purging.value = null
}

/** The route takes at most 1000 keys at once. */
const CHUNK = 1000

async function deleteAll() {
  const items = due.value
  if (!items.length || busy.value) return
  // Records by kind and number; the old rows of each facility with their number and period, like their rows.
  const counts = [
    ...(Object.keys(t.kinds) as (keyof typeof t.kinds)[])
      .map(kind => ({ kind, count: items.filter(item => item.kind === kind && !item.oldRows).length }))
      .filter(entry => entry.count > 0)
      .map(entry => t.countOf(entry.count, t.kinds[entry.kind])),
    ...items.filter(item => item.oldRows).map(item => t.oldRowsOf(item.facilityName, whatOf(item))),
  ].join(', ')
  if (!await confirm([t.confirmAll(counts), ...warningsOf(items)].join(' '))) return
  const keys = items.map(item => item.key)
  const befores = Object.fromEntries(items.flatMap(item => (item.oldRows ? [[item.key, item.oldRows.before]] : [])))
  await guard(async () => {
    bulkPending.value = true
    let deleted = 0
    let skipped = 0
    let remaining = false
    try {
      for (let start = 0; start < keys.length; start += CHUNK) {
        const chunk = keys.slice(start, start + CHUNK)
        const body = { keys: chunk, befores: Object.fromEntries(chunk.filter(key => key in befores).map(key => [key, befores[key]])) }
        const result = await $fetch<RetentionDeleteResult>('/api/retention/due', { method: 'POST', body })
        deleted += result.deleted
        skipped += result.skipped.length
        remaining ||= !!result.remaining?.length
      }
      const description = [skipped ? t.skipped(skipped) : null, remaining ? t.remaining : null].filter(Boolean).join(' ')
      toast.add({
        title: t.deletedAll(deleted), description: description || undefined, color: skipped || remaining ? 'warning' : 'success',
      })
      return true
    }
    catch (failure) {
      // Earlier chunks may have gone through: say so, the error alone would hide it.
      toast.add({ title: errorMessage(failure), description: deleted ? t.deletedAll(deleted) : undefined, color: 'error' })
      return false
    }
    finally {
      bulkPending.value = false
      await refresh()
    }
  })
}
</script>

<template>
  <div v-if="tabs.length" class="max-w-4xl space-y-6">
    <div class="space-y-2">
      <h1 class="text-2xl font-semibold">{{ p.title }}</h1>
      <div v-if="tabs.length > 1" role="tablist" :aria-label="p.tabsLabel" class="flex flex-wrap gap-1.5">
        <button
          v-for="key in tabs" :id="`privacy-tab-${key}`" :key="key" type="button" role="tab"
          :aria-selected="tab === key" :tabindex="tab === key ? 0 : -1" :aria-controls="`privacy-panel-${key}`"
          class="min-h-10 rounded-full px-3.5 text-sm ring-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="tab === key ? 'bg-sky-50 font-semibold text-sky-800 ring-sky-400' : 'bg-white text-gray-700 ring-gray-200 hover:bg-gray-50'"
          @click="selectTab(key)" @keydown="onTabKey"
        >
          {{ p.tabs[key] }}
        </button>
      </div>
    </div>

    <div v-if="tab === 'periods'" v-bind="panelAttrs('periods')" class="space-y-4">
      <p class="text-sm text-gray-600">{{ p.periodsIntro(canDeleteDue) }}</p>
      <!-- One for all facilities (the Träger). -->
      <div v-if="can('settings.retention')" class="space-y-1">
        <SettingsGlobalBadge />
        <SettingsChildRetentionSection />
      </div>
      <!-- Per facility: the one chosen in „Einstellungen für“ (kept from the settings), named here. -->
      <div class="space-y-2 rounded-lg border border-sky-200 bg-sky-50/50 p-3">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-medium">{{ p.forFacility }}:</span>
          <USelect
            v-if="showFacilityChoice" :model-value="shownFacility ?? undefined" :items="facilityItems" :aria-label="p.forFacility"
            class="w-full sm:w-64" @update:model-value="chooseFacility(Number($event))"
          />
          <span v-else class="text-sm font-semibold">{{ shownFacilityName }}</span>
        </div>
        <p class="text-xs text-gray-600">{{ p.perFacilityHint(shownFacilityName) }}</p>
        <SettingsEmployeeRetentionSection :key="shownFacility ?? 'active'" />
      </div>
      <section class="space-y-2 rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">
        <h2 class="font-semibold">{{ p.related }}</h2>
        <ul class="list-inside list-disc space-y-1 text-sky-700">
          <li><NuxtLink :to="`${areaPath('children')}#${sectionAnchor('consent-questions')}`" class="hover:underline">{{ p.relatedConsents }}</NuxtLink></li>
          <li><NuxtLink :to="`${areaPath('children')}#${sectionAnchor('document-types')}`" class="hover:underline">{{ p.relatedDocumentTypes }}</NuxtLink></li>
          <li><NuxtLink :to="`${areaPath('facility')}#${sectionAnchor('tablet')}`" class="hover:underline">{{ p.relatedTablet }}</NuxtLink></li>
          <li v-if="can('rights.manage')"><NuxtLink to="/admin/users/rights" class="hover:underline">{{ p.relatedRights }}</NuxtLink></li>
          <li v-if="can('accessLog.view')"><NuxtLink to="/admin/access-log" class="hover:underline">{{ p.relatedAccessLog }}</NuxtLink></li>
        </ul>
      </section>
    </div>

    <div v-else-if="tab === 'notices'" v-bind="panelAttrs('notices')" class="space-y-1">
      <SettingsGlobalBadge />
      <SettingsPrivacyNoticeSection />
    </div>

    <div v-else-if="tab === 'export'" v-bind="panelAttrs('export')">
      <SettingsDataExportSection />
    </div>

    <div v-else-if="tab === 'backup'" v-bind="panelAttrs('backup')" class="space-y-1">
      <SettingsGlobalBadge />
      <SettingsBackupSection />
    </div>

    <div v-else-if="canDeleteDue" v-bind="panelAttrs('due')" class="space-y-6">
    <p class="text-sm text-gray-600">
      {{ t.intro }}
      <NuxtLink :to="privacyPath('backup')" class="font-medium text-sky-700 hover:underline">{{ t.backupLink }}</NuxtLink>
    </p>

    <section v-if="inspectionFiles.length" class="space-y-2 rounded-lg bg-amber-50 p-4 text-sm ring-1 ring-amber-200">
      <h2 class="font-semibold text-amber-900">{{ allCertificates ? rd.filesTitle : rd.filesTitleGeneric }} ({{ inspectionFiles.length }})</h2>
      <p class="text-amber-900">{{ anyCertificate ? rd.filesHint : rd.filesHintGeneric }}</p>
      <ul class="space-y-1">
        <li v-for="file in inspectionFiles" :key="file.documentId" class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="min-w-0 break-words">{{ rd.fileRow(file.employeeName, file.typeName, formatDate(file.documentDate)) }}</span>
          <template v-if="file.facilityId === activeFacility">
            <NuxtLink :to="`/admin/employees/${file.employeeId}?tab=records`" class="font-medium text-sky-700 hover:underline">{{ rd.toPerson }}</NuxtLink>
            <a :href="`/api/employee-documents/${file.documentId}`" target="_blank" rel="noopener" class="font-medium text-sky-700 hover:underline">{{ rd.openFile }}</a>
          </template>
          <span v-else class="text-xs text-amber-800">{{ rd.otherFacility(file.facilityName) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="criminalNotes.length" class="space-y-2 rounded-lg bg-amber-50 p-4 text-sm ring-1 ring-amber-200">
      <h2 class="font-semibold text-amber-900">{{ rd.notesTitle }} ({{ criminalNotes.length }})</h2>
      <p class="text-amber-900">{{ rd.notesHint }}</p>
      <ul class="space-y-1">
        <li v-for="note in criminalNotes" :key="note.id" class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="min-w-0 break-words">{{ rd.noteRow(note.employeeName, formatDate(note.date)) }}</span>
          <template v-if="note.facilityId === activeFacility">
            <NuxtLink :to="`/admin/employees/${note.employeeId}?tab=records`" class="font-medium text-sky-700 hover:underline">{{ rd.toPerson }}</NuxtLink>
            <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.requirements.deleteNote" :disabled="busy" @click="deleteNote(note)" />
          </template>
          <span v-else class="text-xs text-amber-800">{{ rd.otherFacility(note.facilityName) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="retiredRecords.length" class="space-y-2 rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ rd.retiredTitle }} ({{ retiredRecords.length }})</h2>
      <p class="text-gray-600">{{ rd.retiredHint }}</p>
      <ul class="space-y-1">
        <li v-for="record in retiredRecords" :key="`${record.employeeId}:${record.typeId}`" class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="min-w-0 break-words" :class="record.noRelevantEntry ? '' : 'font-medium text-red-700'">
            {{ rd.retiredRow(record.employeeName, record.typeName, rd.retiredReasons[record.reason], retiredResult(record)) }}
          </span>
          <template v-if="record.facilityId === activeFacility">
            <NuxtLink :to="`/admin/employees/${record.employeeId}?tab=records`" class="font-medium text-sky-700 hover:underline">{{ rd.toPerson }}</NuxtLink>
            <UButton size="xs" color="error" variant="ghost" icon="i-lucide-x" :label="rd.removeRecord" :disabled="busy" @click="deleteRetired(record)" />
          </template>
          <span v-else class="text-xs text-gray-500">{{ rd.otherFacility(record.facilityName) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="orphanHistory.length" class="space-y-2 rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ rd.historyOrphanTitle }} ({{ orphanHistory.length }})</h2>
      <p class="text-gray-600">{{ rd.historyOrphanHint }}</p>
      <ul class="space-y-1">
        <li v-for="group in orphanHistory" :key="`${group.employeeId}:${group.typeName}:${group.certificate}`" class="min-w-0 break-words">
          <span class="font-medium">{{ rd.historyRow(group.employeeName, group.typeName) }}</span>
          <span v-if="group.facilityId !== activeFacility" class="text-xs text-gray-500"> ({{ group.facilityName }})</span>:
          {{ group.lines.map(line => rd.historyLine(line.action, line.by, formatDateTime(line.at))).join(' · ') }}
        </li>
      </ul>
    </section>

    <p v-if="error" class="rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">{{ errorMessage(error) }}</p>
    <p v-else-if="!data.length" class="text-sm text-gray-500">{{ t.empty }}</p>
    <template v-else>
      <UFormField :label="t.facility" class="max-w-xs">
        <USelect v-model="facilityFilter" :items="filterItems" class="w-full" />
      </UFormField>

      <section class="space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="font-semibold text-gray-700">{{ t.dueTitle(due.length) }}</h2>
          <UButton
            v-if="due.length" class="ml-auto" color="error" icon="i-lucide-trash-2" :label="t.deleteAll"
            :loading="bulkPending" :disabled="busy" @click="deleteAll"
          />
        </div>
        <p v-if="!due.length" class="text-sm text-gray-500">{{ t.noneDue }}</p>
        <ul v-else class="divide-y divide-gray-100 overflow-hidden rounded-lg bg-white text-sm ring-1 ring-gray-200">
          <li v-for="item in due" :key="item.key" class="flex items-center gap-3 px-3 py-2">
            <RetentionItemText :facility="item.facilityName" :what="whatOf(item)" :from="fromOf(item)" :overdue="item.inspection?.overdue" />
            <UButton
              size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="t.delete"
              :loading="pendingKey === item.key" :disabled="busy" @click="deleteOne(item)"
            />
          </li>
        </ul>
      </section>

      <section v-if="later.length" class="space-y-2">
        <h2 class="font-semibold text-gray-700">{{ t.laterTitle }}</h2>
        <ul class="divide-y divide-gray-100 overflow-hidden rounded-lg bg-white text-sm ring-1 ring-gray-200">
          <li v-for="item in later" :key="item.key" class="flex items-center gap-3 px-3 py-2">
            <RetentionItemText :facility="item.facilityName" :what="whatOf(item)" :from="fromOf(item)" :overdue="item.inspection?.overdue" />
          </li>
        </ul>
      </section>
    </template>

    </div>

    <CashPurgeDialog :name="purging?.name ?? null" :pending="busy" @close="purging = null" @confirm="confirmPurge" />
  </div>
</template>
