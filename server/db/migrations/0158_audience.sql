-- „Wer sieht …?“ as checkboxes (shared/domain/audience.ts): Leitung, Gruppenleitung, Mitarbeitende, Tablet; the Träger
-- always. The new `audience` column holds the canonical comma list; the three levels are mapped so that every role sees
-- exactly what it saw before: 'all' → all four, 'managers' (Leitung und Träger) → Leitung, 'provider' → '' (nur Träger).
-- The old `visibility` columns (and sign_requests.source_visibility) stay for a rollback but are no longer read or
-- written (docs/BETRIEB.md). „Auch am Tablet“ on the Termine: on for every existing one, so the tablet keeps seeing them.
ALTER TABLE `calendar_events` ADD `on_tablet` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `contact_categories` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `contacts` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `facility_notes` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge_categories` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge_entries` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `print_templates` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
ALTER TABLE `sign_requests` ADD `source_audience` text;--> statement-breakpoint
ALTER TABLE `template_categories` ADD `audience` text DEFAULT 'admin,group_lead,staff,tablet' NOT NULL;--> statement-breakpoint
UPDATE `contact_categories` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `contacts` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `facility_notes` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `knowledge_categories` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `knowledge_entries` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `print_templates` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `template_categories` SET `audience` = CASE `visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END;--> statement-breakpoint
UPDATE `sign_requests` SET `source_audience` = CASE `source_visibility` WHEN 'managers' THEN 'admin' WHEN 'provider' THEN '' ELSE 'admin,group_lead,staff,tablet' END WHERE `source_visibility` IS NOT NULL;
