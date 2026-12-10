-- The move day stays the old facility's in the child attendance (child_moves.arrives_next_day): the new record shows up
-- in the new facility only from the next day. Decided and stored by the move from now on. Earlier moves get it from the
-- old record's attendance as it is now (a stay or an absence on the move day, where the old record still exists), then
-- passed along same-day chains (A→B→C, X→Y→X: the next move of a record whose own arrival that day was hidden) – so
-- moves made before keep behaving as the attendance showed them so far.
ALTER TABLE `child_moves` ADD `arrives_next_day` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `child_moves` SET `arrives_next_day` = 1 WHERE `from_child_id` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `child_attendance_days` AS `day`
	WHERE `day`.`child_id` = `child_moves`.`from_child_id` AND `day`.`date` = `child_moves`.`date`
		AND (`day`.`absence` IS NOT NULL OR EXISTS (SELECT 1 FROM `child_attendance_stays` AS `stay` WHERE `stay`.`day_id` = `day`.`id`))
);--> statement-breakpoint
UPDATE `child_moves` SET `arrives_next_day` = 1 WHERE `arrives_next_day` = 0 AND `from_child_id` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `child_moves` AS `before`
	WHERE `before`.`to_child_id` = `child_moves`.`from_child_id` AND `before`.`date` = `child_moves`.`date` AND `before`.`arrives_next_day` = 1
);--> statement-breakpoint
UPDATE `child_moves` SET `arrives_next_day` = 1 WHERE `arrives_next_day` = 0 AND `from_child_id` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `child_moves` AS `before`
	WHERE `before`.`to_child_id` = `child_moves`.`from_child_id` AND `before`.`date` = `child_moves`.`date` AND `before`.`arrives_next_day` = 1
);--> statement-breakpoint
UPDATE `child_moves` SET `arrives_next_day` = 1 WHERE `arrives_next_day` = 0 AND `from_child_id` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `child_moves` AS `before`
	WHERE `before`.`to_child_id` = `child_moves`.`from_child_id` AND `before`.`date` = `child_moves`.`date` AND `before`.`arrives_next_day` = 1
);
