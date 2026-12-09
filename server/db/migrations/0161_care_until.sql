-- „Betreuung nur bis“: per weekday of the opening hours (facility or group) the time the care ends although the house
-- stays open until the Schließung (null = until the Schließung), and per facility / group its optional validity period
-- („gilt von … bis …“, ISO dates; null = from always / until removed). Nothing is entered for existing hours.
ALTER TABLE `opening_hours` ADD `care_until` integer;--> statement-breakpoint
ALTER TABLE `facilities` ADD `care_from` text;--> statement-breakpoint
ALTER TABLE `facilities` ADD `care_to` text;--> statement-breakpoint
ALTER TABLE `groups` ADD `care_from` text;--> statement-breakpoint
ALTER TABLE `groups` ADD `care_to` text;
