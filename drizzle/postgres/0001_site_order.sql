ALTER TABLE "sites" ADD COLUMN "sort_order" integer;--> statement-breakpoint
UPDATE sites SET sort_order = id WHERE is_approved = true;
