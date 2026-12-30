-- „Anrufen als Nr.“ at every single phone of a contact (mobil, privat, Arbeit) instead of one for the whole person
-- (shared/domain/callOrder.ts). A child whose contacts had such a number keeps its call order: every filled-in phone is
-- numbered from 1 without gaps in exactly the order the box „Wichtig“ showed – the parents by their number, parents
-- without one after them, then the others by their number (equal ones by sort_order, id), per person mobil, privat,
-- Arbeit. Children without any number stay without, contacts with a contact ban get none. The old column is dropped
-- afterwards (no index or reference uses it, so the table is not rebuilt).
ALTER TABLE `child_contacts` ADD `call_rank_mobile` integer;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `call_rank_home` integer;--> statement-breakpoint
ALTER TABLE `child_contacts` ADD `call_rank_work` integer;--> statement-breakpoint
UPDATE `child_contacts` SET `call_rank_mobile` = `ranks`.`mobile`, `call_rank_home` = `ranks`.`home`, `call_rank_work` = `ranks`.`work`
FROM (
	SELECT `id`, max(CASE WHEN `phone` = 1 THEN `n` END) AS `mobile`, max(CASE WHEN `phone` = 2 THEN `n` END) AS `home`,
		max(CASE WHEN `phone` = 3 THEN `n` END) AS `work`
	FROM (
		SELECT `c`.`id`, `p`.`phone`, row_number() OVER (
			PARTITION BY `c`.`child_id`
			ORDER BY `c`.`is_guardian` DESC, `c`.`emergency_rank` IS NULL, `c`.`emergency_rank`, `c`.`sort_order`, `c`.`id`, `p`.`phone`
		) AS `n`
		FROM `child_contacts` AS `c`
		CROSS JOIN (SELECT 1 AS `phone` UNION ALL SELECT 2 UNION ALL SELECT 3) AS `p`
		WHERE `c`.`contact_ban` = 0
			AND (`c`.`is_guardian` = 1 OR `c`.`emergency_rank` IS NOT NULL)
			AND trim(CASE `p`.`phone` WHEN 1 THEN `c`.`phone_mobile` WHEN 2 THEN `c`.`phone_home` ELSE `c`.`phone_work` END) <> ''
			AND EXISTS (
				SELECT 1 FROM `child_contacts` AS `r`
				WHERE `r`.`child_id` = `c`.`child_id` AND `r`.`contact_ban` = 0 AND `r`.`emergency_rank` IS NOT NULL
			)
	)
	GROUP BY `id`
) AS `ranks`
WHERE `ranks`.`id` = `child_contacts`.`id`;--> statement-breakpoint
ALTER TABLE `child_contacts` DROP COLUMN `emergency_rank`;
