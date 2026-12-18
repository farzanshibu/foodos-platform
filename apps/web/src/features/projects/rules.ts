/**
 * SOT: project-rules, slug-rules, client-mirror-projects
 * WHAT   The one function that turns a typed name into a slug.
 * WHY    Two forms suggest a slug - a new project and a new organisation - and both must
 *        produce what the contract accepts (lowercase, digits, hyphens, at most 48), or the
 *        preview under the field promises an address the server then refuses.
 * HOW    Pure and dependency-free, so a form can call it on every keystroke.
 * WHERE  apps/web/src/features/projects/project-list.tsx, apps/web/src/app/onboarding/page.tsx,
 *        packages/contracts/src/resources/project.contract.ts
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}
