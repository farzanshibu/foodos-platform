/**
 * SOT: setup-checklist, onboarding-steps, first-run-progress
 * WHAT   The seven things a restaurant has to exist before a guest can scan and order -
 *        restaurant, branch, menu, dishes, places, QR codes, a table card - as a checklist with
 *        a progress bar, each step a link to the page where it is done.
 * WHY    A new owner lands on an overview of zeros and no idea which of twenty pages comes
 *        first. The order is the dependency order of the data: a branch needs a restaurant, a
 *        dish needs a menu, a code needs a place.
 * HOW    Shown only for steps the viewer may create (`can(permissions, resource, "create")`)
 *        on a page the nav lets them open; somebody who can do none of it sees nothing. A step
 *        is done when its list has a single row - one row of `limit: 1`, never a count. A step
 *        the plan does not include is offered as its upgrade, the way the sidebar offers a
 *        locked page, and is left out of the progress rather than holding it at "almost".
 *        Once every counted step is done, the card folds to one line.
 * WHERE  apps/web/src/features/today/today-board.tsx, packages/registry/src/registry.ts (nav)
 */
"use client";

import { can, type NavEntryAccess, type Permission, type ResourceKey } from "@foodos/registry";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { Progress } from "@foodos/ui/progress";
import { Skeleton } from "@foodos/ui/skeleton";
import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  SquareLock02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { hrefOf, navIcon } from "@/components/nav-link";
import { route } from "@/components/nav-links";
import { useTRPC } from "@/trpc/react";

/** In dependency order. The words are what to do; the page's name comes from the registry. */
const STEPS = [
  {
    resource: "restaurant",
    title: "Name your restaurant",
    detail: "The brand guests see on the menu and on every table card.",
  },
  {
    resource: "branch",
    title: "Add a branch",
    detail: "The building: its address, its hours and how it serves.",
  },
  { resource: "menu", title: "Create a menu", detail: "What a branch serves, and when." },
  {
    resource: "menuItem",
    title: "Add dishes",
    detail: "Names, prices and photos - what a guest actually orders.",
  },
  {
    resource: "place",
    title: "Lay out your places",
    detail: "Tables or seats, so every order knows where to go.",
  },
  {
    resource: "qrCode",
    title: "Make QR codes",
    detail: "One per place, so a guest can scan and order.",
  },
  {
    resource: "cardDesign",
    title: "Design a table card",
    detail: "The printed card the code sits on.",
  },
] as const satisfies readonly { resource: ResourceKey; title: string; detail: string }[];

type StepResource = (typeof STEPS)[number]["resource"];
type StepState = "loading" | "failed" | "done" | "todo";

/** Done means one row exists. A refusal or an outage is neither done nor to do. */
function stateOf<T>(query: {
  readonly isError: boolean;
  readonly data: { readonly items: readonly T[] } | undefined;
}): StepState {
  if (query.isError) return "failed";
  if (query.data === undefined) return "loading";
  return query.data.items.length > 0 ? "done" : "todo";
}

/** The steps this viewer could act on, each with the page the nav gives them for it. */
export function setupStepsFor(
  nav: readonly NavEntryAccess[],
  permissions: readonly Permission[],
): ReadonlyMap<StepResource, NavEntryAccess> {
  const steps = new Map<StepResource, NavEntryAccess>();
  for (const step of STEPS) {
    const entry = nav.find((item) => item.resource === step.resource);
    if (entry !== undefined && can(permissions, step.resource, "create")) {
      steps.set(step.resource, entry);
    }
  }
  return steps;
}

export function SetupChecklist({ pages }: { pages: ReadonlyMap<StepResource, NavEntryAccess> }) {
  const trpc = useTRPC();
  const first = { limit: 1, cursor: null };
  const wants = (resource: StepResource) => ({ enabled: pages.has(resource) });

  // One unconditional query per step, each switched off when its step is not offered.
  const restaurants = useQuery(trpc.restaurant.list.queryOptions(first, wants("restaurant")));
  const branches = useQuery(trpc.branch.list.queryOptions(first, wants("branch")));
  const menus = useQuery(trpc.menu.list.queryOptions(first, wants("menu")));
  const dishes = useQuery(trpc.menuItem.list.queryOptions(first, wants("menuItem")));
  const places = useQuery(trpc.place.list.queryOptions(first, wants("place")));
  const codes = useQuery(trpc.qrCode.list.queryOptions(first, wants("qrCode")));
  const cards = useQuery(trpc.cardDesign.list.queryOptions(first, wants("cardDesign")));

  const states: Readonly<Record<StepResource, StepState>> = {
    restaurant: stateOf(restaurants),
    branch: stateOf(branches),
    menu: stateOf(menus),
    menuItem: stateOf(dishes),
    place: stateOf(places),
    qrCode: stateOf(codes),
    cardDesign: stateOf(cards),
  };

  const offered = STEPS.flatMap((step) => {
    const page = pages.get(step.resource);
    return page === undefined ? [] : [{ ...step, page, state: states[step.resource] }];
  });
  if (offered.length === 0) return null;

  // A locked step that is already done still counts; one that cannot be done here does not.
  const counted = offered.filter((step) => !step.page.locked || step.state === "done");
  const done = counted.filter((step) => step.state === "done").length;
  const loading = offered.some((step) => step.state === "loading");
  const next = counted.find((step) => step.state === "todo") ?? null;

  if (loading) {
    return <Skeleton className="h-14 w-full rounded-[min(var(--radius-4xl),24px)]" />;
  }

  if (next === null && counted.every((step) => step.state === "done")) {
    return (
      <Card size="sm" className="flex-row items-center gap-3 px-4">
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          strokeWidth={2}
          className="size-5 shrink-0 text-success"
        />
        <p className="min-w-0 flex-1 font-medium text-sm">Setup complete</p>
        <span className="text-muted-foreground text-xs">
          {String(done)} of {String(counted.length)} steps
        </span>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Get ready for your first order</CardTitle>
        <CardDescription>
          {String(done)} of {String(counted.length)} done. Each step opens the page where it
          happens.
        </CardDescription>
        {next === null ? null : (
          <CardAction>
            <Button size="sm" render={<Link prefetch={false} href={route(next.page.href)} />}>
              {next.title}
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Progress
          aria-label={`Setup: ${String(done)} of ${String(counted.length)} steps done`}
          value={counted.length === 0 ? 0 : (done / counted.length) * 100}
        />
        <ol className="flex flex-col gap-1">
          {offered.map((step, index) => {
            const locked = step.page.locked && step.state !== "done";
            return (
              <li key={step.resource}>
                <Item
                  size="sm"
                  className={cn("-mx-2", step.state === "done" && "text-muted-foreground")}
                  render={<Link prefetch={false} href={route(hrefOf(step.page))} />}
                >
                  <ItemMedia>
                    <StepMark state={step.state} locked={locked} position={index + 1} />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle className={cn(step.state === "done" && "line-through")}>
                      {step.title}
                    </ItemTitle>
                    <ItemDescription className="line-clamp-1">
                      {locked
                        ? "Not included in your plan."
                        : step.state === "failed"
                          ? "Could not check this one. It will try again."
                          : step.detail}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions className="hidden text-muted-foreground text-xs sm:flex">
                    {locked ? (
                      <Badge variant="outline">Upgrade</Badge>
                    ) : (
                      <>
                        <HugeiconsIcon icon={navIcon(step.resource)} strokeWidth={2} />
                        {step.page.label}
                      </>
                    )}
                  </ItemActions>
                </Item>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

/** Done, locked, or the step's number - never colour alone. */
function StepMark({
  state,
  locked,
  position,
}: {
  state: StepState;
  locked: boolean;
  position: number;
}) {
  if (state === "done") {
    return (
      <>
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          strokeWidth={2}
          className="size-6 text-success"
          aria-hidden="true"
        />
        <span className="sr-only">Done</span>
      </>
    );
  }
  if (locked) {
    return (
      <>
        <HugeiconsIcon
          icon={SquareLock02Icon}
          strokeWidth={2}
          className="size-6 text-muted-foreground"
          aria-hidden="true"
        />
        <span className="sr-only">Not in your plan</span>
      </>
    );
  }
  return (
    <span className="flex size-6 items-center justify-center rounded-full border border-border font-medium text-foreground text-xs tabular-nums">
      <span className="sr-only">Step </span>
      {position}
    </span>
  );
}
