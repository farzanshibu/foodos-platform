/**
 * SOT: invite-accept, invitation-landing, auth-surface
 * WHAT   Where an invitation link lands, signed in or not.
 * WHY    An emailed invite used to drop the invitee on a blank sign-in with the
 *        destination lost. This page keeps the invitation id in the URL: a signed-out
 *        visitor is offered sign-in with a callback straight back here, and a signed-in
 *        one accepts in place. Nobody is redirected away from a page built for them.
 * HOW    organization.acceptInvitation from @foodos/auth/client. The session hook in
 *        @foodos/auth picks the membership up on the next sign-in if they arrive cold. Once
 *        accepted, a full load of /home lands them on the page their new seat starts on, with
 *        every server-rendered page re-reading the session the acceptance just changed.
 *        While the session is still being read, the card holds its final height with
 *        skeletons, so the buttons do not jump in under the cursor.
 * WHERE  packages/auth/src/auth.ts (invitationExpiresIn), apps/web/src/app/(auth)/sign-in,
 *        apps/web/src/app/home/route.ts
 */
"use client";

import { organization, useSession } from "@foodos/auth/client";
import { Button } from "@foodos/ui/button";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { UserAdd01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { use, useState } from "react";

import { HOME_ENTRY } from "@/components/nav-links";
import { AuthShell } from "@/features/auth/auth-shell";

export default function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // useSession, not a server check: this page must render for signed-out visitors too.
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const callback = encodeURIComponent(`/invite/${id}`);

  async function handleAccept() {
    setError(null);
    setPending(true);
    const result = await organization.acceptInvitation({ invitationId: id });
    if (result.error) {
      setPending(false);
      setError(result.error.message ?? "That invitation could not be accepted.");
      return;
    }
    window.location.assign(HOME_ENTRY);
  }

  if (session.isPending) {
    return (
      <AuthShell title="Your invitation" subtitle="Checking who is signed in…" error={null}>
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </AuthShell>
    );
  }

  if (session.data === null) {
    return (
      <AuthShell
        title="You have been invited"
        subtitle="Sign in, or create an account, to join the team that invited you."
        error={null}
      >
        <div className="flex flex-col gap-3">
          <Button
            size="lg"
            className="w-full"
            render={<Link href={`/sign-in?callback=${callback}`} />}
          >
            Sign in to accept
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="w-full"
            render={<Link href={`/sign-up?callback=${callback}`} />}
          >
            Create an account
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Join your team"
      subtitle={`You are signed in as ${session.data.user.email}. Accepting adds this account to the team that invited you.`}
      error={error}
    >
      <Button
        size="lg"
        className="w-full"
        disabled={pending}
        onClick={() => {
          void handleAccept();
        }}
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={2} data-icon="inline-start" />
        )}
        {pending ? "Accepting…" : "Accept invitation"}
      </Button>
    </AuthShell>
  );
}
