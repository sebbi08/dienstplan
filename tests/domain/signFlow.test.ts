import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { annotateToolGroups, signatureFieldRect, signaturePlacement, signatureTargetPage, SIGNATURE_POINTS } from '../../app/utils/pdfAnnotate'

const A4 = [0, 0, 595, 842] as const
const component = (path: string) => readFileSync(join(process.cwd(), 'app', 'components', path), 'utf8')

describe('signing in 2 steps („Unterschreiben“, then „Absenden“)', () => {
  it('puts the signature on the page of the PDF\'s own signature field, else on the last page', () => {
    expect(signatureTargetPage(3, null)).toBe(2)
    expect(signatureTargetPage(1, null)).toBe(0)
    expect(signatureTargetPage(3, { pageIndex: 1 })).toBe(1)
    // A field on a page the document does not have (a broken PDF): the last page.
    expect(signatureTargetPage(2, { pageIndex: 5 })).toBe(1)
  })

  it('centres it in the signature field, sized to the field (within a readable size)', () => {
    // A field 200 × 50 pt at 300/100 on an A4 page: its middle at 400/125 from the bottom left.
    const placed = signaturePlacement(A4, [300, 100, 500, 150])
    expect(placed.x).toBeCloseTo(400 / 595)
    expect(placed.y).toBeCloseTo((842 - 125) / 842)
    expect(placed.box).toEqual({ width: SIGNATURE_POINTS.width, height: 50 })
    // Corners in any order, a tiny field: still readable.
    const tiny = signaturePlacement(A4, [110, 210, 100, 200])
    expect(tiny.x).toBeCloseTo(105 / 595)
    expect(tiny.y).toBeCloseTo((842 - 205) / 842)
    expect(tiny.box).toEqual({ width: 60, height: 20 })
    // A page box not starting at 0 (a cropped page).
    const cropped = signaturePlacement([50, 50, 645, 892], [350, 150, 550, 200])
    expect(cropped.x).toBeCloseTo(400 / 595)
    expect(cropped.y).toBeCloseTo((892 - 175) / 842)
  })

  it('without a field: at the bottom right of the last page, above the line „Elektronisch unterschrieben von …“', () => {
    const placed = signaturePlacement(A4, null)
    expect(placed.box).toEqual(SIGNATURE_POINTS)
    // Right edge 24 pt in, bottom 32 pt above the page's bottom (the footer line takes 12–24 pt).
    expect(placed.x * 595 + SIGNATURE_POINTS.width / 2).toBeCloseTo(595 - 24)
    expect(842 - (placed.y * 842 + SIGNATURE_POINTS.height / 2)).toBeCloseTo(32)
  })

  it('reads the rectangle of the PDF\'s first signature field from pdf.js\'s annotations', () => {
    const annotations = [
      { subtype: 'Widget', fieldType: 'Tx', id: '1R', rect: [0, 0, 10, 10] },
      { subtype: 'Widget', fieldType: 'Sig', id: '7R', rect: [300, 100, 500, 150] },
      { subtype: 'Widget', fieldType: 'Sig', id: '9R', rect: [1, 1, 2, 2] },
    ]
    expect(signatureFieldRect(annotations, '7R')).toEqual([300, 100, 500, 150])
    expect(signatureFieldRect(annotations, null)).toEqual([300, 100, 500, 150])
    expect(signatureFieldRect(annotations, '9R')).toEqual([1, 1, 2, 2])
    expect(signatureFieldRect([{ subtype: 'Widget', fieldType: 'Tx', id: '1R', rect: [0, 0, 1, 1] }], null)).toBeNull()
    expect(signatureFieldRect([{ subtype: 'Widget', fieldType: 'Sig', id: '1R', rect: 'kaputt' }], null)).toBeNull()
  })

  it('in the sign view keeps only the fields on the bar; „Text“, „Häkchen“, „Kreuz“ and „Auswählen“ go under „Mehr“', () => {
    expect(annotateToolGroups(true, true)).toEqual({ main: ['fields'], more: ['select', 'text', 'check', 'cross'] })
    expect(annotateToolGroups(false, true)).toEqual({ main: [], more: ['select', 'text', 'check', 'cross'] })
    // Filling any other PDF: every tool on the bar as before.
    expect(annotateToolGroups(true, false)).toEqual({ main: ['fields', 'select', 'text', 'check', 'cross', 'signature'], more: [] })
  })

  it('names the steps with different words: „Unterschreiben“ draws, „Absenden“ sends', () => {
    expect(de.signRequests.signStart).toBe('Unterschreiben')
    expect(de.signRequests.submitSigned).toBe('Absenden')
    expect(de.signRequests.signatureMissing).not.toContain('„Unterschrift“')
    const view = component('pdf/FillDialog.vue')
    // The bar wraps instead of hiding tools off-screen; „Drucken“ is not offered on a phone while signing.
    expect(view).not.toContain('overflow-x-auto')
    expect(view).toContain(':class="signing ? \'max-sm:hidden\' : \'\'"')
    expect(component('signRequests/MyList.vue')).toContain('label: t.submitSigned')
  })
})
