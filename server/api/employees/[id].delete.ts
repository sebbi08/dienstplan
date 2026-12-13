import { checkpointWal } from '../../db/client'
import { employeeDeleteSchema, idParams } from '../../schemas'
import { deleteLeftEmployee } from '../../services/employeeDeletion'
import { employeeSubject, logAccess } from '../../services/accessLog'

/** Deletes a left employee for good; `confirm` in the body (never the URL, it would land in logs) must be their name. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.delete')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readBody<unknown>(event).catch(() => undefined)
  const { confirm } = employeeDeleteSchema.parse(body ?? {})
  const db = useDb()
  const subject = employeeSubject(db, id)
  deleteLeftEmployee(db, admin, admin.facilityId, id, confirm)
  logAccess(db, admin, { action: 'employee.delete', subject: subject, detail: 'endgültig gelöscht (Archiv)' })
  // The deleted rows must not linger in the write-ahead log.
  checkpointWal(useSqlite())
  return { ok: true }
})
