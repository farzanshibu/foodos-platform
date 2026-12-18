-- One diner per phone number, and the columns a part refund is tracked in.
--
-- Stored as typed, "+919876543210", "919876543210", "09876543210" and "9876543210" were four
-- diners in one restaurant, each holding part of one person's visits and points. This file
-- rewrites every crm_customer.phone the way normalizePhone (packages/contracts/src/phone.ts)
-- writes it, and first merges the diners of one organisation whose phones turn out to be the
-- same number - rewriting before merging would trip the unique (organization_id, phone)
-- index half-way through. The rules are services/crm/src/customer-merge.ts.
--
-- pg_temp.crm_normalize_phone is normalizePhone branch for branch, and pg_temp.crm_phone_key
-- is crm-rules.ts phoneKey (no digit, no phone: stored as NULL, so diners who typed a dash do
-- not all become one). tests/crm-phone-sql.test.ts runs both against the TypeScript over the
-- same vectors on a real Postgres. Change one side, change the other.
--
-- Everything here runs in the migrator's one transaction. Locks: row locks on the
-- crm_customer rows rewritten or merged and on the ledger, visit, review and favourite rows
-- moved; ACCESS EXCLUSIVE on crm_order_visit for the column adds at the end, which are
-- metadata-only on Postgres 11+ (constant defaults, no table rewrite).
CREATE FUNCTION pg_temp.crm_normalize_phone(raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE
    WHEN parts.digits = '' THEN ''
    WHEN left(parts.trimmed, 1) = '+' THEN '+' || parts.digits
    WHEN left(parts.digits, 2) = '00' THEN '+' || substr(parts.digits, 3)
    WHEN length(parts.digits) = 10 THEN '+91' || parts.digits
    WHEN length(parts.digits) = 11 AND left(parts.digits, 1) = '0'
      THEN '+91' || substr(parts.digits, 2)
    WHEN length(parts.digits) = 12 AND left(parts.digits, 2) = '91' THEN '+' || parts.digits
    ELSE parts.digits
  END
  FROM (
    SELECT
      -- String.prototype.trim's whitespace, leading side only: all that startsWith("+") reads.
      regexp_replace(
        raw,
        '^[ \t\n\v\f\r   -     　﻿]+',
        ''
      ) AS trimmed,
      regexp_replace(raw, '[^0-9]', '', 'g') AS digits
  ) AS parts
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.crm_phone_key(raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN normalised ~ '[0-9]' THEN normalised END
  FROM (SELECT pg_temp.crm_normalize_phone(raw) AS normalised) AS parts
$$;
--> statement-breakpoint
-- Every diner who is not the oldest holder of their normalised phone in their organisation,
-- beside the one they merge into. Oldest by created_at, then id in byte order, so a tie still
-- has exactly one answer.
CREATE TEMP TABLE crm_customer_merge AS
SELECT ranked.id AS merged_id, ranked.keeper_id
FROM (
  SELECT
    keyed.id,
    first_value(keyed.id) OVER (
      PARTITION BY keyed.organization_id, keyed.phone
      ORDER BY keyed.created_at, keyed.id COLLATE "C"
    ) AS keeper_id
  FROM (
    SELECT id, organization_id, created_at, pg_temp.crm_phone_key(phone) AS phone
    FROM crm_customer
    WHERE phone IS NOT NULL
  ) AS keyed
  WHERE keyed.phone IS NOT NULL
) AS ranked
WHERE ranked.id <> ranked.keeper_id;
--> statement-breakpoint
-- Fold the merged diners into the keeper: counts and spend add up, the last visit is the
-- latest, and name, email and notes are the oldest anybody gave (the keeper's own first).
UPDATE crm_customer AS keeper
SET
  total_orders = keeper.total_orders + folded.total_orders,
  total_spend_paise = keeper.total_spend_paise + folded.total_spend_paise,
  last_visit_at = greatest(keeper.last_visit_at, folded.last_visit_at),
  name = coalesce(keeper.name, folded.name),
  email = coalesce(keeper.email, folded.email),
  notes = coalesce(keeper.notes, folded.notes),
  favourite_items = CASE
    WHEN keeper.favourite_items = '[]'::jsonb
      THEN coalesce(folded.favourite_items, keeper.favourite_items)
    ELSE keeper.favourite_items
  END,
  updated_at = now()
FROM (
  SELECT
    link.keeper_id,
    sum(merged.total_orders) AS total_orders,
    sum(merged.total_spend_paise) AS total_spend_paise,
    max(merged.last_visit_at) AS last_visit_at,
    (array_agg(merged.name ORDER BY merged.created_at, merged.id COLLATE "C")
      FILTER (WHERE merged.name IS NOT NULL))[1] AS name,
    (array_agg(merged.email ORDER BY merged.created_at, merged.id COLLATE "C")
      FILTER (WHERE merged.email IS NOT NULL))[1] AS email,
    (array_agg(merged.notes ORDER BY merged.created_at, merged.id COLLATE "C")
      FILTER (WHERE merged.notes IS NOT NULL))[1] AS notes,
    (array_agg(merged.favourite_items ORDER BY merged.created_at, merged.id COLLATE "C")
      FILTER (WHERE merged.favourite_items <> '[]'::jsonb))[1] AS favourite_items
  FROM crm_customer_merge AS link
  JOIN crm_customer AS merged ON merged.id = link.merged_id
  GROUP BY link.keeper_id
) AS folded
WHERE keeper.id = folded.keeper_id;
--> statement-breakpoint
-- Everything that names a merged diner now names the keeper. The ledger first: its foreign
-- key cascades, so deleting a diner before moving it would delete their points.
UPDATE crm_loyalty_transaction AS entry
SET customer_id = link.keeper_id
FROM crm_customer_merge AS link
WHERE entry.customer_id = link.merged_id;
--> statement-breakpoint
UPDATE crm_order_visit AS visit
SET customer_id = link.keeper_id
FROM crm_customer_merge AS link
WHERE visit.customer_id = link.merged_id;
--> statement-breakpoint
UPDATE crm_review AS review
SET customer_id = link.keeper_id
FROM crm_customer_merge AS link
WHERE review.customer_id = link.merged_id;
--> statement-breakpoint
UPDATE crm_favorite AS favourite
SET customer_id = link.keeper_id
FROM crm_customer_merge AS link
WHERE favourite.customer_id = link.merged_id;
--> statement-breakpoint
-- The review count is derived from the reviews, so the keeper's is recounted from the ones
-- it now holds rather than added up.
UPDATE crm_customer AS keeper
SET review_count = (
  SELECT count(*) FROM crm_review AS review WHERE review.customer_id = keeper.id
)
WHERE keeper.id IN (SELECT keeper_id FROM crm_customer_merge);
--> statement-breakpoint
DELETE FROM crm_customer AS merged
USING crm_customer_merge AS link
WHERE merged.id = link.merged_id;
--> statement-breakpoint
-- Every phone in its one form. Cannot collide now: two rows whose keys match were merged
-- above, and a key is its own key, so no row's old spelling is another row's new one.
UPDATE crm_customer
SET phone = pg_temp.crm_phone_key(phone)
WHERE phone IS DISTINCT FROM pg_temp.crm_phone_key(phone);
--> statement-breakpoint
DROP TABLE crm_customer_merge;
--> statement-breakpoint
DROP FUNCTION pg_temp.crm_phone_key(text);
--> statement-breakpoint
DROP FUNCTION pg_temp.crm_normalize_phone(text);
--> statement-breakpoint
ALTER TABLE "crm_order_visit" ADD COLUMN "refunded_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_order_visit" ADD COLUMN "reversed_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_order_visit" ADD COLUMN "reversed_spend_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A visit reversed before these columns existed gave back everything it held.
UPDATE "crm_order_visit"
SET "reversed_points" = "earned_points", "reversed_spend_paise" = "spend_paise"
WHERE "reversed_at" IS NOT NULL;
