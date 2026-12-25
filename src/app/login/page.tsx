"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { AuthHeading, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { SectionMessage } from "@/components/ui/feedback";
import { FormField, Input, PasswordInput } from "@/components/ui/input";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

const REMEMBER_EMAIL_KEY = "pm-cortex-remember-email";

// Take the saved preference after hydration, then keep edits local to this form.
const subscribeToInitialEmail = () => () => {};

function readSavedEmail() {
  try {
    return window.localStorage.getItem(REMEMBER_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next");
  const errorParam = searchParams.get("error");
  const boundary = getSupabaseBoundaryStatus();

  const savedEmail = React.useSyncExternalStore(subscribeToInitialEmail, readSavedEmail, () => "");
  const [editedEmail, setEmail] = useState<string>();
  const email = editedEmail ?? savedEmail;
  const [password, setPassword] = useState("");
  const [rememberChoice, setRememberMe] = useState<boolean>();
  const rememberMe = rememberChoice ?? Boolean(savedEmail);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(() => {
    if (errorParam === "deactivated") {
      return "This account has been deactivated. Contact an Administrator.";
    }
    if (errorParam === "auth_callback_failed" || errorParam === "invalid_token") {
      return "Authentication link expired or invalid. Request a new link or sign in.";
    }
    return null;
  });

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      if (typeof field === "string") {
        setInvalidField(field);
        (e.currentTarget.elements.namedItem(field) as HTMLInputElement | null)?.focus();
      }
      setErrorMessage(
        parsed.error.issues[0]?.message ?? "Check your email and password."
      );
      return;
    }

    if (!boundary.configured) {
      setErrorMessage(
        "Supabase authentication is not configured in this environment. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: parsed.data.email,
        password: parsed.data.password,
      });

      if (error) {
        setErrorMessage(error.message || "Invalid email or password.");
        return;
      }

      if (typeof window !== "undefined") {
        if (rememberMe) {
          window.localStorage.setItem(REMEMBER_EMAIL_KEY, parsed.data.email);
        } else {
          window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
        }
      }

      const safeNext =
        nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//")
          ? nextPath
          : "/overview";
      router.replace(safeNext);
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to sign in right now."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <AuthHeading title="Welcome back">
        Sign in to your account to access FynFlow.
      </AuthHeading>

      {!boundary.configured ? (
        <SectionMessage tone="warning" className="mb-4">
          Supabase credentials are not configured yet. Local demo workspace
          remains accessible at{" "}
          <Link href="/overview" className="font-semibold underline">
            Dashboard
          </Link>
          .
        </SectionMessage>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5 [&_input]:min-h-control-large" noValidate>
        <FormField label="Email address" htmlFor="login-email">
          <Input
            id="login-email"
            name="email"
            aria-invalid={invalidField === "email" || undefined}
            aria-describedby={invalidField === "email" ? "login-error" : undefined}
            spellCheck={false}
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isSubmitting}
          />
        </FormField>

        <FormField
          label="Password"
          htmlFor="login-password"
          labelAside={
            <Link
              href="/forgot-password"
              className="text-support font-medium text-link underline-offset-2 hover:underline"
            >
              Forgot password?
            </Link>
          }
        >
          <PasswordInput
            id="login-password"
            name="password"
            aria-invalid={invalidField === "password" || undefined}
            aria-describedby={invalidField === "password" ? "login-error" : undefined}
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={isSubmitting}
            className="font-sans text-body"
          />
        </FormField>

        <label
          htmlFor="login-remember"
          className="inline-flex min-h-target cursor-pointer items-center gap-2.5 text-body text-text-secondary select-none"
        >
          <Checkbox
            id="login-remember"
            name="rememberEmail"
            checked={rememberMe}
            onCheckedChange={(checked) => setRememberMe(checked === true)}
          />
          <span>Remember me</span>
        </label>

        {errorMessage ? (
          <SectionMessage id="login-error" tone="danger" role="alert">
            {errorMessage}
          </SectionMessage>
        ) : null}

        <Button
          type="submit"
          size="md"
          loading={isSubmitting}
          className="w-full"
        >
          <span>{isSubmitting ? "Signing in…" : "Sign in"}</span>
        </Button>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell>
          <div role="status" className="py-6 text-center text-body text-muted-foreground">
            Loading…
          </div>
        </AuthShell>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
