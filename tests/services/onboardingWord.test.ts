import { describe, expect, it } from 'vitest'
import { onboardingDocument, onboardingSteps } from '../../shared/domain/onboarding'
import { ServiceError } from '../../server/lib/errors'
import { readOnboardingFile } from '../../server/services/onboardingFile'
import { testDocx, wordP, wordTable } from '../helpers/docx'
import { testZip } from '../helpers/xlsx'

const read = (body: string, options?: Parameters<typeof testDocx>[1]) => readOnboardingFile({ data: testDocx(body, options), filename: 'C:\\Listen\\Einarbeitung.docx' })
/** „# Abschnitt“ and steps. */
const short = async (body: string, options?: Parameters<typeof testDocx>[1]) =>
  (await read(body, options)).sheets[0]!.rows.map(row => (row.kind === 'section' ? `# ${row.text}` : row.text))
const code = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ServiceError ? error.code : error))
const HEAD = ['Tätigkeit / Information', 'Datum', 'Unterschrift']

describe('Einarbeitungs-Checkliste from a Word file', () => {
  it('reads a printed list: headings, tables and the texts around them', async () => {
    const file = await read([
      wordP('Neu im Haus', { style: 'Titel' }), wordP('Liste für den Anfang'),
      wordTable([['Name:', ' ', 'Gruppe:', ' '], ['Pat*in:', '', 'Gespräch am:', '']]), wordP(''),
      wordP('Hinweis zur Nutzung: Bitte Punkt für Punkt besprechen.'),
      wordP('1. Ankommen', { style: 'berschrift1' }), wordTable([HEAD, ['Rundgang durch das Haus', '', ''], ['Schlüssel & Spind', '', ''], ['', '', '']]), wordP(''),
      wordP('2. Alltag', { style: 'Eigene' }), wordTable([['Abschluss / Gesprächspunkt', 'Datum', 'Unterschrift'], ['Welche Regeln gelten?', '', '']]),
      wordP('Anmerkungen / noch offene Punkte:'), wordP('______________'), wordP('______________'),
      wordP('Bestätigung: Alles wurde besprochen.'),
      wordTable([['__________', '__________'], ['Unterschrift Mitarbeiter*in / Datum', 'Unterschrift Leitung / Datum']]),
    ].join(''))
    expect(file).toMatchObject({
      fileName: 'Einarbeitung.docx', title: 'Neu im Haus', intro: 'Bitte Punkt für Punkt besprechen.', confirmation: 'Alles wurde besprochen.',
      sheets: [{ name: 'Einarbeitung', unusable: null }],
    })
    expect(onboardingSteps(file.sheets[0]!.rows)).toEqual([
      { section: '1. Ankommen', text: 'Rundgang durch das Haus', hint: '' }, { section: '1. Ankommen', text: 'Schlüssel & Spind', hint: '' },
      { section: '2. Alltag', text: 'Welche Regeln gelten?', hint: '' },
    ])
  })

  it('reads lists of every kind, and a short line before a list or table as its Abschnitt', async () => {
    expect(await short([
      wordP('Inhalt 3', { style: 'Verzeichnis1' }), wordP('Dieser Satz ist nur eine Einleitung, die niemand als Abschnitt braucht und die deshalb länger als hundert Zeichen ist.'),
      wordP('• Ohne Abschnitt'), wordP('Erste Woche:'), wordP('Rundgang', { numbered: true }), wordP('Schlüssel', { style: 'Aufzhlung' }),
      wordP('☐ Notfallplan'), wordP('1. Wickeln'), wordP('Zweite Woche'), wordTable([['Tablet', '☐'], ['2', '☐'], ['Kasse', '☐']]),
    ].join(''))).toEqual(['Ohne Abschnitt', '# Erste Woche', 'Rundgang', 'Schlüssel', 'Notfallplan', 'Wickeln', '# Zweite Woche', 'Tablet', 'Kasse'])
    // Neither lists nor tables: every line is a step, as in pasted text.
    expect(await short(`${wordP('Woche eins:')}${wordP('Rundgang')}<w:p><w:r><w:t>Schlüssel</w:t><w:br/><w:t>Spind</w:t></w:r></w:p>`)).toEqual(['# Woche eins', 'Rundgang', 'Schlüssel', 'Spind'])
  })

  it('leaves out head and signature tables without colons and a lone heading, never a step', async () => {
    const list = wordTable([['Rundgang', ''], ['Schlüssel', '']])
    expect(await short([wordTable([['Name', '', 'Gruppe', ''], ['Eintrittsdatum', '', 'Pat*in', '']]), list, wordTable([['________', '________'], ['Mitarbeiter*in', 'Leitung / Datum']])].join('')))
      .toEqual(['Rundgang', 'Schlüssel'])
    expect(await short(wordTable([['Tätigkeit'], ['Rundgang'], ['Aufgaben der Gruppe klären']]))).toEqual(['Rundgang', 'Aufgaben der Gruppe klären'])
    expect(await short(wordTable([['Tätigkeit', ''], ['Rundgang', '']]))).toEqual(['Rundgang'])
    // Every row marked as a heading row to repeat.
    const marked = (rows: string[][]) => wordTable(rows).replace(/<w:tr>/g, '<w:tr><w:trPr><w:tblHeader/></w:trPr>')
    expect(await short(marked([HEAD, ['Rundgang', '', ''], ['Schlüssel', '', '']]))).toEqual(['Rundgang', 'Schlüssel'])
    expect(await short(marked([['Rundgang'], ['Schlüssel']]))).toEqual(['Rundgang', 'Schlüssel'])
    // Short steps that read like labels stay.
    expect(await short(wordTable([['Gruppe', ''], ['Leitung', ''], ['Ansprechperson', '']]))).toEqual(['Gruppe', 'Leitung', 'Ansprechperson'])
    expect(await short(wordTable([['Tätigkeit']]) + list)).toContain('Schlüssel')
  })

  it('keeps steps with a colon and a line beside, and a heading across several columns', async () => {
    expect(await short(wordTable([['Erste Hilfe:', '____'], ['Brandschutz:', '____']]))).toEqual(['Erste Hilfe:', 'Brandschutz:'])
    expect(await short(wordTable([['Name:', '____'], ['Erste Hilfe:', '____'], ['Gruppe:', '____']]))).toContain('Erste Hilfe:')
    expect(await short(wordTable([['Name:', '', 'Gruppe:', ''], ['Rundgang', '', '', '']]))).toContain('Rundgang')
    const list = wordTable([['Rundgang', '']])
    for (const head of [
      [['Name Mitarbeiter*in:', '', 'Gruppe / Bereich:', ''], ['Funktion:', '', 'Eintrittsdatum:', ''], ['Ansprechperson / Pat*in:', '', 'Geplantes Abschlussgespräch:', '']],
      [['Name der neuen Mitarbeiterin:', '____'], ['Mentor/in:', '____'], ['Gruppe/Bereich:', 'Krippe']],
      [['Mitarbeiter/in', ''], ['Vor- und Nachname', '']],
    ]) expect(await short(wordTable(head) + list)).toEqual(['Rundgang'])
    // One cell across the table is an Abschnitt, not the heading of a column.
    expect(await short(wordTable([['Tätigkeiten'], ['Rundgang', ''], ['Schlüssel', '']]))).toEqual(['# Tätigkeiten', 'Rundgang', 'Schlüssel'])
    // A single row marked as heading is one.
    const marked = wordTable([['Rundgang', '']]).replace('<w:tr>', '<w:tr><w:trPr><w:tblHeader/></w:trPr>')
    expect(await short(marked + list)).toEqual(['Rundgang'])
  })

  it('reads a Word file with an Excel table inside as Word', async () => {
    const extra = [{ name: 'word/embeddings/Tabelle.xlsx', data: testZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]) }]
    expect(await short(wordTable([HEAD, ['Rundgang', '', '']]), { extra })).toEqual(['Rundgang'])
  })

  it('looks at a long cell in one pass', () => {
    const cell = 'a'.repeat(200_000)
    const started = performance.now()
    onboardingDocument([{ kind: 'table', rows: [{ header: false, cells: [cell, ''] }] }])
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('leaves out deleted text, text boxes and doubled content; reads tables in cells and the part Word Online names', async () => {
    const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
    const body = `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs><w:numPr><w:numId w:val="1"/></w:numPr><w:pPrChange><w:pPr><w:pStyle w:val="Titel"/></w:pPr></w:pPrChange></w:pPr>`
      + `${run('Haus')}<w:r><w:tab/></w:r>${run('zeigen')}<w:del w:id="1">${run('alt')}</w:del><w:r><mc:Fallback>${run('doppelt')}</mc:Fallback><w:txbxContent>${wordP('Kasten')}</w:txbxContent></w:r></w:p>`
      + `<w:tbl><w:tr><w:tc>${wordP('Spind')}</w:tc><w:tc><w:tbl><w:tr><w:tc>${wordP('innen')}</w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>`
    expect(await short(body, { part: 'word/document2.xml' })).toEqual(['Haus zeigen', 'Spind'])
  })

  it('refuses what is broken, too big, protected, old or something else, in words of its own', async () => {
    expect(await code(read(wordP('Ein Satz: nur Text ____')))).toBe(null)
    expect(await code(read(''))).toBe('onboarding_file_no_steps')
    expect(await code(read('<w:p><w:r><w:t>offen<w:p w:x="'))).toBe('onboarding_file_broken')
    expect(await code(read('', { document: { data: '<!DOCTYPE x [<!ENTITY a "b">]><w:document/>' } }))).toBe('onboarding_file_broken')
    // A part that unpacks to more than it may.
    expect(await code(read('', { document: { data: Buffer.alloc(21 * 1024 * 1024, 32) } }))).toBe('onboarding_file_too_big')
    expect(await code(read('', { document: { data: Buffer.alloc(21 * 1024 * 1024, 32), declaredSize: 100 } }))).toBe('onboarding_file_too_big')
    expect(await code(read(wordTable(Array.from({ length: 10_001 }, () => ['x']))))).toBe('onboarding_file_too_big')
    expect(await code(read(wordP('x'), { document: { flags: 1 } }))).toBe('child_import_file_protected')
    expect(await code(readOnboardingFile({ data: Buffer.from('D0CF11E0A1B11AE1', 'hex'), filename: 'liste.doc' }))).toBe('onboarding_file_old')
    expect(await code(readOnboardingFile({ data: Buffer.from('%PDF-1.4'), filename: 'liste.pdf' }))).toBe('onboarding_file_type')
    const many = await read(wordTable(Array.from({ length: 401 }, (_, n) => [`Schritt Nummer ${n}`])))
    expect(many.sheets[0]).toMatchObject({ rows: [], unusable: 'Zu viele Schritte (höchstens 400)' })
    expect((await read(wordTable(Array.from({ length: 300 }, (_, n) => [`Schritt Nummer ${n}`])))).sheets[0]!.rows).toHaveLength(300)
  })
})
