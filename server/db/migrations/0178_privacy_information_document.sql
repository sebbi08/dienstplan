-- Art. 13 DSGVO: the optional document type „Datenschutzinformation erhalten“ (the parents got the Datenschutzinformation,
-- printed from Mehr → Datenschutz & Löschen → Datenschutzhinweise), for every facility that has no type of that name yet:
-- not important, not required, not confidential, after the facility's types. New facilities get it from
-- DEFAULT_DOCUMENT_TYPES (server/db/seed.ts).
INSERT INTO `document_types` (`facility_id`, `name`, `important`, `required`, `confidential_default`, `sort_order`) SELECT `id`, 'Datenschutzinformation erhalten', 0, 0, 0, (SELECT COALESCE(MAX(`sort_order`), -1) + 1 FROM `document_types` WHERE `document_types`.`facility_id` = `facilities`.`id`) FROM `facilities` WHERE NOT EXISTS (SELECT 1 FROM `document_types` WHERE `document_types`.`facility_id` = `facilities`.`id` AND lower(`document_types`.`name`) = lower('Datenschutzinformation erhalten'));
