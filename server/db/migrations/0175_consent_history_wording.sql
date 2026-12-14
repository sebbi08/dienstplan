-- Einwilligungen nachweisbar, Prüfrunde 1: a change of a consent answer copied on a move to a question worded
-- differently in the new facility (a built-in question matched by its key) keeps the wording the parents answered
-- (`question_text`); null = the text of the question it is filed under. Existing rows stay null.
ALTER TABLE `child_consent_changes` ADD `question_text` text;
