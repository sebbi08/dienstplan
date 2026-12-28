import { idParams } from '../../schemas'
import { careFeeLetterLogDetail, getCareFeeLetter } from '../../services/careFees'
import { childSubject, logAccess } from '../../services/accessLog'

/**
 * A printed „Betreuungskosten-Bescheinigung“ for its print page (Leitung and Träger, office only). Every opening is a
 * printout of the child's data and goes to the Zugriffsprotokoll (merged within minutes with the print that made it).
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const letter = getCareFeeLetter(db, viewer, id)
  logAccess(db, viewer, { action: 'child.print', subject: childSubject(db, letter.childId), objectId: id, detail: careFeeLetterLogDetail(letter.year), merge: true })
  return letter
})
