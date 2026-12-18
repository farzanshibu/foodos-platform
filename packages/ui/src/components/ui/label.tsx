/**
 * SOT: label, label-primitive
 * WHAT   shadcn label on UI SDK, style ui-sdk-rhea (preset b5LCkvXCy).
 * WHY    One vocabulary for every surface. Restyle by editing variants here, never per call site.
 * WHERE  packages/ui/components.json, apps/web/src/app/globals.css
 */
"use client";

import type * as React from "react";
import { cn } from "../../lib/utils";

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: generic Label primitive; callers associate it with htmlFor or nesting
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
