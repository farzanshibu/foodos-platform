-- A guest who double-tapped a heart before this index existed holds two identical rows, and
-- the unique index below would refuse to build over them. Keep the oldest of each owner +
-- kind + target and drop the rest. Rows with no session (staff) are left alone: the index
-- treats every null as distinct, so they cannot block it.
DELETE FROM "crm_favorite" AS "dup"
USING "crm_favorite" AS "keep"
WHERE "dup"."organization_id" = "keep"."organization_id"
  AND "dup"."session_id" = "keep"."session_id"
  AND "dup"."kind" = "keep"."kind"
  AND "dup"."target_id" = "keep"."target_id"
  AND ("dup"."created_at", "dup"."id") > ("keep"."created_at", "keep"."id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_favorite_owner_target_idx" ON "crm_favorite" USING btree ("organization_id","session_id","kind","target_id");
