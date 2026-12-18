/**
 * SOT: reset-password, password-reset-confirm, auth-surface
 * WHAT   The screen the emailed link lands on, where the token becomes a new password.
 * WHY    The link carries the token in its query string; without this page the email is a
 *        dead end. A missing token is said so plainly - with the way to a fresh link - the
 *        moment the URL is read, instead of after somebody has typed a password for nothing.
 * HOW    resetPassword from @foodos/auth/client with the token taken from the URL the
 *        provider redirected to. Success returns the user to sign-in.
 * HOW    The token is read in an effect, not during render: `window` does not exist while
 *        this page is prerendered, and reading it at module time is what broke the build.
 *        The button waits for the read rather than guessing, so a slow hydration cannot
 *        produce "missing token" on a link that has one.
 * WHERE  apps/web/src/app/(auth)/forgot-password/page.tsx
 */
"use client";

import { resetPassword } from "@foodos/auth/client";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Button } from "@foodos/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Spinner } from "@foodos/ui/spinner";
import { CheckmarkCircle02Icon, Link01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { AuthShell, PasswordInput } from "@/features/auth/auth-shell";

const MIN_PASSWORD = 8;

export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  /** `undefined` while the URL has not been read yet; `null` once it is read and absent. */
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  const passwordShort = password.length < MIN_PASSWORD;
  const showPasswordError = attempted && passwordShort;

  async function handleReset() {
    if (token === null || token === undefined) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }
    setError(null);
    setPending(true);
    const result = await resetPassword({ newPassword: password, token });
    setPending(false);
    if (result.error) setError(result.error.message ?? "That did not work. Try again.");
    else setDone(true);
  }

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="It replaces the old one immediately."
      error={error}
      footer={<Link href="/sign-in">Back to sign in</Link>}
    >
      {done ? (
        <div className="flex flex-col gap-4">
          <Alert variant="success">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
            <AlertTitle>Password updated</AlertTitle>
            <AlertDescription>You can sign in with it now.</AlertDescription>
          </Alert>
          <Button size="lg" className="w-full" render={<Link href="/sign-in" />}>
            Sign in
          </Button>
        </div>
      ) : token === null ? (
        <div className="flex flex-col gap-4">
          <Alert variant="warning">
            <HugeiconsIcon icon={Link01Icon} strokeWidth={2} />
            <AlertTitle>This link is incomplete</AlertTitle>
            <AlertDescription>
              It is missing the token that proves it came from us. Request a fresh link - it takes a
              minute.
            </AlertDescription>
          </Alert>
          <Button size="lg" className="w-full" render={<Link href="/forgot-password" />}>
            Request a new link
          </Button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setAttempted(true);
            if (passwordShort) return;
            void handleReset();
          }}
        >
          <FieldGroup>
            <Field data-invalid={showPasswordError}>
              <FieldLabel htmlFor="reset-password">New password</FieldLabel>
              <PasswordInput
                id="reset-password"
                autoComplete="new-password"
                required
                aria-invalid={showPasswordError}
                aria-describedby="reset-password-hint"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {showPasswordError ? (
                <FieldError id="reset-password-hint">Use at least eight characters.</FieldError>
              ) : (
                <FieldDescription id="reset-password-hint">
                  Eight characters or more.
                </FieldDescription>
              )}
            </Field>
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={pending || token === undefined}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {pending ? "Saving…" : "Set password"}
            </Button>
          </FieldGroup>
        </form>
      )}
    </AuthShell>
  );
}
