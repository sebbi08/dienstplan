-- The facility's own standard text of „Führungszeugnis anfordern“ (approved 2026-12-30), beside care_fee_texts (null = the
-- original text, shared/domain/certificateLetter.ts). Nothing stored changes; the letters themselves are never stored.
ALTER TABLE `letter_settings` ADD `certificate_texts` text;
