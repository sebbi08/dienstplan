import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { childConsentAnswers, childConsentChanges } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { createConsentQuestion, listConsentQuestions, updateConsentQuestion } from '../../server/services/childConsents'
import { moveChildToFacility } from '../../server/services/childMoves'
import { childPrintSheet } from '../../server/services/childPrint'
import { childrenOverview, getChild, updateChildConsents } from '../../server/services/children'
import { BUILTIN_CONSENT_KEYS, PARENTS_CHOICE_KEYS } from '../../shared/domain/childConsents'
import type { ConsentQuestionSettingsDto } from '../../shared/types/api'
import { questionId } from '../helpers/consents'
import { addChild, addFacility, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

// „Mama / Papa auswählen“ (approved 2026-12-28): behind a „ja“ of such a question the record ticks for whom of the
// parents it is given; nein / keine Angabe clear it; switched off, the stored ticks stay unseen.

const TODAY = '2026-12-28'
const NOW = new Date('2026-12-28T08:00:00Z')
const LATER = new Date('2026-12-28T09:00:00Z')
const LAST = new Date('2026-12-28T10:00:00Z')

const NONE = { mother: false, father: false }
const MAMA = { mother: true, father: false }
const PAPA = { mother: false, father: true }
const BOTH = { mother: true, father: true }

describe('Mama / Papa behind a ja', () => {
  let db: Db
  let admin: ChildActor
  let whatsapp: number
  let artwork: number

  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    whatsapp = questionId(db, 1, 'whatsappContact')
    artwork = questionId(db, 1, 'artworkDisplay')
  })

  const stored = (child: number, question: number) => db.select().from(childConsentAnswers)
    .where(eq(childConsentAnswers.childId, child)).all().find(row => row.questionId === question)
  const history = (child: number) => db.select().from(childConsentChanges).where(eq(childConsentChanges.childId, child))
    .orderBy(childConsentChanges.id).all()
  const settingsOf = (id: number) => listConsentQuestions(db, 1).find(question => question.id === id)!
  const switchTo = (question: ConsentQuestionSettingsDto, parentsChoice: boolean | undefined) =>
    updateConsentQuestion(db, 1, question.id, { text: question.text, short: question.short, area: question.area, parentsChoice })

  it('is on for the two WhatsApp questions of a new facility and off for every other one', () => {
    const other = addFacility(db, 'Krippe')
    for (const facility of [1, other]) {
      const on = listConsentQuestions(db, facility).filter(question => question.parentsChoice).map(question => question.builtinKey)
      expect(on).toEqual(['whatsappContact', 'whatsappPhotos'])
    }
    expect(PARENTS_CHOICE_KEYS.every(key => BUILTIN_CONSENT_KEYS.includes(key))).toBe(true)
  })

  it('is off for a new question unless asked, and switched per question; left out it stays as it is', () => {
    expect(createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' }).parentsChoice).toBe(false)
    const asked = createConsentQuestion(db, 1, { text: 'Fotos über Threema', short: 'Threema', area: 'Messenger', parentsChoice: true })
    expect(asked.parentsChoice).toBe(true)
    expect(switchTo(settingsOf(asked.id), undefined).parentsChoice).toBe(true)
    // Hiding (the settings page sends no switch then) keeps it.
    const hidden = updateConsentQuestion(db, 1, asked.id, { text: asked.text, short: asked.short, area: asked.area, hidden: true })
    expect(hidden).toMatchObject({ hidden: true, parentsChoice: true })
    expect(switchTo(settingsOf(artwork), true).parentsChoice).toBe(true)
    expect(switchTo(settingsOf(whatsapp), false).parentsChoice).toBe(false)
  })

  it('stores the ticks behind a ja, keeps them when left out, and nein or keine Angabe clear them', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: false }], TODAY, NOW)
    expect(stored(child, whatsapp)).toMatchObject({ value: true, mother: true, father: false })
    expect(getChild(db, admin, child, TODAY).consentParents).toEqual({ [whatsapp]: MAMA })
    // A save without the boxes (an older page, the Excel import) keeps them; one box alone changes only that one.
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true }], TODAY, LATER)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, father: true }], TODAY, LATER)
    expect(stored(child, whatsapp)).toMatchObject(BOTH)
    // nein clears them; a new ja starts with neither.
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: false, mother: true, father: true }], TODAY, LAST)
    expect(stored(child, whatsapp)).toMatchObject({ value: false, ...NONE })
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true }], TODAY, LAST)
    expect(stored(child, whatsapp)).toMatchObject({ value: true, ...NONE })
    expect(getChild(db, admin, child, TODAY).consentParents).toEqual({})
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, father: true }], TODAY, LAST)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: null }], TODAY, LAST)
    expect(stored(child, whatsapp)).toBeUndefined()
  })

  it('ignores ticks for a question without the switch and keeps the stored ones while it is off', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, [{ questionId: artwork, value: true, mother: true }], TODAY, NOW)
    expect(stored(child, artwork)).toMatchObject({ value: true, ...NONE })
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: true }], TODAY, NOW)
    switchTo(settingsOf(whatsapp), false)
    // The page no longer shows the boxes; whatever comes in is ignored, nothing changes, no entry in the history.
    const before = history(child).length
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: false, father: false }], TODAY, LATER)
    expect(stored(child, whatsapp)).toMatchObject(BOTH)
    expect(history(child)).toHaveLength(before)
    // Stored but not shown: the record still brings them, the print and the overview leave them out.
    expect(getChild(db, admin, child, TODAY).consentParents).toEqual({ [whatsapp]: BOTH })
    const question = (sheet: ReturnType<typeof childPrintSheet>) => sheet.consents!.questions.find(entry => entry.text === 'Kontaktaufnahme über WhatsApp')!
    expect(question(childPrintSheet(db, admin, child, ['consents'], TODAY, NOW)).parents).toBeNull()
    // Switched on again, they show again.
    switchTo(settingsOf(whatsapp), true)
    expect(question(childPrintSheet(db, admin, child, ['consents'], TODAY, NOW))).toMatchObject({ answer: true, parents: BOTH })
    // A withdrawal while it is off still clears them.
    switchTo(settingsOf(whatsapp), false)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: false }], TODAY, LAST)
    expect(stored(child, whatsapp)).toMatchObject({ value: false, ...NONE })
  })

  it('records every change of the ticks in the history, with the ticks before and after', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true }], TODAY, NOW)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: true }], TODAY, LATER)
    // Unchanged: no entry.
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: true }], TODAY, LATER)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: false }], TODAY, LAST)
    expect(history(child).map(({ before, after, beforeMother, beforeFather, afterMother, afterFather, changedAt }) =>
      ({ before, after, beforeMother, beforeFather, afterMother, afterFather, changedAt }))).toEqual([
      { before: null, after: true, beforeMother: false, beforeFather: false, afterMother: true, afterFather: false, changedAt: NOW.toISOString() },
      { before: true, after: true, beforeMother: true, beforeFather: false, afterMother: true, afterFather: true, changedAt: LATER.toISOString() },
      { before: true, after: false, beforeMother: true, beforeFather: true, afterMother: false, afterFather: false, changedAt: LAST.toISOString() },
    ])
    const record = getChild(db, admin, child, TODAY)
    expect(record.consentHistory.map(entry => [entry.before, entry.beforeParents, entry.after, entry.afterParents])).toEqual([
      [true, BOTH, false, NONE], [true, MAMA, true, BOTH], [null, NONE, true, MAMA],
    ])
    // The answer's stamp moves with a change of the ticks alone.
    expect(record.consentSince[whatsapp]).toEqual({ at: LAST.toISOString(), by: 'leitung' })
  })

  it('lets a hidden question\'s ja keep or lose its ticks, but none is newly ticked', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true }], TODAY, NOW)
    const question = settingsOf(whatsapp)
    updateConsentQuestion(db, 1, whatsapp, { text: question.text, short: question.short, area: question.area, hidden: true })
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: true }], TODAY, LATER)))
      .toBe('consent_question_hidden')
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true, father: false }], TODAY, LATER)
    expect(stored(child, whatsapp)).toMatchObject(MAMA)
    updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: false }], TODAY, LATER)
    expect(stored(child, whatsapp)).toMatchObject({ value: true, ...NONE })
    expect(errorCode(() => updateChildConsents(db, admin, 1, child, [{ questionId: whatsapp, value: true, mother: true }], TODAY, LAST)))
      .toBe('consent_question_hidden')
  })

  it('shows them in the overview rows and the print only behind a ja with the switch on', () => {
    const child = addChild(db, 1)
    updateChildConsents(db, admin, 1, child, [
      { questionId: whatsapp, value: true, father: true }, { questionId: questionId(db, 1, 'whatsappPhotos'), value: true },
    ], TODAY, NOW)
    const row = childrenOverview(db, admin, TODAY).children.find(entry => entry.id === child)!
    expect(row.consentParents).toEqual({ [whatsapp]: PAPA })
    const sheet = childPrintSheet(db, admin, child, ['consents'], TODAY, NOW)
    expect(sheet.consents!.questions.filter(question => question.answer !== null).map(question => [question.text, question.parents])).toEqual([
      ['Kontaktaufnahme über WhatsApp', PAPA], ['Fotos über WhatsApp versenden', null],
    ])
  })

  it('takes the ticks and their history along on a move; a hidden copy of a question keeps its switch', () => {
    const child = addChild(db, 1)
    const threema = createConsentQuestion(db, 1, { text: 'Fotos über Threema', short: 'Threema', area: 'Messenger', parentsChoice: true })
    updateChildConsents(db, admin, 1, child, [
      { questionId: whatsapp, value: true, mother: true }, { questionId: threema.id, value: true, father: true },
    ], TODAY, NOW)
    const krippe = addFacility(db, 'Krippe')
    const moved = moveChildToFacility(db, child, krippe, LATER)
    const krippeWhatsapp = questionId(db, krippe, 'whatsappContact')
    const threemaCopy = listConsentQuestions(db, krippe).find(question => question.text === 'Fotos über Threema')!
    expect(threemaCopy).toMatchObject({ hidden: true, parentsChoice: true })
    const viewer = asChildViewer(addUser(db, 'krippe', 'admin', null, krippe))
    const record = getChild(db, viewer, moved, TODAY)
    expect(record.consentParents).toEqual({ [krippeWhatsapp]: MAMA, [threemaCopy.id]: PAPA })
    expect(record.consentHistory.map(entry => [entry.questionId, entry.afterParents, entry.fromFacility])).toEqual(expect.arrayContaining([
      [krippeWhatsapp, MAMA, 'Kindergarten'], [threemaCopy.id, PAPA, 'Kindergarten'],
    ]))
  })
})
