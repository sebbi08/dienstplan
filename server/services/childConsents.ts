import { and, asc, count, desc, eq, inArray, max } from 'drizzle-orm'
import {
  CONSENT_AREA_MAX, CONSENT_SHORT_MAX, CONSENT_TEXT_MAX, DEFAULT_CONSENT_QUESTIONS, DEFAULT_OVERVIEW_SHEETS, INSECT_REPELLENT_KEY,
  NO_PARENTS, PARENTS_CHOICE_KEYS, type OverviewColumnRef,
} from '../../shared/domain/childConsents'
import type {
  ConsentAnswerInput, ConsentAnswerParents, ConsentAnswers, ConsentChangeDto, ConsentParents, ConsentQuestionDto, ConsentQuestionInput,
  ConsentQuestionSettingsDto, ConsentSinceDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { childConsentAnswers, childConsentChanges, childConsentQuestions, childOverviewSheets, children, facilities } from '../db/schema'
import { ServiceError } from '../lib/errors'

// The facility's consent questions (Einstellungen → Kinder → Einwilligungen & Erlaubnisse) and the children's answers
// to them. Only ja and nein are stored; no row = keine Angabe. Every change of an answer is kept in the history
// (child_consent_changes, „Einwilligungen nachweisbar“): the answers are the facility's proof of the consent (Art. 7
// DSGVO), so a question's text no longer changes once it was answered, and an answered question cannot be deleted.
// A question with „Mama / Papa auswählen“ (`parentsChoice`) also stores behind a ja for whom of the parents it is given
// (`mother`, `father`); a change of them is a change of the answer, with its own entry in the history.

/** Who changes the answers: the account (null once it is deleted) and its name as it is now (kept with the change). */
export interface ConsentActor {
  id: number | null
  name: string
}

type QuestionRow = typeof childConsentQuestions.$inferSelect

function toDto(row: QuestionRow): ConsentQuestionDto {
  return {
    id: row.id, text: row.text, short: row.short, area: row.area, sortOrder: row.sortOrder, hidden: row.hidden,
    builtinKey: row.builtinKey, parentsChoice: row.parentsChoice,
  }
}

function questionRows(db: Db, facilityId: number): QuestionRow[] {
  return db.select().from(childConsentQuestions).where(eq(childConsentQuestions.facilityId, facilityId))
    .orderBy(asc(childConsentQuestions.sortOrder), asc(childConsentQuestions.id)).all()
}

/** Every question of the facility in its order, hidden ones included. */
export function consentQuestionsOf(db: Db, facilityId: number): ConsentQuestionDto[] {
  return questionRows(db, facilityId).map(toDto)
}

/**
 * For the settings: every question with the number of children who answered it and whether it was ever answered (an
 * answer now or a change in the history: its text is fixed, it cannot be deleted).
 */
export function listConsentQuestions(db: Db, facilityId: number): ConsentQuestionSettingsDto[] {
  const rows = questionRows(db, facilityId)
  const ids = rows.map(row => row.id)
  const counts = new Map(rows.length === 0 ? [] : db.select({ id: childConsentAnswers.questionId, value: count() })
    .from(childConsentAnswers).where(inArray(childConsentAnswers.questionId, ids))
    .groupBy(childConsentAnswers.questionId).all().map(row => [row.id, row.value]))
  const changed = new Set(rows.length === 0 ? [] : db.selectDistinct({ id: childConsentChanges.questionId })
    .from(childConsentChanges).where(inArray(childConsentChanges.questionId, ids)).all().map(row => row.id))
  return rows.map(row => ({
    ...toDto(row), answerCount: counts.get(row.id) ?? 0, answered: (counts.get(row.id) ?? 0) > 0 || changed.has(row.id),
  }))
}

/** Whether a child has an answer to the question or ever had one (a change in the history). */
function isAnswered(db: Db, questionId: number): boolean {
  return db.select({ id: childConsentAnswers.childId }).from(childConsentAnswers).where(eq(childConsentAnswers.questionId, questionId)).get() !== undefined
    || db.select({ id: childConsentChanges.id }).from(childConsentChanges).where(eq(childConsentChanges.questionId, questionId)).get() !== undefined
}

/** The facility's question; 404 consent_question_not_found for one of another facility or none. */
function loadQuestion(db: Db, facilityId: number, id: number): QuestionRow {
  const row = db.select().from(childConsentQuestions)
    .where(and(eq(childConsentQuestions.id, id), eq(childConsentQuestions.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'consent_question_not_found')
  return row
}

/** Trimmed texts of the allowed length (400 consent_question_text_required / consent_question_short_required / consent_area_required). */
function checkedInput(input: ConsentQuestionInput): { text: string; short: string; area: string } {
  const text = input.text.trim()
  const short = input.short.trim()
  const area = input.area.trim()
  if (text === '' || text.length > CONSENT_TEXT_MAX) throw new ServiceError(400, 'consent_question_text_required')
  if (short === '' || short.length > CONSENT_SHORT_MAX) throw new ServiceError(400, 'consent_question_short_required')
  if (area === '' || area.length > CONSENT_AREA_MAX) throw new ServiceError(400, 'consent_area_required')
  return { text, short, area }
}

/** A new question at the end of the facility's list (so last in its area). */
export function createConsentQuestion(db: Db, facilityId: number, input: ConsentQuestionInput): ConsentQuestionDto {
  const values = checkedInput(input)
  return db.transaction((tx) => {
    const sortOrder = (tx.select({ value: max(childConsentQuestions.sortOrder) }).from(childConsentQuestions)
      .where(eq(childConsentQuestions.facilityId, facilityId)).get()?.value ?? -1) + 1
    return toDto(tx.insert(childConsentQuestions)
      .values({ ...values, facilityId, sortOrder, hidden: input.hidden ?? false, parentsChoice: input.parentsChoice ?? false }).returning().get())
  })
}

/**
 * Changes text, short name, area, whether it is hidden and whether a ja asks for Mama / Papa (`hidden`, `parentsChoice`
 * left out: stay as they are; switched off, the stored Mama / Papa stay unseen until it is on again). Once a child
 * answered the question (`isAnswered`) its text stays as it is, not even a typo is fixed (409
 * consent_question_text_locked): the answers were given to that wording. A new wording is a new question, the old one is
 * hidden.
 */
export function updateConsentQuestion(db: Db, facilityId: number, id: number, input: ConsentQuestionInput): ConsentQuestionDto {
  const row = loadQuestion(db, facilityId, id)
  const values = checkedInput(input)
  if (values.text !== row.text && isAnswered(db, id)) throw new ServiceError(409, 'consent_question_text_locked')
  return toDto(db.update(childConsentQuestions)
    .set({ ...values, hidden: input.hidden ?? row.hidden, parentsChoice: input.parentsChoice ?? row.parentsChoice })
    .where(eq(childConsentQuestions.id, id)).returning().get())
}

/**
 * Deletes a question no child has answered, now or in the history (409 consent_question_answered otherwise: the answers
 * and their history are proof, so it can only be hidden). Tabs that showed it lose the column.
 */
export function deleteConsentQuestion(db: Db, facilityId: number, id: number): void {
  loadQuestion(db, facilityId, id)
  if (isAnswered(db, id)) throw new ServiceError(409, 'consent_question_answered')
  db.transaction((tx) => {
    for (const sheet of tx.select().from(childOverviewSheets).where(eq(childOverviewSheets.facilityId, facilityId)).all()) {
      const columns = sheet.columns.filter(column => !(column.type === 'consent' && column.questionId === id))
      if (columns.length !== sheet.columns.length) {
        tx.update(childOverviewSheets).set({ columns }).where(eq(childOverviewSheets.id, sheet.id)).run()
      }
    }
    tx.delete(childConsentQuestions).where(eq(childConsentQuestions.id, id)).run()
  })
}

/** The new order of all the facility's questions (400 invalid_order unless it is exactly them, each once). */
export function reorderConsentQuestions(db: Db, facilityId: number, ids: number[]): void {
  const existing = new Set(questionRows(db, facilityId).map(row => row.id))
  if (ids.length !== existing.size || new Set(ids).size !== ids.length || !ids.every(id => existing.has(id))) {
    throw new ServiceError(400, 'invalid_order')
  }
  db.transaction((tx) => {
    ids.forEach((id, index) => tx.update(childConsentQuestions).set({ sortOrder: index }).where(eq(childConsentQuestions.id, id)).run())
  })
}

/** The answers of the children, by child (every given child has an entry, maybe empty). */
export function answersOf(db: Db, childIds: number[]): Map<number, ConsentAnswers> {
  const result = new Map<number, ConsentAnswers>(childIds.map(id => [id, {}]))
  if (childIds.length === 0) return result
  for (const row of db.select().from(childConsentAnswers).where(inArray(childConsentAnswers.childId, childIds)).all()) {
    result.get(row.childId)![row.questionId] = row.value
  }
  return result
}

/**
 * The stored Mama / Papa of the children's answers, by child (every given child has an entry, maybe empty): only answers
 * with at least one ticked, whatever the question's switch is now.
 */
export function answerParentsOf(db: Db, childIds: number[]): Map<number, ConsentAnswerParents> {
  const result = new Map<number, ConsentAnswerParents>(childIds.map(id => [id, {}]))
  if (childIds.length === 0) return result
  for (const row of db.select().from(childConsentAnswers).where(inArray(childConsentAnswers.childId, childIds)).all()) {
    if (row.mother || row.father) result.get(row.childId)![row.questionId] = { mother: row.mother, father: row.father }
  }
  return result
}

/** The questions a record shows: the visible ones and the hidden ones the child answered, in their order. */
export function recordQuestions(db: Db, facilityId: number, answers: ConsentAnswers): ConsentQuestionDto[] {
  return consentQuestionsOf(db, facilityId).filter(question => !question.hidden || answers[question.id] !== undefined)
}

/** When and by whom each stored answer of the child was last set, by question id. */
export function answersSinceOf(db: Db, childId: number): Record<number, ConsentSinceDto> {
  const result: Record<number, ConsentSinceDto> = {}
  for (const row of db.select().from(childConsentAnswers).where(eq(childConsentAnswers.childId, childId)).all()) {
    result[row.questionId] = { at: row.changedAt, by: row.changedByName }
  }
  return result
}

/** Every change of the child's answers with the question's text, newest first. */
export function consentHistoryOf(db: Db, childId: number): ConsentChangeDto[] {
  return db.select({ change: childConsentChanges, questionText: childConsentQuestions.text }).from(childConsentChanges)
    .innerJoin(childConsentQuestions, eq(childConsentQuestions.id, childConsentChanges.questionId))
    .where(eq(childConsentChanges.childId, childId))
    .orderBy(desc(childConsentChanges.changedAt), desc(childConsentChanges.id)).all()
    // A change copied from another facility keeps the wording the parents answered there (`questionText`).
    .map(({ change, questionText }) => ({
      id: change.id, questionId: change.questionId, questionText: change.questionText ?? questionText, before: change.before, after: change.after,
      beforeParents: { mother: change.beforeMother, father: change.beforeFather },
      afterParents: { mother: change.afterMother, father: change.afterFather },
      changedAt: change.changedAt, changedByName: change.changedByName, fromFacility: change.fromFacility,
    }))
}

/**
 * Saves the child's answers to the given questions (null = keine Angabe: the answer is removed); the others stay. Each
 * must be a question of the child's facility (404 consent_question_not_found) named once (400 consent_question_twice).
 * A hidden question is no longer asked: its answer can still be withdrawn (nein) or cleared, and a stored ja may stay,
 * but no new ja is given (400 consent_question_hidden). Mama / Papa (`mother`, `father`) count only behind a ja of a
 * question with `parentsChoice`: left out they stay as stored (none for a new ja), nein and keine Angabe clear them, and
 * with the switch off the input is ignored and the stored ones stay; a hidden question's ja keeps or loses them but gets
 * none newly ticked (400 consent_question_hidden). Every answer that really changes (value or Mama / Papa) is stamped
 * with `now` and the actor and goes into the history with its value before (an unchanged one keeps its stamp). Call in
 * the transaction of the save, after the record was checked.
 */
export function saveAnswers(
  db: Db, facilityId: number, childId: number, input: ConsentAnswerInput[], actor: ConsentActor, now: Date,
): void {
  const questions = new Map(questionRows(db, facilityId).map(row => [row.id, row]))
  const stored = answersOf(db, [childId]).get(childId)!
  const storedParents = answerParentsOf(db, [childId]).get(childId)!
  const beforeParentsOf = (id: number): ConsentParents => storedParents[id] ?? NO_PARENTS
  /** Mama / Papa after the save: see above. */
  const afterParentsOf = (answer: ConsentAnswerInput): ConsentParents => {
    if (answer.value !== true) return NO_PARENTS
    const before = beforeParentsOf(answer.questionId)
    if (!questions.get(answer.questionId)!.parentsChoice) return before
    return { mother: answer.mother ?? before.mother, father: answer.father ?? before.father }
  }
  const seen = new Set<number>()
  for (const answer of input) {
    const question = questions.get(answer.questionId)
    if (!question) throw new ServiceError(404, 'consent_question_not_found')
    if (question.hidden && answer.value === true && stored[question.id] !== true) throw new ServiceError(400, 'consent_question_hidden')
    if (question.hidden && answer.value === true) {
      const before = beforeParentsOf(question.id)
      const after = afterParentsOf(answer)
      if ((after.mother && !before.mother) || (after.father && !before.father)) throw new ServiceError(400, 'consent_question_hidden')
    }
    if (seen.has(answer.questionId)) throw new ServiceError(400, 'consent_question_twice')
    seen.add(answer.questionId)
  }
  const changedAt = now.toISOString()
  for (const answer of input) {
    const before = stored[answer.questionId] ?? null
    const beforeParents = beforeParentsOf(answer.questionId)
    const afterParents = afterParentsOf(answer)
    if (before === answer.value && beforeParents.mother === afterParents.mother && beforeParents.father === afterParents.father) continue
    const key = and(eq(childConsentAnswers.childId, childId), eq(childConsentAnswers.questionId, answer.questionId))
    const stamp = { changedAt, changedByUserId: actor.id, changedByName: actor.name }
    if (answer.value === null) {
      db.delete(childConsentAnswers).where(key).run()
    }
    else {
      const values = { value: answer.value, mother: afterParents.mother, father: afterParents.father, ...stamp }
      db.insert(childConsentAnswers).values({ childId, questionId: answer.questionId, ...values })
        .onConflictDoUpdate({ target: [childConsentAnswers.childId, childConsentAnswers.questionId], set: values }).run()
    }
    db.insert(childConsentChanges).values({
      childId, questionId: answer.questionId, before, after: answer.value, ...stamp,
      beforeMother: beforeParents.mother, beforeFather: beforeParents.father, afterMother: afterParents.mother, afterFather: afterParents.father,
    }).run()
  }
}

/**
 * The answer to the facility's question about insect repellent (by its key, whatever it is called now and also while
 * hidden: a „nein“ stays important), by child; null without the question or an answer.
 */
export function insectRepellentOf(db: Db, facilityId: number, childIds: number[]): Map<number, boolean | null> {
  const question = db.select({ id: childConsentQuestions.id }).from(childConsentQuestions)
    .where(and(eq(childConsentQuestions.facilityId, facilityId), eq(childConsentQuestions.builtinKey, INSECT_REPELLENT_KEY))).get()
  const result = new Map<number, boolean | null>(childIds.map(id => [id, null]))
  if (!question || childIds.length === 0) return result
  for (const row of db.select().from(childConsentAnswers)
    .where(and(eq(childConsentAnswers.questionId, question.id), inArray(childConsentAnswers.childId, childIds))).all()) {
    result.set(row.childId, row.value)
  }
  return result
}

const folded = (value: string) => value.trim().toLocaleLowerCase('de')

/**
 * The target facility's question an answer goes to when the child moves there: the question with the same key while
 * both still ask the same (same text regardless of case), else its question of the same text; undefined = the target
 * does not have it. The question about insect repellent always goes by its key (the attendance list reads it by key;
 * the target may word it differently but it means the same). `sameKey` is the target's question with the key, if any.
 */
function targetQuestionOf(
  source: QuestionRow, targets: QuestionRow[], targetFacilityId: number,
): { target: QuestionRow | undefined; sameKey: QuestionRow | undefined } {
  if (source.facilityId === targetFacilityId) return { target: source, sameKey: undefined }
  const sameKey = source.builtinKey === null ? undefined : targets.find(row => row.builtinKey === source.builtinKey)
  const target = (sameKey && (source.builtinKey === INSECT_REPELLENT_KEY || folded(sameKey.text) === folded(source.text)) ? sameKey : undefined)
    ?? targets.find(row => folded(row.text) === folded(source.text))
  return { target, sameKey }
}

type AnswerRow = typeof childConsentAnswers.$inferSelect
type ChangeRow = typeof childConsentChanges.$inferSelect

/**
 * The questions the child's answers and history are about, each with its answer (if any) and its changes: first those
 * with an answer (in the answers' order), then those that only have history (an answer cleared since).
 */
function answersWithSources(db: Db, childId: number): { source: QuestionRow; answer: AnswerRow | undefined; changes: ChangeRow[] }[] {
  const answers = db.select().from(childConsentAnswers).where(eq(childConsentAnswers.childId, childId)).all()
  const changes = db.select().from(childConsentChanges).where(eq(childConsentChanges.childId, childId))
    .orderBy(asc(childConsentChanges.id)).all()
  const ids = [...new Set([...answers.map(answer => answer.questionId), ...changes.map(change => change.questionId)])]
  const sources = new Map(ids.length === 0 ? [] : db.select().from(childConsentQuestions)
    .where(inArray(childConsentQuestions.id, ids)).all().map(row => [row.id, row]))
  return ids.map(id => ({
    source: sources.get(id)!, answer: answers.find(answer => answer.questionId === id),
    changes: changes.filter(change => change.questionId === id),
  }))
}

/**
 * How many of the questions the child answered (now or in the history) would need a hidden copy in the target facility
 * (the move's preview).
 */
export function answersWithoutQuestion(db: Db, childId: number, targetFacilityId: number): number {
  const targets = questionRows(db, targetFacilityId)
  return answersWithSources(db, childId).filter(({ source }) => !targetQuestionOf(source, targets, targetFacilityId).target).length
}

/**
 * A child moves to another facility (in its transaction): the new record (`toChildId`) gets a copy of each answer of
 * the old one with when and by whom it was set, and of its history, under the target's question (see
 * `targetQuestionOf`); a question the target does not have is created there hidden, in the same area, so the answer and
 * its history stay as proof and show read-only in the record (with the source's Mama / Papa switch). Mama / Papa of an
 * answer and of each change go along; the target's own question shows them only while its switch is on. The copied
 * changes name the facility they were made in
 * („übernommen aus …“; one carried along from an earlier move keeps its facility). The old record's answers and history
 * stay as they are.
 */
export function copyAnswers(db: Db, fromChildId: number, toChildId: number, targetFacilityId: number): void {
  const sources = answersWithSources(db, fromChildId)
  if (sources.length === 0) return
  const fromFacility = db.select({ name: facilities.name }).from(children).innerJoin(facilities, eq(facilities.id, children.facilityId))
    .where(eq(children.id, fromChildId)).get()?.name ?? ''
  const targets = questionRows(db, targetFacilityId)
  let nextOrder = (targets.at(-1)?.sortOrder ?? -1) + 1
  const copied = new Set<number>()
  for (const { source, answer, changes } of sources) {
    const found = targetQuestionOf(source, targets, targetFacilityId)
    let target = found.target
    if (!target) {
      target = db.insert(childConsentQuestions).values({
        facilityId: targetFacilityId, text: source.text, short: source.short, area: source.area, sortOrder: nextOrder++,
        // The key once per facility: the target's own question with it asks something else now, so the copy has none.
        hidden: true, builtinKey: found.sameKey ? null : source.builtinKey, parentsChoice: source.parentsChoice,
      }).returning().get()
      targets.push(target)
    }
    // Two questions of the same text: the first answer counts; the history of both goes along (it is the proof).
    if (answer && !copied.has(target.id)) {
      copied.add(target.id)
      db.insert(childConsentAnswers).values({
        childId: toChildId, questionId: target.id, value: answer.value, mother: answer.mother, father: answer.father,
        changedAt: answer.changedAt, changedByUserId: answer.changedByUserId, changedByName: answer.changedByName,
      }).run()
    }
    // A question worded differently there (e.g. a built-in one matched by its key): the changes keep the source wording.
    const wording = source.text === target.text ? null : source.text
    for (const { id: _, ...change } of changes) {
      db.insert(childConsentChanges).values({
        ...change, childId: toChildId, questionId: target.id, fromFacility: change.fromFacility ?? fromFacility,
        questionText: change.questionText ?? wording,
      }).run()
    }
  }
}

/** The default questions and the default tabs of a new facility (in its creation's transaction). */
export function seedConsentDefaults(db: Db, facilityId: number): void {
  const ids = new Map(DEFAULT_CONSENT_QUESTIONS.map((question, sortOrder) => [
    question.builtinKey,
    db.insert(childConsentQuestions)
      .values({ ...question, facilityId, sortOrder, hidden: false, parentsChoice: PARENTS_CHOICE_KEYS.includes(question.builtinKey) })
      .returning({ id: childConsentQuestions.id }).get().id,
  ]))
  db.insert(childOverviewSheets).values(DEFAULT_OVERVIEW_SHEETS.map((sheet, sortOrder) => ({
    facilityId, name: sheet.name, sortOrder,
    columns: sheet.columns.map((column): OverviewColumnRef => column.type === 'field'
      ? column
      : { type: 'consent', questionId: ids.get(column.builtinKey)! }),
  }))).run()
}
