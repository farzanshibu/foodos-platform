/**
 * SOT: landing-page, home, front-page
 * WHAT   The public front page: what FoodOS is, the way in, and the plans it comes in.
 * WHY    The only screen a visitor sees before an account exists. It stays a server
 *        component with no data call, so it prerenders as static HTML and never waits on
 *        the bus.
 * HOW    The plan row is PLANS_ASCENDING itself - labels and taglines from the registry - so
 *        the front page cannot describe a plan the product does not sell.
 * HOW    "Open the app" goes to /home, which sends a signed-in visitor to the page their seat
 *        starts on and anybody else to sign in. A plain anchor, not a Link: /home answers with
 *        a redirect rather than a page, so it is followed with a full load.
 * WHERE  packages/registry/src/registry.ts (PLANS), apps/web/src/features/auth/auth-shell.tsx,
 *        apps/web/src/app/home/route.ts
 */
import { PLANS, PLANS_ASCENDING } from "@foodos/registry";
import { Button } from "@foodos/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";

import { HOME_ENTRY } from "@/components/nav-links";

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-5">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <span aria-hidden="true" className="size-6 rounded-lg bg-primary" />
          <span className="font-heading font-semibold text-base tracking-tight">FoodOS</span>
        </Link>
        <Button variant="ghost" render={<Link href="/sign-in" />}>
          Sign in
        </Button>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-16 px-6 py-16">
        <section className="flex max-w-2xl flex-col items-start gap-6">
          <h1 className="text-balance font-heading font-semibold text-4xl tracking-tight sm:text-5xl">
            Run the floor, the kitchen and the menu from one place.
          </h1>
          <p className="text-pretty text-lg text-muted-foreground">
            QR ordering, a kitchen display, staff rosters and the plans behind them - with a gateway
            that only routes, services that only answer, and a registry that decides for both.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" render={<a href={HOME_ENTRY} />}>
              Open the app
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" />
            </Button>
            <Button size="lg" variant="outline" render={<Link href="/sign-up" />}>
              Create an account
            </Button>
          </div>
        </section>

        <section aria-labelledby="plans-heading" className="flex flex-col gap-4">
          <h2 id="plans-heading" className="font-medium text-muted-foreground text-sm">
            Plans that grow with the restaurant
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PLANS_ASCENDING.map((plan) => (
              <li key={plan} className="flex">
                <Card size="sm" className="flex-1">
                  <CardHeader>
                    <CardTitle>{PLANS[plan].label}</CardTitle>
                    <CardDescription>{PLANS[plan].tagline}</CardDescription>
                  </CardHeader>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
