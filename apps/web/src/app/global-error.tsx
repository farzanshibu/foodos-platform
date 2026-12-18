"use client";

/**
 * SOT: global-error-boundary, root-error, layout-throw
 * WHAT   The last boundary. Catches what no segment boundary can.
 * WHY    (dashboard)/layout.tsx does real work before it renders anything: it calls
 *        `identify`, then `gatewayDeps.entitlements`, which is an rpc call over the bus. A
 *        throw there happens ABOVE (dashboard)/error.tsx, so that boundary never runs and
 *        the user gets Next.js's built-in 500 - the one screen in the product nobody wrote.
 *        The root layout can throw for the same reason, and this is the only boundary above
 *        it.
 * HOW    A global boundary replaces the root layout, so it renders its own <html> and <body>
 *        and brings its own stylesheet and theme script: Next does not carry the root
 *        layout's over. It therefore cannot use the sidebar, the viewer context or anything
 *        that depends on them, and it deliberately imports nothing from the gateway: this is
 *        the screen that renders when the layer underneath is what failed. The kit's
 *        components are plain markup and tokens, so they are safe here.
 * HOW    `retry()` fetches the failed segments again rather than re-rendering the same
 *        payload, which is what recovers from a services host that has since woken up.
 * WHERE  apps/web/src/app/(dashboard)/error.tsx, apps/web/src/app/layout.tsx
 */
import "./globals.css";

import { Button } from "@foodos/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { CloudAlertIcon, Home01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { themeBootScript } from "@/features/table/theme";

/** The server log correlation id, when the thrown value carries one. */
function digestOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  return typeof error.digest === "string" ? error.digest : null;
}

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = digestOf(error);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>FoodOS is temporarily unavailable</title>
        {/* Before paint, so the chosen theme holds on this screen too. */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed literal from our own module, not user input */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className="bg-surface">
        <main className="flex min-h-dvh items-center justify-center p-6">
          <Empty role="alert">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={CloudAlertIcon} strokeWidth={2} />
              </EmptyMedia>
              <EmptyTitle>FoodOS is temporarily unavailable</EmptyTitle>
              <EmptyDescription>
                We could not load the application shell. This is on our side, not yours, and nothing
                you were doing has been lost.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={retry}>
                  <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} data-icon="inline-start" />
                  Try again
                </Button>
                {/* A plain anchor: a full load is the point when the shell itself failed. */}
                <Button variant="outline" render={<a href="/" />}>
                  <HugeiconsIcon icon={Home01Icon} strokeWidth={2} data-icon="inline-start" />
                  Home
                </Button>
              </div>
              {digest === null ? null : (
                <p className="text-muted-foreground text-xs">
                  Reference{" "}
                  <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono">{digest}</code>
                </p>
              )}
            </EmptyContent>
          </Empty>
        </main>
      </body>
    </html>
  );
}
