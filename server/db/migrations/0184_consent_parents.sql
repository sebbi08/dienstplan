-- „Mama / Papa auswählen“ per consent question (approved 2026-12-28): a „ja“ also says for whom of the parents it is
-- given. On for the two WhatsApp questions („Kontaktaufnahme über WhatsApp“, „Fotos über WhatsApp versenden“): by their
-- key, and a facility's own question (no key) with the same text – compared without case and spaces, „per“ counting as
-- „über“ (e.g. a new question that replaced a hidden default one). Off for every other question; the facility switches
-- it per question. Existing answers start with neither ticked, and every earlier change of the history with neither.
ALTER TABLE `child_consent_questions` ADD `parents_choice` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `child_consent_questions` SET `parents_choice` = 1 WHERE `builtin_key` IN ('whatsappContact', 'whatsappPhotos');--> statement-breakpoint
UPDATE `child_consent_questions` SET `parents_choice` = 1 WHERE `builtin_key` IS NULL AND replace(replace(replace(replace(replace(
	lower(replace(`text`, 'Ü', 'ü')), ' ', ''), char(9), ''), char(160), ''), 'über', '|'), 'per', '|')
	IN ('kontaktaufnahme|whatsapp', 'fotos|whatsappversenden');--> statement-breakpoint
ALTER TABLE `child_consent_answers` ADD `mother` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `child_consent_answers` ADD `father` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `child_consent_changes` ADD `before_mother` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `child_consent_changes` ADD `before_father` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `child_consent_changes` ADD `after_mother` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `child_consent_changes` ADD `after_father` integer DEFAULT false NOT NULL;
