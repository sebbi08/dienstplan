-- „Hygieneplan“ (docs/BETRIEB.md, approved 2026-12-17): the facility's Bereiche and tasks (archived instead of deleted),
-- the ticks from the tablet with the task's text as it was (ticked after the fact in the office = entered_by_*, taken
-- back = removed_at, kept as a trace), the tablet's open plan (hygiene_sessions, one per tablet), and the Löschfrist of
-- the ticks (retention_settings.hygiene_years, default 2 years after the month). The default plan of the paper form
-- reaches every facility at the next start, once (server/services/hygiene.ts seedHygienePlan), not here: one list in
-- code for new and old facilities.
CREATE TABLE `hygiene_areas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hygiene_areas_facility` ON `hygiene_areas` (`facility_id`);--> statement-breakpoint
CREATE TABLE `hygiene_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`terminal_user_id` integer NOT NULL,
	`facility_id` integer NOT NULL,
	`employee_id` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`terminal_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hygiene_sessions_terminal_user_id_unique` ON `hygiene_sessions` (`terminal_user_id`);--> statement-breakpoint
CREATE TABLE `hygiene_tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`area_id` integer NOT NULL,
	`text` text NOT NULL,
	`frequency` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`area_id`) REFERENCES `hygiene_areas`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hygiene_tasks_facility` ON `hygiene_tasks` (`facility_id`);--> statement-breakpoint
CREATE INDEX `hygiene_tasks_area` ON `hygiene_tasks` (`area_id`);--> statement-breakpoint
CREATE TABLE `hygiene_ticks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`task_id` integer NOT NULL,
	`task_text` text NOT NULL,
	`done_on` text NOT NULL,
	`done_at` integer,
	`employee_id` integer,
	`employee_name` text NOT NULL,
	`employee_short` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`entered_by_user_id` integer,
	`entered_by_name` text DEFAULT '' NOT NULL,
	`removed_at` text,
	`removed_by_user_id` integer,
	`removed_by_employee_id` integer,
	`removed_by_name` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `hygiene_tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`entered_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`removed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`removed_by_employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `hygiene_ticks_task_day` ON `hygiene_ticks` (`task_id`,`done_on`);--> statement-breakpoint
CREATE INDEX `hygiene_ticks_facility_day` ON `hygiene_ticks` (`facility_id`,`done_on`);--> statement-breakpoint
CREATE INDEX `hygiene_ticks_employee` ON `hygiene_ticks` (`employee_id`);--> statement-breakpoint
ALTER TABLE `retention_settings` ADD `hygiene_years` integer DEFAULT 2 NOT NULL;