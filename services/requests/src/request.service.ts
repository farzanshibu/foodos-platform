/**
 * SOT: request-service, request-type-queries, service-request-queries, request-events,
 *      request-transition-tx
 * WHAT   The only code that reads or writes the requests service's tables.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId.
 * HOW    A request and the event that records what happened to it are written together, in
 *        one transaction, or not at all - a request with no "created" event, or a status change
 *        nobody can attribute, is the trail this service exists to keep. A status change only
 *        lands while the row still holds the status the caller checked, so two people pressing
 *        two buttons at once cannot both win. No transaction here spans a call on the bus.
 * WHERE  services/requests/src/*.handlers.ts
 */
import "server-only";

import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";

import { db } from "./db";
import { requestEvent, requestType, serviceRequest } from "./schema";

type Scope = { organizationId: string };

/** What the event trail records about one step, beside the request it belongs to. */
type EventEntry = Omit<
  typeof requestEvent.$inferInsert,
  "id" | "organizationId" | "serviceRequestId"
>;

const OPEN_STATUSES = ["submitted", "acknowledged", "in_progress"];

function paged<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

export const typeService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      branchId?: string;
      id?: string;
      activeOnly: boolean;
    },
  ) {
    const filters = [eq(requestType.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(requestType.id, args.id));
    if (args.activeOnly) filters.push(eq(requestType.isActive, true));
    if (args.cursor !== null) filters.push(lt(requestType.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(requestType)
      .where(and(...filters))
      .orderBy(asc(requestType.sortOrder), desc(requestType.createdAt))
      .limit(args.limit + 1);

    /** A type scoped to one branch is invisible from the others; a null branch is universal. */
    const scoped =
      args.branchId === undefined
        ? rows
        : rows.filter((row) => row.branchId === null || row.branchId === args.branchId);
    return paged(scoped, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(requestType)
      .where(and(eq(requestType.organizationId, args.organizationId), eq(requestType.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async byKey(args: Scope & { key: string }) {
    const [row] = await db
      .select()
      .from(requestType)
      .where(
        and(eq(requestType.organizationId, args.organizationId), eq(requestType.key, args.key)),
      )
      .limit(1);
    return row ?? null;
  },

  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(requestType)
      .where(
        and(
          eq(requestType.organizationId, args.organizationId),
          inArray(requestType.id, [...args.ids]),
        ),
      );
  },

  async create(values: typeof requestType.$inferInsert) {
    const [row] = await db.insert(requestType).values(values).returning();
    return row ?? null;
  },

  async update(args: Scope & { id: string; patch: Partial<typeof requestType.$inferInsert> }) {
    const [row] = await db
      .update(requestType)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(requestType.organizationId, args.organizationId), eq(requestType.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(requestType)
      .where(and(eq(requestType.organizationId, args.organizationId), eq(requestType.id, args.id)))
      .returning({ id: requestType.id });
    return row ?? null;
  },
};

export const requestService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      branchId?: string;
      placeId?: string;
      requestTypeId?: string;
      sessionId?: string;
      statuses?: readonly string[];
      since?: Date;
    },
  ) {
    const filters = [eq(serviceRequest.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(serviceRequest.id, args.id));
    if (args.branchId !== undefined) filters.push(eq(serviceRequest.branchId, args.branchId));
    if (args.placeId !== undefined) filters.push(eq(serviceRequest.placeId, args.placeId));
    if (args.requestTypeId !== undefined) {
      filters.push(eq(serviceRequest.requestTypeId, args.requestTypeId));
    }
    if (args.sessionId !== undefined) filters.push(eq(serviceRequest.sessionId, args.sessionId));
    if (args.statuses !== undefined && args.statuses.length > 0) {
      filters.push(inArray(serviceRequest.status, [...args.statuses]));
    }
    if (args.since !== undefined) filters.push(gte(serviceRequest.submittedAt, args.since));
    if (args.cursor !== null) filters.push(lt(serviceRequest.createdAt, new Date(args.cursor)));

    const rows = await db
      .select()
      .from(serviceRequest)
      .where(and(...filters))
      .orderBy(desc(serviceRequest.submittedAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(serviceRequest)
      .where(
        and(eq(serviceRequest.organizationId, args.organizationId), eq(serviceRequest.id, args.id)),
      )
      .limit(1);
    return row ?? null;
  },

  /**
   * Submit a request and its "created" event together.
   *
   * `guard` is handed the requests of this type the place already has open and throws to
   * refuse. It runs inside the transaction, after an advisory lock on (organisation, place,
   * type), so a double tap is two submissions decided one after the other: the second sees
   * the first and is refused, instead of both reading "nothing open" and both going in. The
   * lock is released when the transaction ends. A request with no place takes no lock - there
   * is no table for it to spam.
   */
  submit(args: {
    values: typeof serviceRequest.$inferInsert;
    event: EventEntry;
    guard: (open: readonly (typeof serviceRequest.$inferSelect)[]) => void;
  }) {
    const { values } = args;
    return db.transaction(async (tx) => {
      if (values.placeId != null) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext('req_request_open'), hashtext(${`${values.organizationId}:${values.placeId}:${values.requestTypeId}`}))`,
        );
        const open = await tx
          .select()
          .from(serviceRequest)
          .where(
            and(
              eq(serviceRequest.organizationId, values.organizationId),
              eq(serviceRequest.placeId, values.placeId),
              eq(serviceRequest.requestTypeId, values.requestTypeId),
              inArray(serviceRequest.status, OPEN_STATUSES),
            ),
          );
        args.guard(open);
      }

      const [row] = await tx.insert(serviceRequest).values(values).returning();
      if (row === undefined) return null;
      await tx.insert(requestEvent).values({
        ...args.event,
        id: crypto.randomUUID(),
        organizationId: row.organizationId,
        serviceRequestId: row.id,
      });
      return row;
    });
  },

  /**
   * Change a request and record the event that says so, together. With `from`, the change
   * only lands while the request still has that status; null comes back when somebody moved
   * it first (or it does not exist), and nothing is written. Without `from` - assigning
   * somebody, raising the priority - the status is not what is being changed, so it is not
   * guarded.
   */
  transition(
    args: Scope & {
      id: string;
      from: string | null;
      patch: Partial<typeof serviceRequest.$inferInsert>;
      event: EventEntry;
    },
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(serviceRequest)
        .set({ ...args.patch, updatedAt: new Date() })
        .where(
          and(
            eq(serviceRequest.organizationId, args.organizationId),
            eq(serviceRequest.id, args.id),
            args.from === null ? undefined : eq(serviceRequest.status, args.from),
          ),
        )
        .returning();
      if (row === undefined) return null;
      await tx.insert(requestEvent).values({
        ...args.event,
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        serviceRequestId: row.id,
      });
      return row;
    });
  },

  eventsFor(args: Scope & { requestIds: readonly string[] }) {
    if (args.requestIds.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(requestEvent)
      .where(
        and(
          eq(requestEvent.organizationId, args.organizationId),
          inArray(requestEvent.serviceRequestId, [...args.requestIds]),
        ),
      )
      .orderBy(asc(requestEvent.createdAt));
  },
};
