CREATE TABLE "crm_order_visit" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"order_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"spend_paise" bigint NOT NULL,
	"earned_points" integer DEFAULT 0 NOT NULL,
	"visited_at" timestamp NOT NULL,
	"reversed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_order_visit_order_idx" ON "crm_order_visit" USING btree ("organization_id","order_id");--> statement-breakpoint
CREATE INDEX "crm_order_visit_customer_idx" ON "crm_order_visit" USING btree ("organization_id","customer_id");