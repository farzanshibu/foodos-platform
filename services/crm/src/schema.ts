/**
 * SOT: crm-schema, customer-table, review-table, promotion-table, loyalty-table,
 *      order-visit-table
 * WHAT   Every table the crm service owns: diners, what they thought, what they saved and
 *        what keeps them coming back.
 * WHY    Everything here is downstream of an order, so nothing here sets a price. A promotion
 *        declares a rule; the catalogue applies it when it prices a cart.
 * NOTE   organization_id is a plain column, not a foreign key. A customer row is per tenant on
 *        purpose: two restaurants knowing the same phone number are two relationships, and
 *        merging them would be a cross-tenant read wearing a helpful hat.
 * WHERE  services/crm/src/*.service.ts
 */
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const money = (name: string) => bigint(name, { mode: "number" });

export const customer = pgTable(
  "crm_customer",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name"),
    phone: text("phone"),
    email: text("email"),
    /**
     * Maintained by the order consumer (order-consumer.ts), so a profile is never a live join
     * across services. Each completed order adds to these exactly once - see `orderVisit`.
     * Spend is the order's total less its tip.
     */
    totalOrders: integer("total_orders").default(0).notNull(),
    totalSpendPaise: money("total_spend_paise").default(0).notNull(),
    lastVisitAt: timestamp("last_visit_at"),
    favouriteItems: jsonb("favourite_items").default([]).notNull(),
    reviewCount: integer("review_count").default(0).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("crm_customer_org_phone_idx").on(table.organizationId, table.phone),
    index("crm_customer_org_spend_idx").on(table.organizationId, table.totalSpendPaise),
    index("crm_customer_org_visit_idx").on(table.organizationId, table.lastVisitAt),
    /** The customer list's default order (most recent first), which nothing else could serve. */
    index("crm_customer_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export const review = pgTable(
  "crm_review",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    branchId: text("branch_id"),
    orderId: text("order_id"),
    customerId: text("customer_id").references(() => customer.id, { onDelete: "set null" }),
    authorName: text("author_name"),
    food: smallint("food").notNull(),
    service: smallint("service").notNull(),
    ambience: smallint("ambience").notNull(),
    value: smallint("value").notNull(),
    /** The mean of the four, computed once here so no two screens round it differently. */
    overall: numeric("overall", { precision: 3, scale: 2 }).notNull(),
    body: text("body"),
    status: text("status").default("published").notNull(),
    reply: text("reply"),
    repliedAt: timestamp("replied_at"),
    flagReason: text("flag_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("crm_review_org_idx").on(table.organizationId, table.restaurantId, table.status),
    /** One review per order: an invitation to rate is not an invitation to rate repeatedly. */
    uniqueIndex("crm_review_order_idx").on(table.orderId),
  ],
);

export const favorite = pgTable(
  "crm_favorite",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    customerId: text("customer_id"),
    sessionId: text("session_id"),
    kind: text("kind").notNull(),
    targetId: text("target_id").notNull(),
    name: text("name").notNull(),
    imageUrl: text("image_url"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("crm_favorite_owner_idx").on(table.organizationId, table.customerId),
    /**
     * What a guest's favourites are actually read by: their session, newest first. The index
     * above is on the customer column, which no read filters on.
     */
    index("crm_favorite_session_idx").on(table.organizationId, table.sessionId, table.createdAt),
    /**
     * One favourite per owner per target, so a double tap on a heart cannot save it twice.
     * A null session (staff) is distinct from every other null, so staff rows are not held to
     * this; the handler's lookup covers them, without a race guarantee nobody needs there.
     */
    uniqueIndex("crm_favorite_owner_target_idx").on(
      table.organizationId,
      table.sessionId,
      table.kind,
      table.targetId,
    ),
  ],
);

export const promotion = pgTable(
  "crm_promotion",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type").notNull(),
    percentage: numeric("percentage", { precision: 5, scale: 2 }),
    amountPaise: money("amount_paise"),
    freeItemId: text("free_item_id"),
    minimumOrderPaise: money("minimum_order_paise"),
    itemIds: text("item_ids").array().default([]).notNull(),
    categoryIds: text("category_ids").array().default([]).notNull(),
    comboIds: text("combo_ids").array().default([]).notNull(),
    branchIds: text("branch_ids").array().default([]).notNull(),
    daysOfWeek: smallint("days_of_week").array().default([]).notNull(),
    startTime: time("start_time"),
    endTime: time("end_time"),
    audience: text("audience").default("everyone").notNull(),
    maxRedemptions: integer("max_redemptions"),
    maxRedemptionsPerCustomer: integer("max_redemptions_per_customer"),
    startsAt: timestamp("starts_at"),
    endsAt: timestamp("ends_at"),
    isActive: boolean("is_active").default(true).notNull(),
    redemptionCount: integer("redemption_count").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("crm_promotion_org_idx").on(table.organizationId, table.restaurantId)],
);

export const coupon = pgTable(
  "crm_coupon",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    promotionId: text("promotion_id")
      .notNull()
      .references(() => promotion.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    redemptionCount: integer("redemption_count").default(0).notNull(),
    maxRedemptions: integer("max_redemptions"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("crm_coupon_org_code_idx").on(table.organizationId, table.code),
    /** A promotion's coupons, and the cascade when a promotion is deleted. */
    index("crm_coupon_promotion_idx").on(table.promotionId),
  ],
);

export const loyaltyProgramme = pgTable(
  "crm_loyalty_programme",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    name: text("name").notNull(),
    pointsPerHundred: integer("points_per_hundred").default(10).notNull(),
    redeemPaisePerPoint: integer("redeem_paise_per_point").default(10).notNull(),
    minimumRedeemPoints: integer("minimum_redeem_points").default(100).notNull(),
    expiryDays: integer("expiry_days"),
    tiers: jsonb("tiers").default([]).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("crm_loyalty_org_restaurant_idx").on(table.organizationId, table.restaurantId),
  ],
);

/**
 * A ledger, not a balance. The balance is what this sums to, which is the only version of a
 * balance that can be explained to the person holding it - and the only one an adjustment
 * cannot quietly overwrite.
 */
export const loyaltyTransaction = pgTable(
  "crm_loyalty_transaction",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    /** Negative for a redemption or a correction. */
    points: integer("points").notNull(),
    orderId: text("order_id"),
    description: text("description"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("crm_loyalty_tx_customer_idx").on(table.customerId, table.createdAt)],
);

/**
 * Every order this service has counted towards a diner, one row each.
 *
 * This is the idempotency key for the whole order consumer. An event arrives at least once,
 * so the consumer inserts here first and only touches a diner's totals or posts points when
 * the insert actually happened - a redelivered event finds the row and changes nothing. The
 * same row is what a refund reverses: `reversed_at` is set once, under a row lock, so points
 * and spend are taken back exactly once too. A reversed row is never counted again.
 *
 * A part refund takes back a share without ending the visit. `refunded_paise` is the refunded
 * total the row was last brought in line with, and `reversed_*` what has been taken back so
 * far, so a redelivered refund finds nothing new to take and a later full reversal takes only
 * what is left (visit-rules.ts `refundStep`).
 *
 * `customer_id` is deliberately not a foreign key. Deleting a diner must not delete the
 * record that their orders were already counted, or the next redelivery would count them
 * again under a brand-new profile.
 */
export const orderVisit = pgTable(
  "crm_order_visit",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    orderId: text("order_id").notNull(),
    customerId: text("customer_id").notNull(),
    /** What was added to the diner's spend, kept so a reversal takes back the same figure. */
    spendPaise: money("spend_paise").notNull(),
    /** The points the `earn` entry posted, zero when there was no programme to earn under. */
    earnedPoints: integer("earned_points").default(0).notNull(),
    /** The order's refunded total as of the last refund this row took into account. */
    refundedPaise: money("refunded_paise").default(0).notNull(),
    /** Points taken back so far - by part refunds, and the rest by a full reversal. */
    reversedPoints: integer("reversed_points").default(0).notNull(),
    /** Spend taken back so far, the same way. */
    reversedSpendPaise: money("reversed_spend_paise").default(0).notNull(),
    visitedAt: timestamp("visited_at").notNull(),
    reversedAt: timestamp("reversed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("crm_order_visit_order_idx").on(table.organizationId, table.orderId),
    index("crm_order_visit_customer_idx").on(table.organizationId, table.customerId),
  ],
);

export type CustomerRow = typeof customer.$inferSelect;
export type ReviewRow = typeof review.$inferSelect;
export type FavoriteRow = typeof favorite.$inferSelect;
export type PromotionRow = typeof promotion.$inferSelect;
export type CouponRow = typeof coupon.$inferSelect;
export type LoyaltyProgrammeRow = typeof loyaltyProgramme.$inferSelect;
export type LoyaltyTransactionRow = typeof loyaltyTransaction.$inferSelect;
export type OrderVisitRow = typeof orderVisit.$inferSelect;
