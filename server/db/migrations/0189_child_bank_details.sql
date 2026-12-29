-- „Bankdaten“ of a child (approved 2026-12-29) in a table of their own, like „Lohn und Steuer“ of the staff: only for the
-- new right children.bank, never at the tablet. Empty after the update.
CREATE TABLE `child_bank_details` (
	`child_id` integer PRIMARY KEY NOT NULL,
	`payment_method` text DEFAULT '' NOT NULL,
	`account_holder` text DEFAULT '' NOT NULL,
	`iban` text DEFAULT '' NOT NULL,
	`bic` text DEFAULT '' NOT NULL,
	`bank_name` text DEFAULT '' NOT NULL,
	`debtor_number` text DEFAULT '' NOT NULL,
	`mandate_reference` text DEFAULT '' NOT NULL,
	`mandate_valid_from` text,
	`updated_at` text NOT NULL,
	`updated_by` integer,
	FOREIGN KEY (`child_id`) REFERENCES `children`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
