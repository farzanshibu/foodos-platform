-- Whether a request came from a table or a seat, copied from the QR session with its label so
-- the console can say "Seat J12" instead of calling a cinema seat a table. Nullable with no
-- default: rows already written stay NULL (the floor service is not ours to read back from),
-- and the add is metadata-only - a brief ACCESS EXCLUSIVE on req_request, no rewrite.
ALTER TABLE "req_request" ADD COLUMN "place_kind" text;
