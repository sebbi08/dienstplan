import type { ApplicantVisitDto } from '../../../shared/types/api'
import { idParams } from '../../schemas'
import { getApplicant } from '../../services/visits'
import { applicantSubject, logAccess } from '../../services/accessLog'

/** One applicant with days, documents and forms (`canManage` for visits.manage). */
export default defineServiceHandler(async (event): Promise<ApplicantVisitDto> => {
  const actor = await requirePermission(event, 'visits.applicants.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const applicant = getApplicant(db, actor, id)
  logAccess(db, actor, { action: 'applicant.open', subject: applicantSubject(db, id) })
  return applicant
})
