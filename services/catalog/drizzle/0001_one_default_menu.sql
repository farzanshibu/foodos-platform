-- At most one default menu per restaurant (cat_menu_one_default_idx).
-- A restaurant may already hold several defaults: two promotions that raced, or the old
-- demotion loop that only looked at a restaurant's first hundred menus. The index cannot
-- build over them, so first keep ONE default per restaurant - the most recently written,
-- because the last promotion is the last write to the menu it promoted (created_at, then id,
-- break ties) - and demote the rest. Locking: the UPDATE row-locks only the demoted menus;
-- CREATE UNIQUE INDEX takes a SHARE lock on cat_menu (reads continue, menu writes wait) for
-- the length of the build, which on a menus table is milliseconds. Not CONCURRENTLY: the
-- migrator runs inside a transaction, where CONCURRENTLY is not allowed.
UPDATE "cat_menu" SET "is_default" = false, "updated_at" = now()
WHERE "is_default"
  AND "id" NOT IN (
    SELECT DISTINCT ON ("restaurant_id") "id"
    FROM "cat_menu"
    WHERE "is_default"
    ORDER BY "restaurant_id", "updated_at" DESC, "created_at" DESC, "id" DESC
  );--> statement-breakpoint
CREATE UNIQUE INDEX "cat_menu_one_default_idx" ON "cat_menu" USING btree ("restaurant_id") WHERE "cat_menu"."is_default";
