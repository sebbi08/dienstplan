-- „Geschlecht“ in the child's master data (Mädchen / Junge; approved 2026-12-28): null = keine Angabe, which every existing
-- record keeps. The Betreuungskosten-Bescheinigung names the child by it (Tochter / Sohn / Kind).
ALTER TABLE `children` ADD `gender` text;
