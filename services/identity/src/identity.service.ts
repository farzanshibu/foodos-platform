/**
 * SOT: member-service, invitation-service, seat-count, identity-queries, organization-service
 * WHAT   The only code that reads or writes the organisation, member and invitation tables.
 * WHY    Database isolation inside the service too: handlers hold business rules, this
 *        holds storage. Every signature takes organizationId first, so there is no
 *        function here capable of a cross-tenant query.
 * HOW    organizationId always comes from ctx.orgId, which comes from the signed envelope.
 * WHERE  services/identity/src/index.ts
 */
import "server-only";

import { and, asc, count, desc, eq } from "drizzle-orm";

import { db, type Tx } from "./db";
import { invitation, member, organization, user } from "./schema";
import { keepsAnOwner } from "./seat-rules";

/**
 * What a seat looks like coming back out of a write. Named once because two writes return
 * it - a role change and a rostering - and a column added to one list and not the other is a
 * DTO that is complete on one path and short a field on the other.
 */
const seatColumns = {
  id: member.id,
  userId: member.userId,
  role: member.role,
  stations: member.stations,
  createdAt: member.createdAt,
};

/**
 * A member row names a user id; the wire wants a human. Generic over the row so the shape
 * stays whatever `seatColumns` selected rather than being restated here.
 */
async function withPerson<T extends { userId: string }>(row: T | undefined) {
  if (row === undefined) return null;
  const [person] = await db
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, row.userId))
    .limit(1);
  return person === undefined ? null : { ...row, name: person.name, email: person.email };
}

/**
 * Every seat in the organisation, locked until the transaction ends.
 *
 * This is what makes the last-owner rule hold under concurrency. Two owners demoting or
 * removing each other at the same instant both reach this line; the second waits on the
 * first's row locks, and once the first commits, its locking read returns the rows as they
 * now are - one owner left - so `keepsAnOwner` refuses it. Without the lock both read "two
 * owners", both went ahead, and the organisation was left with none. In id order, so two
 * changes in one organisation queue behind each other and never deadlock. Plain reads -
 * Better Auth resolving a session, the team page - do not wait on these locks.
 */
function lockSeats(tx: Tx, organizationId: string) {
  return tx
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(eq(member.organizationId, organizationId))
    .orderBy(asc(member.id))
    .for("update");
}

export const identityService = {
  async members(organizationId: string) {
    const rows = await db
      .select({
        id: member.id,
        userId: member.userId,
        name: user.name,
        email: user.email,
        role: member.role,
        stations: member.stations,
        createdAt: member.createdAt,
      })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, organizationId))
      .orderBy(desc(member.createdAt));
    return rows;
  },

  /** Counted by the database rather than by loading every member id to measure the array. */
  async countSeats(organizationId: string) {
    const [row] = await db
      .select({ value: count() })
      .from(member)
      .where(eq(member.organizationId, organizationId));
    return row?.value ?? 0;
  },

  /**
   * Remove a seat, unless it is the organisation's last owner. The check and the delete are
   * one transaction over the locked roster - see `lockSeats`.
   */
  removeMember(args: { organizationId: string; memberId: string }) {
    return db.transaction(async (tx) => {
      const seats = await lockSeats(tx, args.organizationId);
      if (!seats.some((seat) => seat.id === args.memberId)) return { outcome: "missing" } as const;
      if (!keepsAnOwner(seats, args.memberId, null)) return { outcome: "last_owner" } as const;
      const [row] = await tx
        .delete(member)
        .where(and(eq(member.organizationId, args.organizationId), eq(member.id, args.memberId)))
        .returning({ id: member.id });
      return row === undefined
        ? ({ outcome: "missing" } as const)
        : ({ outcome: "removed", id: row.id } as const);
    });
  },

  async invitations(organizationId: string) {
    const items = await db
      .select()
      .from(invitation)
      .where(and(eq(invitation.organizationId, organizationId), eq(invitation.status, "pending")));
    return items;
  },

  async createInvitation(args: {
    organizationId: string;
    email: string;
    role: string;
    inviterId: string;
  }) {
    const [row] = await db
      .insert(invitation)
      .values({
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        email: args.email,
        role: args.role,
        status: "pending",
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        inviterId: args.inviterId,
      })
      .returning();
    return row ?? null;
  },

  async revokeInvitation(args: { organizationId: string; id: string }) {
    const [row] = await db
      .delete(invitation)
      .where(and(eq(invitation.organizationId, args.organizationId), eq(invitation.id, args.id)))
      .returning({ id: invitation.id });
    return row ?? null;
  },

  /** The caller's own row. `leave` needs this and nothing else - there is no id to pass. */
  async membershipOf(args: { organizationId: string; userId: string }) {
    const [row] = await db
      .select({ id: member.id, role: member.role })
      .from(member)
      .where(and(eq(member.organizationId, args.organizationId), eq(member.userId, args.userId)))
      .limit(1);
    return row ?? null;
  },

  /**
   * Change a seat's role, unless that demotes the organisation's last owner. Scoped to the
   * organisation, so a member id from another tenant is simply missing. The check and the
   * write are one transaction over the locked roster - see `lockSeats`.
   */
  async setMemberRole(args: { organizationId: string; memberId: string; role: string }) {
    const result = await db.transaction(async (tx) => {
      const seats = await lockSeats(tx, args.organizationId);
      if (!seats.some((seat) => seat.id === args.memberId)) return { outcome: "missing" } as const;
      if (!keepsAnOwner(seats, args.memberId, args.role)) {
        return { outcome: "last_owner" } as const;
      }
      const [row] = await tx
        .update(member)
        .set({ role: args.role })
        .where(and(eq(member.organizationId, args.organizationId), eq(member.id, args.memberId)))
        .returning(seatColumns);
      return { outcome: "changed", row } as const;
    });
    if (result.outcome !== "changed") return result;
    const seat = await withPerson(result.row);
    return seat === null
      ? ({ outcome: "missing" } as const)
      : ({ outcome: "changed", seat } as const);
  },

  /**
   * Rostering one seat. The whole set is replaced, because a station set is one fact and a
   * partial write is two tabs taking turns undoing each other. Scoped to the organisation
   * like every other write here, so no shape of this request rosters somebody else's staff.
   */
  async setMemberStations(args: { organizationId: string; memberId: string; stations: string }) {
    const [row] = await db
      .update(member)
      .set({ stations: args.stations })
      .where(and(eq(member.organizationId, args.organizationId), eq(member.id, args.memberId)))
      .returning(seatColumns);
    return await withPerson(row);
  },

  /** How many people hold a seat, for the organisation DTO. */
  async organizationWithCount(organizationId: string) {
    const [row] = await db
      .select()
      .from(organization)
      .where(eq(organization.id, organizationId))
      .limit(1);
    if (row === undefined) return null;
    return { ...row, memberCount: await this.countSeats(organizationId) };
  },

  async slugTaken(slug: string) {
    const [row] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, slug))
      .limit(1);
    return row !== undefined;
  },

  /**
   * Creating an organisation is the one write here that also creates its first member: an
   * organisation with no owner is a tenant nobody can administer, and the two rows have to
   * appear together or not at all.
   */
  async createOrganization(args: {
    name: string;
    slug: string;
    ownerId: string;
    ownerRole: string;
  }) {
    const id = crypto.randomUUID();
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(organization)
        .values({ id, name: args.name, slug: args.slug })
        .returning();
      if (row === undefined) return null;
      await tx.insert(member).values({
        id: crypto.randomUUID(),
        organizationId: id,
        userId: args.ownerId,
        role: args.ownerRole,
      });
      return { ...row, memberCount: 1 };
    });
  },

  async updateOrganization(args: {
    organizationId: string;
    values: { name?: string; slug?: string };
  }) {
    const [row] = await db
      .update(organization)
      .set(args.values)
      .where(eq(organization.id, args.organizationId))
      .returning();
    if (row === undefined) return null;
    return { ...row, memberCount: await this.countSeats(args.organizationId) };
  },

  /**
   * Deleting a tenant deletes what belongs to it. Members and invitations are this
   * service's own tables, so they go in the same transaction; a project row outliving its
   * organisation would be a row no query in the product can ever reach again.
   */
  async deleteOrganization(organizationId: string) {
    return await db.transaction(async (tx) => {
      await tx.delete(invitation).where(eq(invitation.organizationId, organizationId));
      await tx.delete(member).where(eq(member.organizationId, organizationId));
      const [row] = await tx
        .delete(organization)
        .where(eq(organization.id, organizationId))
        .returning({ id: organization.id });
      return row ?? null;
    });
  },
};
