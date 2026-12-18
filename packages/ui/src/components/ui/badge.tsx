/**
 * SOT: badge, badge-primitive
 * WHAT   shadcn badge on UI SDK, style ui-sdk-rhea (preset b5LCkvXCy).
 * WHY    One vocabulary for every surface. Restyle by editing variants here, never per call site.
 * WHERE  packages/ui/components.json, apps/web/src/app/globals.css
 */

import { mergeProps, type RenderProp, renderElement } from "@ui-sdk/react/primitive";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-2xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary: "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20",
        outline: "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost: "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        // FoodOS status tones: order, ticket and plan states read the same on every screen.
        success: "bg-success/10 text-success dark:bg-success/20",
        warning: "bg-warning/15 text-warning-foreground dark:bg-warning/20 dark:text-warning",
        info: "bg-info/10 text-info dark:bg-info/20",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: React.ComponentProps<"span"> & { render?: RenderProp } & VariantProps<typeof badgeVariants>) {
  return renderElement(
    "span",
    mergeProps(
      { "data-slot": "badge", "data-variant": variant },
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
  );
}

export { Badge, badgeVariants };
