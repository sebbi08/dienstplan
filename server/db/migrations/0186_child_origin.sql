-- Optional master data of a child (approved 2026-12-29): Geburtsort, up to two Staatsangehörigkeiten and „Eltern sind“ (null =
-- keine Angabe) – seen only by Leitung and Träger in the office, server/lib/childViewer.ts seesRestrictedMaster – and the
-- Familiensprache. Every existing record keeps „keine Angabe“.
ALTER TABLE `children` ADD `birth_place` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `nationality` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `second_nationality` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `parents_status` text;--> statement-breakpoint
ALTER TABLE `children` ADD `family_language` text DEFAULT '' NOT NULL;