/**
 * SOT: aspect-ratio, aspect-ratio-primitive
 * WHAT   shadcn aspect-ratio on UI SDK, style ui-sdk-rhea (preset b5LCkvXCy).
 * WHY    One vocabulary for every surface. Restyle by editing variants here, never per call site.
 * WHERE  packages/ui/components.json, apps/web/src/app/globals.css
 */
import { cn } from "../../lib/utils";

function AspectRatio({
  ratio,
  className,
  ...props
}: React.ComponentProps<"div"> & { ratio: number }) {
  return (
    <div
      data-slot="aspect-ratio"
      style={
        {
          "--ratio": ratio,
        } as React.CSSProperties
      }
      className={cn("relative aspect-(--ratio)", className)}
      {...props}
    />
  );
}

export { AspectRatio };
