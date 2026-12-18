/**
 * SOT: auth-shell, auth-error-banner, one-auth-surface, password-input
 * WHAT   The shared frame every auth screen sits in, the one error banner they share, and
 *        the password field with its show/hide switch.
 * WHY    Sign in, sign up, forgot/reset password and invite accept were each rolling their
 *        own centred column and their own error paragraph, so failures looked different on
 *        every screen. One shell means one place a mistake is described - always as a
 *        sentence, never as a raw provider error code.
 * WHY    A card on a tinted page, not a bare column: the front door is the first thing a
 *        customer sees, and a form floating on white reads as unfinished. The mark and the
 *        product name sit above it so the page says whose door it is.
 * WHY    Passwords can be revealed because they are typed on phones, where a mistyped
 *        character is invisible until the provider refuses it.
 * HOW    <AuthShell title="…" error={messageOrNull}>…</AuthShell>. The message is whatever
 *        the caller took from the provider's result; null renders nothing.
 * WHERE  apps/web/src/app/(auth)/*
 */
"use client";

import { Alert, AlertTitle } from "@foodos/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@foodos/ui/input-group";
import { AlertCircleIcon, EyeIcon, ViewOffSlashIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { type ComponentProps, useState } from "react";

export function AuthShell({
  title,
  subtitle,
  error,
  children,
  footer,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly error: string | null;
  readonly children: React.ReactNode;
  readonly footer?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-surface px-6 py-12">
      <Link
        href="/"
        className="flex items-center gap-2 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span aria-hidden="true" className="size-6 rounded-lg bg-primary" />
        <span className="font-heading font-semibold text-base tracking-tight">FoodOS</span>
      </Link>

      <div className="flex w-full max-w-sm flex-col gap-6">
        <Card>
          <CardHeader className="text-center">
            <CardTitle>
              <h1 className="font-heading font-semibold text-xl tracking-tight">{title}</h1>
            </CardTitle>
            {subtitle === undefined ? null : <CardDescription>{subtitle}</CardDescription>}
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            {error === null ? null : (
              <Alert variant="destructive">
                <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
                <AlertTitle>{error}</AlertTitle>
              </Alert>
            )}
            {children}
          </CardContent>
        </Card>

        {footer === undefined ? null : (
          <div className="text-balance text-center text-muted-foreground text-sm [&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-primary">
            {footer}
          </div>
        )}
      </div>
    </main>
  );
}

/**
 * A password input with a reveal switch. Takes every input prop, so autoComplete, id,
 * aria-invalid and the value pass straight through to the control.
 */
export function PasswordInput(props: Omit<ComponentProps<typeof InputGroupInput>, "type">) {
  const [visible, setVisible] = useState(false);

  return (
    <InputGroup>
      <InputGroupInput type={visible ? "text" : "password"} {...props} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          onClick={() => {
            setVisible((shown) => !shown);
          }}
        >
          <HugeiconsIcon icon={visible ? ViewOffSlashIcon : EyeIcon} strokeWidth={2} />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
