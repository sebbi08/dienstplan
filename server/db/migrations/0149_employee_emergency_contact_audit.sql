-- Employees keep their own emergency contacts („Meine Pflichttermine“): who changed a contact last and when
-- (`updated_by_name`, `updated_at`; null for the contacts entered before), and a log of every change to a person's
-- contacts (who, when, kind of change; no old values), going with the person like the contacts.
CREATE TABLE `employee_emergency_contact_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`employee_id` integer NOT NULL,
	`action` text NOT NULL,
	`by_name` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `employee_emergency_contact_log_employee` ON `employee_emergency_contact_log` (`employee_id`);--> statement-breakpoint
ALTER TABLE `employee_emergency_contacts` ADD `updated_at` text;--> statement-breakpoint
ALTER TABLE `employee_emergency_contacts` ADD `updated_by_name` text;