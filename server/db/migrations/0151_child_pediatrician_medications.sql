-- The child record's Gesundheit gets „Kinderarzt / Praxis“ with its phone and „Medikamente“ (free texts, '' = nothing
-- recorded; every existing child starts empty).
ALTER TABLE `children` ADD `pediatrician_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `pediatrician_phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `medications` text DEFAULT '' NOT NULL;
