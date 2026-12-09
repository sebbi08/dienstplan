-- „Beobachtungen“ from PDF templates: a PDF template filled for a child (the file in the database like the child
-- documents), optionally linked to a parent meeting (one linked item per meeting, a Bogen or such a PDF). Goes with
-- the child's record (foreign keys).
CREATE TABLE `child_form_pdfs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`child_id` integer NOT NULL,
	`template_id` integer,
	`title` text NOT NULL,
	`form_date` text NOT NULL,
	`parent_meeting_id` integer,
	`size` integer NOT NULL,
	`data` blob NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `print_templates`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`parent_meeting_id`) REFERENCES `child_parent_meetings`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `child_form_pdfs_child` ON `child_form_pdfs` (`child_id`);--> statement-breakpoint
CREATE INDEX `child_form_pdfs_facility` ON `child_form_pdfs` (`facility_id`);--> statement-breakpoint
CREATE INDEX `child_form_pdfs_template` ON `child_form_pdfs` (`template_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `child_form_pdfs_parent_meeting` ON `child_form_pdfs` (`parent_meeting_id`) WHERE parent_meeting_id IS NOT NULL;