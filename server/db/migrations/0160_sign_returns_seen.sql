-- „Zurückgekommen“ for the senders of requests to sign (signRequests.manage): until when each account has seen the
-- returned requests (signed or declined). Every existing account starts now, so nobody is greeted with every old return;
-- a new account gets the time of its creation (schema.ts $defaultFn), the ISO format of toISOString().
ALTER TABLE `users` ADD `sign_returns_seen_at` text;--> statement-breakpoint
UPDATE `users` SET `sign_returns_seen_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
