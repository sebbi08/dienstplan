-- „Anmeldung sicherer“, Prüfrunde 1: the session that raised its own session version stays valid (session_keep_id,
-- server/lib/session.ts), and wrong codes of the second step lock for longer each time (code_lock_level,
-- server/services/loginAttempts.ts).
ALTER TABLE `users` ADD `session_keep_id` text;--> statement-breakpoint
ALTER TABLE `users` ADD `code_lock_level` integer DEFAULT 0 NOT NULL;