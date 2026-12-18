/**
 * SOT: crm-handlers, customer-handlers, review-handlers, favorite-handlers
 * WHAT   Business rules for diners, what they thought, and what they saved.
 * WHY    Two rules carry this file. A diner is matched on phone rather than created twice,
 *        because the same person scanning two tables is one relationship - and on the
 *        normalised phone, because the same person typing their number two ways is too. And a review's
 *        ratings are written once and never edited - only the restaurant's reply can change.
 * HOW    Where a guest and staff share an operation, the guest is narrowed by the rules in
 *        crm-rules.ts: a guest's favourites are their session's, and naming yourself at
 *        checkout neither reveals nor rewrites a diner somebody else already is.
 * WHERE  services/crm/src/crm.service.ts, services/crm/src/crm-rules.ts
 */
import "server-only";

import { ServiceError } from "@foodos/contracts";
import { handlerFor } from "@foodos/core";

import {
  customerService,
  favoriteService,
  isUniqueViolation,
  loyaltyService,
  reviewService,
} from "./crm.service";
import { favoriteOwner, guestCustomerView, identifyWrite, phoneKey } from "./crm-rules";
import type { CustomerRow, FavoriteRow, ReviewRow } from "./schema";

const SEGMENTS = ["new", "returning", "vip", "inactive", "high_value"] as const;
type Segment = (typeof SEGMENTS)[number];

const REVIEW_STATUSES = ["pending", "published", "flagged", "removed"] as const;
type ReviewStatus = (typeof REVIEW_STATUSES)[number];

const asReviewStatus = (value: string): ReviewStatus =>
  REVIEW_STATUSES.find((candidate) => candidate === value) ?? "published";

const set = <T>(value: T | undefined, key: string): Record<string, T> =>
  value === undefined ? {} : { [key]: value };

const DAY_MS = 24 * 60 * 60 * 1000;

const phoneTaken = () =>
  new ServiceError("CONFLICT", "Another customer already has this phone number.");

/**
 * Segments are derived, never stored. A stored segment is a segment that is wrong the moment
 * somebody orders again, and every screen that reads it would be wrong with it.
 */
function segmentOf(row: CustomerRow, now: number): Segment {
  const sinceVisit =
    row.lastVisitAt === null ? Number.POSITIVE_INFINITY : now - row.lastVisitAt.getTime();
  if (sinceVisit > 90 * DAY_MS) return "inactive";
  if (row.totalOrders >= 20 && row.totalSpendPaise >= 5_000_000) return "vip";
  if (row.totalSpendPaise >= 2_000_000) return "high_value";
  if (row.totalOrders <= 1) return "new";
  return "returning";
}

function readFavouriteItems(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const fields: ReadonlyMap<string, unknown> =
      typeof entry === "object" && entry !== null ? new Map(Object.entries(entry)) : new Map();
    const itemId = fields.get("itemId");
    const name = fields.get("name");
    const count = fields.get("count");
    return typeof itemId === "string" && typeof name === "string" && typeof count === "number"
      ? [{ itemId, name, count }]
      : [];
  });
}

function toCustomerDto(row: CustomerRow, loyaltyPoints: number, now: number) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    totalOrders: row.totalOrders,
    totalSpendPaise: row.totalSpendPaise,
    averageOrderPaise:
      row.totalOrders === 0 ? 0 : Math.round(row.totalSpendPaise / row.totalOrders),
    lastVisitAt: row.lastVisitAt,
    segment: segmentOf(row, now),
    favouriteItems: readFavouriteItems(row.favouriteItems),
    reviewCount: row.reviewCount,
    loyaltyPoints,
    notes: row.notes,
    createdAt: row.createdAt,
  };
}

const toReviewDto = (row: ReviewRow) => ({
  id: row.id,
  restaurantId: row.restaurantId,
  branchId: row.branchId,
  orderId: row.orderId,
  customerId: row.customerId,
  authorName: row.authorName,
  food: row.food,
  service: row.service,
  ambience: row.ambience,
  value: row.value,
  overall: Number(row.overall),
  body: row.body,
  status: asReviewStatus(row.status),
  reply: row.reply,
  repliedAt: row.repliedAt,
  flagReason: row.flagReason,
  createdAt: row.createdAt,
});

const toFavoriteDto = (row: FavoriteRow) => ({
  id: row.id,
  kind: row.kind === "item" ? ("item" as const) : ("restaurant" as const),
  targetId: row.targetId,
  name: row.name,
  imageUrl: row.imageUrl,
  createdAt: row.createdAt,
});

export const customerHandlers = [
  handlerFor("customer", "read", async ({ ctx, input }) => {
    const page = await customerService.list({
      organizationId: ctx.orgId,
      limit: input.limit,
      cursor: input.cursor ?? null,
      sort: input.sort,
      ...set(input.id, "id"),
      ...set(input.search, "search"),
    });
    const balances = await loyaltyService.balances({
      organizationId: ctx.orgId,
      customerIds: page.items.map((row) => row.id),
    });
    const now = Date.now();
    const items = page.items.map((row) => toCustomerDto(row, balances.get(row.id) ?? 0, now));
    return {
      items:
        input.segment === undefined ? items : items.filter((row) => row.segment === input.segment),
      nextCursor: page.nextCursor,
    };
  }),

  /**
   * A guest naming themselves at checkout. Matched on phone, because scanning a second table
   * next month is the same person and a restaurant that sees two of them learns nothing. The
   * phone is matched normalised (`phoneKey`), so "09876543210" finds "+919876543210".
   *
   * The phone is a claim, not a proof, so a guest's match is read-only and their reply holds
   * only what they sent - see `identifyWrite` and `guestCustomerView`. Staff, who can see who
   * is standing at the till, still correct the record and get the whole profile back.
   *
   * Two identical identifies at once both find nobody; the unique index lets one create win,
   * and the other is decided again against the winner instead of failing.
   */
  handlerFor("customer", "create", async ({ ctx, input }) => {
    const phone = phoneKey(input.phone);
    const holder = () =>
      phone === null
        ? Promise.resolve(null)
        : customerService.byPhone({ organizationId: ctx.orgId, phone });

    const identify = (existing: CustomerRow | null): Promise<CustomerRow | null> => {
      const write = identifyWrite(ctx, existing, input);
      if (write.kind === "create") {
        return customerService.create({
          id: crypto.randomUUID(),
          organizationId: ctx.orgId,
          name: input.name,
          phone,
          email: input.email ?? null,
        });
      }
      if (write.kind === "update" && existing !== null) {
        return customerService.update({
          organizationId: ctx.orgId,
          id: existing.id,
          patch: write.patch,
        });
      }
      return Promise.resolve(existing);
    };

    const row = (await identify(await holder())) ?? (await identify(await holder()));

    if (row === null) throw new ServiceError("INTERNAL", "The customer was not saved.");
    if (ctx.role === "guest") return guestCustomerView(row, input, new Date());
    return toCustomerDto(
      row,
      await loyaltyService.balance({ organizationId: ctx.orgId, customerId: row.id }),
      Date.now(),
    );
  }),

  /**
   * A phone is stored normalised, and one number is one diner: moving a diner onto a number
   * somebody else already holds is refused rather than leaving two profiles to share it.
   */
  handlerFor("customer", "update", async ({ ctx, input }) => {
    const phone = input.phone == null ? null : phoneKey(input.phone);
    if (phone !== null) {
      const holder = await customerService.byPhone({ organizationId: ctx.orgId, phone });
      if (holder !== null && holder.id !== input.id) throw phoneTaken();
    }
    const updated = await customerService
      .update({
        organizationId: ctx.orgId,
        id: input.id,
        patch: {
          ...set(input.name, "name"),
          ...(input.phone === undefined ? {} : { phone }),
          ...set(input.email, "email"),
          ...set(input.notes, "notes"),
        },
      })
      .catch((error: unknown) => {
        /** The same clash, lost to a write that landed between the check and this one. */
        throw isUniqueViolation(error) ? phoneTaken() : error;
      });
    if (updated === null) throw new ServiceError("NOT_FOUND", "Customer not found.");
    return toCustomerDto(
      updated,
      await loyaltyService.balance({ organizationId: ctx.orgId, customerId: updated.id }),
      Date.now(),
    );
  }),

  handlerFor("customer", "delete", async ({ ctx, input }) => {
    const removed = await customerService.remove({ organizationId: ctx.orgId, id: input.id });
    if (removed === null) throw new ServiceError("NOT_FOUND", "Customer not found.");
    return removed;
  }),
];

export const reviewHandlers = [
  handlerFor("review", "read", async ({ ctx, input }) => {
    const page = await reviewService.list({
      organizationId: ctx.orgId,
      limit: input.limit,
      cursor: input.cursor ?? null,
      ...set(input.id, "id"),
      ...set(input.restaurantId, "restaurantId"),
      ...set(input.branchId, "branchId"),
      ...set(input.minOverall, "minOverall"),
      /** A guest only ever sees what has been published. */
      ...(ctx.role === "guest" ? { status: "published" } : set(input.status, "status")),
    });
    const items = page.items.map(toReviewDto);
    return {
      items: input.withReplyOnly ? items.filter((row) => row.reply !== null) : items,
      nextCursor: page.nextCursor,
    };
  }),

  handlerFor("review", "create", async ({ ctx, input }) => {
    if (input.orderId != null) {
      const already = await reviewService.byOrder({
        organizationId: ctx.orgId,
        orderId: input.orderId,
      });
      if (already !== null) {
        throw new ServiceError("CONFLICT", "This order has already been reviewed. Thank you!");
      }
    }

    /** Computed once, here, so no screen rounds the average differently from another. */
    const overall = (input.food + input.service + input.ambience + input.value) / 4;

    const created = await reviewService.create({
      id: crypto.randomUUID(),
      organizationId: ctx.orgId,
      restaurantId: input.restaurantId,
      branchId: input.branchId ?? null,
      orderId: input.orderId ?? null,
      authorName: input.authorName ?? null,
      food: input.food,
      service: input.service,
      ambience: input.ambience,
      value: input.value,
      overall: overall.toFixed(2),
      body: input.body ?? null,
    });
    if (created === null) throw new ServiceError("INTERNAL", "The review was not saved.");
    return toReviewDto(created);
  }),

  /** The reply, and only the reply. A restaurant does not get to edit what somebody said. */
  handlerFor("review", "update", async ({ ctx, input }) => {
    const updated = await reviewService.update({
      organizationId: ctx.orgId,
      id: input.id,
      patch: { reply: input.reply, repliedAt: new Date() },
    });
    if (updated === null) throw new ServiceError("NOT_FOUND", "Review not found.");
    return toReviewDto(updated);
  }),

  handlerFor("review", "delete", async ({ ctx, input }) => {
    const removed = await reviewService.remove({ organizationId: ctx.orgId, id: input.id });
    if (removed === null) throw new ServiceError("NOT_FOUND", "Review not found.");
    return removed;
  }),

  /**
   * Flagging hides a review from guests and puts it in front of platform moderation. A
   * restaurant cannot remove criticism on its own - that is the whole point of the queue.
   */
  handlerFor("review", "manage", async ({ ctx, input }) => {
    const updated = await reviewService.update({
      organizationId: ctx.orgId,
      id: input.id,
      patch:
        input.action === "flag"
          ? { status: "flagged", flagReason: input.reason }
          : { status: "published", flagReason: null },
    });
    if (updated === null) throw new ServiceError("NOT_FOUND", "Review not found.");
    return toReviewDto(updated);
  }),
];

export const favoriteHandlers = [
  handlerFor("favorite", "read", async ({ ctx, input }) => {
    const page = await favoriteService.list({
      organizationId: ctx.orgId,
      limit: input.limit,
      cursor: input.cursor ?? null,
      owner: favoriteOwner(ctx),
      ...set(input.kind, "kind"),
    });
    return { items: page.items.map(toFavoriteDto), nextCursor: page.nextCursor };
  }),

  /**
   * Saving something already saved hands back the row that exists rather than a second one,
   * so a double tap on a heart is one favourite. The unique index on owner + kind + target is
   * what makes that true under a race; the lookup first just saves the insert most of the time.
   */
  handlerFor("favorite", "create", async ({ ctx, input }) => {
    const key = {
      organizationId: ctx.orgId,
      owner: favoriteOwner(ctx),
      kind: input.kind,
      targetId: input.targetId,
    };
    const already = await favoriteService.find(key);
    if (already !== null) return toFavoriteDto(already);

    const created = await favoriteService.create({
      id: crypto.randomUUID(),
      organizationId: ctx.orgId,
      sessionId: key.owner,
      kind: input.kind,
      targetId: input.targetId,
      name: "",
    });
    /** Null when a second tap won the race between the lookup and the insert: theirs is ours. */
    const saved = created ?? (await favoriteService.find(key));
    if (saved === null) throw new ServiceError("INTERNAL", "The favourite was not saved.");
    return toFavoriteDto(saved);
  }),

  /**
   * A guest removes their own favourite and nobody else's. Somebody else's id answers
   * NOT_FOUND, the same as an id that never existed, so probing ids learns nothing.
   */
  handlerFor("favorite", "delete", async ({ ctx, input }) => {
    const removed = await favoriteService.remove({
      organizationId: ctx.orgId,
      id: input.id,
      owner: favoriteOwner(ctx),
    });
    if (removed === null) throw new ServiceError("NOT_FOUND", "Favourite not found.");
    return removed;
  }),
];
