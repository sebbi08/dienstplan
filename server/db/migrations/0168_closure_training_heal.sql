-- A Fortbildung with times on a Schließtag keeps the closure booking beside it (decided 2026-12-14). Days from today on
-- where such a Fortbildung entered by hand had replaced the booking are healed once at the next start
-- (server/services/closureTrainingHeal.ts): this marks that run as due; it removes the mark when done.
INSERT INTO `app_settings` (`key`, `value`) VALUES ('heal_closure_training', '1') ON CONFLICT (`key`) DO NOTHING;
