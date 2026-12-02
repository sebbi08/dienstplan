-- A Schließzeit in „Schließtag“ mode may be a Pflichttermin („Ist ein Pflichttermin“): the Termin made from it names the
-- closure (at most one per closure). The service deletes the Termin before the closure; should a closure go otherwise,
-- the Termin stays as an ordinary one. Existing Termine belong to no closure.
ALTER TABLE `calendar_events` ADD `closure_id` integer REFERENCES closures(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_events_closure` ON `calendar_events` (`closure_id`);
