CREATE TABLE "ord_ticket_counter" (
	"organization_id" text NOT NULL,
	"branch_id" text NOT NULL,
	"business_day" date NOT NULL,
	"last_number" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ord_ticket_counter_organization_id_branch_id_business_day_pk" PRIMARY KEY("organization_id","branch_id","business_day")
);
--> statement-breakpoint
-- Carry on from the numbers already handed out on deploy day instead of restarting at 1 and
-- calling two tickets by the same number. Reads two days of tickets (ACCESS SHARE only, which
-- blocks nothing) and writes one small row per branch per day into the new table.
-- `created_at` was written by now() in the session's timezone, so it is read back through that
-- timezone before taking the date in Asia/Kolkata - the catalogue's default branch timezone
-- and the one the service falls back to.
INSERT INTO "ord_ticket_counter" ("organization_id", "branch_id", "business_day", "last_number")
SELECT
	"organization_id",
	"branch_id",
	("created_at"::timestamptz AT TIME ZONE 'Asia/Kolkata')::date,
	max("ticket_number")
FROM "ord_kitchen_ticket"
WHERE "created_at" >= now()::timestamp - interval '2 days'
GROUP BY 1, 2, 3
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Last, so the ACCESS EXCLUSIVE lock it takes on ord_order is held only from here to commit.
-- A nullable column with no default is a catalogue change: no rewrite, no scan.
ALTER TABLE "ord_order" ADD COLUMN "place_kind" text;
