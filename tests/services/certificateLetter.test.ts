import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { ServiceError } from '../../server/lib/errors'
import { getLetterSettings, saveLetterSettings } from '../../server/services/careFees'
import { certificateLetterDraft } from '../../server/services/certificateLetter'
import { CERTIFICATE_LETTER } from '../../shared/domain/certificateLetter'
import { originalLetterTemplate, type LetterTemplateLine } from '../../shared/domain/letterTexts'
import type { LetterSettingsInput } from '../../shared/types/api'
import { addFacility, addUser, createTestDb } from '../helpers/fixtures'

describe('the standard text of „Führungszeugnis anfordern“ per facility', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  const input = (overrides: Partial<LetterSettingsInput> = {}): LetterSettingsInput => ({
    name: 'Kita Sonne', address: 'Hauptstr. 1', phone: '', email: '', website: '', bank: '', iban: '', bic: '', extra: '', place: 'Musterstadt', signer: '',
    headItems: [], senderItems: [], footItems: [], margins: { top: 50, bottom: 40, left: 25, right: 20 }, ...overrides,
  })
  const own: LetterTemplateLine[] = [{ kind: 'address', text: '[Name]' }, { kind: 'confirm', text: 'Bestätigt für [Einrichtung].' }]

  it('keeps an own text beside the one of the Bescheinigung, and null for the original', () => {
    expect(getLetterSettings(db, 1).certificateTexts).toBeNull()
    expect(saveLetterSettings(db, 1, input({ certificateTexts: own }), null)).toMatchObject({ certificateTexts: own, careFeeTexts: null })
    // Left out (a page still open from before, or a change of the other text): it stays.
    const careFeeTexts: LetterTemplateLine[] = [{ kind: 'address', text: 'An Familie' }, { kind: 'subject', text: 'Beiträge [Jahr]' }]
    expect(saveLetterSettings(db, 1, input({ careFeeTexts }), null)).toMatchObject({ certificateTexts: own, careFeeTexts })
    expect(getLetterSettings(db, addFacility(db, 'Andere Kita')).certificateTexts).toBeNull()
    // „Ursprünglichen Text wiederherstellen“, or the original text typed again; the Bescheinigung keeps its own.
    expect(saveLetterSettings(db, 1, input({ certificateTexts: null }), null)).toMatchObject({ certificateTexts: null, careFeeTexts })
    expect(saveLetterSettings(db, 1, input({ certificateTexts: originalLetterTemplate(CERTIFICATE_LETTER) }), null).certificateTexts).toBeNull()
  })

  it('refuses texts and placeholders of the other letter, naming them', () => {
    const refused = (overrides: Partial<LetterSettingsInput>) => {
      try {
        saveLetterSettings(db, 1, input(overrides), null)
      }
      catch (error) {
        return error instanceof ServiceError ? { status: error.statusCode, code: error.code, ...error.details } : error
      }
    }
    expect(refused({ certificateTexts: [{ kind: 'confirm', text: '[Jahr]' }] }))
      .toEqual({ status: 400, code: 'letter_placeholder_unknown', kind: 'confirm', placeholder: 'Jahr' })
    expect(refused({ certificateTexts: [{ kind: 'amount', text: 'x' }] })).toMatchObject({ code: 'letter_texts_invalid' })
    expect(refused({ careFeeTexts: [{ kind: 'confirm', text: 'x' }] })).toMatchObject({ code: 'letter_texts_invalid' })
    expect(refused({ careFeeTexts: [{ kind: 'subject', text: '[Tätigkeit]' }] })).toMatchObject({ code: 'letter_placeholder_unknown' })
    expect(getLetterSettings(db, 1).saved).toBe(false)
  })

  it('dates a letter with the day it is made', () => {
    expect(certificateLetterDraft(db, addUser(db, 'leitung', 'admin'), 1, null, '2026-12-30').letterDate).toBe('2026-12-30')
  })
})
