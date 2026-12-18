import { env } from "@foodos/env";
import type { NextConfig } from "next";

/**
 * Short links for printed material: SHORT_LINKS="pvr=q_AbC123,cafe=q_XyZ789" makes /pvr land
 * on the QR code /q/q_AbC123. Config redirects run before the auth proxy, so a diner with no
 * account reaches the guest surface, and the token stays the only thing that grants a table.
 * Read at build time, which is fine: changing a link is a deploy.
 */
function shortLinks(): { source: string; destination: string; permanent: false }[] {
  return env
    .shortLinks()
    .split(",")
    .map((pair) => pair.trim().split("="))
    .filter(
      (pair): pair is [string, string] =>
        pair.length === 2 &&
        /^[a-z0-9-]+$/.test(pair[0] ?? "") &&
        /^q_[A-Za-z0-9]+$/.test(pair[1] ?? ""),
    )
    .map(([slug, token]) => ({ source: `/${slug}`, destination: `/q/${token}`, permanent: false }));
}

const nextConfig: NextConfig = {
  typedRoutes: true,
  redirects: () => Promise.resolve(shortLinks()),
  /**
   * Cache Components: every route prerenders its static frame (the skeleton shells in
   * components/dashboard-skeleton.tsx and features/table/guest-skeleton.tsx) and streams the
   * request-bound part behind Suspense. Nothing tenant-scoped is cached: data still flows
   * through the gateway per request, signed per org. Partial Prefetching makes a Link
   * prefetch exactly that static App Shell, so navigation paints instantly.
   */
  cacheComponents: true,
  partialPrefetching: true,
  // Automatic memoization: components and hooks re-render only when what they read changes,
  // without hand-written useMemo/useCallback drifting out of date.
  reactCompiler: true,
  experimental: {
    // Only the icons and primitives actually used ship to the browser, not the whole set.
    optimizePackageImports: ["@hugeicons/core-free-icons", "@hugeicons/react", "@ui-sdk/react"],
  },
  transpilePackages: [
    "@foodos/registry",
    "@foodos/contracts",
    "@foodos/core",
    "@foodos/transport",
    "@foodos/auth",
    "@foodos/billing",
    "@foodos/ui",
  ],
};

export default nextConfig;
