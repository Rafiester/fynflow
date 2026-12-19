import { getAppOrigin } from "@/lib/auth/app-origin";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import type { AccountStatus, UserProfile, UserRole } from "@/types/domain";

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_profile"),
    fullName: z.string().trim().min(2, "Full name is required.").max(120),
    role: z.enum(["administrator", "project_manager", "management_viewer"]),
  }),
  z.object({ action: z.literal("deactivate") }),
  z.object({ action: z.literal("reactivate") }),
  z.object({ action: z.literal("resend_invite") }),
  z.object({ action: z.literal("send_password_reset") }),
]);

function mapProfileRow(row: {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  created_at: string;
  updated_at: string;
}): UserProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role as UserRole,
    status: row.status as AccountStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function countOtherActiveAdmins(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  excludeUserId: string
): Promise<number> {
  const { count, error } = await admin
    .from("user_profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "administrator")
    .eq("status", "active")
    .neq("id", excludeUserId);

  if (error) {
    throw new Error(error.message);
  }
  return count ?? 0;
}

const deleteUserSchema = z.object({
  email: z.string().trim().email(),
});

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { userId } = await context.params;
  if (!z.string().uuid().safeParse(userId).success || userId.toLowerCase() === auth.user.id) {
    return NextResponse.json(
      { error: "Choose a valid account other than your own." },
      { status: 400 }
    );
  }
  const confirmation = deleteUserSchema.safeParse(await request.json().catch(() => null));
  if (!confirmation.success) {
    return NextResponse.json({ error: "Enter the user's email address." }, { status: 400 });
  }

  try {
    const admin = createSupabaseAdminClient();
    const readTarget = () => admin.from("user_profiles")
      .select("email, role, status")
      .eq("id", userId)
      .maybeSingle();
    const { data: target, error } = await readTarget();
    if (error) throw error;
    if (!target) return NextResponse.json({ deleted: true });
    if (target.email.toLowerCase() !== confirmation.data.email.toLowerCase()) {
      return NextResponse.json({ error: "The email address does not match." }, { status: 400 });
    }
    const isActiveAdmin = target.role === "administrator" && target.status === "active";
    if (isActiveAdmin && (await countOtherActiveAdmins(admin, userId)) === 0) {
      return NextResponse.json(
        { error: "Cannot delete the last active Administrator." },
        { status: 409 }
      );
    }

    // A single hard delete lets Auth and PostgreSQL remove credentials, sessions
    // and the profile together. A lost response can be checked via the profile FK.
    const deletion = await admin.auth.admin.deleteUser(userId, false).catch(() => null);
    if (!deletion || deletion.error) {
      const remaining = await readTarget();
      if (remaining.error) throw remaining.error;
      if (remaining.data) {
        if (isActiveAdmin && (await countOtherActiveAdmins(admin, userId)) === 0) {
          return NextResponse.json(
            { error: "Cannot delete the last active Administrator." },
            { status: 409 }
          );
        }
        throw Error("Account deletion could not be confirmed.");
      }
    }

    const audit = await admin.from("audit_logs").insert({
      actor: auth.user.fullName,
      actor_user_id: auth.user.id,
      action: "user_deleted",
      entity_type: "user",
      entity_id: userId,
      summary: "Permanently deleted a user account.",
    }).then(({ error: auditError }) => !auditError, () => false);
    return NextResponse.json({
      deleted: true,
      warning: audit ? undefined : "The account was deleted, but the audit entry could not be saved.",
    });
  } catch {
    return NextResponse.json(
      { error: "Could not confirm deletion. Reload the user list or try again." },
      { status: 503 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "User ID is required." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400 }
    );
  }

  try {
    const admin = createSupabaseAdminClient();
    const { data: targetRow, error: fetchError } = await admin
      .from("user_profiles")
      .select("id, email, full_name, role, status, created_at, updated_at")
      .eq("id", userId)
      .maybeSingle();

    if (fetchError || !targetRow) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const input = parsed.data;

    if (input.action === "update_profile") {
      if (userId === auth.user.id && input.role !== auth.user.role) {
        return NextResponse.json(
          { error: "You cannot change your own role." },
          { status: 400 }
        );
      }

      if (
        targetRow.role === "administrator" &&
        targetRow.status === "active" &&
        input.role !== "administrator"
      ) {
        const otherAdmins = await countOtherActiveAdmins(admin, userId);
        if (otherAdmins === 0) {
          return NextResponse.json(
            { error: "Cannot demote the last active Administrator." },
            { status: 400 }
          );
        }
      }

      const { error: authError } = await admin.auth.admin.updateUserById(
        userId,
        { app_metadata: { app_role: input.role } }
      );
      if (authError) {
        return NextResponse.json(
          { error: "Failed to update user role in authentication service." },
          { status: 500 }
        );
      }

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ full_name: input.fullName, role: input.role })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to update user." },
          { status: 500 }
        );
      }

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_updated",
        entity_type: "user",
        entity_id: userId,
        summary: `Updated user ${input.fullName} (${targetRow.email}) role to ${input.role}.`,
      });

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    if (input.action === "deactivate") {
      if (userId === auth.user.id) {
        return NextResponse.json(
          { error: "You cannot deactivate your own account." },
          { status: 400 }
        );
      }

      if (
        targetRow.role === "administrator" &&
        targetRow.status === "active"
      ) {
        const otherAdmins = await countOtherActiveAdmins(admin, userId);
        if (otherAdmins === 0) {
          return NextResponse.json(
            { error: "Cannot deactivate the last active Administrator." },
            { status: 400 }
          );
        }
      }

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ status: "deactivated" })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to deactivate user." },
          { status: 500 }
        );
      }

      // Commit the guarded status change before banning the account in Auth.
      // FynFlow denies access through the inactive profile even if banning fails.
      // Do not roll back the deactivated profile to avoid reopening access.
      const { error: banError } = await admin.auth.admin.updateUserById(
        userId,
        { ban_duration: "876000h" }
      );

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_deactivated",
        entity_type: "user",
        entity_id: userId,
        summary: banError
          ? `Deactivated account profile for ${targetRow.full_name} (${targetRow.email}); Auth ban failed.`
          : `Deactivated account for ${targetRow.full_name} (${targetRow.email}).`,
      });

      if (banError) {
        return NextResponse.json(
          {
            error:
              "Account profile was deactivated, but banning the Auth session failed. Retry or verify Auth status.",
            user: mapProfileRow(updated),
          },
          { status: 500 }
        );
      }

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    if (input.action === "reactivate") {
      const { error: unbanError } = await admin.auth.admin.updateUserById(
        userId,
        { ban_duration: "none" }
      );
      if (unbanError) {
        return NextResponse.json(
          { error: "Failed to remove Auth ban. Account remains deactivated." },
          { status: 500 }
        );
      }

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ status: "active" })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to reactivate user." },
          { status: 500 }
        );
      }

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_reactivated",
        entity_type: "user",
        entity_id: userId,
        summary: `Reactivated account for ${targetRow.full_name} (${targetRow.email}).`,
      });

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    const origin = getAppOrigin(request);

    if (input.action === "resend_invite") {
      if (targetRow.status !== "invited") {
        return NextResponse.json(
          { error: "Only pending invited users can receive a re-invitation." },
          { status: 400 }
        );
      }

      const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(
        targetRow.email,
        {
          data: { full_name: targetRow.full_name },
          redirectTo: `${origin}/auth/callback?next=/reset-password`,
        }
      );

      if (inviteErr) {
        return NextResponse.json(
          { error: inviteErr.message },
          { status: 400 }
        );
      }

      return NextResponse.json({
        user: mapProfileRow(targetRow),
        message: `Invitation resent to ${targetRow.email}.`,
      });
    }

    // send_password_reset
    const { error: resetErr } = await auth.supabase.auth.resetPasswordForEmail(
      targetRow.email,
      { redirectTo: `${origin}/auth/callback?next=/reset-password` }
    );
    if (resetErr) {
      return NextResponse.json({ error: resetErr.message }, { status: 400 });
    }

    return NextResponse.json({
      user: mapProfileRow(targetRow),
      message: `Password reset email sent to ${targetRow.email}.`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update user." },
      { status: 500 }
    );
  }
}
