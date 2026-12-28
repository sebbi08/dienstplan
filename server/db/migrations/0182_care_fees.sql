-- Betreuungskosten (approved 2026-12-28): prices per Betreuungsform with a start day, the facility's rule for the month of
-- entry and exit (default „voller Monat“), the letter settings („Briefe“) and the printed „Betreuungskosten-Bescheinigungen“
-- with their PDF copy in the child's documents (deleting one deletes the other; server/services/careFees.ts). Starts empty.
CREATE TABLE `care_fee_letters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`child_id` integer NOT NULL,
	`year` integer NOT NULL,
	`content` text NOT NULL,
	`layout` text NOT NULL,
	`document_id` integer,
	`created_by` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `child_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `care_fee_letters_child` ON `care_fee_letters` (`child_id`);--> statement-breakpoint
CREATE TABLE `care_type_fees` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`care_type_id` integer NOT NULL,
	`valid_from` text NOT NULL,
	`parent_fee_cents` integer NOT NULL,
	`meal_fee_cents` integer DEFAULT 0 NOT NULL,
	`meals_included` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`care_type_id`) REFERENCES `care_types`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `care_type_fees_type_day` ON `care_type_fees` (`care_type_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `letter_settings` (
	`facility_id` integer PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`website` text DEFAULT '' NOT NULL,
	`bank` text DEFAULT '' NOT NULL,
	`iban` text DEFAULT '' NOT NULL,
	`bic` text DEFAULT '' NOT NULL,
	`extra` text DEFAULT '' NOT NULL,
	`place` text DEFAULT '' NOT NULL,
	`signer` text DEFAULT '' NOT NULL,
	`head_items` text DEFAULT '[]' NOT NULL,
	`sender_items` text DEFAULT '[]' NOT NULL,
	`foot_items` text DEFAULT '[]' NOT NULL,
	`margin_top` integer DEFAULT 50 NOT NULL,
	`margin_bottom` integer DEFAULT 40 NOT NULL,
	`margin_left` integer DEFAULT 25 NOT NULL,
	`margin_right` integer DEFAULT 20 NOT NULL,
	`updated_at` text,
	`updated_by` integer,
	FOREIGN KEY (`facility_id`) REFERENCES `facilities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `facilities` ADD `care_fee_month_mode` text DEFAULT 'full' NOT NULL;