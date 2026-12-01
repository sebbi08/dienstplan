-- „Immer ausblenden…“, Fix-Runde 1 (shared/domain/warningRules.ts): the Personalschlüssel is a legal hint now and cannot be
-- hidden, so its rules go (and with them the time window `from`/`to`, used by nothing else). A Pflichtdienst or
-- opening/closing rule keeps the warning's numbers when hidden (`found` there, `missing` short) and hides only while the
-- warning is no worse; the rules made before had none, so they go as well (never released). Who changed a rule last and
-- when: `changed_by_name`, `changed_at`.
DELETE FROM `warning_rules` WHERE `kind` IN ('staffing', 'coverage', 'edge');--> statement-breakpoint
ALTER TABLE `warning_rules` DROP COLUMN `from`;--> statement-breakpoint
ALTER TABLE `warning_rules` DROP COLUMN `to`;--> statement-breakpoint
ALTER TABLE `warning_rules` ADD `found` integer;--> statement-breakpoint
ALTER TABLE `warning_rules` ADD `missing` integer;--> statement-breakpoint
ALTER TABLE `warning_rules` ADD `changed_at` text;--> statement-breakpoint
ALTER TABLE `warning_rules` ADD `changed_by_name` text;
