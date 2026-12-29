import { todayIso } from '../../../../../shared/domain/dates'
import { idParams } from '../../../../schemas'
import { childSubject, logAccess } from '../../../../services/accessLog'
import { childIban } from '../../../../services/childBank'

/** The full IBAN („anzeigen“ or „Bearbeiten“): only with children.bank, in the office; every read is logged. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.bank', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const iban = childIban(db, viewer, id, todayIso())
  logAccess(db, viewer, { action: 'child.bank', subject: childSubject(db, id), detail: 'IBAN angezeigt', always: true })
  return { iban }
})
