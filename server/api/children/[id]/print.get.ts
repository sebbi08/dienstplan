import type { ChildPrintSection } from '../../../../shared/domain/childPrint'
import { todayIso } from '../../../../shared/domain/dates'
import { childPrintQuery, idParams } from '../../../schemas'
import { childPrintSheet } from '../../../services/childPrint'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * „Kinderakte drucken“: the chosen sections of one child's record for its printout. Whoever reads the record with the
 * own account in the office. Office-only: the guard refuses the tablet (the service too, as defence); the record is read
 * as the record page does.
 */
/** The printed sections as the Zugriffsprotokoll names them. */
const PRINT_SECTION_LABELS: Record<ChildPrintSection, string> = {
  master: 'Stammdaten', contacts: 'Bezugspersonen', health: 'Gesundheit', family: 'Familie', consents: 'Einwilligungen', notes: 'Notizen', school: 'Schule',
}

export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { sections } = await getValidatedQuery(event, childPrintQuery.parse)
  const now = new Date()
  const db = useDb()
  const sheet = childPrintSheet(db, viewer, id, sections, todayIso(now), now)
  logAccess(db, viewer, { action: 'child.print', subject: childSubject(db, id), detail: sections.filter(section => section !== 'family' || sheet.family).map(section => PRINT_SECTION_LABELS[section]).join(', ') })
  return sheet
})
