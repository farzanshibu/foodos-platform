/**
 * SOT: service-runtime-assertions, overload-refusal-assertions, command-settlement-assertions
 * WHAT   Plain assertions for what the service half of the block gained in the server-side
 *        performance pass: the signed at-capacity refusal, the boot-time route index, how a
 *        command's reply decides its message's fate, the consumer ordering key, and the
 *        remembered permission list. Run with
 *        `tsx --conditions=react-server tests/service-runtime.test.ts` - no NATS, no database.
 * WHY    Each one is a place a speed-up could quietly become a hole. A refusal signed for a
 *        request nobody authorised is a signing oracle; a route index that disagrees with the
 *        registry answers for the wrong operation; a retry policy that terminates a transient
 *        failure drops a command; a memo keyed on the wrong thing hands one grant another's
 *        permissions. All four are one assertion each.
 * WHERE  packages/core/src/service.ts, packages/core/src/grant.ts, packages/transport/src/serve.ts
 */
import assert from "node:assert/strict";

import {
  type ReplyEnvelope,
  type RequestMeta,
  ServiceError,
  signRequest,
  verifyReply,
} from "../packages/contracts/src/index";
import { grantPermissions } from "../packages/core/src/grant";
import { defineService, eventRowKey, handlerFor, settleCommand } from "../packages/core/src/index";
import {
  ORG_ROLES,
  permissionsFor,
  rpcSubject,
  STATIONS,
  type Station,
} from "../packages/registry/src/index";
import { TerminalError } from "../packages/transport/src/serve";

type Check = { name: string; run: () => void | Promise<void> };

const SECRET = "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz";

/**
 * The audit service owns exactly one operation, which makes it the smallest real runtime to
 * build. Its handler refuses with a recognisable code, so reaching it is observable.
 */
const runtime = defineService(
  "audit",
  [
    handlerFor("auditLog", "read", () =>
      Promise.reject(new ServiceError("CONFLICT", "reached the auditLog.read handler")),
    ),
  ],
  { secret: SECRET },
);

function metaFor(resource: "auditLog" | "project", operation: "read"): RequestMeta {
  const issuedAt = Date.now();
  return {
    requestId: crypto.randomUUID(),
    orgId: "org_1",
    userId: "u_1",
    role: "owner",
    stations: [],
    permissions: [`${resource}:${operation}`],
    plan: "starter",
    resource,
    operation,
    issuedAt,
    deadlineAt: issuedAt + 3_000,
  };
}

function signed(meta: RequestMeta, payload: unknown, secret = SECRET) {
  return { meta, payload, signature: signRequest(meta, payload, secret) };
}

function errorOf(reply: ReplyEnvelope<unknown>): { code: string; message: string } {
  assert.equal(reply.ok, false, "expected a refusal");
  if (reply.ok) throw new Error("unreachable");
  return reply.error;
}

/** Every subset of the closed station list, so the memo is checked against all of them. */
function stationSubsets(): readonly (readonly Station[])[] {
  const subsets: Station[][] = [[]];
  for (const station of STATIONS) {
    for (const subset of [...subsets]) subsets.push([...subset, station]);
  }
  return subsets;
}

const checks: Check[] = [
  /* ── the at-capacity refusal ──────────────────────────────────────────── */
  {
    name: "an at-capacity refusal is SERVICE_UNAVAILABLE, bound to the request it turns away",
    run: () => {
      const meta = metaFor("auditLog", "read");
      const reply = runtime.overloaded(signed(meta, { limit: 10 }));
      const error = errorOf(reply);
      assert.equal(error.code, "SERVICE_UNAVAILABLE");
      assert.equal(reply.requestId, meta.requestId);
      assert.equal(
        verifyReply(
          { requestId: meta.requestId, resource: "auditLog", operation: "read", ok: false },
          error,
          reply.signature,
          SECRET,
        ),
        true,
        "the gateway must be able to verify it, or it reads as a forged reply instead of 'busy'",
      );
    },
  },
  {
    name: "an envelope whose own signature fails is refused as untrusted, never as merely busy",
    run: () => {
      const meta = metaFor("auditLog", "read");
      const forged = signed(meta, { limit: 10 }, "a-different-secret-entirely-0123456789-xyz");
      assert.equal(errorOf(runtime.overloaded(forged)).code, "UNTRUSTED_ENVELOPE");
    },
  },
  {
    name: "bytes that are not an envelope get the pre-signed unreadable refusal",
    run: () => {
      assert.equal(runtime.overloaded({ hello: "world" }), runtime.unreadable);
      assert.equal(runtime.overloaded(null), runtime.unreadable);
    },
  },

  /* ── the route index ──────────────────────────────────────────────────── */
  {
    name: "handle() finds the handler for an operation the service owns",
    run: async () => {
      const meta = metaFor("auditLog", "read");
      const reply = await runtime.handle(
        signed(meta, { limit: 10 }),
        rpcSubject("auditLog", "read"),
      );
      const error = errorOf(reply);
      assert.equal(error.code, "CONFLICT");
      assert.match(error.message, /reached the auditLog\.read handler/);
    },
  },
  {
    name: "handle() answers NOT_FOUND for an operation this service does not own",
    run: async () => {
      const meta = metaFor("project", "read");
      const reply = await runtime.handle(signed(meta, {}), rpcSubject("project", "read"));
      assert.equal(errorOf(reply).code, "NOT_FOUND");
    },
  },
  {
    name: "handle() still refuses an envelope that arrived on another operation's subject",
    run: async () => {
      const meta = metaFor("auditLog", "read");
      const reply = await runtime.handle(
        signed(meta, { limit: 10 }),
        rpcSubject("project", "read"),
      );
      assert.equal(errorOf(reply).code, "UNTRUSTED_ENVELOPE");
    },
  },

  /* ── a command's fate ─────────────────────────────────────────────────── */
  {
    name: "a successful command reply acks; a transient refusal retries; the rest terminate",
    run: () => {
      const refusal = (code: string): ReplyEnvelope<unknown> => ({
        ok: false,
        requestId: "req_1",
        signature: "x".repeat(16),
        error: { code, message: `refused with ${code}` },
      });
      assert.doesNotThrow(() =>
        settleCommand({ ok: true, requestId: "req_1", signature: "x".repeat(16), data: {} }),
      );
      for (const code of ["INTERNAL", "SERVICE_UNAVAILABLE", "DEADLINE_EXCEEDED"]) {
        assert.throws(
          () => settleCommand(refusal(code)),
          (error: unknown) => error instanceof Error && !(error instanceof TerminalError),
          `${code} can change on redelivery and must be retried, not dropped`,
        );
      }
      for (const code of [
        "UNTRUSTED_ENVELOPE",
        "PERMISSION_DENIED",
        "INVALID_INPUT",
        "NOT_FOUND",
        "CONFLICT",
      ]) {
        assert.throws(
          () => settleCommand(refusal(code)),
          (error: unknown) => error instanceof TerminalError,
          `${code} is a property of the message; redelivering it only refuses it again`,
        );
      }
    },
  },

  /* ── consumer ordering ────────────────────────────────────────────────── */
  {
    name: "events about one row share an ordering key; other rows and other tenants do not",
    run: () => {
      const event = (orgId: string, resource: string, entityId: string | null) => ({
        meta: { orgId, resource },
        payload: { outcome: "success", entityId, units: 1 },
      });
      assert.equal(eventRowKey(event("org_1", "order", "o1")), "org_1:order:o1");
      assert.equal(
        eventRowKey(event("org_1", "order", "o1")),
        eventRowKey(event("org_1", "order", "o1")),
      );
      assert.notEqual(
        eventRowKey(event("org_1", "order", "o1")),
        eventRowKey(event("org_1", "order", "o2")),
      );
      assert.notEqual(
        eventRowKey(event("org_1", "order", "o1")),
        eventRowKey(event("org_2", "order", "o1")),
      );
      assert.equal(eventRowKey(event("org_1", "order", null)), null);
      assert.equal(eventRowKey("not an envelope"), null);
      assert.equal(eventRowKey({ meta: 4, payload: [] }), null);
    },
  },

  /* ── the remembered permission list ───────────────────────────────────── */
  {
    name: "the remembered permission list is exactly the registry's, for every grant",
    run: () => {
      for (const role of ORG_ROLES) {
        for (const stations of stationSubsets()) {
          assert.deepEqual(
            [...grantPermissions({ role, stations })],
            [...permissionsFor({ role, stations })],
            `${role} on [${stations.join(", ")}]`,
          );
        }
      }
    },
  },
  {
    name: "one grant spelled two ways shares an entry; different grants never do",
    run: () => {
      const kitchenTill = grantPermissions({ role: "member", stations: ["kitchen", "till"] });
      assert.equal(
        grantPermissions({ role: "member", stations: ["till", "kitchen", "till"] }),
        kitchenTill,
      );
      assert.notEqual(grantPermissions({ role: "member", stations: ["kitchen"] }), kitchenTill);
      assert.notEqual(
        grantPermissions({ role: "admin", stations: ["kitchen", "till"] }),
        kitchenTill,
      );
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    await check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${check.name}`);
    console.error(error instanceof Error ? error.message : error);
  }
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (failed > 0) process.exit(1);
