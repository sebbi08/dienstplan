-- „Anmeldung sicherer“, Prüfrunde 2: the kept session is valid with the older version only for two minutes
-- (session_keep_until, server/lib/session.ts), and a wrong code anywhere in a round of failed tries makes the lock
-- longer (code_failed_in_round, server/services/loginAttempts.ts).
ALTER TABLE `users` ADD `session_keep_until` text;--> statement-breakpoint
ALTER TABLE `users` ADD `code_failed_in_round` integer DEFAULT false NOT NULL;