-- Rewrites every stored guest phone the way normalizePhone (packages/contracts/src/phone.ts)
-- writes a new one, so a diner's earlier orders and their next one carry the same string.
-- Mirrors it branch for branch, in the same order:
--   trim         JS String.prototype.trim strips exactly the characters in the bracket below
--                (ASCII whitespace, NBSP, the Unicode space separators, LS, PS, BOM) - spelled
--                out rather than \s, whose meaning past ASCII depends on the database locale.
--   digits       every character that is not ASCII 0-9 removed, like /[^0-9]/g.
--   ''           nothing left. normalizePhone answers "", which the handlers store as NULL,
--                so NULLIF does the same here.
--   +            the trimmed text starts with + : "+" and the digits.
--   00           the digits start with 00 : "+" and the digits after it.
--   10 digits    a bare national number : "+91" and the digits.
--   0 + 10       a trunk zero and a national number : "+91" and the ten digits.
--   91 + 10      the dialling code without its plus : "+" and the digits.
--   otherwise    the digits alone, never given a country.
-- Only rows whose value changes are written. updated_at is left alone: this is the same
-- number spelled one way, not an edit to the order.
-- Locks: ROW EXCLUSIVE on ord_order plus a row lock on each row it rewrites, held until the
-- migration commits. Reads are never blocked; a concurrent write to one of those rows waits.
-- It runs before 0005's ADD COLUMN on purpose: drizzle applies pending migrations in one
-- transaction, and the ACCESS EXCLUSIVE lock an ADD COLUMN takes would otherwise be held for
-- the whole of this scan.
UPDATE "ord_order" AS "o"
SET "guest_phone" = "n"."normalised"
FROM (
	SELECT
		"d"."id",
		NULLIF(
			CASE
				WHEN "d"."digits" = '' THEN ''
				WHEN "d"."raw" ~ '^[\t\n\v\f\r    -     　﻿]*\+'
					THEN '+' || "d"."digits"
				WHEN "d"."digits" LIKE '00%' THEN '+' || substr("d"."digits", 3)
				WHEN length("d"."digits") = 10 THEN '+91' || "d"."digits"
				WHEN length("d"."digits") = 11 AND "d"."digits" LIKE '0%'
					THEN '+91' || substr("d"."digits", 2)
				WHEN length("d"."digits") = 12 AND "d"."digits" LIKE '91%' THEN '+' || "d"."digits"
				ELSE "d"."digits"
			END,
			''
		) AS "normalised"
	FROM (
		SELECT
			"id",
			"guest_phone" AS "raw",
			regexp_replace("guest_phone", '[^0-9]', '', 'g') AS "digits"
		FROM "ord_order"
		WHERE "guest_phone" IS NOT NULL
	) AS "d"
) AS "n"
WHERE "o"."id" = "n"."id" AND "o"."guest_phone" IS DISTINCT FROM "n"."normalised";
