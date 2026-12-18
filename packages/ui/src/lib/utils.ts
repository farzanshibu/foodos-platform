/**
 * SOT: cn, class-merge, shadcn-utils
 * WHAT   The class merger every component runs its className through.
 * WHY    `cn` is the compiled drop-in for clsx + tailwind-merge that shadcn now ships: same
 *        conflict resolution, no runtime class-group table to build on first call, a fraction
 *        of the bytes. A caller still overrides without fighting specificity.
 */
export { cn } from "cn";
