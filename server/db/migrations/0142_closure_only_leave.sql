-- „Urlaub nur an Schließtagen“ per employee: the entitlement of each year is counted from the closure days in „Urlaub“ mode
-- (at least the statutory minimum), nothing carries over (shared/domain/closureOnlyLeave.ts). Off for everyone so far.
ALTER TABLE `employees` ADD `closure_only_leave` integer DEFAULT false NOT NULL;
