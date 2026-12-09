-- „Mitarbeiter freischalten“ for a PDF observation (as form_editors for a Bogen): who Leitung or Träger unlocked to
-- fill this one PDF further at the tablet. Starts empty; goes with the PDF and with the employee.
CREATE TABLE `child_form_pdf_editors` (
	`pdf_id` integer NOT NULL,
	`employee_id` integer NOT NULL,
	`granted_at` text NOT NULL,
	`granted_by` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`pdf_id`, `employee_id`),
	FOREIGN KEY (`pdf_id`) REFERENCES `child_form_pdfs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `child_form_pdf_editors_employee` ON `child_form_pdf_editors` (`employee_id`);