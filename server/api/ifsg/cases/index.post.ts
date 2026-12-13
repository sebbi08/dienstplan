import { ifsgCaseSchema } from '../../../schemas'
import { createIfsgCase } from '../../../services/ifsgCases'
import { childSubject, logAccess } from '../../../services/accessLog'

/** A new § 34 IfSG case of a child, with the day's absence; the service lets the child's own group and the managers. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const body = await readValidatedBody(event, ifsgCaseSchema.parse)
  const db = useDb()
  const id = createIfsgCase(db, viewer, body)
  logAccess(db, viewer, { action: 'child.ifsg', subject: childSubject(db, body.childId), objectId: id, detail: 'angelegt' })
  return { id }
})
