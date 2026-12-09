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
-- spaces (runs of up to 64) count as one space, spaces at the ends not at all; without a space all of it is the
-- Nachname. The same rule as splitName in shared/domain/staffLists.ts (tests/services/staffListsMigration.test.ts
-- compares them; a non-breaking space separates for neither). The inner rtrim with the name's own characters but the
-- space leaves everything up to and including the last space.
-- Only where the personal data are not deleted: every current employee (not left, or leaving after today), and a former
-- one only while a field of the employee row that the Löschfrist „Persönliche Daten“ clears still holds something
-- (server/services/employeeDeletion.ts immediateFieldsSet as before this migration). So a former employee whose
-- personal data the Träger already deleted gets no names back, and no Löschfrist item reappears: for every former
-- employee the category stays exactly as it was.
UPDATE `employees` SET
  `first_name` = nullif(rtrim(rtrim(
    trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
    replace(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')), ' ', '')
  )), ''),
  `last_name` = nullif(substr(
    trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
    length(rtrim(
      trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')),
      replace(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(`name`, char(9), ' '), char(10), ' '), char(13), ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')), ' ', '')
    )) + 1
  ), '')
WHERE `left_on` IS NULL OR `left_on` > date('now')
  OR `birthday` IS NOT NULL OR `pin_hash` IS NOT NULL OR `pin_failed` <> 0 OR `pin_locked_until` IS NOT NULL
  OR `pin_lock_level` <> 0 OR `qualification` IS NOT NULL OR `staffing_share` IS NOT NULL
  OR `personnel_number` IS NOT NULL OR `employed_since` IS NOT NULL OR `job_key` IS NOT NULL OR `job_other` IS NOT NULL
  OR `pay_group` IS NOT NULL OR `pay_level` IS NOT NULL
  OR `birth_year` IS NOT NULL OR `street` IS NOT NULL OR `postal_code` IS NOT NULL OR `city` IS NOT NULL
  OR `phone` IS NOT NULL OR `email` IS NOT NULL OR `nationality` IS NOT NULL OR `disability` <> 0
  OR `disability_degree` IS NOT NULL OR `disability_equal` <> 0 OR `disability_until` IS NOT NULL
  OR `fixed_term_until` IS NOT NULL OR `probation_until` IS NOT NULL OR `training_until` IS NOT NULL
  OR `recognition_year_counts` <> 0 OR `single_parent` <> 0;
