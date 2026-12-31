ALTER TABLE `sites` ADD `sort_order` integer;--> statement-breakpoint
UPDATE sites SET sort_order = id WHERE is_approved = true;
