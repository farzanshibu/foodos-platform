/**
 * SOT: manage-more, mobile-overflow
 * WHAT   Everything the phone's bottom bar does not have room for.
 * WHY    The bottom bar carries the four things somebody does mid-shift. This is the rest of
 *        the sidebar, rendered as a grid of rows a thumb can hit, gated by exactly the same
 *        registry decisions - so nothing appears here that would redirect on arrival.
 * HOW    A server component end to end: the grant and the entitlements are read here, and
 *        every row is a plain link, so nothing on this page hydrates.
 * WHERE  apps/web/src/components/mobile-nav.tsx, apps/web/src/app/(dashboard)/layout.tsx
 */
import { identify } from "@foodos/auth";
import { NAV_GROUPS, navFor } from "@foodos/registry";
import { Badge } from "@foodos/ui/badge";
import { Item, ItemActions, ItemContent, ItemTitle } from "@foodos/ui/item";
import { ArrowRight01Icon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { route } from "@/components/nav-links";
import { PageShell } from "@/features/manage/page-shell";
import { gatewayDeps } from "@/gateway/deps";

export default async function ManageMorePage() {
  const identity = await identify(await headers());
  if (identity === null) redirect("/sign-in");

  const entitlements = await gatewayDeps.entitlements(identity.orgId);
  // The same grant the layout builds: rank and roster, so a post somebody is not on does
  // not appear here either.
  const items = navFor({ role: identity.role, stations: identity.stations }, entitlements);

  const sections = NAV_GROUPS.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);

  return (
    <PageShell title="Everything else" description="Everything the bottom bar has no room for.">
      {/* Grouped, not one long run: the eye reads the group heading and skips the rest, the
          way a phone's settings screen is read. Each row is the whole target. */}
      <div className="flex flex-col gap-6">
        {sections.map((section) => (
          <section key={section.group} className="flex flex-col gap-2">
            <h2 className="px-1 font-medium text-muted-foreground text-xs uppercase tracking-[0.08em]">
              {section.group}
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {section.items.map((item) => (
                <li key={item.href}>
                  <Item
                    variant="outline"
                    className="h-full"
                    render={<Link href={route(item.href)} />}
                  >
                    <ItemContent>
                      <ItemTitle>{item.label}</ItemTitle>
                    </ItemContent>
                    <ItemActions>
                      {item.locked ? (
                        <Badge variant="outline">
                          <HugeiconsIcon
                            icon={SquareLock02Icon}
                            strokeWidth={2}
                            data-icon="inline-start"
                          />
                          Upgrade
                        </Badge>
                      ) : (
                        <HugeiconsIcon
                          icon={ArrowRight01Icon}
                          strokeWidth={2}
                          className="size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                    </ItemActions>
                  </Item>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </PageShell>
  );
}
