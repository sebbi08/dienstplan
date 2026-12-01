import { aliasedTable, and, asc, eq } from 'drizzle-orm'
import { isValidIsoDate, todayIso } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import {
  isPersonRuleKind, isRuleKind, isValidRuleScope, looserThreshold, notHideableReason, ruleMatches, sameScope, thresholdOf,
  type WarningRuleScope,
} from '../../shared/domain/warningRules'
import type { Warning } from '../../shared/domain/warnings'
import type { SessionUser, WarningRuleDto, WarningRuleInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { coverageRules, employees, groups, warningRules } from '../db/schema'
import { ServiceError } from '../lib/errors'
// plan.ts loads the rules from here (listWarningRules); only functions go both ways, called long after loading.
import { getMonthPlan } from './plan'
import { actorName } from './warningAcks'

const coverageGroups = aliasedTable(groups, 'coverage_groups')

/**
 * The rules of the facility with the names they show (person, group or the Pflichtdienst's group, Pflichtdienst), also
 * those that ended: „Ausgeblendete Warnungen“ (Einstellungen → Dienstplan) lists them, and the plan needs them so that
 * „Immer ausblenden…“ at a warning a rule is about edits that rule.
 */
export function listWarningRules(db: Db, facilityId: number): WarningRuleDto[] {
  return db.select({
    id: warningRules.id, kind: warningRules.kind, employeeId: warningRules.employeeId, weekday: warningRules.weekday,
    groupId: warningRules.groupId, coverageRuleId: warningRules.coverageRuleId, variant: warningRules.variant,
    found: warningRules.found, missing: warningRules.missing, until: warningRules.until,
    createdByName: warningRules.createdByName, createdAt: warningRules.createdAt,
    changedByName: warningRules.changedByName, changedAt: warningRules.changedAt,
    employeeName: employees.name, groupName: groups.name, coverageLabel: coverageRules.label, coverageGroupName: coverageGroups.name,
  })
    .from(warningRules)
    .leftJoin(employees, eq(employees.id, warningRules.employeeId))
    .leftJoin(groups, eq(groups.id, warningRules.groupId))
    .leftJoin(coverageRules, eq(coverageRules.id, warningRules.coverageRuleId))
    .leftJoin(coverageGroups, eq(coverageGroups.id, coverageRules.groupId))
    .where(eq(warningRules.facilityId, facilityId))
    .orderBy(asc(warningRules.id))
    .all()
    .map(({ coverageGroupName, ...row }): WarningRuleDto => ({
      ...row, kind: row.kind as WarningRuleDto['kind'], groupName: row.groupName ?? coverageGroupName,
    }))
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

type Row = typeof warningRules.$inferSelect
const scopeOf = (row: Row): WarningRuleScope => ({ ...row, kind: row.kind as WarningRuleScope['kind'] })

/**
 * The warning „Immer ausblenden…“ was pressed at, as the plan has it now (the editor's view of the month of `date`): the
 * one of that day the scope is about. 409 warning_rule_not_current when there is none any more (fixed meanwhile, or a
 * made-up request): the rule's numbers always come from a real warning, never from the request.
 */
function currentWarning(db: Db, facilityId: number, user: SessionUser, date: IsoDate, scope: WarningRuleScope, now: Date): Warning {
  const admin = getMonthPlan(db, user, facilityId, Number(date.slice(0, 4)), Number(date.slice(5, 7)), todayIso(now)).admin
  const warning = admin?.warnings.find(candidate => candidate.date === date && ruleMatches(scope, candidate))
  if (!warning) throw new ServiceError(409, 'warning_rule_not_current')
  return warning
}

/**
 * „Immer ausblenden…“ of the facility (whoever may edit the plan, also at the tablet) at the warning of `date`: the scope
 * must be one a hideable kind has and that warning must be in the plan now (409 warning_rule_not_current); a Pflichtdienst
 * or opening/closing rule takes that warning's numbers (thresholdOf – never numbers from the request). A legal hint
 * (ArbZG, MuSchG, JArbSchG, Personalschlüssel, § 45 SGB V) is refused with warning_rule_legal, an end before today with
 * warning_rule_until_past.
 *
 * Without `id` a new rule; one of the same scope is never overwritten (409 warning_rule_exists – the dialog edits it).
 * With `id` that rule is edited, as the dialog showed it: its end, a person's rule also all days ↔ only the weekday;
 * its numbers become the looser of the old and the warning's (it never hides less than before); who changed it when is
 * kept beside who made it. Answers the rule's id.
 */
export function saveWarningRule(
  db: Db, facilityId: number, user: SessionUser, input: Omit<WarningRuleInput, 'kind'> & { kind: string }, now: Date = new Date(),
): { id: number } {
  if (notHideableReason(input.kind) === 'legal') throw new ServiceError(400, 'warning_rule_legal')
  const { id, until, date, kind, ...rest } = input
  if (!isRuleKind(kind)) throw new ServiceError(400, 'invalid_warning_rule')
  const scope: WarningRuleScope = { ...rest, kind }
  if (!isValidRuleScope(scope) || !isValidIsoDate(date) || (until !== null && !isValidIsoDate(until))) {
    throw new ServiceError(400, 'invalid_warning_rule')
  }
  if (until !== null && until < todayIso(now)) throw new ServiceError(400, 'warning_rule_until_past')
  checkOwnership(db, facilityId, scope)
  const { found, missing } = thresholdOf(currentWarning(db, facilityId, user, date, scope, now))
  const rows = db.select().from(warningRules).where(and(eq(warningRules.facilityId, facilityId), eq(warningRules.kind, kind))).all()
  const clash = (except: number | null) => rows.some(row => row.id !== except && sameScope(scopeOf(row), scope))

  if (id === null) {
    if (clash(null)) throw new ServiceError(409, 'warning_rule_exists')
    return db.insert(warningRules).values({
      facilityId, ...scope, found, missing, until, createdAt: now.toISOString(), createdBy: user.id, createdByName: actorName(db, user),
    }).returning({ id: warningRules.id }).get()
  }

  const row = rows.find(candidate => candidate.id === id)
  if (!row) {
    const elsewhere = db.select({ id: warningRules.id }).from(warningRules)
      .where(and(eq(warningRules.id, id), eq(warningRules.facilityId, facilityId))).get()
    // Another kind of this facility's: not the rule the warning is about.
    throw elsewhere ? new ServiceError(400, 'invalid_warning_rule') : new ServiceError(404, 'warning_rule_not_found')
  }
  // Only the weekday of a person's rule may change; everything else names the same warning.
  const sameButWeekday = sameScope({ ...scope, weekday: isPersonRuleKind(kind) ? row.weekday : scope.weekday }, scopeOf(row))
  if (!sameButWeekday) throw new ServiceError(400, 'invalid_warning_rule')
  if (clash(id)) throw new ServiceError(409, 'warning_rule_exists')
  db.update(warningRules).set({
    weekday: scope.weekday, until, ...looserThreshold(row, { found, missing }),
    changedAt: now.toISOString(), changedByName: actorName(db, user),
  }).where(eq(warningRules.id, id)).run()
  return { id }
}

/** Removes a rule of the facility (its warnings show again); 404 when the facility has no such rule. */
export function deleteWarningRule(db: Db, facilityId: number, id: number): void {
  const removed = db.delete(warningRules).where(and(eq(warningRules.id, id), eq(warningRules.facilityId, facilityId))).run()
  if (removed.changes === 0) throw new ServiceError(404, 'warning_rule_not_found')
}
