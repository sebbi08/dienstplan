-- „Anmeldung sicherer“ (server/services/twoFactor.ts, server/lib/session.ts): the second step with an authenticator app
-- (TOTP secret encrypted, ten Wiederherstellungs-Codes as hashes), the session version for „Auf allen anderen Geräten
-- abmelden“, and the transition period: the accounts that exist now (two_factor_grace = 1) may set the second step up
-- until 14 days after this update (app_settings two_factor_deadline, written once at the start after the update with the
-- app's date, server/db/seed.ts ensureTwoFactorDeadline).
CREATE TABLE `two_factor_recovery_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `two_factor_recovery_codes_user` ON `two_factor_recovery_codes` (`user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `session_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `totp_secret` text;--> statement-breakpoint
ALTER TABLE `users` ADD `totp_pending_secret` text;--> statement-breakpoint
ALTER TABLE `users` ADD `totp_last_step` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `two_factor_since` text;--> statement-breakpoint
ALTER TABLE `users` ADD `two_factor_opt_in` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `two_factor_grace` integer DEFAULT true NOT NULL;
