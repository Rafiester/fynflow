"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { AuthHeading, AuthShell } from "@/components/auth/auth-shell";
import { PasswordVisibility } from "@/components/auth/password-visibility";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const passwordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export default function ResetPasswordPage() {
  const router = useRouter();
  const boundary = getSupabaseBoundaryStatus();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);

    const parsed = passwordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      if (typeof field === "string") {
        setInvalidField(field);
        (e.currentTarget.elements.namedItem(field) as HTMLInputElement | null)?.focus();
      }
      setErrorMessage(
        parsed.error.issues[0]?.message ?? "Please check your password."
      );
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
      const { error } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });
      if (error) {
        setErrorMessage(error.message || "Unable to update password.");
        return;
      }

      router.replace("/overview");
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to update password."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <AuthHeading title="Set password">
        Choose a password for your FynFlow account.
      </AuthHeading>

      <form onSubmit={handleSubmit} className="space-y-5 [&_input]:min-h-control-large" noValidate>
        <div className="space-y-1.5">
          <label
            htmlFor="new-password"
            className="block text-body font-medium text-foreground"
          >
            New password
          </label>
          <div className="relative">
            <Input
              id="new-password"
              name="password"
              aria-invalid={invalidField === "password" || undefined}
              aria-describedby={invalidField === "password" ? "reset-password-error" : undefined}
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Minimum 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isSubmitting}
              className="pr-9"
            />
            <PasswordVisibility
              visible={showPassword}
              controls="new-password confirm-password"
              onToggle={() => setShowPassword((prev) => !prev)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="confirm-password"
            className="block text-body font-medium text-foreground"
          >
            Confirm password
          </label>
          <Input
            id="confirm-password"
            name="confirmPassword"
            aria-invalid={invalidField === "confirmPassword" || undefined}
            aria-describedby={invalidField === "confirmPassword" ? "reset-password-error" : undefined}
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Re-enter password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={isSubmitting}
          />
        </div>

        {errorMessage ? (
          <SectionMessage id="reset-password-error" tone="danger" role="alert">
            {errorMessage}
          </SectionMessage>
        ) : null}

        <Button
          type="submit"
          size="md"
          loading={isSubmitting}
          className="w-full"
        >
          <span>{isSubmitting ? "Saving…" : "Save password"}</span>
        </Button>

        <div className="pt-1 text-center">
          <Link
            href="/login"
            className="text-body font-medium text-link underline-offset-2 hover:underline"
          >
            Return to Sign in
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}
