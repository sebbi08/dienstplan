ALTER TABLE `children` ADD `restricted_on` text;--> statement-breakpoint
ALTER TABLE `children` ADD `restricted_reason` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `restricted_by` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `employees` ADD `restricted_on` text;--> statement-breakpoint
ALTER TABLE `employees` ADD `restricted_reason` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `employees` ADD `restricted_by` text DEFAULT '' NOT NULL;--> statement-breakpoint
-- „Mitarbeitende endgültig löschen“ starts at „nur Träger“ in new installations (RETENTION_DEFAULTS). An installation
-- already in use keeps „Leitung und Träger“: a facility without stored settings gets them stored now, with that mode.
INSERT INTO `retention_settings` (`facility_id`, `employee_delete`)
SELECT `id`, 'managers' FROM `facilities`
WHERE EXISTS (SELECT 1 FROM `users`) AND `id` NOT IN (SELECT `facility_id` FROM `retention_settings`);
