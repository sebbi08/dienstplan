-- The texts of the „Betreuungskosten-Bescheinigung“ (approved 2026-12-29): every letter keeps its final texts (null = a letter
-- printed before: it goes on being worded from its values, exactly as it was), and a facility may have its own standard
-- text with placeholders (null = the original text). shared/domain/letterTexts.ts. Nothing stored changes.
ALTER TABLE `care_fee_letters` ADD `texts` text;--> statement-breakpoint
ALTER TABLE `letter_settings` ADD `care_fee_texts` text;