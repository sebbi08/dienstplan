-- „Kind verschieben“, fix round: open § 34 IfSG cases and accident reports copied to the new record keep the name of
-- the facility they come from (null = this facility's own, as every existing row). A copied case blocks „Kommt“ but
-- brings no health-office reminder; a copied accident report is not part of the new facility's overview.
ALTER TABLE `child_ifsg_cases` ADD `moved_from` text;--> statement-breakpoint
ALTER TABLE `forms` ADD `moved_from` text;
