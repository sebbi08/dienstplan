-- „Rückgängig“ / „Wiederholen“ in the Dienstplan (server/services/planUndo.ts): the edits of the plan page with the
-- affected cells before and after, kept 12 hours (the daily run deletes older rows).
CREATE TABLE `plan_undo_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`facility_id` integer NOT NULL,
	`origin` text NOT NULL,
	`label` text NOT NULL,
	`scope` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`state` text DEFAULT 'done' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `plan_undo_steps_user` ON `plan_undo_steps` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `plan_undo_steps_created` ON `plan_undo_steps` (`created_at`);