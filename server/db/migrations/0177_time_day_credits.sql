-- Löschfristen, Prüfrunde 1: when old stamps of an employee still there are deleted, what each day counted in the hours
-- account stays (minutes only; server/services/retentionOldRows.ts), so balances do not change. Starts empty.
CREATE TABLE `time_day_credits` (
	`employee_id` integer NOT NULL,
	`date` text NOT NULL,
	`minutes` integer NOT NULL,
	PRIMARY KEY(`employee_id`, `date`),
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
