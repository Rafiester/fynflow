"use client";

import { configuredAppOrigin } from "@/lib/auth/app-origin";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { AuthHeading, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const emailSchema = z.string().trim().email("Enter a valid email address.");

export default function ForgotPasswordPage() {
  const boundary = getSupabaseBoundaryStatus();
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);

    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setInvalidField("email");
      (e.currentTarget.elements.namedItem("email") as HTMLInputElement | null)?.focus();
      setErrorMessage(parsed.error.issues[0]?.message ?? "Invalid email.");
      return;
    }

    if (!boundary.configured) {
      setErrorMessage(
        "Supabase authentication is not configured in this environment."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const origin = process.env.NODE_ENV === "production" ? configuredAppOrigin() : window.location.origin;
      if (!origin) throw Error("Application URL is not configured.");
      const redirectTo = `${origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(
        parsed.data,
        { redirectTo }
      );
      if (error) {
        setErrorMessage(error.message || "Unable to send recovery email.");
        return;
      }
      setSent(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to send recovery email."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <AuthHeading title="Reset password">
        Enter your work email and we will send a password recovery link.
      </AuthHeading>

      {sent ? (
        <div className="space-y-4">
          <SectionMessage tone="success" role="status">
            If an account exists for <span className="font-medium">{email}</span>,
            a recovery link has been sent.
          </SectionMessage>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-body font-medium text-link underline-offset-2 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5 [&_input]:min-h-control-large" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="forgot-email"
              className="block text-body font-medium text-foreground"
            >
              Email address
            </label>
            <Input
              id="forgot-email"
              name="email"
              aria-invalid={invalidField === "email" || undefined}
              aria-describedby={invalidField === "email" ? "forgot-password-error" : undefined}
              spellCheck={false}
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          {errorMessage ? (
            <SectionMessage id="forgot-password-error" tone="danger" role="alert">
              {errorMessage}
            </SectionMessage>
          ) : null}

          <Button
            type="submit"
            size="md"
            loading={isSubmitting}
            className="w-full"
          >
            <span>
              {isSubmitting ? "Sending link…" : "Send recovery link"}
            </span>
          </Button>

          <div className="pt-1 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-body font-medium text-link underline-offset-2 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Sign in
            </Link>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
