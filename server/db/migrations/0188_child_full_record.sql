-- The rest of what a list from another programme holds (approved 2026-12-29), all of it optional and empty after the
-- update: more master data, „Gesundheitshinweise“, the section „Familie“ (Eltern sind moves there in the app, its column
-- stays) and details of the Bezugspersonen. Most of it only Leitung and Träger see (childViewer.ts seesRestrictedMaster).
ALTER TABLE `child_contacts` ADD `salutation` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `title` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `address` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `birth_date` text;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `denomination` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `nationality` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `occupation` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `denomination` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `origin_country` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `lives_with` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `registered_on` text;--> statement-breakpoint
ALTER TABLE `children` ADD `care_request` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `siblings_total` integer;--> statement-breakpoint
ALTER TABLE `children` ADD `siblings_here` integer;--> statement-breakpoint
ALTER TABLE `children` ADD `parent_from_abroad` integer;--> statement-breakpoint
ALTER TABLE `children` ADD `family_note` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `second_family_language` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `city_district` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `health_notes` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `family_updated_at` text;--> statement-breakpoint
ALTER TABLE `children` ADD `family_updated_by` integer REFERENCES users(id) ON DELETE set null;