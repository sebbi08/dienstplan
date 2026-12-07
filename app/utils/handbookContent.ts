import { STAFF_GUIDE_ID, type HandbookSource } from './handbook'
import ersteSchritte from '../../content/handbuch/01-erste-schritte.md?raw'
import dienstplan from '../../content/handbuch/02-dienstplan.md?raw'
import urlaub from '../../content/handbuch/03-urlaub-und-abwesenheiten.md?raw'
import zeiterfassung from '../../content/handbuch/04-zeiterfassung.md?raw'
import kinder from '../../content/handbuch/05-kinder.md?raw'
import dokumente from '../../content/handbuch/06-dokumente-und-team.md?raw'
import termine from '../../content/handbuch/07-termine.md?raw'
import rechte from '../../content/handbuch/08-rechte-und-tablet.md?raw'
import datenschutz from '../../content/handbuch/09-datenschutz.md?raw'
import mitarbeitende from '../../content/handbuch/mitarbeitende.md?raw'

/**
 * The table of contents of the handbook (Mehr → Handbuch): every chapter file of content/handbuch in its order, with its
 * anchor. A new chapter needs a line here (tests/domain/handbook.test.ts checks that every file is listed). The staff
 * guide (Meins → Anleitung) is a file of its own.
 */
export const HANDBOOK_CHAPTERS: readonly HandbookSource[] = [
  { id: 'erste-schritte', file: '01-erste-schritte.md', source: ersteSchritte },
  { id: 'dienstplan', file: '02-dienstplan.md', source: dienstplan },
  { id: 'urlaub-und-abwesenheiten', file: '03-urlaub-und-abwesenheiten.md', source: urlaub },
  { id: 'zeiterfassung', file: '04-zeiterfassung.md', source: zeiterfassung },
  { id: 'kinder', file: '05-kinder.md', source: kinder },
  { id: 'dokumente-und-team', file: '06-dokumente-und-team.md', source: dokumente },
  { id: 'termine', file: '07-termine.md', source: termine },
  { id: 'rechte-und-tablet', file: '08-rechte-und-tablet.md', source: rechte },
  { id: 'datenschutz', file: '09-datenschutz.md', source: datenschutz },
]

/** Meins → Anleitung: the short guide for the staff (also printable as /print/handbook/mitarbeitende). */
export const STAFF_GUIDE: HandbookSource = { id: STAFF_GUIDE_ID, file: 'mitarbeitende.md', source: mitarbeitende }
