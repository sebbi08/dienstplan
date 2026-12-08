import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  annotateToolGroups, fillViewLayout, shownMoreTool, signatureFallbackPage, signatureFieldRect, signatureFields, signaturePlacement, signatureTargetPage, SIGNATURE_POINTS,
} from '../../app/utils/pdfAnnotate'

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

  it('lists the PDF\'s signature fields from pdf.js\'s field objects (a Map by name), in their order', () => {
    const fields = new Map<string, unknown[]>([
      ['Name', [{ id: '1R', page: 0, type: 'text' }]],
      ['Unterschrift', [{ id: '7R', page: 2, type: 'signature' }, { id: '8R', page: 3, type: 'signature' }]],
      ['Kaputt', [null, { id: 9, page: 1, type: 'signature' }]],
    ])
    expect(signatureFields(fields)).toEqual([{ id: '7R', pageIndex: 2 }, { id: '8R', pageIndex: 3 }])
    expect(signatureFields(null)).toEqual([])
  })

  it('takes a signature field\'s rectangle only when it can be seen: not hidden, not without size (an invisible digital signature)', () => {
    const annotations = [
      { subtype: 'Widget', fieldType: 'Tx', id: '1R', rect: [0, 0, 10, 10] },
      { subtype: 'Widget', fieldType: 'Sig', id: '7R', rect: [300, 100, 500, 150] },
      { subtype: 'Widget', fieldType: 'Sig', id: '9R', rect: [0, 0, 0, 0] },
      { subtype: 'Widget', fieldType: 'Sig', id: '10R', rect: [300, 100, 500, 100.5] },
      { subtype: 'Widget', fieldType: 'Sig', id: '11R', rect: [300, 100, 500, 150], hidden: true },
    ]
    expect(signatureFieldRect(annotations, '7R')).toEqual([300, 100, 500, 150])
    for (const id of ['9R', '10R', '11R', '1R', 'unbekannt']) expect(signatureFieldRect(annotations, id), id).toBeNull()
    expect(signatureFieldRect([{ subtype: 'Widget', fieldType: 'Sig', id: '1R', rect: 'kaputt' }], '1R')).toBeNull()
  })

  it('in the sign view keeps only the fields on the bar; „Text“, „Häkchen“, „Kreuz“ and „Auswählen“ go under „Mehr“', () => {
    expect(annotateToolGroups(true, true)).toEqual({ main: ['fields'], more: ['select', 'text', 'check', 'cross'] })
    expect(annotateToolGroups(false, true)).toEqual({ main: [], more: ['select', 'text', 'check', 'cross'] })
    // Filling any other PDF: every tool on the bar as before.
    expect(annotateToolGroups(true, false)).toEqual({ main: ['fields', 'select', 'text', 'check', 'cross', 'signature'], more: [] })
  })

  it('falls back to the page that was in view before when the target page cannot take the signature (its layer is drawn)', () => {
    expect(signatureFallbackPage(39, 0)).toBe(0)
    expect(signatureFallbackPage(39, 12)).toBe(12)
    // Already on the target page: no other page to try – the message offers „Erneut einfügen“ with the drawing kept.
    expect(signatureFallbackPage(39, 39)).toBeNull()
    expect(signatureFallbackPage(3, -1)).toBeNull()
    expect(de.pdfFill.signatureRetry).toBe('Erneut einfügen')
    expect(de.pdfFill.signatureFailed).not.toContain('noch einmal')
  })

  it('shows on „Mehr“ only a tool the person chose there, never the automatic „Auswählen“ after placing the signature', () => {
    const more = ['select', 'text', 'check', 'cross'] as const
    expect(shownMoreTool('select', null, more)).toBeNull()
    expect(shownMoreTool('text', 'text', more)).toBe('text')
    expect(shownMoreTool('select', 'select', more)).toBe('select')
    // Chosen there before, but pdf.js or the signature switched to another tool since.
    expect(shownMoreTool('select', 'text', more)).toBeNull()
    expect(shownMoreTool('fields', 'fields', more)).toBeNull()
  })

  it('keeps the title and the person readable on a phone: own row above the buttons, up to two lines; no „Drucken“ while signing', () => {
    const signing = fillViewLayout(true)
    expect(signing.titleBlock.split(' ')).toEqual(expect.arrayContaining(['basis-full', 'sm:basis-0']))
    expect(signing.title.split(' ')).toEqual(expect.arrayContaining(['line-clamp-2', 'sm:truncate']))
    expect(signing.print).toBe('max-sm:hidden')
    expect(fillViewLayout(false).print).toBe('')
    expect(fillViewLayout(false).titleBlock).toBe(signing.titleBlock)
  })

  it('names the steps with different words: „Unterschreiben“ draws, „Absenden“ sends', () => {
    expect(de.signRequests.signStart).toBe('Unterschreiben')
    expect(de.signRequests.submitSigned).toBe('Absenden')
    expect(de.signRequests.signatureMissing).not.toContain('„Unterschrift“')
    // Smoke checks of the wiring (the decisions themselves are tested above).
    const view = component('pdf/FillDialog.vue')
    expect(view).not.toContain('overflow-x-auto')
    expect(view).toContain('fillViewLayout(signing.value)')
    expect(component('signRequests/MyList.vue')).toContain('label: t.submitSigned')
  })

  it('keeps the tablet\'s list open after signing or declining: it reloads, only „Fertig“, idle or the server lock', () => {
    // Smoke check of the wiring (the server side: tests/api/tabletSignStay.test.ts).
    const page = readFileSync(join(process.cwd(), 'app', 'pages', 'terminal.vue'), 'utf8')
    expect(page).toContain('<SignRequestsMyList base="/api/terminal/sign-requests" @locked="finishSigning" />')
    expect(page).not.toContain('@changed="finishSigning"')
    const list = component('signRequests/MyList.vue')
    const start = list.indexOf('async function finished(text: string)')
    const finished = list.slice(start, list.indexOf('\n}', start))
    expect(start).toBeGreaterThan(-1)
    expect(finished.indexOf('emit(\'changed\')')).toBeGreaterThan(-1)
    expect(finished.indexOf('if (!unmounted) await load()')).toBeGreaterThan(finished.indexOf('emit(\'changed\')'))
  })
})
