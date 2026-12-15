-- Löschfristen für Daten, die bisher nie fällig wurden (per facility, shared/domain/retention.ts): Vormerkungen months
-- after the desired start; Anwesenheiten, Zeiterfassung of employees still there, Teamsitzungen and Gruppenbuch whole
-- years after the end of the row's month. Existing rows get the defaults; nothing is deleted by the migration.
ALTER TABLE `retention_settings` ADD `waitlist_months` integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE `retention_settings` ADD `attendance_years` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `retention_settings` ADD `staff_time_years` integer DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE `retention_settings` ADD `team_meeting_years` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `retention_settings` ADD `group_book_years` integer DEFAULT 3 NOT NULL;