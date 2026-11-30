-- „Vertraglicher Urlaubsanspruch“ of „Urlaub nur an Schließtagen“ per person (shared/domain/closureOnlyLeave.ts
-- ClosureOnlyContract): 'tvoed' (by the facility's TVöD switch, or the recorded entitlement when higher – the behaviour so
-- far, so every existing employee keeps it), 'own' (closure_only_contract_days per year) or 'statutory' (only the
-- statutory minimum).
ALTER TABLE `employees` ADD `closure_only_contract` text DEFAULT 'tvoed' NOT NULL;--> statement-breakpoint
ALTER TABLE `employees` ADD `closure_only_contract_days` real;
