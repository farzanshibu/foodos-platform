/**
 * SOT: sign-in, auth-surface, callback-return
 * WHAT   The front door - and the way back to wherever you were headed.
 * WHY    Invitations, checkout returns and locked-resource redirects all used to die here:
 *        the destination was dropped and everybody landed on the same page. The `callback`
 *        query parameter survives the round trip, so an invitee who signed in from their
 *        email lands on the invite, not a blank dashboard. With no callback, /home sends each
 *        person to the page they start on - a cook to the kitchen, a manager to Today.
 * HOW    callback is read from the URL at submit time and passed to the provider, which does a
 *        full navigation to it. It is validated to be a local path before it is ever used.
 * HOW    "Forgot your password?" sits on the password label, where somebody who cannot
 *        remember it is already looking.
 * WHERE  apps/web/src/app/(auth)/callback.ts, apps/web/src/app/(auth)/invite/[id]/page.tsx,
 *        apps/web/src/features/auth/auth-shell.tsx
 */
"use client";

import { signIn } from "@foodos/auth/client";
import { Button } from "@foodos/ui/button";
import { Field, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import Link from "next/link";
import { useState } from "react";

import { callbackFromUrl } from "@/app/(auth)/callback";
import { AuthShell, PasswordInput } from "@/features/auth/auth-shell";

export default function SignInPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSignIn() {
    setError(null);
    setPending(true);
    const result = await signIn.email({ email, password, callbackURL: callbackFromUrl() });
    // On success the provider is already navigating away, so the button stays pending until
    // the page leaves rather than flashing back to "Sign in" for a moment.
    if (result.error) {
      setPending(false);
      setError(result.error.message ?? "That did not work. Check your details.");
    }
  }

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back."
      error={error}
      footer={
        <span>
          New to FoodOS? <Link href="/sign-up">Create an account</Link>
        </span>
      }
    >
      {/* A real form, so the browser offers saved credentials and Enter submits. */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSignIn();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="sign-in-email">Email</FieldLabel>
            <Input
              id="sign-in-email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@restaurant.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="sign-in-password">Password</FieldLabel>
              <Link
                href="/forgot-password"
                className="text-muted-foreground text-sm underline-offset-4 hover:text-foreground hover:underline"
              >
                Forgot your password?
              </Link>
            </div>
            <PasswordInput
              id="sign-in-password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </FieldGroup>
      </form>
    </AuthShell>
  );
}
