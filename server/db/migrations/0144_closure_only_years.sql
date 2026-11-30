-- „Urlaub nur an Schließtagen“ per year instead of for all years: from which year (closure_only_from_year, null = off)
-- and optionally up to which year (closure_only_until_year, null = open-ended) it applies, so switching it on or off
-- never rewrites past years (shared/domain/closureOnlyLeave.ts closureOnlyIn). Whoever had the old switch set gets it
-- from the current year on (the year it was switched on is not stored). The old switch is dropped afterwards.
ALTER TABLE `employees` ADD `closure_only_from_year` integer;--> statement-breakpoint
ALTER TABLE `employees` ADD `closure_only_until_year` integer;--> statement-breakpoint
UPDATE `employees` SET `closure_only_from_year` = CAST(strftime('%Y', 'now') AS integer) WHERE `closure_only_leave` = 1;--> statement-breakpoint
ALTER TABLE `employees` DROP COLUMN `closure_only_leave`;
