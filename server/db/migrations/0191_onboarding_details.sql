-- „Einarbeitungs-Checklisten“, part 2 (2026-12-29): the texts of a Vorlage („Hinweis zur Nutzung“, „Bestätigung“), the head of a
-- started checklist (Ansprechperson / Pat*in, Abschlussgespräch), its Anmerkungen, and the kind of a step. Lists started
-- before stay as they are.
ALTER TABLE `onboarding_checklists` ADD `intro` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `onboarding_checklists` ADD `mentor_employee_id` integer REFERENCES `employees`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `onboarding_checklists` ADD `closing_talk_on` text;--> statement-breakpoint
ALTER TABLE `onboarding_checklists` ADD `remarks` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `onboarding_checklists_mentor` ON `onboarding_checklists` (`mentor_employee_id`);--> statement-breakpoint
ALTER TABLE `onboarding_steps` ADD `kind` text DEFAULT 'step' NOT NULL;--> statement-breakpoint
ALTER TABLE `onboarding_templates` ADD `intro` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `onboarding_templates` ADD `confirmation` text DEFAULT '' NOT NULL;