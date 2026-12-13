-- „Zugriffsprotokoll“ (shared/domain/accessLog.ts, server/services/accessLog.ts): who opened, changed, printed, exported
-- or deleted which child record or personnel file, and the changes of access – never contents. Append-only; the daily
-- run deletes rows older than 12 months. The subject has no foreign key, so a row outlives the record it names.
CREATE TABLE `access_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text NOT NULL,
	`actor_user_id` integer,
	`actor_name` text NOT NULL,
	`device` text NOT NULL,
	`facility_id` integer,
	`action` text NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` integer,
	`subject_label` text DEFAULT '' NOT NULL,
	`object_id` integer,
	`detail` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `access_log_at` ON `access_log` (`at`);--> statement-breakpoint
CREATE INDEX `access_log_actor` ON `access_log` (`actor_user_id`,`at`);--> statement-breakpoint
CREATE INDEX `access_log_subject` ON `access_log` (`subject_kind`,`subject_id`,`at`);--> statement-breakpoint
CREATE INDEX `access_log_facility` ON `access_log` (`facility_id`,`at`);