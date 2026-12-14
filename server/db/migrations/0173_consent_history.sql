-- „Einwilligungen nachweisbar“: when and by whom each consent answer was last set (null = before this migration:
-- „vor Einführung des Verlaufs erfasst“, no date is invented) and the history of every change (child_consent_changes,
-- server/services/childConsents.ts). The old consent columns of `children` (unused since 0111) are dropped.
CREATE TABLE `child_consent_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`child_id` integer NOT NULL,
	`question_id` integer NOT NULL,
	`before` integer,
	`after` integer,
	`changed_at` text NOT NULL,
	`changed_by_user_id` integer,
	`changed_by_name` text NOT NULL,
	`from_facility` text,
	FOREIGN KEY (`child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `child_consent_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`changed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `child_consent_changes_child` ON `child_consent_changes` (`child_id`);--> statement-breakpoint
CREATE INDEX `child_consent_changes_question` ON `child_consent_changes` (`question_id`);--> statement-breakpoint
ALTER TABLE `child_consent_answers` ADD `changed_at` text;--> statement-breakpoint
ALTER TABLE `child_consent_answers` ADD `changed_by_user_id` integer REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `child_consent_answers` ADD `changed_by_name` text;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `may_take_temperature`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `may_apply_sunscreen`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `may_apply_plaster`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_artwork_display`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_photos_display`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_photos_foreign_portfolios`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_photos_internal_events`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_photos_names_birthdays_display`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_group_work_with_names`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_whatsapp_contact`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_whatsapp_photos`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_signal_photos`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_whatsapp_parent_group`;--> statement-breakpoint
ALTER TABLE `children` DROP COLUMN `consent_insect_repellent`;