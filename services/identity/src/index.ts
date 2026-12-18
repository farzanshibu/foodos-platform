/**
 * SOT: identity-service-entry, seats, invitations, command-handler
 * WHAT   Serves team reads and invitation writes.
 * WHY    member.create is declared a `command` in the registry, not an rpc: sending an
 *        invitation involves an email provider that can be slow or down. The gateway
 *        accepts it durably and answers immediately; this service retries until it sticks.
 * HOW    Every delivery hands the runtime the subject it arrived on, so a signed rpc
 *        envelope cannot be replayed onto the CMD stream and become durable. The command's
 *        8s budget is not a deadline here - the stream's max age is what expires it.
 * WHERE  packages/core/src/service.ts, services/identity/src/identity.service.ts
 */
import "server-only";

import { type OutputOf, ServiceError } from "@foodos/contracts";
import { defineService, handlerFor, settleCommand } from "@foodos/core";
import { closeDatabases } from "@foodos/db";
import { env } from "@foodos/env";
import {
  formatStations,
  HIGHEST_ROLE,
  normalizeRole,
  normalizeStations,
  queueGroup,
  roleAtLeast,
} from "@foodos/registry";
import { consume, installShutdown, onShutdown, serveRpc } from "@foodos/transport";

import { identityService } from "./identity.service";

const secret = env.envelopeSecret();

/**
 * An organisation whose last owner leaves, is removed or is demoted is a tenant nobody can
 * administer. The rule is `keepsAnOwner` (seat-rules.ts), checked by identity.service.ts in the
 * same transaction as the write, over seats it has locked - so two owners removing each other
 * at once cannot both succeed. These are the two answers it can give back.
 */
const lastOwner = () =>
  new ServiceError(
    "CONFLICT",
    "This organisation would be left without an owner. Promote somebody else first.",
  );

const notInOrganisation = () =>
  new ServiceError("NOT_FOUND", "That person is not in this organisation.");

const runtime = defineService(
  "identity",
  [
    handlerFor("member", "read", async ({ ctx }) => ({
      // Both columns are plain text. `normalizeRole` degrades an unrecognised role down to
      // member rather than asserting it into the union the contract promises, and
      // `normalizeStations` drops a post the registry does not declare - so a hand-edited
      // row can cost somebody a screen, never hand them one.
      items: (await identityService.members(ctx.orgId)).map((row) => ({
        ...row,
        role: normalizeRole(row.role),
        stations: [...normalizeStations(row.stations)],
      })),
    })),

    handlerFor("member", "create", async ({ ctx, input }) => {
      // Derived from the contract, so `accepted` stays the literal the schema declares
      // instead of widening to boolean across the two returns below.
      const accepted: OutputOf<"member", "create"> = {
        accepted: true,
        requestId: ctx.requestId,
      };
      // Idempotent: a redelivered command must not send a second invitation.
      const existing = await identityService.invitations(ctx.orgId);
      if (existing.some((row) => row.email === input.email)) {
        return accepted;
      }
      const created = await identityService.createInvitation({
        organizationId: ctx.orgId,
        email: input.email,
        role: input.role,
        inviterId: ctx.userId,
      });
      if (created === null) throw new ServiceError("INTERNAL", "The invitation was not created.");
      // Delivery is a separate concern: a notifier consumes evt.member.create.
      return accepted;
    }),

    /**
     * Removing somebody. Owner-gated by the registry, and - like a demotion - refused when the
     * seat is the organisation's last owner, including an owner removing their own seat.
     */
    handlerFor("member", "delete", async ({ ctx, input }) => {
      const removed = await identityService.removeMember({
        organizationId: ctx.orgId,
        memberId: input.memberId,
      });
      if (removed.outcome === "missing") throw notInOrganisation();
      if (removed.outcome === "last_owner") throw lastOwner();
      return { id: removed.id };
    }),

    handlerFor("invitation", "read", async ({ ctx }) => ({
      items: await identityService.invitations(ctx.orgId),
    })),

    handlerFor("invitation", "delete", async ({ ctx, input }) => {
      const revoked = await identityService.revokeInvitation({
        organizationId: ctx.orgId,
        id: input.id,
      });
      if (revoked === null) throw new ServiceError("NOT_FOUND", "Invitation not found.");
      return revoked;
    }),

    /**
     * Changing a role. The registry already refused anyone below owner, so what is left to
     * check is the one thing a gate cannot see: the role being *granted*. Without this an
     * owner-gated endpoint is still an endpoint that can hand out `owner`, and the review
     * found exactly that shape one level up, where an admin could mint one.
     */
    handlerFor("member", "update", async ({ ctx, input }) => {
      if (!roleAtLeast(ctx.role, input.role)) {
        throw new ServiceError("PERMISSION_DENIED", "You cannot grant a role above your own.");
      }
      // Demoting the last owner leaves an organisation nobody can administer.
      const updated = await identityService.setMemberRole({
        organizationId: ctx.orgId,
        memberId: input.memberId,
        role: input.role,
      });
      if (updated.outcome === "missing") throw notInOrganisation();
      if (updated.outcome === "last_owner") throw lastOwner();
      return {
        ...updated.seat,
        role: normalizeRole(updated.seat.role),
        stations: [...normalizeStations(updated.seat.stations)],
      };
    }),

    /**
     * Rostering. There is nothing here to compare against the caller: a station grants no
     * authority, so unlike a role change it cannot be an escalation, and the registry has
     * already refused anybody below admin. What is left is the one thing a gate cannot do -
     * prove the seat is in THIS organisation - and `setMemberStations` is scoped to
     * ctx.orgId, so a member id from another tenant updates nothing and answers NOT_FOUND.
     */
    handlerFor("member", "manage", async ({ ctx, input }) => {
      const rostered = await identityService.setMemberStations({
        organizationId: ctx.orgId,
        memberId: input.memberId,
        // Through the registry's own formatter, so the column can only ever hold names the
        // reader on the other side recognises.
        stations: formatStations(input.stations),
      });
      if (rostered === null) {
        throw new ServiceError("NOT_FOUND", "That person is not in this organisation.");
      }
      return {
        ...rostered,
        role: normalizeRole(rostered.role),
        stations: [...normalizeStations(rostered.stations)],
      };
    }),

    handlerFor("organization", "read", async ({ ctx }) => {
      const found = await identityService.organizationWithCount(ctx.orgId);
      if (found === null) throw new ServiceError("NOT_FOUND", "Organisation not found.");
      return found;
    }),

    /**
     * A *second* organisation. The first one is created at signup, server-side, so this is
     * never the path a brand new user takes and cannot be looped to mint tenants: the
     * registry gates it at owner and counts it against the plan before the bus is touched.
     */
    handlerFor("organization", "create", async ({ ctx, input }) => {
      if (await identityService.slugTaken(input.slug)) {
        throw new ServiceError("CONFLICT", `The slug '${input.slug}' is already taken.`);
      }
      const created = await identityService.createOrganization({
        name: input.name,
        slug: input.slug,
        ownerId: ctx.userId,
        ownerRole: HIGHEST_ROLE,
      });
      if (created === null) throw new ServiceError("INTERNAL", "The organisation was not created.");
      return created;
    }),

    handlerFor("organization", "update", async ({ ctx, input }) => {
      if (input.slug !== undefined && (await identityService.slugTaken(input.slug))) {
        throw new ServiceError("CONFLICT", `The slug '${input.slug}' is already taken.`);
      }
      // exactOptionalPropertyTypes: keys are added, never set to undefined.
      const values = {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.slug === undefined ? {} : { slug: input.slug }),
      };
      const updated = await identityService.updateOrganization({
        organizationId: ctx.orgId,
        values,
      });
      if (updated === null) throw new ServiceError("NOT_FOUND", "Organisation not found.");
      return updated;
    }),

    handlerFor("organization", "delete", async ({ ctx }) => {
      const removed = await identityService.deleteOrganization(ctx.orgId);
      if (removed === null) throw new ServiceError("NOT_FOUND", "Organisation not found.");
      return removed;
    }),

    /**
     * Leaving. There is no id in the input and none in this function: the row is found by
     * ctx.orgId and ctx.userId, both from the signed envelope, so no shape of this request
     * removes anybody else.
     */
    handlerFor("membership", "delete", async ({ ctx }) => {
      const own = await identityService.membershipOf({
        organizationId: ctx.orgId,
        userId: ctx.userId,
      });
      if (own === null) throw new ServiceError("NOT_FOUND", "You are not in this organisation.");
      const removed = await identityService.removeMember({
        organizationId: ctx.orgId,
        memberId: own.id,
      });
      if (removed.outcome === "missing") {
        throw new ServiceError("NOT_FOUND", "You are not in this organisation.");
      }
      if (removed.outcome === "last_owner") throw lastOwner();
      return { id: removed.id };
    }),
  ],
  { secret },
);

async function main() {
  for (const route of runtime.routes) {
    if (route.transport === "rpc") {
      await serveRpc({
        subject: route.subject,
        queue: queueGroup("identity"),
        handler: (raw, subject) => runtime.handle(raw, subject),
        unreadable: runtime.unreadable,
        overloaded: (raw) => runtime.overloaded(raw),
      });
    } else {
      await consume({
        stream: "CMD",
        durable: `identity-${route.resource}-${route.operation}`,
        filterSubject: route.subject,
        // Commands keep the stream's order (concurrency 1): their handlers dedupe by
        // check-then-skip, which a twin running beside them would race.
        handler: async (raw, subject) => settleCommand(await runtime.handle(raw, subject)),
      });
    }
    console.info(`[identity] serving ${route.subject} (${route.transport})`);
  }
}

main().catch((error) => {
  console.error("[identity] failed to start", error);
  process.exit(1);
});

/**
 * SIGTERM drains every subscription and consumer, waits for their in-flight work, then
 * closes the database pool and the bus. See packages/transport/src/lifecycle.ts.
 */
onShutdown(closeDatabases);
installShutdown();
