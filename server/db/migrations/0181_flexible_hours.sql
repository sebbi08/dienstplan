-- „Flexible Arbeitszeit“ per employee (off for everybody) and the days with stamps on Urlaub that were handled
-- („Urlaubstag zurückgeben“ / „Zur Kenntnis genommen“; server/services/vacationStamps.ts), approved 2026-12-28. Starts empty.
ALTER TABLE `employees` ADD `flexible_hours` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE `vacation_stamp_days` (
	`employee_id` integer NOT NULL,
	`date` text NOT NULL,
	`kind` text NOT NULL,
	`user_id` integer,
	`user_name` text DEFAULT '' NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`employee_id`, `date`),
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
