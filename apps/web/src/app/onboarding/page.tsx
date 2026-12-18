/**
 * SOT: onboarding, second-workspace, organisation-create-ui
 * WHAT   A second workspace. The first one is created at signup, so nobody lands here
 *        without an organisation any more - this is the path for running more than one.
 * WHY    It goes through the gateway rather than `organization.create` on the auth client:
 *        that endpoint is refused now (see api/auth/superseded.ts) because it carried no role
 *        gate, no rate limit and no plan limit, and left no audit row. Creating is a mutation
 *        the block guards; `setActive` is still the auth client's, because it mutates the
 *        session and a service never sees one.
 * HOW    The short name the organisation will be known by is derived as you type and shown
 *        under the field, so nobody is surprised by the slug the server stores.
 * HOW    Once the new workspace is active, a full load of /home opens its start page - a full
 *        load because the active organisation lives in the session, and every server-rendered
 *        page has to read the new one rather than the one this page was rendered with.
 * WHERE  apps/web/src/features/projects/rules.ts, apps/web/src/features/auth/auth-shell.tsx,
 *        apps/web/src/app/home/route.ts
 */
"use client";

import { organization } from "@foodos/auth/client";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { HOME_ENTRY } from "@/components/nav-links";
import { AuthShell } from "@/features/auth/auth-shell";
import { slugify } from "@/features/projects/rules";
import { useTRPC } from "@/trpc/react";

export default function OnboardingPage() {
  const trpc = useTRPC();
  const [name, setName] = useState("");

  const create = useMutation(
    trpc.organization.create.mutationOptions({
      onSuccess: async (created) => {
        await organization.setActive({ organizationId: created.id });
        window.location.assign(HOME_ENTRY);
      },
    }),
  );

  const slug = slugify(name);
  const ready = name.trim().length >= 2 && slug.length > 0;

  return (
    <AuthShell
      title="Name your organisation"
      subtitle="Menus, floors, plans and teammates all belong to an organisation."
      error={null}
      footer={<a href={HOME_ENTRY}>Back to the app</a>}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) create.mutate({ name, slug });
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="organisation-name">Organisation name</FieldLabel>
            <Input
              id="organisation-name"
              autoComplete="organization"
              placeholder="Blue Door Kitchen"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <FieldDescription>
              {slug.length === 0 ? (
                "At least two characters."
              ) : (
                <>
                  Known as <span className="font-mono text-foreground">{slug}</span>
                </>
              )}
            </FieldDescription>
          </Field>
          <Denial error={create.error} resource="organization" />
          <Button type="submit" size="lg" className="w-full" disabled={!ready || create.isPending}>
            {create.isPending ? <Spinner data-icon="inline-start" /> : null}
            {create.isPending ? "Creating…" : "Create organisation"}
          </Button>
        </FieldGroup>
      </form>
    </AuthShell>
  );
}
