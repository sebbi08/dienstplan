// The order moves of the settings for consent questions and overview tabs (Einstellungen → Kinder). Each returns the
// new order of the whole list as ids (what the order routes take), or null when nothing moves. And the texts of the
// record's consent block about when an answer was given (Einwilligungen nachweisbar).
import { consentAreas, parentsText } from '#shared/domain/childConsents'
import { todayIso } from '#shared/domain/dates'
import type { ConsentParents, ConsentSinceDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

interface Ordered { id: number; area: string }

/** A question one place up (-1) or down (+1) within its area: it swaps with the neighbour of the same area. */
export function moveQuestion(questions: readonly Ordered[], id: number, direction: -1 | 1): number[] | null {
  const question = questions.find(entry => entry.id === id)
  if (!question) return null
  const sameArea = questions.filter(entry => entry.area === question.area)
  const neighbour = sameArea[sameArea.indexOf(question) + direction]
  if (!neighbour) return null
  return questions.map(entry => (entry.id === id ? neighbour.id : entry.id === neighbour.id ? id : entry.id))
}

/** A whole area one place up or down among the areas (the areas are ordered by their first question). */
export function moveArea(questions: readonly Ordered[], area: string, direction: -1 | 1): number[] | null {
  const areas = consentAreas(questions)
  const index = areas.indexOf(area)
  const target = index + direction
  if (index < 0 || target < 0 || target >= areas.length) return null
  ;[areas[index], areas[target]] = [areas[target]!, areas[index]!]
  return areas.flatMap(name => questions.filter(entry => entry.area === name).map(entry => entry.id))
}

/** An entry of a plain list one place up or down (tabs; columns of a tab). */
export function moveInList<T>(list: readonly T[], index: number, direction: -1 | 1): T[] | null {
  const target = index + direction
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return null
  const next = [...list]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  return next
}

/**
 * The answer as the record and its Verlauf name it: ja, nein or offen (keine Angabe); a ja with Mama / Papa ticked as
 * „ja (Mama, Papa)“, „ja (Mama)“ or „ja (Papa)“ (pass `parents` only where they are to be shown).
 */
export function consentValueText(value: boolean | null, parents?: ConsentParents | null): string {
  const t = de.children.triState
  if (value !== true) return value === false ? t.no : t.open
  const who = parentsText(parents)
  return who ? `${t.yes} (${who})` : t.yes
}

/**
 * Beside a stored answer: „seit TT.MM.JJJJ (Name)“ (the day in Berlin), or for one set before the history began „vor
 * Einführung des Verlaufs erfasst“ – no date is invented. Null without a stored answer (offen).
 */
export function consentSinceText(since: ConsentSinceDto | undefined): string | null {
  if (!since) return null
  const h = de.children.consentHistory
  if (since.at === null) return h.beforeHistory
  return h.since(formatDate(todayIso(new Date(since.at))), since.by ?? de.children.unknownUser)
}
