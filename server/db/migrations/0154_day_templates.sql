-- Tagesvorlagen (day templates, e.g. the monthly Teamsitzung day): a template is a week (Monday–Sunday, as before;
-- every existing template keeps 'week') or one day ('day', its entries and Info 1 / Info 2 on weekday 0). Same tables,
-- same unique name per facility.
ALTER TABLE `week_templates` ADD `kind` text DEFAULT 'week' NOT NULL;
