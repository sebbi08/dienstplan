import { aliasedTable, and, asc, eq, gte, isNull, or } from 'drizzle-orm'
import { isValidIsoDate } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import { isRuleKind, isValidRuleScope, notHideableReason, sameScope, type WarningRuleScope } from '../../shared/domain/warningRules'
import type { SessionUser, WarningRuleDto, WarningRuleInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { coverageRules, employees, groups, warningRules } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { actorName } from './warningAcks'

const coverageGroups = aliasedTable(groups, 'coverage_groups')

/** The rules of the facility with the names they show (person, group or the Pflichtdienst's group, Pflichtdienst). */
function selectRules(db: Db, facilityId: number, from: IsoDate | null) {
  return db.select({
    id: warningRules.id, kind: warningRules.kind, employeeId: warningRules.employeeId, weekday: warningRules.weekday,
    groupId: warningRules.groupId, coverageRuleId: warningRules.coverageRuleId, variant: warningRules.variant,
    from: warningRules.from, to: warningRules.to, until: warningRules.until, createdByName: warningRules.createdByName,
    createdAt: warningRules.createdAt, employeeName: employees.name, groupName: groups.name, coverageLabel: coverageRules.label,
    coverageGroupName: coverageGroups.name,
  })
    .from(warningRules)
    .leftJoin(employees, eq(employees.id, warningRules.employeeId))
    .leftJoin(groups, eq(groups.id, warningRules.groupId))
    .leftJoin(coverageRules, eq(coverageRules.id, warningRules.coverageRuleId))
    .leftJoin(coverageGroups, eq(coverageGroups.id, coverageRules.groupId))
    .where(and(eq(warningRules.facilityId, facilityId), from === null ? undefined : or(isNull(warningRules.until), gte(warningRules.until, from))))
    .orderBy(asc(warningRules.id))
    .all()
    .map(({ coverageGroupName, ...row }): WarningRuleDto => ({
      ...row, kind: row.kind as WarningRuleDto['kind'], groupName: row.groupName ?? coverageGroupName,
    }))
}

/** „Ausgeblendete Warnungen“ (Einstellungen → Dienstplan): every rule of the facility, also the ended ones. */
export function listWarningRules(db: Db, facilityId: number): WarningRuleDto[] {
  return selectRules(db, facilityId, null)
}

/** The rules that still hide warnings on or after `from` (the plan's month start). */
export function loadWarningRules(db: Db, facilityId: number, from: IsoDate): WarningRuleDto[] {
  return selectRules(db, facilityId, from)
}

/** 400 unless the person, the group and the Pflichtdienst the scope names belong to the facility. */
function checkOwnership(db: Db, facilityId: number, scope: WarningRuleScope): void {
  const owned = (row: { facilityId: number | null } | undefined) => row !== undefined && row.facilityId === facilityId
  if (scope.employeeId !== null
    && !owned(db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, scope.employeeId)).get())) {
    throw new ServiceError(400, 'invalid_warning_rule')
  }
  if (scope.groupId !== null && !owned(db.select({ facilityId: groups.facilityId }).from(groups).where(eq(groups.id, scope.groupId)).get())) {
    throw new ServiceError(400, 'invalid_warning_rule')
  }
  if (scope.coverageRuleId !== null
    && !owned(db.select({ facilityId: coverageRules.facilityId }).from(coverageRules).where(eq(coverageRules.id, scope.coverageRuleId)).get())) {
    throw new ServiceError(400, 'invalid_warning_rule')
  }
}

/**
 * „Immer ausblenden…“ of the facility (whoever may edit the plan): the scope must be one a hideable kind has; a legal
 * hint (ArbZG, MuSchG, JArbSchG, § 45 SGB V) is refused with warning_rule_legal. The same scope again only takes the new
 * end (and who set it when). Answers the rule's id.
 */
export function createWarningRule(
  db: Db, facilityId: number, user: SessionUser, input: Omit<WarningRuleInput, 'kind'> & { kind: string }, now: Date = new Date(),
): { id: number } {
  if (notHideableReason(input.kind) === 'legal') throw new ServiceError(400, 'warning_rule_legal')
  const { until, kind, ...rest } = input
  if (!isRuleKind(kind)) throw new ServiceError(400, 'invalid_warning_rule')
  const scope: WarningRuleScope = { ...rest, kind }
  if (!isValidRuleScope(scope) || (until !== null && !isValidIsoDate(until))) throw new ServiceError(400, 'invalid_warning_rule')
  checkOwnership(db, facilityId, scope)
  const values = { until, createdAt: now.toISOString(), createdBy: user.id, createdByName: actorName(db, user) }
  const existing = db.select().from(warningRules).where(and(eq(warningRules.facilityId, facilityId), eq(warningRules.kind, scope.kind))).all()
    .find(row => sameScope({ ...row, kind: scope.kind }, scope))
  if (existing) {
    db.update(warningRules).set(values).where(eq(warningRules.id, existing.id)).run()
    return { id: existing.id }
  }
  return db.insert(warningRules).values({ facilityId, ...scope, ...values }).returning({ id: warningRules.id }).get()
}

/** Removes a rule of the facility (its warnings show again); 404 when the facility has no such rule. */
export function deleteWarningRule(db: Db, facilityId: number, id: number): void {
  const removed = db.delete(warningRules).where(and(eq(warningRules.id, id), eq(warningRules.facilityId, facilityId))).run()
  if (removed.changes === 0) throw new ServiceError(404, 'warning_rule_not_found')
}
