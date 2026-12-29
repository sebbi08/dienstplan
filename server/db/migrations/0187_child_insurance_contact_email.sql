-- „Krankenkasse“ in the child's Gesundheit (seen like the Kinderarzt) and an e-mail address of a Bezugsperson (approved
-- 2026-12-29). Both start empty; addresses imported earlier stay in the contact's note.
ALTER TABLE `child_contacts` ADD `email` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `children` ADD `health_insurance` text DEFAULT '' NOT NULL;