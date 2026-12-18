/**
 * SOT: projects-page, project-list-mount
 * WHAT   The organisation's projects, fetched on the server and handed to the list.
 * WHY    The first paint already has every card: the list's own query takes over from this
 *        data rather than starting empty and filling in.
 * HOW    Server component -> gateway block -> NATS -> projects service. Same path as the
 *        browser.
 * WHERE  apps/web/src/features/projects/project-list.tsx
 */
import { ProjectList } from "@/features/projects/project-list";
import { api } from "@/trpc/server";

export default async function ProjectsPage() {
  const { items } = await api.project.list({ limit: 20, includeArchived: false });
  return <ProjectList initialItems={items} />;
}
