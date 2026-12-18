/**
 * SOT: sign-up, create-account, auth-surface
 * WHAT   Account creation, on the same surface as every other auth screen.
 * WHY    A starter with only a sign-in screen sends every new customer through the
 *        provider's defaults or away from the product. The first workspace is created
 *        server-side at signup by @foodos/auth's user hook, so this page needs no
 *        organisation logic at all - it creates an account and lands in it.
 * WHY    The provider signs the new account in but, unlike sign-in, does not navigate, so a
 *        successful sign-up used to leave somebody staring at the form they had just filled
 *        in. It goes on to the `callback` it was sent with - an invitee back to their invite -
 *        or to /home, which opens the start page for whoever they now are.
 * HOW    signUp.email from @foodos/auth/client; errors render in the shared banner. A
 *        password the provider is certain to refuse is caught here first, on the field
 *        itself, instead of as a round trip and a banner.
 * WHERE  apps/web/src/app/(auth)/callback.ts, apps/web/src/features/auth/auth-shell.tsx,
 *        packages/auth/src/auth.ts (the hook)
 */
"use client";

import { signUp } from "@foodos/auth/client";
import { Button } from "@foodos/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import Link from "next/link";
import { useState } from "react";

import { callbackFromUrl } from "@/app/(auth)/callback";
import { AuthShell, PasswordInput } from "@/features/auth/auth-shell";

const MIN_PASSWORD = 8;

export default function SignUpPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const passwordShort = password.length < MIN_PASSWORD;
  const showPasswordError = attempted && passwordShort;

  async function handleSignUp() {
    setError(null);
    setPending(true);
    const destination = callbackFromUrl();
    const result = await signUp.email({ name, email, password, callbackURL: destination });
    if (result.error) {
      setPending(false);
      setError(result.error.message ?? "That did not work. Check your details.");
      return;
    }
    // A full load rather than a router push: the session cookie was set by this response, and
    // every server-rendered page from here on must read it. Pending stays on until it leaves.
    window.location.assign(destination);
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Your first workspace is made for you as you sign up."
      error={error}
      footer={
        <span>
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </span>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setAttempted(true);
          if (passwordShort) return;
          void handleSignUp();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="sign-up-name">Name</FieldLabel>
            <Input
              id="sign-up-name"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="sign-up-email">Email</FieldLabel>
            <Input
              id="sign-up-email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@restaurant.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field data-invalid={showPasswordError}>
            <FieldLabel htmlFor="sign-up-password">Password</FieldLabel>
            <PasswordInput
              id="sign-up-password"
              autoComplete="new-password"
              required
              aria-invalid={showPasswordError}
              aria-describedby="sign-up-password-hint"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {showPasswordError ? (
              <FieldError id="sign-up-password-hint">Use at least eight characters.</FieldError>
            ) : (
              <FieldDescription id="sign-up-password-hint">
                Eight characters or more.
              </FieldDescription>
            )}
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {pending ? "Creating your account…" : "Create account"}
          </Button>
        </FieldGroup>
      </form>
    </AuthShell>
  );
}
