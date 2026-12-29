-- „Einarbeitungs-Checklisten“ (approved 2026-12-29): Vorlagen per facility, the checklists started for a person with their own
-- copy of the steps, the signatures of the new person and of whoever explained a step, and a history. All empty after the
-- update. „required_document_types.onboarding“: a Pflichtdokument asked only of a person with such a checklist; every
-- facility without a Pflichtdokument „Einarbeitung“ gets one so (an own one of that name stays as it is).
CREATE TABLE `onboarding_checklists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`employee_id` integer NOT NULL,
	`template_id` integer,
	`required_type_id` integer,
	`folder` text DEFAULT 'required' NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`started_at` text NOT NULL,
	`started_by` integer,
	`started_by_name` text DEFAULT '' NOT NULL,
	`finished_at` text,
	`stop_reason` text,
	`document_id` integer,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `onboarding_templates`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`required_type_id`) REFERENCES `required_document_types`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`started_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`document_id`) REFERENCES `employee_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `onboarding_checklists_employee` ON `onboarding_checklists` (`employee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `onboarding_checklists_running` ON `onboarding_checklists` (`employee_id`) WHERE status = 'running';--> statement-breakpoint
CREATE TABLE `onboarding_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checklist_id` integer NOT NULL,
	`at` text NOT NULL,
	`action` text NOT NULL,
	`actor_name` text DEFAULT '' NOT NULL,
	`step_text` text DEFAULT '' NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`checklist_id`) REFERENCES `onboarding_checklists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `onboarding_log_checklist` ON `onboarding_log` (`checklist_id`);--> statement-breakpoint
CREATE TABLE `onboarding_signatures` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`step_id` integer NOT NULL,
	`role` text NOT NULL,
	`employee_id` integer,
	`name` text NOT NULL,
	`signed_at` text NOT NULL,
	`signed_via` text NOT NULL,
	`image` blob NOT NULL,
	FOREIGN KEY (`step_id`) REFERENCES `onboarding_steps`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `onboarding_signatures_step_role` ON `onboarding_signatures` (`step_id`,`role`);--> statement-breakpoint
CREATE INDEX `onboarding_signatures_employee` ON `onboarding_signatures` (`employee_id`);--> statement-breakpoint
CREATE TABLE `onboarding_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checklist_id` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`section` text DEFAULT '' NOT NULL,
	`text` text NOT NULL,
	`hint` text DEFAULT '' NOT NULL,
	`added` integer DEFAULT false NOT NULL,
	`explainer_employee_id` integer,
	`declined_by_name` text,
	`skipped_at` text,
	`skip_reason` text,
	`skipped_by_name` text,
	FOREIGN KEY (`checklist_id`) REFERENCES `onboarding_checklists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`explainer_employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `onboarding_steps_checklist` ON `onboarding_steps` (`checklist_id`);--> statement-breakpoint
CREATE INDEX `onboarding_steps_explainer` ON `onboarding_steps` (`explainer_employee_id`);--> statement-breakpoint
CREATE TABLE `onboarding_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`name` text NOT NULL,
	`steps` text NOT NULL,
	`required_type_id` integer,
	`active` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`required_type_id`) REFERENCES `required_document_types`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `onboarding_templates_facility` ON `onboarding_templates` (`facility_id`);--> statement-breakpoint
ALTER TABLE `required_document_types` ADD `onboarding` integer DEFAULT false NOT NULL;--> statement-breakpoint
INSERT INTO `required_document_types` (`facility_id`, `name`, `folder`, `applies_to`, `sort_order`, `active`, `mode`, `certificate`, `onboarding`)
SELECT f.`id`, 'Einarbeitung', 'required', 'all',
	coalesce((SELECT max(t.`sort_order`) + 1 FROM `required_document_types` t WHERE t.`facility_id` = f.`id`), 0), 1, 'file', 0, 1
FROM `facilities` f
WHERE NOT EXISTS (SELECT 1 FROM `required_document_types` t WHERE t.`facility_id` = f.`id` AND lower(trim(t.`name`)) = 'einarbeitung');
