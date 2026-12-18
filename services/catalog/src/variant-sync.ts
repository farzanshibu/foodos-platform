/**
 * SOT: variant-sync-plan, variant-in-place-update, variant-identity
 * WHAT   Decides how a dish's stored variants become the list the editor sent: which rows are
 *        kept and updated in place, which are new, and which were removed.
 * WHY    Variants used to be deleted and re-inserted on every save. A combo choice names a
 *        variant by id with ON DELETE CASCADE, so saving a dish - even with its sizes untouched -
 *        silently deleted every combo choice that offered one of them. Keeping the row keeps
 *        every reference to it; only a variant the editor actually took out is removed.
 * HOW    Matched on id, which the contract already sends: the editor loads each variant with
 *        its id and sends it back, and a variant it added has none. Name and position are not
 *        used - renaming "Large" to "Grande" is an edit to the same size, not a new one. An id
 *        that is not one of THIS dish's variants is treated as new and given a fresh id, so the
 *        client never chooses a primary key. The same id twice is refused rather than guessed.
 *        Pure, so it is asserted without a database.
 * WHERE  services/catalog/src/menu.service.ts, tests/catalog-variant-sync.test.ts
 */

export type VariantSyncPlan =
  | { readonly ok: false; readonly repeated: string }
  | {
      readonly ok: true;
      /** The id each wanted row will have, in the order the rows were given. */
      readonly ids: readonly string[];
      /** Which of those ids already exist and are updated in place, rather than inserted. */
      readonly kept: ReadonlySet<string>;
      /** Stored variants the list no longer names. */
      readonly removed: readonly string[];
    };

export function planVariantSync(args: {
  current: readonly string[];
  wanted: ReadonlyArray<string | undefined>;
  freshId: () => string;
}): VariantSyncPlan {
  const stored = new Set(args.current);
  const kept = new Set<string>();
  const ids: string[] = [];
  for (const id of args.wanted) {
    if (id === undefined || !stored.has(id)) {
      ids.push(args.freshId());
      continue;
    }
    if (kept.has(id)) return { ok: false, repeated: id };
    kept.add(id);
    ids.push(id);
  }
  return { ok: true, ids, kept, removed: args.current.filter((id) => !kept.has(id)) };
}
