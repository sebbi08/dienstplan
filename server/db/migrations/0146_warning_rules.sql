-- „Immer ausblenden…“: rules of a facility that hide recurring plan warnings (shared/domain/warningRules.ts). A rule goes
-- with its facility, the person, the group and the Pflichtdienst it names; its creator's account only loses the link.
-- No rules so far.
CREATE TABLE `warning_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`kind` text NOT NULL,
	`employee_id` integer,
	`weekday` integer,
	`group_id` integer,
	`coverage_rule_id` integer,
	`variant` text,
	`from` integer,
	`to` integer,
	`until` text,
	`created_at` text NOT NULL,
	`created_by` integer,
	`created_by_name` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`coverage_rule_id`) REFERENCES `coverage_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `warning_rules_facility` ON `warning_rules` (`facility_id`);--> statement-breakpoint
CREATE INDEX `warning_rules_employee` ON `warning_rules` (`employee_id`);