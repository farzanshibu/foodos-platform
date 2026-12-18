ALTER TABLE "ord_order" ADD COLUMN "tip_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ord_order" ADD COLUMN "serve_timing" text DEFAULT 'asap' NOT NULL;