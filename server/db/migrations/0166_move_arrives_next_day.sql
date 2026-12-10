-- The move day stays the old facility's in the child attendance (child_moves.arrives_next_day): the new record shows up
-- in the new facility only from the next day. Decided and stored by the move from now on. Earlier moves get it from the
-- old record's attendance as it is now (a stay or an absence on the move day, where the old record still exists), then
-- passed along same-day chains of any length (A→B→C, X→Y→X: the next move of a record whose own arrival that day was
-- hidden). Never for a move whose new record already has its own attendance row on the move day (before this update
-- the new record could be stamped or marked absent that day): that day stays visible in both facilities, as it really
-- happened, and a chain stops there.
ALTER TABLE `child_moves` ADD `arrives_next_day` integer DEFAULT false NOT NULL;--> statement-breakpoint
WITH RECURSIVE `kept` (`id`, `to_child_id`, `date`) AS (
	SELECT `move`.`id`, `move`.`to_child_id`, `move`.`date` FROM `child_moves` AS `move`
	WHERE `move`.`from_child_id` IS NOT NULL
		AND EXISTS (
			SELECT 1 FROM `child_attendance_days` AS `day`
			WHERE `day`.`child_id` = `move`.`from_child_id` AND `day`.`date` = `move`.`date`
				AND (`day`.`absence` IS NOT NULL OR EXISTS (SELECT 1 FROM `child_attendance_stays` AS `stay` WHERE `stay`.`day_id` = `day`.`id`))
		)
		AND NOT EXISTS (SELECT 1 FROM `child_attendance_days` AS `own` WHERE `own`.`child_id` = `move`.`to_child_id` AND `own`.`date` = `move`.`date`)
	UNION
	SELECT `next`.`id`, `next`.`to_child_id`, `next`.`date` FROM `child_moves` AS `next`
	JOIN `kept` ON `next`.`from_child_id` = `kept`.`to_child_id` AND `next`.`date` = `kept`.`date`
	WHERE NOT EXISTS (SELECT 1 FROM `child_attendance_days` AS `own` WHERE `own`.`child_id` = `next`.`to_child_id` AND `own`.`date` = `next`.`date`)
)
UPDATE `child_moves` SET `arrives_next_day` = 1 WHERE `id` IN (SELECT `id` FROM `kept`);
