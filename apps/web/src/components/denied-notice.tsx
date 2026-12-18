/**
 * SOT: denied-notice, denied-toast, route-guard-explained
 * WHAT   The one sentence that explains why you are not where you clicked: "You don't have
 *        access to <page>", said once, after the route guard sent you home.
 * WHY    The dashboard layout refuses a page the grant may not see and sends the person to
 *        their own start page. Doing that silently looks like a broken link - you click Audit
 *        log and land on Today with no idea why - so the guard leaves `?denied=<resource>` and
 *        this says it out loud, in the registry's own name for the page.
 * HOW    Reads the parameter, toasts, then strips it with `router.replace` so a reload or the
 *        back button does not say it again. The resource is parsed with `isResourceKey` - the
 *        URL is the browser's, so anything else is ignored rather than echoed into a toast.
 *        The toast carries an id, so a double effect in development updates it, not repeats it.
 * WHERE  apps/web/src/app/(dashboard)/layout.tsx (the redirect that sets it)
 */
"use client";

import { isResourceKey, RESOURCES } from "@foodos/registry";
import { toast } from "@foodos/ui/toast";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { DENIED_PARAM, navLabel, route } from "@/components/nav-links";

export function DeniedNotice() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const denied = params.get(DENIED_PARAM);

  useEffect(() => {
    if (denied === null) return;
    if (isResourceKey(denied)) {
      toast.warning(`You don't have access to ${navLabel(denied, RESOURCES[denied].label)}`, {
        id: `${DENIED_PARAM}:${denied}`,
      });
    }
    const rest = new URLSearchParams(params.toString());
    rest.delete(DENIED_PARAM);
    const search = rest.toString();
    router.replace(route(search === "" ? pathname : `${pathname}?${search}`), { scroll: false });
  }, [denied, params, pathname, router]);

  return null;
}
