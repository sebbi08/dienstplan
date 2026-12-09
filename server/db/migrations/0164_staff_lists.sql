-- Mitarbeitende → „Listen“ (shared/domain/staffLists.ts): the saved lists of a facility (only their definition; the data
-- are read whenever a list is opened), and the personnel file fields „Vorname“, „Nachname“ and „Geschlecht“ (personal
-- data; null = empty / keine Angabe).
CREATE TABLE `staff_lists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`facility_id` integer NOT NULL,
	`name` text NOT NULL,
	`columns` text DEFAULT '[]' NOT NULL,
	`audience` text DEFAULT 'all' NOT NULL,
	`group_ids` text DEFAULT '[]' NOT NULL,
	`employee_ids` text DEFAULT '[]' NOT NULL,
	`with_left` integer DEFAULT false NOT NULL,
	`sort` text DEFAULT 'lastName' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `staff_lists_facility` ON `staff_lists` (`facility_id`);--> statement-breakpoint
ALTER TABLE `employees` ADD `first_name` text;--> statement-breakpoint
ALTER TABLE `employees` ADD `last_name` text;--> statement-breakpoint
ALTER TABLE `employees` ADD `gender` text;--> statement-breakpoint
-- Vorname and Nachname prefilled once from the display name, split at its last space: tabs, line breaks and doubled
-- spaces count as one space, spaces at the ends not at all; without a space all of it is the Nachname. The same rule as
-- splitName in shared/domain/staffLists.ts (tests/services/staffListsMigration.test.ts compares them). The inner rtrim
-- with the name's own characters but the space leaves everything up to and including the last space.
UPDATE `employees` SET
  `first_name` = nullif(rtrim(rtrim(
    trim(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
    replace(trim(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')), ' ', '')
  )), ''),
  `last_name` = nullif(substr(
    trim(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
    length(rtrim(
      trim(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
      replace(trim(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')), ' ', '')
    )) + 1
  ), '');
