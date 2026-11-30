-- Pflichttermin as Fortbildung, Fix-Runde 1: the days an appointment put a Fortbildung into a person's plan
-- (event_training_days; a noted day without its entry was removed by hand and stays out on the next save), gone with
-- the appointment and with the person; and an optional break of its entries (training_break_start/_end, minutes of the
-- day, none so far). The entries made from appointments so far are noted as given.
CREATE TABLE `event_training_days` (
	`event_id` integer NOT NULL,
	`employee_id` integer NOT NULL,
	`date` text NOT NULL,
	PRIMARY KEY(`event_id`, `employee_id`, `date`),
	FOREIGN KEY (`event_id`) REFERENCES `calendar_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `event_training_days_employee` ON `event_training_days` (`employee_id`);--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `training_break_start` integer;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `training_break_end` integer;--> statement-breakpoint
INSERT OR IGNORE INTO `event_training_days` (`event_id`, `employee_id`, `date`)
  SELECT `calendar_event_id`, `employee_id`, `date` FROM `entries` WHERE `calendar_event_id` IS NOT NULL;
