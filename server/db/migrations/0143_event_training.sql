-- Pflichttermin as Fortbildung: an appointment may put a plan entry „Fortbildung“ for each participant on each of its days
-- (plan_training) and let these entries credit their whole time (training_full_credit). An entry names the appointment
-- it was made from (null = entered by hand; the appointment deleted otherwise → the entry stays, as entered by hand) and
-- may credit its whole time instead of the daily target (full_credit, „volle Dauer anrechnen“). Off for everything so far.
-- drizzle-kit leaves the ON DELETE of an added column out; added by hand.
ALTER TABLE `calendar_events` ADD `plan_training` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `training_full_credit` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `entries` ADD `full_credit` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `entries` ADD `calendar_event_id` integer REFERENCES calendar_events(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `entries_calendar_event` ON `entries` (`calendar_event_id`);
