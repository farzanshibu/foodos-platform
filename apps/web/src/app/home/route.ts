/**
 * SOT: role-home, home-redirect, post-sign-in-landing, start-page
 * WHAT   `/home` - the one address every way into the app points at, answered with a redirect
 *        to the page this person starts their shift on.
 * WHY    Sign-in, sign-up, accepting an invitation, finishing onboarding and the landing page's
 *        "Open the app" all used to hard-code a page, and the page they hard-coded was a leftover
 *        nobody works from. A cook should open on the kitchen display and a manager on today's
 *        overview, and none of those five places can know which one somebody is - only the
 *        membership row can.
 * HOW    Identity exactly as the dashboard layout reads it (`identify`, then entitlements), and
 *        the answer from the registry's `homeFor`, which only ever names a page `navFor` shows
 *        unlocked or the overview, so the destination never redirects again. No identity -
 *        signed out, or signed in with no organisation to act in - goes to /sign-in, which is
 *        where the layout sends the same person; /sign-in never redirects here by itself, so
 *        the two cannot loop.
 * HOW    A route handler rather than a page: it renders nothing, so it needs no Suspense
 *        boundary under Cache Components, and it answers with a real 307 that a full page load
 *        follows. Reading the request's headers makes it dynamic, so it is never prerendered.
 * WHERE  packages/registry/src/derive.ts (homeFor), apps/web/src/app/(dashboard)/layout.tsx
 */
import { identify } from "@foodos/auth";
import { homeFor } from "@foodos/registry";
import { type NextRequest, NextResponse } from "next/server";

import { gatewayDeps } from "@/gateway/deps";

const SIGN_IN = "/sign-in";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const identity = await identify(request.headers);
  const destination =
    identity === null
      ? SIGN_IN
      : homeFor(
          { role: identity.role, stations: identity.stations },
          await gatewayDeps.entitlements(identity.orgId),
        );

  const url = request.nextUrl.clone();
  url.pathname = destination;
  url.search = "";
  return NextResponse.redirect(url);
}
