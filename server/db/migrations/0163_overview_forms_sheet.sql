-- Kinder → Übersicht: the new tab „Beobachtungen“ (last filled observation, all of them, count) for every facility,
-- after its last tab; a facility that already has a tab of that name keeps it as it is, and one that deleted all its
-- tabs on purpose (the overview shows only the hint) stays without.
INSERT INTO `child_overview_sheets`("facility_id", "name", "sort_order", "columns")
SELECT f."id", 'Beobachtungen',
	(SELECT COALESCE(MAX(s."sort_order"), -1) + 1 FROM `child_overview_sheets` s WHERE s."facility_id" = f."id"),
	json_array(
		json_object('type', 'field', 'key', 'lastForm'),
		json_object('type', 'field', 'key', 'allForms'),
		json_object('type', 'field', 'key', 'formCount')
	)
FROM `facilities` f
WHERE NOT EXISTS (SELECT 1 FROM `child_overview_sheets` s WHERE s."facility_id" = f."id" AND s."name" = 'Beobachtungen')
	AND EXISTS (SELECT 1 FROM `child_overview_sheets` s WHERE s."facility_id" = f."id")
ORDER BY f."id";
