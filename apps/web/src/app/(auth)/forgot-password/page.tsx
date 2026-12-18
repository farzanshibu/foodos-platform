/**
 * SOT: forgot-password, password-reset-request, auth-surface
 * WHAT   The ask-for-a-reset-link screen.
 * WHY    Without it a locked-out customer has no path back in. The delivery itself is the
 *        provider's job; this page only asks for it and reports what happened - including
 *        the same sentence for unknown emails, so the form cannot be used to learn who has
 *        an account.
 * HOW    forgetPassword from @foodos/auth/client with redirectTo pointing at
 *        /reset-password, where the token in the link is exchanged for a new password.
 *        Once sent, the form gives way to the confirmation, with a way back to it for a
 *        mistyped address.
 * WHERE  apps/web/src/app/(auth)/reset-password/page.tsx, packages/auth/src/auth.ts
 */
"use client";

import { requestPasswordReset } from "@foodos/auth/client";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Button } from "@foodos/ui/button";
import { Field, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import { MailOpen01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useState } from "react";

import { AuthShell } from "@/features/auth/auth-shell";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleSend() {
    setError(null);
    setPending(true);
    const result = await requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setPending(false);
    if (result.error) {
      setError(result.error.message ?? "That did not work. Check your details.");
      return;
    }
    setSent(true);
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="We will email you a link that sets a new one."
      error={error}
      footer={
        <span>
          Remembered it? <Link href="/sign-in">Sign in</Link>
        </span>
      }
    >
      {sent ? (
        <div className="flex flex-col gap-4">
          <Alert variant="success">
            <HugeiconsIcon icon={MailOpen01Icon} strokeWidth={2} />
            <AlertTitle>Check your email</AlertTitle>
            <AlertDescription>
              If an account exists for {email}, a reset link is on its way.
            </AlertDescription>
          </Alert>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              setSent(false);
            }}
          >
            Use a different email
          </Button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleSend();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="forgot-email">Email</FieldLabel>
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@restaurant.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Button type="submit" size="lg" className="w-full" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {pending ? "Sending…" : "Send reset link"}
            </Button>
          </FieldGroup>
        </form>
      )}
    </AuthShell>
  );
}
