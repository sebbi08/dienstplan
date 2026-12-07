-- „Gruppenwechsel planen“ per category: the documents not taken over can be chosen one by one. A planned change keeps
-- their ids (null = the whole section, as every existing change), the child the ids of its documents marker (null =
-- the whole section: every required type, as every existing marker).
ALTER TABLE `child_group_changes` ADD `review_document_ids` text;--> statement-breakpoint
ALTER TABLE `children` ADD `documents_review_ids` text;
