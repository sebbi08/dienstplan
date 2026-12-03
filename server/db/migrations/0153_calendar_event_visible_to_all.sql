-- „Für alle sichtbar“ on a Termin for „Bestimmte Personen“: everybody of the facility sees it as if it were for „Alle“,
-- while it still belongs to the chosen people. Existing Termine stay as they are (off). A list that loses its last person
-- narrows to „Nur Leitung und Träger“ as before and now also turns the flag off, so it never shows to more than chosen.
ALTER TABLE `calendar_events` ADD `visible_to_all` integer DEFAULT false NOT NULL;--> statement-breakpoint
DROP TRIGGER IF EXISTS `calendar_event_employees_emptied`;--> statement-breakpoint
CREATE TRIGGER `calendar_event_employees_emptied` AFTER DELETE ON `calendar_event_employees`
WHEN NOT EXISTS (SELECT 1 FROM `calendar_event_employees` WHERE `event_id` = OLD.`event_id`)
BEGIN
	UPDATE `calendar_events` SET `visibility` = 'leaders', `visible_to_all` = 0 WHERE `id` = OLD.`event_id` AND `visibility` = 'employees';
END;
