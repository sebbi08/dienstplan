import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  bulkContent, bulkLetterKind, bulkPortions, bulkPrintPath, bulkSelectable, CARE_FEE_BATCH_MAX, firstBulkSelection, firstNames, needsCheck, recomputes,
  retryReplaceId,
} from '../../shared/domain/careFeeBulk'
import type { CareFeeBulkChildDto } from '../../shared/types/api'
import { PDF_PATH } from '../../server/utils/pdf'

const NONE: CareFeeBulkChildDto['warnings'] = {
  noCareType: false, noPeriod: false, missingMonths: [], mixedMeals: false, careTypeChanged: false, movedIn: null, movedOut: null,
}
const content = (parentTotalCents: number) => ({ parentTotalCents }) as CareFeeBulkChildDto['content']
const child = (childId: number, more: Partial<CareFeeBulkChildDto> = {}): CareFeeBulkChildDto => ({
  childId, lastName: 'Sonne', firstName: 'Mia', groupId: null, leftOn: null, content: content(1), warnings: NONE, child: { lastName: 'Sonne', address: '' },
  locked: false, letter: null, ...more,
})
const letter = { id: 7, createdAt: '2026-01-15T10:00:00Z', documentId: 3, content: content(2) }

describe('„Bescheinigungen drucken“', () => {
  it('ticks at first every child that needs no look', () => {
    const list = [
      child(1), child(2, { warnings: { ...NONE, noCareType: true } }), child(3, { warnings: { ...NONE, missingMonths: [1] } }),
      child(4, { warnings: { ...NONE, movedIn: { date: '2025-03-20', facility: 'Kita Mond' } } }), child(5, { warnings: { ...NONE, movedOut: { date: '2025-03-20', facility: 'x' } } }),
      child(6, { warnings: { ...NONE, careTypeChanged: true } }), child(7, { warnings: { ...NONE, mixedMeals: true } }), child(8), child(9, { locked: true }),
      // Already printed: looked at then, prints as it is.
      child(10, { letter, warnings: { ...NONE, mixedMeals: true } }), child(11, { letter, locked: true }),
    ]
    expect([...firstBulkSelection(list, new Set([8, 10]))]).toEqual([1, 10, 11])
    expect(list.filter(entry => !bulkSelectable(entry)).map(entry => entry.childId)).toEqual([9])
  })

  it('prints a stored letter again unless it is to be computed anew', () => {
    const printed = child(1, { letter, warnings: { ...NONE, mixedMeals: true } })
    expect([bulkLetterKind(child(1), false), bulkLetterKind(child(1), true), bulkLetterKind(printed, false), bulkLetterKind(printed, true)]).toEqual(['new', 'new', 'stored', 'replace'])
    expect(bulkLetterKind({ ...printed, locked: true }, true)).toBe('stored')
    expect([bulkContent(printed, false).parentTotalCents, bulkContent(printed, true).parentTotalCents]).toEqual([2, 1])
    expect([needsCheck(printed, false, true), needsCheck(printed, true, false), needsCheck(child(1), false, true), needsCheck(child(1), false, false)]).toEqual([false, true, true, false])
  })

  it('drops „neu berechnen“ as soon as the child has another letter, or none', () => {
    const ticks = new Map([[1, 7]])
    expect(recomputes(child(1, { letter }), ticks)).toBe(true)
    expect(recomputes(child(1, { letter: { ...letter, id: 8 } }), ticks)).toBe(false)
    expect(recomputes(child(1), ticks)).toBe(false)
    expect(recomputes(child(2, { letter }), ticks)).toBe(false)
    // Tried again: only the letter it was to replace then.
    expect(retryReplaceId(7, child(1, { letter }))).toBe(7)
    expect(retryReplaceId(7, child(1, { letter: { ...letter, id: 8 } }))).toBeNull()
    expect([retryReplaceId(7, child(1)), retryReplaceId(7, undefined), retryReplaceId(null, child(1, { letter }))]).toEqual([null, null, null])
  })

  it('names the children whose letters are replaced', () => {
    const ask = (names: string[]) => de.careFees.bulk.replaceConfirm(names.length, firstNames(names))
    expect(ask(['Mia Sonne'])).toContain('ersetzt: Mia Sonne. Die alte')
    expect(ask(['A', 'B', 'C', 'D'])).toContain('ersetzt: A, B, C, D. Die alten')
    expect(ask(['A', 'B', 'C', 'D', 'E'])).toContain('5 schon gedruckte Bescheinigungen werden neu berechnet und ersetzt: A, B, C und 2 weitere. Die alten')
  })

  it('opens at most as many letters on one page as the PDF takes', () => {
    const ids = Array.from({ length: CARE_FEE_BATCH_MAX + 1 }, (_, index) => index + 1)
    const portions = bulkPortions(ids)
    expect(portions.map(portion => portion.length)).toEqual([CARE_FEE_BATCH_MAX, 1])
    expect(portions.flat()).toEqual(ids)
    for (const portion of portions) expect(PDF_PATH.test(bulkPrintPath(portion))).toBe(true)
    expect(bulkPortions([])).toEqual([])
  })

  it('uses the one letter sheet, and the button is for the office only', () => {
    const read = (path: string) => readFileSync(path, 'utf8')
    const page = read('app/pages/print/children/care-fees/batch.vue')
    expect(page).toContain('<LetterSheet')
    expect(page).toContain('break-after-page')
    expect(read('app/components/letter/LetterFitCheck.vue')).toContain('<LetterSheet')
    expect(read('app/pages/children/index.vue')).toMatch(/v-if="area === 'children' && isLeader && !onTablet"[^>]*icon="i-lucide-printer"/)
    // „Alle auswählen“ ticks children, never „neu berechnen“.
    expect(read('app/pages/children/care-fees.vue')).toMatch(/:label="t\.all"[^>]*@click="tick\(/)
  })

  it('is described in BETRIEB.md and in the handbook', () => {
    const betrieb = readFileSync('docs/BETRIEB.md', 'utf8')
    for (const text of ['/children/care-fees', '/print/children/care-fees/batch', 'care_fee_not_in_year', de.careFees.bulk.button]) expect(betrieb).toContain(text)
    const chapter = readFileSync('content/handbuch/05-kinder.md', 'utf8').replace(/\s+/g, ' ')
    for (const text of [de.careFees.bulk.button, de.careFees.bulk.all, de.careFees.bulk.recompute, de.careFees.bulk.openLetter, de.careFees.bulk.retry]) expect(chapter).toContain(text)
  })
})
