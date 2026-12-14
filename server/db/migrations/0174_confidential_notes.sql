-- „Vertrauliche Notizen + eigenes Recht“ (docs/BETRIEB.md, Kinder → Notizen; Rechte): a note of a child's record can be
-- marked „vertraulich“ (only its author, Leitung, Träger and holders of „Vertrauliches öffnen“ read it), and opening
-- confidential documents is no longer part of „eintragen und Akten ändern“ (`childrenEdit`) but the switch of its own
-- „Vertrauliches öffnen“ (`childrenConfidential`, key children.confidential; shared/domain/permissionBundles.ts). The
-- Leitung has it fixed (no row is ever stored for it), the Träger has every right; by default Gruppenleitung and
-- Mitarbeiter do not have it. So that nobody loses a confidential document they could open before, the switch is on
-- exactly where „eintragen und Akten ändern“ was on – for each role (its stored setting, else its default: on for the
-- Gruppenleitung, off for the Mitarbeiter) and for each person with an exception for it. A database without accounts
-- (a fresh install) gets no row: there nobody could open anything before, the new defaults apply. The Träger and the
-- Leitung should review the switch afterwards on „Rechte und Rollen“ (BETRIEB.md says so).
ALTER TABLE `child_notes` ADD `confidential` integer DEFAULT false NOT NULL;
--> statement-breakpoint
INSERT INTO `role_bundles` ("role", "bundle", "enabled", "scope")
SELECT roles.role, 'childrenConfidential', 1, NULL FROM (
  SELECT defaults.role,
    COALESCE((SELECT rb."enabled" FROM `role_bundles` rb WHERE rb."role" = defaults.role AND rb."bundle" = 'childrenEdit'), defaults.base) AS edit
  FROM (SELECT 'group_lead' AS role, 1 AS base UNION ALL SELECT 'observer', 0) AS defaults
) AS roles
WHERE roles.edit = 1 AND EXISTS (SELECT 1 FROM `users`)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `user_bundle_overrides` ("user_id", "bundle", "effect", "scope")
SELECT people.id, 'childrenConfidential', CASE WHEN people.edit THEN 'grant' ELSE 'revoke' END, NULL FROM (
  SELECT u."id" AS id,
    COALESCE(
      (SELECT CASE o."effect" WHEN 'grant' THEN 1 ELSE 0 END FROM `user_bundle_overrides` o WHERE o."user_id" = u."id" AND o."bundle" = 'childrenEdit'),
      (SELECT rb."enabled" FROM `role_bundles` rb WHERE rb."role" = u."role" AND rb."bundle" = 'childrenEdit'),
      CASE u."role" WHEN 'group_lead' THEN 1 ELSE 0 END) AS edit,
    COALESCE((SELECT rb."enabled" FROM `role_bundles` rb WHERE rb."role" = u."role" AND rb."bundle" = 'childrenConfidential'), 0) AS role_has
  FROM `users` u
  WHERE u."role" IN ('group_lead', 'observer')
    AND EXISTS (SELECT 1 FROM `user_bundle_overrides` o WHERE o."user_id" = u."id" AND o."bundle" = 'childrenEdit')
) AS people
WHERE people.edit <> people.role_has
ON CONFLICT DO NOTHING;
