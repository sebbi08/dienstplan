-- Pflichtdienste get a mode: 'exact' = „Genau dieser Dienst“ (the duties with exactly this start and end, as before; every
-- existing rule keeps it) or 'span' = „Zeitraum besetzt“ (the staff in the house at every moment of start–end).
ALTER TABLE `coverage_rules` ADD `mode` text DEFAULT 'exact' NOT NULL;
