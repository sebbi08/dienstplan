<script setup lang="ts">
import { ageOn } from '#shared/domain/children'
import { parentsText } from '#shared/domain/childConsents'
import { childPrintSearch, parseChildPrintSections } from '#shared/domain/childPrint'
import { todayIso } from '#shared/domain/dates'
import { formatTime } from '#shared/domain/time'
import type { ChildPrintContactDto, ChildPrintDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { contactDetailRows, joinedText, parentFromAbroadText, parentsStatusText } from '~/utils/children'
import { consentSinceText } from '~/utils/consentSettings'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'
import { districtField } from '~/utils/schoolDistricts'

/**
 * „Kinderakte drucken“ (docs/BETRIEB.md): one child's important data on A4 portrait – a contact ban always in red at the
 * very top, then the sections chosen in the record (`?sections=…`, all without it), none of them split over two pages;
 * the footer „Vertraulich – nicht aushängen“ with date and who printed repeats on every page. Like the other child
 * printouts only for accounts with children.ownAccount (the middleware); the route refuses the tablet and answers 404
 * for a child the account may not see.
 */
definePageMeta({ layout: false })
useHead({
  style: [{
    innerHTML: '@page { size: A4 portrait !important; margin: 12mm !important; } @media print { html { font-size: 12.5px !important; } }',
  }],
})

const p = de.childPrint
const f = de.children.fields
const route = useRoute()
const id = Number(route.params.id)
const rawSections = typeof route.query.sections === 'string' ? route.query.sections : undefined
// The canonical address of the chosen sections ('' = all), for the PDF and the fetch alike.
const search = childPrintSearch(parseChildPrintSections(rawSections) ?? [])
const { data, error } = await useFetch<ChildPrintDto>(`/api/children/${id}/print`, {
  query: rawSections === undefined ? {} : { sections: rawSections },
  key: `print-child-record-${id}-${rawSections ?? 'all'}`,
})
const fullName = computed(() => (data.value ? `${data.value.firstName} ${data.value.lastName}` : ''))
useHead({ title: () => (fullName.value ? `${p.title} – ${fullName.value}` : p.title) })

const age = computed(() => {
  const birthDate = data.value?.master?.birthDate
  if (!birthDate) return ''
  const { years, months } = ageOn(birthDate, todayIso())
  return de.children.age(years, months)
})
const date = (value: string | null | undefined) => (value ? formatDate(value) : de.children.noValue)
const triState = (value: boolean | null) => (value === null ? de.children.triState.open : value ? de.children.triState.yes : de.children.triState.no)

const masterRows = computed<{ label: string; value: string; wide?: boolean }[]>(() => {
  const master = data.value?.master
  if (!master) return []
  const care = master.careType
  // Only on the sheet of Leitung and Träger (the server leaves them out for everyone else).
  const restricted = master.restricted
  return [
    { label: f.birthDate, value: `${date(master.birthDate)}${age.value ? ` (${age.value})` : ''}` },
    { label: f.familyLanguage, value: joinedText(...master.familyLanguages) },
    { label: f.group, value: master.groupName ?? de.children.noGroup },
    master.admissionStatus === 'waitlist'
      ? { label: de.children.admission.label, value: de.children.admission.waitlist }
      : master.entryDate
        ? { label: f.entryDate, value: date(master.entryDate) }
        : { label: f.plannedEntryDate, value: date(master.plannedEntryDate) },
    { label: f.keyEducator, value: master.keyEducatorName ?? de.children.noValue },
    {
      label: f.careType, wide: true,
      value: care ? `${care.name} (${p.careTimes(formatTime(care.start), formatTime(care.end), care.daysPerWeek)})` : de.children.noValue,
    },
    { label: f.address, value: master.address || de.children.noValue, wide: true },
    ...(master.cityDistrict ? [{ label: f.cityDistrict, value: master.cityDistrict }] : []),
    ...(restricted
      ? [
          { label: f.birthPlace, value: restricted.birthPlace || de.children.noSelection },
          { label: f.nationality, value: joinedText(...restricted.nationalities) },
          { label: f.denomination, value: restricted.denomination || de.children.noSelection },
          { label: f.originCountry, value: restricted.originCountry || de.children.noSelection },
          { label: f.livesWith, value: restricted.livesWith || de.children.noSelection },
          { label: f.registeredOn, value: restricted.registeredOn ? formatDate(restricted.registeredOn) : de.children.noSelection },
          ...(restricted.careRequest ? [{ label: f.careRequest, value: restricted.careRequest, wide: true }] : []),
        ]
      : []),
  ]
})

const familyRows = computed<{ label: string; value: string; wide?: boolean }[]>(() => {
  const family = data.value?.family
  if (!family) return []
  return [
    { label: f.parentsStatus, value: parentsStatusText(family.parentsStatus) },
    { label: f.siblingsTotal, value: family.siblingsTotal === null ? de.children.noSelection : String(family.siblingsTotal) },
    { label: f.siblingsHere, value: family.siblingsHere === null ? de.children.noSelection : String(family.siblingsHere) },
    { label: f.parentFromAbroad, value: parentFromAbroadText(family.parentFromAbroad) },
    ...(family.familyNote ? [{ label: f.familyNote, value: family.familyNote, wide: true }] : []),
  ]
})

const roles = (contact: ChildPrintContactDto) =>
  [contact.isGuardian ? de.children.guardian : '', contact.mayPickUp ? de.children.pickUp : ''].filter(Boolean).join(', ')

/** The consent questions by area, in their order (an area once, where its first question stands). */
const consentAreas = computed(() => {
  const areas: { area: string; questions: NonNullable<ChildPrintDto['consents']>['questions'] }[] = []
  for (const question of data.value?.consents?.questions ?? []) {
    const area = areas.find(entry => entry.area === question.area)
    if (area) area.questions.push(question)
    else areas.push({ area: question.area, questions: [question] })
  }
  return areas
})
/** „ja“, „nein“, „keine Angabe“; a ja of a question with Mama / Papa as „ja (Mama, Papa)“. */
const answer = (value: boolean | null, parents: NonNullable<ChildPrintDto['consents']>['questions'][number]['parents']) => {
  if (value === null) return p.answers.none
  if (!value) return p.answers.no
  const who = parentsText(parents)
  return who ? `${p.answers.yes} (${who})` : p.answers.yes
}

/** „Schulbezirk“ as the record shows it: typed by hand, else by the street list. */
const district = computed(() => districtField(data.value?.school?.schoolDistrict ?? '', data.value?.school?.districtMatch ?? null))
const schoolDetails = computed(() => {
  const details = data.value?.school?.futureSchool?.details
  if (!details) return []
  const place = [details.postalCode, details.city].filter(Boolean).join(' ')
  return [[details.street, place].filter(Boolean).join(', '), details.phone, details.mobile, details.email].filter(Boolean)
})

const h2 = 'mb-1.5 border-b border-gray-400 pb-0.5 text-base font-semibold'
const dt = 'text-xs text-gray-600'
</script>

<template>
  <div class="mx-auto max-w-3xl bg-white p-6 text-sm text-gray-900 print:max-w-none print:p-0">
    <div class="mb-4 flex flex-wrap items-baseline gap-3 print:hidden">
      <PrintActions v-if="data" :file-name="p.fileName(id)" :search="search" />
    </div>
    <p v-if="error || !data" class="text-red-700">{{ errorMessage(error) }}</p>
    <!-- A table, so the footer (tfoot) repeats at the bottom of every printed page. -->
    <table v-else class="w-full border-collapse">
      <tbody>
        <tr>
          <td class="p-0 align-top">
            <header class="mb-3">
              <p class="text-xs text-gray-600">{{ data.facilityName }}</p>
              <h1 class="text-xl font-bold">{{ p.title }}: {{ fullName }}</h1>
              <p v-if="data.status === 'archived'" class="text-xs text-gray-700">{{ de.children.tabs.archive }}</p>
            </header>

            <!-- The contact bans, always and before everything else; never the person's numbers. -->
            <section v-if="data.contactBans.length" class="mb-4 break-inside-avoid space-y-1 rounded border-2 border-red-700 bg-red-50 p-2 text-red-900 print:bg-white">
              <p v-for="(ban, index) in data.contactBans" :key="index" class="font-bold">
                {{ p.contactBan(ban.name) }}<span v-if="ban.note" class="font-normal"> – {{ ban.note }}</span>
              </p>
            </section>

            <section v-if="data.master" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.master }}</h2>
              <dl class="grid grid-cols-2 gap-x-6 gap-y-1.5">
                <div v-for="row in masterRows" :key="row.label" :class="row.wide ? 'col-span-2' : ''">
                  <dt :class="dt">{{ row.label }}</dt>
                  <dd class="whitespace-pre-line">{{ row.value }}</dd>
                </div>
              </dl>
            </section>

            <section v-if="data.contacts" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.contacts }}</h2>
              <p v-if="!data.contacts.length" class="text-gray-600">{{ p.noContacts }}</p>
              <!-- Whom to call on which number, one after the other, as in the box „Wichtig“. -->
              <div v-if="data.callList?.length" class="mb-2 break-inside-avoid">
                <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ de.children.emergencyContacts }}</h3>
                <ol>
                  <li v-for="(entry, index) in data.callList" :key="index">
                    <span class="font-semibold">{{ index + 1 }}. {{ entry.name }}</span><span v-if="entry.relation"> ({{ entry.relation }})</span>
                    – <template v-if="entry.phone === null">{{ de.children.noPhone }}</template>
                    <template v-else>{{ de.children.phoneNames[entry.phone] }}: <span class="whitespace-nowrap">{{ entry.number }}</span></template>
                  </li>
                </ol>
              </div>
              <table v-if="data.contacts.length" class="w-full border-collapse">
                <tbody>
                  <tr v-for="(contact, index) in data.contacts" :key="index" class="break-inside-avoid border-b border-gray-200 align-top">
                    <td class="py-1 pr-2">
                      <p class="font-medium">{{ contact.name }}<span v-if="contact.relation" class="font-normal text-gray-700"> ({{ contact.relation }})</span></p>
                      <p v-if="roles(contact)" class="text-xs text-gray-700">{{ roles(contact) }}</p>
                      <p v-if="contact.note" class="whitespace-pre-line text-xs text-gray-700">{{ contact.note }}</p>
                      <p v-for="detail in contactDetailRows(contact.details ?? {})" :key="detail.label" class="text-xs text-gray-700">{{ detail.label }}: {{ detail.value }}</p>
                    </td>
                    <td class="py-1 text-right">
                      <p v-for="phone in contact.phones" :key="phone.phone" class="whitespace-nowrap">
                        <span v-if="phone.position !== null" class="text-xs font-semibold">{{ p.callPosition(phone.position) }}</span>
                        {{ phone.number }} <span class="text-xs text-gray-600">{{ de.children.phoneNames[phone.phone] }}</span>
                      </p>
                      <p v-if="contact.email" class="break-all">{{ contact.email }}</p>
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>

            <section v-if="data.health" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.health }}</h2>
              <dl class="grid grid-cols-2 gap-x-6 gap-y-1.5">
                <div class="col-span-2">
                  <dt :class="dt">{{ f.allergiesText }}</dt>
                  <dd class="whitespace-pre-line" :class="data.health.allergies ? 'font-semibold' : ''">{{ data.health.allergies || de.children.noValue }}</dd>
                </div>
                <div v-if="data.health.healthNotes" class="col-span-2">
                  <dt :class="dt">{{ f.healthNotes }}</dt>
                  <dd class="whitespace-pre-line font-semibold">{{ data.health.healthNotes }}</dd>
                </div>
                <div>
                  <dt :class="dt">{{ f.measlesProof }}</dt>
                  <dd>{{ triState(data.health.measlesProof) }}<template v-if="data.health.measlesProofDate"> ({{ date(data.health.measlesProofDate) }})</template></dd>
                </div>
                <div>
                  <dt :class="dt">{{ f.infectionBriefingDate }}</dt>
                  <dd>{{ date(data.health.infectionBriefingDate) }}</dd>
                </div>
                <div class="col-span-2">
                  <dt :class="dt">{{ f.medications }}</dt>
                  <dd class="whitespace-pre-line" :class="data.health.medications ? 'font-semibold' : ''">{{ data.health.medications || de.children.noValue }}</dd>
                </div>
                <div>
                  <dt :class="dt">{{ f.pediatricianName }}</dt>
                  <dd>{{ data.health.pediatricianName || de.children.noValue }}</dd>
                </div>
                <div>
                  <dt :class="dt">{{ f.pediatricianPhone }}</dt>
                  <dd class="whitespace-nowrap">{{ data.health.pediatricianPhone || de.children.noValue }}</dd>
                </div>
                <div>
                  <dt :class="dt">{{ f.healthInsurance }}</dt>
                  <dd>{{ data.health.healthInsurance || de.children.noValue }}</dd>
                </div>
              </dl>
            </section>

            <section v-if="data.family" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.family }}</h2>
              <dl class="grid grid-cols-2 gap-x-6 gap-y-1.5">
                <div v-for="row in familyRows" :key="row.label" :class="row.wide ? 'col-span-2' : ''">
                  <dt :class="dt">{{ row.label }}</dt>
                  <dd class="whitespace-pre-line">{{ row.value }}</dd>
                </div>
              </dl>
            </section>

            <section v-if="data.consents" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.consents }}</h2>
              <p v-if="!data.consents.questions.length" class="text-gray-600">{{ p.noQuestions }}</p>
              <div v-for="area in consentAreas" :key="area.area" class="mb-1.5">
                <h3 v-if="area.area" class="text-xs font-semibold uppercase tracking-wide text-gray-600">{{ area.area }}</h3>
                <table class="w-full border-collapse">
                  <tbody>
                    <tr v-for="(question, index) in area.questions" :key="index" class="border-b border-gray-200 align-top">
                      <td class="py-0.5 pr-3">
                        {{ question.text }}<span v-if="question.hidden" class="text-xs text-gray-600"> ({{ p.hiddenQuestion }})</span>
                        <span v-if="question.since" class="block text-xs text-gray-600">{{ consentSinceText(question.since) }}</span>
                      </td>
                      <td class="w-32 whitespace-nowrap py-0.5 font-semibold" :class="question.answer === null ? 'font-normal text-gray-600' : ''">{{ answer(question.answer, question.parents) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-if="data.consents.updatedAt" class="mt-1 text-xs text-gray-600">{{ p.consentsAsOf(formatDateTime(data.consents.updatedAt)) }}</p>
            </section>

            <section v-if="data.notes !== null" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.notes }}</h2>
              <p class="whitespace-pre-line" :class="data.notes ? '' : 'text-gray-600'">{{ data.notes || p.noNotes }}</p>
            </section>

            <section v-if="data.school" class="mb-4 break-inside-avoid">
              <h2 :class="h2">{{ p.sections.school }}</h2>
              <dl class="grid grid-cols-2 gap-x-6 gap-y-1.5">
                <div>
                  <dt :class="dt">{{ p.schoolStart }}</dt>
                  <dd>
                    {{ date(data.school.schoolStart) }}
                    <span class="text-xs text-gray-600">({{ data.school.schoolStartManual ? p.schoolStartManual : p.schoolStartAutomatic }})</span>
                  </dd>
                </div>
                <div>
                  <dt :class="dt">{{ p.futureSchool }}</dt>
                  <dd v-if="data.school.futureSchool">
                    {{ data.school.futureSchool.name }}<span v-if="data.school.futureSchool.outOfScope" class="text-xs text-gray-600"> ({{ de.contacts.schoolOutOfScope }})</span>
                    <span v-for="line in schoolDetails" :key="line" class="block text-xs text-gray-700">{{ line }}</span>
                  </dd>
                  <dd v-else class="text-gray-600">{{ p.noFutureSchool }}</dd>
                </div>
                <div v-if="data.school.primarySchool">
                  <dt :class="dt">{{ p.primarySchool }}</dt>
                  <dd>{{ data.school.primarySchool }}</dd>
                </div>
                <div v-if="district.text">
                  <dt :class="dt">{{ p.schoolDistrict }}</dt>
                  <dd>{{ district.text }}<span class="block text-xs text-gray-600">{{ district.hint }}</span></dd>
                </div>
              </dl>
            </section>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td class="p-0 pt-3 text-xs text-gray-600">{{ p.footer(fullName, formatDate(data.birthDate), formatDateTime(data.printedAt), data.printedBy) }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
