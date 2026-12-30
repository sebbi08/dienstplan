CREATE TABLE `child_planned_moves` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`child_id` integer NOT NULL,
	`to_facility_id` integer NOT NULL,
	`to_group_id` integer,
	`date` text NOT NULL,
	`choice` text NOT NULL,
	`planned_by_user_id` integer,
	`planned_by_name` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`failure` text,
	`failed_on` text,
	FOREIGN KEY (`child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`planned_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `child_planned_moves_child` ON `child_planned_moves` (`child_id`);--> statement-breakpoint
CREATE INDEX `child_planned_moves_facility` ON `child_planned_moves` (`to_facility_id`);