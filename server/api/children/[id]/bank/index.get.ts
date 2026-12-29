import { todayIso } from '../../../../../shared/domain/dates'
import { idParams } from '../../../../schemas'
import { childSubject, logAccess } from '../../../../services/accessLog'
import { getBankDetails } from '../../../../services/childBank'

/** „Bankdaten“ with the IBAN masked; only with children.bank, in the office. Opened by hand in the record, and logged. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.bank', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const bank = getBankDetails(db, viewer, id, todayIso())
  logAccess(db, viewer, { action: 'child.bank', subject: childSubject(db, id) })
  return bank
})
