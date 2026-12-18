/**
 * SOT: gateway-deps, entitlements-cache, gateway-wiring, cache-invalidation
 * WHAT   The three functions the gateway block needs, wired to real providers.
 * WHY    The block takes its dependencies as arguments so it stays testable and so a
 *        vendor swap touches one file. This is that file.
 * HOW    Entitlements are cached for 30s per organisation, because asking the billing
 *        service on every request would put a network hop in front of every read in the
 *        product; concurrent misses for one organisation share a single billing read, and the
 *        cache is bounded. `invalidateEntitlements` exists for a caller that knows the plan
 *        changed - nothing calls it yet, so a plan change is seen within the TTL. Identity is
 *        resolved once per request, however many procedures that request runs.
 * WHERE  apps/web/src/gateway/procedures.ts
 */
import "server-only";

import { identify as identifyStaff } from "@foodos/auth";
import type { ReplyEnvelope } from "@foodos/contracts";
import type { GatewayDeps, GatewayIdentity } from "@foodos/core";
import { env } from "@foodos/env";
import { EMPTY_ENTITLEMENTS, type Entitlements, rpcSubject } from "@foodos/registry";
import { describeError, rpcRequest } from "@foodos/transport";
import { identifyGuest } from "./guest-session";
import { signedEnvelopeFor } from "./internal-envelope";
import { rateLimit } from "./ratelimit";

const TTL_MS = 30_000;

/**
 * More organisations than one instance plausibly serves inside a TTL. Past it the entry
 * written longest ago goes first - a Map iterates in insertion order and `remember` re-inserts
 * - so a long-lived gateway's cache cannot grow with every tenant it has ever seen.
 */
const MAX_CACHED_ORGS = 5_000;

const cache = new Map<string, { value: Entitlements; expiresAt: number }>();

/**
 * The billing read already on its way for an organisation. When the entry expires, every
 * request for that organisation arriving in the same moment - a dashboard layout and the
 * page's own queries, or a burst of guest phones at one restaurant - used to send its own
 * rpc to billing for the same answer. They now wait for the first one.
 */
const inflight = new Map<string, Promise<Entitlements>>();

export function invalidateEntitlements(orgId: string): void {
  cache.delete(orgId);
}

function remember(orgId: string, value: Entitlements): void {
  cache.delete(orgId);
  cache.set(orgId, { value, expiresAt: Date.now() + TTL_MS });
  if (cache.size <= MAX_CACHED_ORGS) return;
  const oldest = cache.keys().next();
  if (oldest.done !== true) cache.delete(oldest.value);
}

function entitlements(orgId: string): Promise<Entitlements> {
  const hit = cache.get(orgId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value);

  const pending = inflight.get(orgId);
  if (pending !== undefined) return pending;
  const fresh = readEntitlements(orgId).finally(() => inflight.delete(orgId));
  inflight.set(orgId, fresh);
  return fresh;
}

/** Never rejects: every failure degrades to the default plan, uncached. */
async function readEntitlements(orgId: string): Promise<Entitlements> {
  try {
    const reply = await rpcRequest<{ entitlements: Entitlements }>({
      subject: rpcSubject("billing", "read"),
      envelope: signedEnvelopeFor({ orgId, resource: "billing", operation: "read" }),
      timeoutMs: 4000,
    });

    if (reply.ok && reply.data?.entitlements) {
      const value = reply.data.entitlements;
      remember(orgId, value);
      return value;
    }

    // Billing answered but refused or returned nothing usable. Log the reason so this
    // is visible, but do not cache the degradation - a transient failure must last one
    // request, not thirty seconds, or a paying org gets refused at the plan gate while
    // billing is perfectly healthy.
    console.error(
      `[entitlements] billing did not return usable data for org ${orgId}: ${
        reply.ok ? "empty response" : reply.error.code
      }`,
    );
    return EMPTY_ENTITLEMENTS;
  } catch (error) {
    // Billing being unreachable must not lock paying customers out either. Degrade, do
    // not deny - and do not cache, for the same reason as above.
    console.error(`[entitlements] billing unreachable for org ${orgId}: ${describeError(error)}`);
    return EMPTY_ENTITLEMENTS;
  }
}

/**
 * Staff first, then guest. A signed-in member of the organisation is always identified as
 * themselves even if a QR cookie is also present, so scanning a table cannot downgrade a
 * waiter to a guest halfway through a shift. A guest is only ever what the server wrote
 * into the ticket - see guest-session.ts.
 */
async function identifyOnce(headers: Headers): Promise<GatewayIdentity | null> {
  const staff = await identifyStaff(headers);
  if (staff !== null) return staff;
  return identifyGuest(headers);
}

/**
 * One identification per request. A batched tRPC call and a server-rendered page both run
 * several procedures against ONE request, and each procedure asked the auth provider again -
 * a session read and a membership query apiece - for an answer that cannot change within the
 * request. Keyed on that request's own Headers object (one per request, shared by every
 * procedure in it), so nothing is shared across requests and the entry goes with the request.
 * A failed lookup is forgotten, so the next procedure asks again rather than inheriting it.
 */
const identities = new WeakMap<Headers, Promise<GatewayIdentity | null>>();

function identify(headers: Headers): Promise<GatewayIdentity | null> {
  const known = identities.get(headers);
  if (known !== undefined) return known;
  const pending = identifyOnce(headers);
  identities.set(headers, pending);
  void pending.catch(() => identities.delete(headers));
  return pending;
}

export const gatewayDeps: GatewayDeps = {
  identify,
  entitlements,
  rateLimit: (args) => rateLimit(args),
  secret: env.envelopeSecret(),
};

export type { ReplyEnvelope };
