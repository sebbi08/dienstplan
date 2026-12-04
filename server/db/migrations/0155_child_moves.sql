-- „Kind in andere Einrichtung verschieben“: the old record stays in the old facility (left the day before the move), the
-- new facility gets a new record; one row per move links both and keeps the protocol (JSON). Only a new table: moves
-- from before keep their single record and have no row.
CREATE TABLE `child_moves` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`from_child_id` integer,
	`to_child_id` integer,
	`from_facility_id` integer,
	`to_facility_id` integer,
	`from_facility_name` text NOT NULL,
	`to_facility_name` text NOT NULL,
	`date` text NOT NULL,
	`moved_by_user_id` integer,
	`moved_by_name` text DEFAULT '' NOT NULL,
	`child_name` text NOT NULL,
	`birth_date` text NOT NULL,
	`protocol` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`from_child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`to_child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`from_facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`to_facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`moved_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `child_moves_from_child` ON `child_moves` (`from_child_id`);--> statement-breakpoint
CREATE INDEX `child_moves_to_child` ON `child_moves` (`to_child_id`);