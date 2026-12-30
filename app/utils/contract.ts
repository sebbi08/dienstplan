import { isLegacyPayGroup, isPlausibleTrainingUntil, levelYearsStart, seniority, type LevelYearsContract } from '#shared/domain/tvoed'
import type { IsoDate } from '#shared/domain/types'
import type { EmployeeContractDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * „Stufenjahre ab 01.08.2024 (nach Ausbildung)“, „… (Anerkennungsjahr als Stufe 1)“ or „… (von Hand eingetragen)“ when
 * the level years do not start with „In der Einrichtung seit“ (see levelYearsStart); null when they do.
 */
export function levelYearsNote(contract: LevelYearsContract): string | null {
  const since = levelYearsStart(contract)
  if (since === null || since === contract.employedSince) return null
  const reason = contract.levelOneSince !== null ? 'entered' : contract.recognitionYearCounts ? 'recognition' : 'training'
  return de.contract.levelYearsFrom(formatDate(since), reason)
}

/**
 * Saving asks whether the recognition year counts as level 1 when a training end was entered or changed, and only for
 * a date the server takes (an invalid one goes on and comes back with the German error instead).
 */
export function askRecognitionYear(savedTrainingUntil: string | null, trainingUntil: string | null, today: IsoDate): boolean {
  return trainingUntil !== null && trainingUntil !== savedTrainingUntil && isPlausibleTrainingUntil(trainingUntil, today)
}

/** The pay group as shown: an old one no longer in the table as „S 10 (nicht mehr in der Tabelle)“. */
export function payGroupLabel(group: string): string {
  return isLegacyPayGroup(group) ? de.contract.payGroupLegacy(group) : group
}

/**
 * One line such as "Pers.-Nr. 1234 · Erzieher/in · S 8a, Stufe 3 · seit 01.03.2019 (7 J. 7 Mon.) · Probezeit bis
 * 31.08.2019 · befristet bis 31.07.2027"; empty when nothing is entered.
 */
export function contractSummary(contract: EmployeeContractDto, today: string): string {
  const job = contract.jobKey === 'other' ? contract.jobOther : contract.jobKey ? de.contract.jobs[contract.jobKey] : null
  const group = contract.payGroup ? payGroupLabel(contract.payGroup) : null
  const pay = [group, contract.payLevel !== null ? de.contract.level(contract.payLevel) : null].filter(Boolean).join(', ')
  const since = contract.employedSince
    ? de.contract.since(formatDate(contract.employedSince), seniority(contract.employedSince, today))
    : null
  const number = contract.personnelNumber ? de.contract.personnelNumberShort(contract.personnelNumber) : null
  const fixedTerm = contract.fixedTermUntil ? de.contract.fixedTermShort(formatDate(contract.fixedTermUntil)) : null
  const probation = contract.probationUntil ? de.contract.probationShort(formatDate(contract.probationUntil)) : null
  return [number, job, pay, since, levelYearsNote(contract), probation, fixedTerm].filter(Boolean).join(' · ')
}
