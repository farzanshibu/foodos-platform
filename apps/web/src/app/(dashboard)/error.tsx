"use client";

/**
 * SOT: dashboard-error-boundary, segment-error, error-recovery, cold-start-retry
 * WHAT   The segment boundary for every page under (dashboard).
 * WHY    Each page awaits a blocking server call in its component body - `api.project.list`,
 *        `api.billing.overview` - which reaches the gateway, the bus and a service. Any of
 *        those being unavailable throws during render, and without a boundary React unmounts
 *        the whole tree and Next.js serves a bare 500 with no navigation on it. A denial the
 *        platform has a vocabulary for (SERVICE_UNAVAILABLE, DEADLINE_EXCEEDED) should not
 *        look like a crash.
 * WHY    The commonest cause on a small deployment is a services host that went idle. So the
 *        boundary asks for it to be woken and retries by itself a few times, instead of
 *        leaving a person to press the button every ten seconds for a minute.
 * HOW    It sits inside (dashboard)/layout.tsx, so the sidebar, the viewer context and the
 *        route guard all survive: only the page area is replaced. Recovery is `retry()`, not
 *        `reset()`: `reset` only clears the boundary and re-renders the same failed server
 *        payload, while `retry` fetches the segment again - which is the whole point when
 *        the failure was a service that has since woken up. A throw in the LAYOUT itself is
 *        above this boundary and is caught by app/global-error.tsx instead.
 * HOW    The message is deliberately not read off `error.message`. React replaces a server
 *        error with a generic one in production and keeps only `digest`, so anything parsed
 *        out of it here would be a string that exists in development and not in production.
 *        The digest is shown because it is the only thing that correlates this screen with
 *        the server log line.
 * WHERE  apps/web/src/app/global-error.tsx, apps/web/src/app/api/wake/route.ts
 */
import { Button } from "@foodos/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Spinner } from "@foodos/ui/spinner";
import { Home01Icon, RefreshIcon, ServerCrashIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const RETRY_MS = 8_000;
const MAX_AUTO_RETRIES = 10;

/** The server log correlation id, when the thrown value carries one. */
function digestOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  return typeof error.digest === "string" ? error.digest : null;
}

export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const woke = useRef(false);

  useEffect(() => {
    if (!woke.current) {
      woke.current = true;
      void fetch("/api/wake", { method: "POST" }).catch(() => undefined);
    }
    if (attempt >= MAX_AUTO_RETRIES) return;
    const timer = window.setTimeout(() => {
      setAttempt((n) => n + 1);
      retry();
    }, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [attempt, retry]);

  const retrying = attempt < MAX_AUTO_RETRIES;
  const digest = digestOf(error);

  return (
    <Empty role="alert" className="min-h-[60dvh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {retrying ? <Spinner /> : <HugeiconsIcon icon={ServerCrashIcon} strokeWidth={2} />}
        </EmptyMedia>
        <EmptyTitle>{retrying ? "Waking the platform…" : "This page could not load"}</EmptyTitle>
        <EmptyDescription>
          {retrying
            ? `The services were idle and are starting up. This page will load by itself in about a minute (attempt ${String(attempt + 1)} of ${String(MAX_AUTO_RETRIES)}).`
            : "Something behind this screen did not answer. Your data is unaffected - nothing was written. Try again, and if it keeps happening the reference below identifies the request in our logs."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              setAttempt(0);
              retry();
            }}
          >
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} data-icon="inline-start" />
            Try again
          </Button>
          <Button variant="outline" render={<Link href="/" />}>
            <HugeiconsIcon icon={Home01Icon} strokeWidth={2} data-icon="inline-start" />
            Home
          </Button>
        </div>
        {digest === null ? null : (
          <p className="text-muted-foreground text-xs">
            Reference <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono">{digest}</code>
          </p>
        )}
      </EmptyContent>
    </Empty>
  );
}
