import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { childConsentAnswers, childConsentChanges, users } from '../../server/db/schema'
import { moveChildToFacility } from '../../server/services/childMoves'
import type { ChildActor } from '../../server/lib/childViewer'
import {
  createConsentQuestion, deleteConsentQuestion, listConsentQuestions, reorderConsentQuestions, updateConsentQuestion,
} from '../../server/services/childConsents'
import {
  createOverviewSheet, deleteOverviewSheet, listOverviewSheets, reorderOverviewSheets, updateOverviewSheet,
} from '../../server/services/childOverviewSheets'
import { deleteChild, getChild, updateChildConsents } from '../../server/services/children'
import { DEFAULT_CONSENT_QUESTIONS, DEFAULT_OVERVIEW_SHEETS } from '../../shared/domain/childConsents'
import type { OverviewColumnRef } from '../../shared/types/api'
import { answers, questionId } from '../helpers/consents'
import { addChild, addFacility, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-10-19'
const NOW = new Date('2026-10-19T06:00:00Z')

describe('consent questions of a facility', () => {
  let db: Db
  let admin: ChildActor

  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
  })

  it('gives a new facility the default questions and the eight tabs, its own copies', () => {
    const other = addFacility(db, 'Krippe')
    const questions = listConsentQuestions(db, other)
    expect(questions.map(({ builtinKey, area, short, text, hidden, answerCount }) => ({ builtinKey, area, short, text, hidden, answerCount })))
      .toEqual(DEFAULT_CONSENT_QUESTIONS.map(question => ({ ...question, hidden: false, answerCount: 0 })))
    expect(questions.every(question => !listConsentQuestions(db, 1).some(own => own.id === question.id))).toBe(true)
    const sheets = listOverviewSheets(db, other)
    expect(sheets.map(sheet => sheet.name)).toEqual(DEFAULT_OVERVIEW_SHEETS.map(sheet => sheet.name))
    // The consent columns point to the new facility's own questions.
    expect(sheets[0]!.columns).toEqual(DEFAULT_OVERVIEW_SHEETS[0]!.columns.map(column =>
      column.type === 'consent' ? { type: 'consent', questionId: questionId(db, other, column.builtinKey) } : column))
  })

  it('adds a question at the end, trims it and checks the lengths', () => {
    const created = createConsentQuestion(db, 1, { text: '  Darf Bilderbücher ausleihen ', short: ' Bücher ', area: ' Ausleihe ' })
    expect(created).toMatchObject({ text: 'Darf Bilderbücher ausleihen', short: 'Bücher', area: 'Ausleihe', hidden: false, builtinKey: null, sortOrder: 14 })
    expect(listConsentQuestions(db, 1).at(-1)!.id).toBe(created.id)
    const base = { text: 'Frage', short: 'Kurz', area: 'Bereich' }
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, text: '  ' }))).toBe('consent_question_text_required')
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, text: 'x'.repeat(301) }))).toBe('consent_question_text_required')
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, text: 'x'.repeat(300) }))).toBeNull()
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, short: '' }))).toBe('consent_question_short_required')
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, short: 'x'.repeat(41) }))).toBe('consent_question_short_required')
    expect(errorCode(() => createConsentQuestion(db, 1, { ...base, area: ' ' }))).toBe('consent_area_required')
  })

  it('changes text, short name and area, hides and shows again; another facility\'s question is not found', () => {
    const id = questionId(db, 1, 'signalPhotos')
    expect(updateConsentQuestion(db, 1, id, { text: 'Fotos über Threema', short: 'Threema', area: 'Messenger', hidden: true }))
      .toMatchObject({ id, text: 'Fotos über Threema', short: 'Threema', area: 'Messenger', hidden: true, builtinKey: 'signalPhotos' })
    // Left out, hidden stays as it is.
    expect(updateConsentQuestion(db, 1, id, { text: 'Fotos über Threema', short: 'Threema', area: 'Messenger' }).hidden).toBe(true)
    expect(updateConsentQuestion(db, 1, id, { text: 'Fotos über Threema', short: 'Threema', area: 'Messenger', hidden: false }).hidden).toBe(false)
    const other = addFacility(db, 'Krippe')
    const foreign = questionId(db, other, 'signalPhotos')
    expect(errorCode(() => updateConsentQuestion(db, 1, foreign, { text: 'x', short: 'x', area: 'x' }))).toBe('consent_question_not_found')
    expect(errorCode(() => deleteConsentQuestion(db, 1, foreign))).toBe('consent_question_not_found')
    expect(listConsentQuestions(db, other).find(question => question.id === foreign)!.text).toBe('Fotos über Signal versenden')
  })

  it('deletes only a question nobody answered, and takes it out of the tabs; one with answers can only be hidden', () => {
    const child = addChild(db, 1)
    const answered = questionId(db, 1, 'artworkDisplay')
    const unanswered = questionId(db, 1, 'whatsappContact')
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: false }), TODAY, NOW)
    expect(listConsentQuestions(db, 1).find(question => question.id === answered)!.answerCount).toBe(1)
    expect(errorCode(() => deleteConsentQuestion(db, 1, answered))).toBe('consent_question_answered')
    deleteConsentQuestion(db, 1, unanswered)
    expect(listConsentQuestions(db, 1).map(question => question.id)).not.toContain(unanswered)
    const messenger = listOverviewSheets(db, 1).find(sheet => sheet.name === 'Messenger')!
    expect(messenger.columns).toHaveLength(3)
    expect(messenger.columns).not.toContainEqual({ type: 'consent', questionId: unanswered })
    // An answer that is taken back (keine Angabe) still blocks it: its history is proof as well.
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: null }), TODAY, NOW)
    expect(listConsentQuestions(db, 1).find(question => question.id === answered)).toMatchObject({ answerCount: 0, answered: true })
    expect(errorCode(() => deleteConsentQuestion(db, 1, answered))).toBe('consent_question_answered')
  })

  it('reorders the whole list only', () => {
    const ids = listConsentQuestions(db, 1).map(question => question.id)
    const reversed = [...ids].reverse()
    reorderConsentQuestions(db, 1, reversed)
    expect(listConsentQuestions(db, 1).map(question => question.id)).toEqual(reversed)
    expect(errorCode(() => reorderConsentQuestions(db, 1, ids.slice(1)))).toBe('invalid_order')
    expect(errorCode(() => reorderConsentQuestions(db, 1, [...ids.slice(1), ids[1]!]))).toBe('invalid_order')
    const other = addFacility(db, 'Krippe')
    expect(errorCode(() => reorderConsentQuestions(db, 1, [...ids.slice(1), questionId(db, other, 'artworkDisplay')]))).toBe('invalid_order')
  })
})

describe('answers in the child record', () => {
  let db: Db
  let admin: ChildActor

  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
  })

  it('shows the visible questions and a hidden one only with an answer of this child', () => {
    const child = addChild(db, 1)
    const other = addChild(db, 1, { lastName: 'Andere' })
    updateChildConsents(db, admin, 1, child, answers(db, 1, { photosDisplay: true, signalPhotos: false }), TODAY, NOW)
    const signal = questionId(db, 1, 'signalPhotos')
    const photos = questionId(db, 1, 'photosDisplay')
    updateConsentQuestion(db, 1, signal, { text: 'Fotos über Signal versenden', short: 'Fotos Signal', area: 'Messenger (WhatsApp, Signal)', hidden: true })
    updateConsentQuestion(db, 1, photos, { text: 'Einzel- und Gruppenfotos aufhängen', short: 'Fotos aufhängen', area: 'Datenschutz', hidden: true })
    const added = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' })
    const record = getChild(db, admin, child, TODAY)
    expect(record.consentQuestions.filter(question => question.hidden).map(question => question.id)).toEqual([photos, signal])
    expect(record.consentQuestions.at(-1)!.id).toBe(added.id)
    expect(record.consents).toEqual({ [photos]: true, [signal]: false })
    // The other child has no answer to the hidden questions: they do not show.
    expect(getChild(db, admin, other, TODAY).consentQuestions.some(question => question.hidden)).toBe(false)
    // A hidden question gets no new ja.
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: signal, value: true }], TODAY, NOW))).toBe('consent_question_hidden')
    updateChildConsents(db, admin, 1, child, [{ questionId: added.id, value: true }], TODAY, NOW)
    expect(getChild(db, admin, child, TODAY).consents).toEqual({ [photos]: true, [signal]: false, [added.id]: true })
  })

  it('lets a hidden question\'s answer be withdrawn (nein) or cleared, and a stored ja stay', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, answers(db, 1, { photosDisplay: true, signalPhotos: true, whatsappPhotos: false }), TODAY, NOW)
    const [photos, signal, whatsapp] = (['photosDisplay', 'signalPhotos', 'whatsappPhotos'] as const).map(key => questionId(db, 1, key))
    for (const id of [photos!, signal!, whatsapp!]) {
      const question = listConsentQuestions(db, 1).find(entry => entry.id === id)!
      updateConsentQuestion(db, 1, id, { text: question.text, short: question.short, area: question.area, hidden: true })
    }
    // The form sends every shown answer again: the stored ja unchanged, a withdrawal, a cleared answer.
    updateChildConsents(db, admin, 1, child, [
      { questionId: photos!, value: true }, { questionId: signal!, value: false }, { questionId: whatsapp!, value: null },
    ], TODAY, NOW)
    expect(getChild(db, admin, child, TODAY).consents).toEqual({ [photos!]: true, [signal!]: false })
    // Once withdrawn, no ja again while it is hidden.
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: signal!, value: true }], TODAY, NOW))).toBe('consent_question_hidden')
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp!, value: true }], TODAY, NOW))).toBe('consent_question_hidden')
  })

  it('refuses a question of another facility, an unknown one and one named twice, and saves nothing then', () => {
    const child = addChild(db, 1)
    const other = addFacility(db, 'Krippe')
    const own = questionId(db, 1, 'artworkDisplay')
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [
      { questionId: own, value: true }, { questionId: questionId(db, other, 'artworkDisplay'), value: true },
    ], TODAY, NOW))).toBe('consent_question_not_found')
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: 99999, value: true }], TODAY, NOW))).toBe('consent_question_not_found')
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [
      { questionId: own, value: true }, { questionId: own, value: false },
    ], TODAY, NOW))).toBe('consent_question_twice')
    expect(getChild(db, admin, child, TODAY).consents).toEqual({})
    expect(getChild(db, admin, child, TODAY).stamps.consents.updatedAt).toBeNull()
  })

  it('follows the record\'s write rules: an archived child\'s answers stay', () => {
    const child = addChild(db, 1, { leftOn: '2026-09-30' })
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: true }), TODAY, NOW))).toBe('child_archived')
    expect(getChild(db, admin, child, TODAY).consents).toEqual({})
  })

  it('copies the answers to the new record: same key and text, same text, else a hidden copy of the question', () => {
    const child = addChild(db, 1)
    const own = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' })
    const krippe = addFacility(db, 'Krippe')
    // The other facility renamed the question with the key and has its own one of the same text (other case).
    updateConsentQuestion(db, krippe, questionId(db, krippe, 'insectRepellent'), { text: 'Mückenspray', short: 'Mücken', area: 'Gesundheit' })
    const theirs = createConsentQuestion(db, krippe, { text: 'darf SCHWIMMEN gehen', short: 'Baden', area: 'Sport' })
    const hiddenHere = createConsentQuestion(db, 1, { text: 'Darf auf den Hochstand', short: 'Hochstand', area: 'Garten' })
    // The question with the WhatsApp key asks something else there now: the WhatsApp answer must not land on it.
    updateConsentQuestion(db, krippe, questionId(db, krippe, 'whatsappContact'), { text: 'Kontaktaufnahme über Signal', short: 'Signal', area: 'Messenger' })
    updateChildConsents(db, admin, 1, child, [
      ...answers(db, 1, { insectRepellent: false, artworkDisplay: true, whatsappContact: true }),
      { questionId: own.id, value: true }, { questionId: hiddenHere.id, value: false },
    ], TODAY, NOW)
    const newId = moveChildToFacility(db, child, krippe, NOW)
    const provider = asChildViewer(addUser(db, 'traeger', 'provider', null, krippe))
    const record = getChild(db, provider, newId, TODAY)
    const copy = listConsentQuestions(db, krippe).find(question => question.text === 'Darf auf den Hochstand')!
    expect(copy).toMatchObject({ hidden: true, area: 'Garten', short: 'Hochstand', answerCount: 1 })
    const whatsappCopy = listConsentQuestions(db, krippe).find(question => question.text === 'Kontaktaufnahme über WhatsApp')!
    // A hidden copy without the key (the key stays with the facility's own question).
    expect(whatsappCopy).toMatchObject({ hidden: true, builtinKey: null, short: 'Kontakt WhatsApp', answerCount: 1 })
    expect(record.consents).toEqual({
      // Insect repellent goes by its key although the other facility words it differently.
      [questionId(db, krippe, 'insectRepellent')]: false, [questionId(db, krippe, 'artworkDisplay')]: true, [theirs.id]: true, [copy.id]: false,
      [whatsappCopy.id]: true,
    })
    expect(record.consents[questionId(db, krippe, 'whatsappContact')]).toBeUndefined()
    // The old record keeps its answers under the old facility's questions (it stays there as a child who left).
    expect(listConsentQuestions(db, 1).filter(question => question.answerCount > 0).map(question => question.answerCount)).toEqual([1, 1, 1, 1, 1])
  })
})

describe('overview tabs of a facility', () => {
  let db: Db

  beforeEach(() => {
    db = createTestDb()
  })

  it('adds, renames, reorders and deletes tabs', () => {
    const created = createOverviewSheet(db, 1, { name: '  Ausflug ', columns: [{ type: 'field', key: 'birthday' }, { type: 'field', key: 'phones' }] })
    expect(created).toMatchObject({ name: 'Ausflug', sortOrder: 9, columns: [{ type: 'field', key: 'birthday' }, { type: 'field', key: 'phones' }] })
    const swim = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' })
    const columns: OverviewColumnRef[] = [{ type: 'consent', questionId: swim.id }, { type: 'field', key: 'school' }, { type: 'field', key: 'group' }]
    expect(updateOverviewSheet(db, 1, created.id, { name: 'Schwimmbad', columns })).toMatchObject({ name: 'Schwimmbad', columns })
    const ids = listOverviewSheets(db, 1).map(sheet => sheet.id)
    reorderOverviewSheets(db, 1, [created.id, ...ids.filter(id => id !== created.id)])
    expect(listOverviewSheets(db, 1)[0]!.name).toBe('Schwimmbad')
    expect(errorCode(() => reorderOverviewSheets(db, 1, ids.slice(1)))).toBe('invalid_order')
    for (const id of ids) deleteOverviewSheet(db, 1, id)
    expect(listOverviewSheets(db, 1)).toEqual([])
  })

  it('refuses unknown fields, questions of another facility or none, a column twice, empty and taken names', () => {
    const other = addFacility(db, 'Krippe')
    const own = questionId(db, 1, 'artworkDisplay')
    const sheet = listOverviewSheets(db, 1)[0]!
    const save = (columns: unknown[], name = 'Neu') => errorCode(() => createOverviewSheet(db, 1, { name, columns: columns as OverviewColumnRef[] }))
    expect(save([{ type: 'field', key: 'shoeSize' }])).toBe('overview_column_unknown')
    expect(save([{ type: 'consent', questionId: questionId(db, other, 'artworkDisplay') }])).toBe('overview_column_unknown')
    expect(save([{ type: 'consent', questionId: 99999 }])).toBe('overview_column_unknown')
    expect(save([{ type: 'consent', questionId: own }, { type: 'consent', questionId: own }])).toBe('overview_column_twice')
    expect(save([{ type: 'field', key: 'group' }, { type: 'field', key: 'group' }])).toBe('overview_column_twice')
    expect(save([], '  ')).toBe('overview_sheet_name_required')
    expect(save([], 'x'.repeat(41))).toBe('overview_sheet_name_required')
    expect(save([], 'MESSENGER')).toBe('overview_sheet_name_taken')
    expect(errorCode(() => updateOverviewSheet(db, 1, sheet.id, { name: sheet.name, columns: [] }))).toBeNull()
    // Another facility's tab is not found.
    const foreign = listOverviewSheets(db, other)[0]!
    expect(errorCode(() => updateOverviewSheet(db, 1, foreign.id, { name: 'x', columns: [] }))).toBe('overview_sheet_not_found')
    expect(errorCode(() => deleteOverviewSheet(db, 1, foreign.id))).toBe('overview_sheet_not_found')
    expect(listOverviewSheets(db, other)[0]!.name).toBe('Datenschutz')
  })

  it('keeps a hidden question as a column', () => {
    const id = questionId(db, 1, 'artworkDisplay')
    updateConsentQuestion(db, 1, id, { text: 'Bastel- und Malarbeiten aufhängen', short: 'Bastelarbeiten', area: 'Datenschutz', hidden: true })
    expect(errorCode(() => createOverviewSheet(db, 1, { name: 'Alt', columns: [{ type: 'consent', questionId: id }] }))).toBeNull()
  })
})

describe('consent history (Einwilligungen nachweisbar)', () => {
  let db: Db
  let admin: ChildActor
  let editor: ChildActor
  const LATER = new Date('2026-10-21T09:30:00Z')
  const LAST = new Date('2026-10-23T12:00:00Z')

  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    editor = { ...admin, id: addUser(db, 'gruppe', 'admin').id, name: 'Erika Gruppe' }
  })

  const history = (child: number) => db.select().from(childConsentChanges).where(eq(childConsentChanges.childId, child))
    .orderBy(childConsentChanges.id).all()
  const change = (questionId: number, before: boolean | null, after: boolean | null, at: Date, by: string) =>
    expect.objectContaining({ questionId, before, after, changedAt: at.toISOString(), changedByName: by, fromFacility: null })

  it('stamps every changed answer and keeps each change, a withdrawal and a cleared answer included; unchanged ones stay as they were', () => {
    const child = addChild(db, 1)
    const [artwork, photos, signal] = (['artworkDisplay', 'photosDisplay', 'signalPhotos'] as const).map(key => questionId(db, 1, key))
    // Several answers in one save: one entry each.
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: true, photosDisplay: false, signalPhotos: null }), TODAY, NOW)
    // The form sends every answer again: only the changed ones count (ja → nein is the withdrawal, nein → offen clears).
    updateChildConsents(db, editor, 1, child, answers(db, 1, { artworkDisplay: false, photosDisplay: false, signalPhotos: true }), TODAY, LATER)
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: false, photosDisplay: null, signalPhotos: true }), TODAY, LAST)
    expect(history(child)).toEqual([
      change(artwork!, null, true, NOW, 'leitung'), change(photos!, null, false, NOW, 'leitung'),
      change(artwork!, true, false, LATER, 'Erika Gruppe'), change(signal!, null, true, LATER, 'Erika Gruppe'),
      change(photos!, false, null, LAST, 'leitung'),
    ])
    const record = getChild(db, admin, child, TODAY)
    expect(record.consents).toEqual({ [artwork!]: false, [signal!]: true })
    expect(record.consentSince).toEqual({
      [artwork!]: { at: LATER.toISOString(), by: 'Erika Gruppe' }, [signal!]: { at: LATER.toISOString(), by: 'Erika Gruppe' },
    })
    // The Verlauf: newest first, with the question's text.
    expect(record.consentHistory.map(entry => [entry.questionText, entry.before, entry.after, entry.changedByName])).toEqual([
      ['Einzel- und Gruppenfotos aufhängen', false, null, 'leitung'],
      ['Fotos über Signal versenden', null, true, 'Erika Gruppe'],
      ['Bastel- und Malarbeiten aufhängen', true, false, 'Erika Gruppe'],
      ['Einzel- und Gruppenfotos aufhängen', null, false, 'leitung'],
      ['Bastel- und Malarbeiten aufhängen', null, true, 'leitung'],
    ])
    // The account's name stays with the change after the account is gone.
    db.delete(users).where(eq(users.id, editor.id)).run()
    expect(history(child)[2]).toMatchObject({ changedByUserId: null, changedByName: 'Erika Gruppe' })
  })

  it('invents no date for an answer from before the history: it shows as such until it changes', () => {
    const child = addChild(db, 1)
    const artwork = questionId(db, 1, 'artworkDisplay')
    db.insert(childConsentAnswers).values({ childId: child, questionId: artwork, value: true }).run()
    expect(getChild(db, admin, child, TODAY)).toMatchObject({ consentSince: { [artwork]: { at: null, by: null } }, consentHistory: [] })
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: true }), TODAY, NOW)
    expect(getChild(db, admin, child, TODAY).consentSince[artwork]).toEqual({ at: null, by: null })
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: false }), TODAY, NOW)
    expect(getChild(db, admin, child, TODAY).consentSince[artwork]).toEqual({ at: NOW.toISOString(), by: 'leitung' })
    expect(history(child)).toEqual([change(artwork, true, false, NOW, 'leitung')])
  })

  it('locks the text of an answered question (409), while short name, area, hiding and order stay free; an unanswered one stays editable', () => {
    const child = addChild(db, 1)
    const answered = questionId(db, 1, 'artworkDisplay')
    const open = questionId(db, 1, 'photosDisplay')
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: false }), TODAY, NOW)
    const base = { text: 'Bastel- und Malarbeiten aufhängen', short: 'Bastelarbeiten', area: 'Datenschutz' }
    expect(errorCode(() => updateConsentQuestion(db, 1, answered, { ...base, text: 'Bastel- und Malarbeiten aufhängen.' })))
      .toBe('consent_question_text_locked')
    expect(errorCode(() => updateConsentQuestion(db, 1, answered, { ...base, text: 'bastel- und malarbeiten aufhängen' })))
      .toBe('consent_question_text_locked')
    expect(() => updateConsentQuestion(db, 1, answered, { ...base, text: 'Neu' })).toThrow(expect.objectContaining({ statusCode: 409 }))
    expect(updateConsentQuestion(db, 1, answered, { ...base, short: 'Basteln', area: 'Aushang', hidden: true }))
      .toMatchObject({ text: base.text, short: 'Basteln', area: 'Aushang', hidden: true })
    // Surrounding spaces are trimmed: the same text.
    expect(errorCode(() => updateConsentQuestion(db, 1, answered, { ...base, text: `  ${base.text} ` }))).toBeNull()
    expect(updateConsentQuestion(db, 1, open, { text: 'Fotos im Flur aufhängen', short: 'Fotos', area: 'Datenschutz' }).text).toBe('Fotos im Flur aufhängen')
    const ids = listConsentQuestions(db, 1).map(question => question.id)
    reorderConsentQuestions(db, 1, [...ids].reverse())
    // Cleared again, the history still binds it.
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: null }), TODAY, NOW)
    expect(errorCode(() => updateConsentQuestion(db, 1, answered, { ...base, text: 'Anderes' }))).toBe('consent_question_text_locked')
    expect(listConsentQuestions(db, 1).filter(question => question.answered).map(question => question.id)).toEqual([answered])
  })

  it('carries stamps and history along when the child moves, naming the facility; a second move keeps the first facility', () => {
    const child = addChild(db, 1)
    const swim = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' })
    updateChildConsents(db, admin, 1, child, [...answers(db, 1, { artworkDisplay: true }), { questionId: swim.id, value: true }], TODAY, NOW)
    updateChildConsents(db, editor, 1, child, [...answers(db, 1, { artworkDisplay: false }), { questionId: swim.id, value: null }], TODAY, LATER)
    const krippe = addFacility(db, 'Krippe Sonnenschein')
    const hort = addFacility(db, 'Hort')
    const moved = moveChildToFacility(db, child, krippe, LAST)
    const krippeArtwork = questionId(db, krippe, 'artworkDisplay')
    // The question only the history knows (the answer was cleared) comes along hidden, so the proof stays readable.
    const swimCopy = listConsentQuestions(db, krippe).find(question => question.text === 'Darf schwimmen gehen')!
    expect(swimCopy).toMatchObject({ hidden: true, answerCount: 0, answered: true })
    expect(history(moved)).toEqual([
      expect.objectContaining({ questionId: krippeArtwork, before: null, after: true, changedByName: 'leitung', fromFacility: 'Kindergarten' }),
      expect.objectContaining({ questionId: krippeArtwork, before: true, after: false, changedByName: 'Erika Gruppe', fromFacility: 'Kindergarten' }),
      expect.objectContaining({ questionId: swimCopy.id, before: null, after: true, fromFacility: 'Kindergarten' }),
      expect.objectContaining({ questionId: swimCopy.id, before: true, after: null, changedAt: LATER.toISOString(), fromFacility: 'Kindergarten' }),
    ])
    expect(getChild(db, asChildViewer(addUser(db, 'traeger', 'provider', null, krippe)), moved, TODAY).consentSince)
      .toEqual({ [krippeArtwork]: { at: LATER.toISOString(), by: 'Erika Gruppe' } })
    // The old record keeps its own history.
    expect(history(child)).toHaveLength(4)
    // A change in the new facility and a second move: the earlier entries keep their facility.
    const krippeLeitung = { ...admin, facilityId: krippe }
    updateChildConsents(db, krippeLeitung, krippe, moved, answers(db, krippe, { artworkDisplay: true }), '2026-10-24', new Date('2026-10-24T08:00:00Z'))
    const again = moveChildToFacility(db, moved, hort, new Date('2026-10-26T08:00:00Z'))
    expect(history(again).map(entry => entry.fromFacility)).toEqual(['Kindergarten', 'Kindergarten', 'Krippe Sonnenschein', 'Kindergarten', 'Kindergarten'])
  })

  it('copies the history of two questions of the same text on a move; only the duplicate answer is left out', () => {
    const child = addChild(db, 1)
    const base = { short: 'Schwimmen', area: 'Ausflüge' }
    const first = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', ...base })
    updateChildConsents(db, admin, 1, child, [{ questionId: first.id, value: true }], TODAY, NOW)
    // Withdrawn to „offen“, then the question hidden and asked anew with the same text, answered ja there.
    updateChildConsents(db, admin, 1, child, [{ questionId: first.id, value: null }], TODAY, LATER)
    updateConsentQuestion(db, 1, first.id, { text: 'Darf schwimmen gehen', ...base, hidden: true })
    const second = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', ...base })
    updateChildConsents(db, editor, 1, child, [{ questionId: second.id, value: true }], TODAY, LAST)
    const moved = moveChildToFacility(db, child, addFacility(db, 'Krippe'), LAST)
    const copies = db.select().from(childConsentAnswers).where(eq(childConsentAnswers.childId, moved)).all()
    expect(copies.map(row => row.value)).toEqual([true])
    // Every change of both, the withdrawal included, on the one question there.
    expect(history(moved).map(row => [row.questionId, row.before, row.after]).sort()).toEqual([
      [copies[0]!.questionId, null, true], [copies[0]!.questionId, null, true], [copies[0]!.questionId, true, null],
    ].sort())
  })

  it('keeps the wording the parents answered when the new facility asks the insect repellent question in other words', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, answers(db, 1, { insectRepellent: true }), TODAY, NOW)
    const krippe = addFacility(db, 'Krippe')
    const target = questionId(db, krippe, 'insectRepellent')!
    updateConsentQuestion(db, krippe, target, { text: 'Darf Mückenschutz bekommen', short: 'Mückenschutz', area: 'Gesundheit' })
    const moved = moveChildToFacility(db, child, krippe, LAST)
    expect(history(moved)).toEqual([expect.objectContaining({ questionId: target, questionText: 'Darf mit Insektenschutz eingesprüht werden' })])
    const krippeViewer = asChildViewer(addUser(db, 'krippe', 'provider', null, krippe), krippe)
    expect(getChild(db, krippeViewer, moved, TODAY).consentHistory.map(entry => entry.questionText)).toEqual(['Darf mit Insektenschutz eingesprüht werden'])
    // Its own changes there show the question's own text.
    expect(history(child)[0]!.questionText).toBeNull()
  })

  it('deletes the history with the child', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, answers(db, 1, { artworkDisplay: true }), TODAY, NOW)
    deleteChild(db, 1, child)
    expect(db.select().from(childConsentChanges).all()).toEqual([])
  })
})
