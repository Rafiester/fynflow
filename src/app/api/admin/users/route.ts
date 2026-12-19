import { getAppOrigin } from "@/lib/auth/app-origin";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import type { AccountStatus, UserProfile, UserRole } from "@/types/domain";

const inviteUserSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required.").max(120),
  email: z.string().trim().email("Valid email address is required."),
  role: z.enum(["administrator", "project_manager", "management_viewer"]),
});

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

export async function GET() {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("user_profiles")
      .select("id, email, full_name, role, status, created_at, updated_at")
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      users: (data ?? []).map(mapProfileRow),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to load user profiles.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = inviteUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid user details." },
      { status: 400 }
    );
  }

  const { fullName, email, role } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  try {
    const admin = createSupabaseAdminClient();
    const origin = getAppOrigin(request);

    const { data: inviteData, error: inviteError } =
      await admin.auth.admin.inviteUserByEmail(normalizedEmail, {
        data: { full_name: fullName },
        redirectTo: `${origin}/auth/callback?next=/reset-password`,
      });

    if (inviteError || !inviteData.user) {
      return NextResponse.json(
        { error: inviteError?.message ?? "Failed to send user invitation." },
        { status: 400 }
      );
    }

    const invitedUserId = inviteData.user.id;

    // Store trusted role exclusively in server-controlled app_metadata + user_profiles
    const { error: metadataError } = await admin.auth.admin.updateUserById(
      invitedUserId,
      { app_metadata: { app_role: role } }
    );
    if (metadataError) {
      return NextResponse.json(
        { error: "User invited in Auth, but failed assigning role metadata." },
        { status: 500 }
      );
    }

    const { data: profileRow, error: profileError } = await admin
      .from("user_profiles")
      .upsert(
        {
          id: invitedUserId,
          email: normalizedEmail,
          full_name: fullName,
          role,
          status: "invited",
        },
        { onConflict: "id" }
      )
      .select("id, email, full_name, role, status, created_at, updated_at")
      .single();

    if (profileError || !profileRow) {
      return NextResponse.json(
        {
          error:
            profileError?.message ??
            "User invited in Auth, but failed creating user profile.",
        },
        { status: 500 }
      );
    }

    await admin.from("audit_logs").insert({
      actor: auth.user.fullName,
      actor_user_id: auth.user.id,
      action: "user_invited",
      entity_type: "user",
      entity_id: invitedUserId,
      summary: `Invited ${fullName} (${normalizedEmail}) with role ${role}.`,
    });

    return NextResponse.json(
      { user: mapProfileRow(profileRow) },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to invite user." },
      { status: 500 }
    );
  }
}
