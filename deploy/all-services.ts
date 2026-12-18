/**
 * SOT: services-host, all-services, health-endpoint, readiness, bus-bridge
 * WHAT   All eleven services in one process, plus liveness, readiness and the bus bridge.
 * WHY    For a free-tier host that gives one small web service rather than eleven. Each service
 *        entry boots itself on import (subscribes, registers consumers), and they already carry
 *        distinct queue groups and durable names. Connections are shared by group (see GROUP
 *        and connectionScope).
 * HOW    `GET /health` is liveness: 200 for as long as the process is up, including while it
 *        drains, so a platform never kills it mid-drain for looking unhealthy. `GET /ready` is
 *        readiness: 503 while any bus connection is down or once shutdown has begun, so traffic
 *        is routed away before the subscriptions go. SIGTERM runs the shared shutdown sequence
 *        (packages/transport/src/lifecycle.ts); this file adds the HTTP server to it.
 *
 *   tsx --conditions=react-server deploy/all-services.ts
 *
 * WHERE  Dockerfile, .github/workflows/keep-alive.yml (pings /health)
 */
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { envelope as envelopeSchema } from "../packages/contracts/src/envelope";
import { env } from "../packages/env/src/index";
import { busLinks, connectionScope } from "../packages/transport/src/connection";
import { describeError } from "../packages/transport/src/flow";
import { installShutdown, isShuttingDown, onShutdown } from "../packages/transport/src/lifecycle";
import { publishCommandDirect, rpcRawDirect } from "../packages/transport/src/request";

const SERVICES = [
  "audit",
  "billing",
  "catalog",
  "crm",
  "floor",
  "identity",
  "insights",
  "orders",
  "projects",
  "qr",
  "requests",
] as const;

/**
 * Services share a NATS connection by group. A hosted free-tier bus caps BOTH connections
 * (so not one per service) and subscriptions per connection (~50, so not all on one). Four
 * groups of roughly equal subject counts stay under both. Counts come from `pnpm subjects`.
 */
const GROUP: Record<(typeof SERVICES)[number], string> = {
  catalog: "g1",
  audit: "g1",
  billing: "g1",
  crm: "g2",
  orders: "g2",
  qr: "g3",
  floor: "g3",
  requests: "g3",
  identity: "g4",
  insights: "g4",
  projects: "g4",
};

const GROUPS = new Set(Object.values(GROUP));

installShutdown();

const booted: string[] = [];

for (const name of SERVICES) {
  // One NATS connection per group, not per service; see GROUP.
  await connectionScope.run(GROUP[name], () => import(`../services/${name}/src/index.ts`));
  booted.push(name);
  console.info(`[all] started ${name}`);
}

const bridgeToken = env.busBridgeToken() ?? "";
const MAX_BODY = 600 * 1024;
/** The longest a bridged rpc may ask to wait; past every deadline the registry declares. */
const MAX_BRIDGE_TIMEOUT_MS = 30_000;

function authorised(header: string | undefined): boolean {
  if (bridgeToken.length === 0 || header === undefined) return false;
  const given = Buffer.from(header.replace(/^Bearer /, ""));
  const wanted = Buffer.from(bridgeToken);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(bytes);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return parsed;
}

/** One field off a parsed body, without asserting the body's shape. */
function field(body: unknown, name: string): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  return new Map(Object.entries(body)).get(name);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/**
 * Ready means every service booted, every group's bus connection is up, and nothing has
 * asked this process to stop. Anything less and a load balancer should look elsewhere.
 */
function readiness(): { ready: boolean; links: ReturnType<typeof busLinks> } {
  const links = busLinks();
  const ready =
    !isShuttingDown() &&
    booted.length === SERVICES.length &&
    links.length >= GROUPS.size &&
    links.every((link) => link.connected);
  return { ready, links };
}

async function bridge(req: IncomingMessage, res: ServerResponse, url: string): Promise<void> {
  const body = await readJson(req);
  const subject = field(body, "subject");
  const parsed = envelopeSchema.safeParse(field(body, "envelope"));
  if (typeof subject !== "string" || !parsed.success) {
    res.writeHead(400).end();
    return;
  }
  const envelope = parsed.data;
  // Whatever the bus call touches rides one of the group connections.
  await connectionScope.run("g1", async () => {
    if (url === "/bridge/rpc") {
      const asked = Number(field(body, "timeoutMs") ?? 5_000);
      const timeoutMs = Number.isFinite(asked)
        ? Math.min(Math.max(asked, 1), MAX_BRIDGE_TIMEOUT_MS)
        : 5_000;
      json(res, 200, await rpcRawDirect(subject, envelope, timeoutMs));
    } else {
      await publishCommandDirect({ subject, envelope });
      json(res, 200, {});
    }
  });
}

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  if (req.method === "GET" && (url === "/health" || url === "/")) {
    json(res, 200, { ok: true, services: booted, bus: busLinks() });
    return;
  }
  if (req.method === "GET" && url === "/ready") {
    const { ready, links } = readiness();
    json(res, ready ? 200 : 503, {
      ready,
      stopping: isShuttingDown(),
      services: booted,
      bus: links,
    });
    return;
  }
  if (req.method === "POST" && (url === "/bridge/rpc" || url === "/bridge/command")) {
    if (!authorised(req.headers.authorization)) {
      res.writeHead(401).end();
      return;
    }
    // Draining: say so at once rather than start a bus call on a connection about to close.
    if (isShuttingDown()) {
      res.writeHead(503, { "retry-after": "1" }).end();
      return;
    }
    bridge(req, res, url).catch((error: unknown) => {
      console.error(`[bridge] ${url} failed: ${describeError(error)}`);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    return;
  }
  res.writeHead(404).end();
});

server.listen(env.httpPort(), () => {
  console.info(`[all] health, readiness and bridge on :${String(env.httpPort())}`);
});

/** After the subscriptions drain and before the bus closes, so a bridged call in flight lands. */
onShutdown(
  () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
    }),
);
