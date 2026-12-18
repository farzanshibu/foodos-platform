/**
 * SOT: project-list-ui, project-create-form, project-cards
 * WHAT   The organisation's projects as cards, and the dialog that creates one.
 * WHY    Both halves of the mirror in one file: <Gate> decides whether the create control
 *        exists, and <UpgradePrompt> renders the platform's own denial if the plan is the
 *        blocker. The upsell sits in the page, not in the header slot, because an alert
 *        squeezed beside a heading reads as a broken button.
 * WHY    Create is a dialog rather than a header row because it shows what the name becomes:
 *        the slug the server will store is derived as you type and shown under the field.
 * HOW    The list's query is seeded with the server's rows, so the first paint is complete;
 *        a successful create invalidates it and the new card arrives with the refetch.
 * WHERE  apps/web/src/app/(dashboard)/projects/page.tsx, apps/web/src/features/projects/rules.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Button } from "@foodos/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@foodos/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { UpgradePrompt } from "@foodos/ui/upgrade-prompt";
import { Add01Icon, Folder01Icon, FolderAddIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { navLabel } from "@/components/nav-links";
import { PageShell } from "@/features/manage/page-shell";
import { slugify } from "@/features/projects/rules";
import { useTRPC } from "@/trpc/react";

type Project = OutputOf<"project", "read">["items"][number];

/**
 * Pinned to one locale and UTC so the server's markup and the browser's agree; a creation
 * date needs to be readable, not local to the minute.
 */
const CREATED = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

const MIN_NAME = 2;

export function ProjectList({ initialItems }: { initialItems: Project[] }) {
  const trpc = useTRPC();
  const access = useAccess("project", "create");

  const projects = useQuery(
    trpc.project.list.queryOptions(
      { limit: 20, includeArchived: false },
      { initialData: { items: initialItems, nextCursor: null } },
    ),
  );

  const items = projects.data.items;
  // `fallback={null}`: a plan refusal is said once, in the page, rather than in the header.
  const create = (
    <Gate resource="project" operation="create" fallback={null}>
      <CreateProjectDialog />
    </Gate>
  );

  return (
    <PageShell
      title={navLabel("project", "Projects")}
      description="Every workspace your organisation runs, and what each one is called."
      action={items.length === 0 ? undefined : create}
    >
      {access.permitted && !access.decision.allowed ? (
        <UpgradePrompt decision={access.decision} />
      ) : null}

      {items.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={FolderAddIcon} strokeWidth={2} />
              </EmptyMedia>
              <EmptyTitle>No projects yet</EmptyTitle>
              <EmptyDescription>
                A project is where a site&apos;s menus, orders and staff live. Name the first one
                and everything else hangs off it.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{create}</EmptyContent>
          </Empty>
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((project) => (
            <li key={project.id} className="flex">
              <Card className="flex-1">
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <HugeiconsIcon
                      icon={Folder01Icon}
                      strokeWidth={2}
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="truncate">{project.name}</span>
                  </CardTitle>
                  <CardDescription className="line-clamp-2">
                    {project.description ?? "No description yet."}
                  </CardDescription>
                </CardHeader>
                <CardFooter className="mt-auto justify-between gap-3 text-muted-foreground text-xs">
                  <span className="truncate font-mono">/{project.slug}</span>
                  <time className="shrink-0" dateTime={project.createdAt.toISOString()}>
                    {CREATED.format(project.createdAt)}
                  </time>
                </CardFooter>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function CreateProjectDialog() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

  const create = useMutation(
    trpc.project.create.mutationOptions({
      onSuccess: (project) => {
        toast.success("Project created", { description: project.name });
        setName("");
        setOpen(false);
        void queryClient.invalidateQueries({ queryKey: trpc.project.list.queryKey() });
      },
    }),
  );

  const slug = slugify(name);
  const ready = name.trim().length >= MIN_NAME && slug.length >= MIN_NAME;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) create.reset();
      }}
    >
      <DialogTrigger render={<Button />}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
        New project
      </DialogTrigger>
      <DialogContent>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) create.mutate({ name: name.trim(), slug });
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Name it the way your team says it. Its address is made from the name.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-project-name">Name</FieldLabel>
              <Input
                id="new-project-name"
                autoComplete="off"
                placeholder="Blue Door, Soho"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldDescription>
                {slug.length === 0 ? (
                  "At least two characters."
                ) : (
                  <>
                    Its address will be <span className="font-mono text-foreground">/{slug}</span>
                  </>
                )}
              </FieldDescription>
            </Field>
          </FieldGroup>
          <Denial error={create.error} resource="project" />
          <DialogFooter>
            <Button type="submit" disabled={!ready || create.isPending}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
