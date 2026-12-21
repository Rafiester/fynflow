"use client";

import { Avatar } from "@/components/ui/avatar";
import { SectionMessage } from "@/components/ui/feedback";
import { DataTable, SortableTableHeader, TableViewport, type SortDirection } from "@/components/ui/table";
import React, { useEffect, useMemo, useState } from "react";
import {
  KeyRound,
  Loader2,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import { useAuthSession } from "@/hooks/use-auth-context";
import { getRoleDisplayLabel } from "@/lib/auth/permissions";
import type { UserProfile, UserRole } from "@/types/domain";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FormField, Input, SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

async function loadUsers(): Promise<UserProfile[]> {
  const response = await fetch("/api/admin/users", { cache: "no-store" });
  const data = (await response.json()) as { users?: UserProfile[]; error?: string };
  if (!response.ok || !data.users) {
    throw Error(data.error ?? "Unable to load users.");
  }
  return data.users;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function getStatusBadgeVariant(
  status: UserProfile["status"]
): "success" | "warning" | "neutral" {
  switch (status) {
    case "active":
      return "success";
    case "invited":
      return "warning";
    default:
      return "neutral";
  }
}

function getRoleBadgeVariant(role: UserRole): "discovery" | "info" | "neutral" {
  switch (role) {
    case "administrator":
      return "discovery";
    case "project_manager":
      return "info";
    case "management_viewer":
    default:
      return "neutral";
  }
}

const AVATAR_TONES = [
  "bg-status-info-surface text-status-info-foreground border border-status-info-border",
  "bg-status-teal-surface text-status-teal-foreground border border-status-teal-border",
  "bg-status-success-surface text-status-success-foreground border border-status-success-border",
  "bg-status-discovery-surface text-status-discovery-foreground border border-status-discovery-border",
  "bg-status-warning-surface text-status-warning-foreground border border-status-warning-border",
];

function getAvatarToneClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

export function UserManagementView() {
  const { supabaseConfigured, user: currentUser } = useAuthSession();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Add User Dialog
  const [addOpen, setAddOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<UserRole>("project_manager");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  // Edit User Dialog
  const [editTarget, setEditTarget] = useState<UserProfile | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<UserRole>("project_manager");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Action busy tracker
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteConfirmed =
    deleteTarget !== null &&
    deleteEmail.trim().toLowerCase() === deleteTarget.email.toLowerCase();

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadUsers();
        if (!cancelled) setUsers(loaded);
      } catch (error) {
        if (!cancelled) {
          setNotice({
            type: "error",
            message: error instanceof Error ? error.message : "Unable to load users.",
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabaseConfigured]);

  const handleDeleteUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!deleteTarget || !deleteConfirmed || deleting) return;

    setDeleting(true);
    setDeleteError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/users/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: deleteEmail.trim() }),
      });
      const data = (await response.json()) as {
        deleted?: boolean;
        warning?: string;
        error?: string;
      };
      if (!response.ok || !data.deleted) {
        setDeleteError(data.error ?? "Could not confirm deletion. Try again.");
        return;
      }

      setDeleteTarget(null);
      setUsers((previous) => previous.filter((user) => user.id !== deleteTarget.id));
      try {
        setUsers(await loadUsers());
        setNotice(data.warning
          ? { type: "error", message: data.warning }
          : { type: "success", message: `Deleted ${deleteTarget.fullName}.` });
      } catch {
        setNotice({
          type: "error",
          message: data.warning
            ? `${data.warning} Reload the user list.`
            : "The account was deleted. Reload the page to refresh the user list.",
        });
      }
    } catch {
      setDeleteError("Could not confirm deletion. Try again or reload the user list.");
    } finally {
      setDeleting(false);
    }
  };

  const [nameSort, setNameSort] = useState<SortDirection>();

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = query
      ? users.filter((profile) =>
          profile.fullName.toLowerCase().includes(query) ||
          profile.email.toLowerCase().includes(query) ||
          getRoleDisplayLabel(profile.role).toLowerCase().includes(query)
        )
      : users;
    if (!nameSort) return matches;

    const multiplier = nameSort === "ascending" ? 1 : -1;
    return matches.toSorted((left, right) =>
      multiplier * left.fullName.localeCompare(right.fullName, undefined, { sensitivity: "base" })
    );
  }, [users, search, nameSort]);

  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setInviteError("Full name and email address are required.");
      return;
    }

    setInviting(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: inviteName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
        }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setInviteError(data.error ?? "Failed to invite user.");
        return;
      }

      setUsers((prev) => [...prev, data.user!]);
      setNotice({
        type: "success",
        message: `Invitation sent to ${data.user.email}.`,
      });
      setInviteName("");
      setInviteEmail("");
      setInviteRole("project_manager");
      setAddOpen(false);
    } catch {
      setInviteError("Failed to invite user.");
    } finally {
      setInviting(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    if (!editName.trim()) {
      setEditError("Full name is required.");
      return;
    }

    setSavingEdit(true);
    try {
      const res = await fetch(`/api/admin/users/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_profile",
          fullName: editName.trim(),
          role: editRole,
        }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setEditError(data.error ?? "Failed to update user.");
        return;
      }

      setUsers((prev) =>
        prev.map((u) => (u.id === data.user!.id ? data.user! : u))
      );
      setNotice({
        type: "success",
        message: `Updated ${data.user.fullName}.`,
      });
      setEditTarget(null);
    } catch {
      setEditError("Failed to update user.");
    } finally {
      setSavingEdit(false);
    }
  };

  const runUserAction = async (
    target: UserProfile,
    action:
      | "deactivate"
      | "reactivate"
      | "resend_invite"
      | "send_password_reset"
  ) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setNotice({
          type: "error",
          message: data.error ?? "Action failed.",
        });
        return;
      }

      if (data.user) {
        setUsers((prev) =>
          prev.map((u) => (u.id === data.user!.id ? data.user! : u))
        );
      }

      setNotice({
        type: "success",
        message:
          data.message ??
          (action === "deactivate"
            ? `Deactivated ${target.fullName}.`
            : `Reactivated ${target.fullName}.`),
      });
    } catch {
      setNotice({ type: "error", message: "Request failed." });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-5">
      {!supabaseConfigured ? (
        <SectionMessage tone="warning">
          Supabase credentials are not configured in this environment. User
          invitations, role assignments, and password resets require{" "}
          <span className="font-medium">NEXT_PUBLIC_SUPABASE_URL</span>,{" "}
          <span className="font-medium">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</span>
          , and <span className="font-medium">SUPABASE_SECRET_KEY</span>.
        </SectionMessage>
      ) : null}

      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-panel border border-border bg-surface p-3">
        <SearchInput
          aria-label="Search users"
          placeholder="Search users…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
          wrapperClassName="w-full sm:w-64"
        />

        <Button
          size="sm"
          disabled={!supabaseConfigured}
          onClick={() => {
            setInviteName("");
            setInviteEmail("");
            setInviteRole("project_manager");
            setInviteError(null);
            setAddOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add User
        </Button>
      </div>

      {notice ? (
        <SectionMessage
          tone={notice.type === "error" ? "danger" : "success"}
          role={notice.type === "error" ? "alert" : "status"}
        >
          {notice.message}
        </SectionMessage>
      ) : null}

      {/* Compact Users Table */}
      <Card>
        <CardContent className="p-0">
          <TableViewport label="User management table">
            <DataTable caption="Workspace users" className="min-w-[44rem]">
              <thead>
                <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                  {users.length > 0 ? (
                    <SortableTableHeader
                      className="w-[26%] pl-2"
                      direction={nameSort}
                      onSort={() => setNameSort((current) => current === "ascending" ? "descending" : "ascending")}
                    >
                      User
                    </SortableTableHeader>
                  ) : <th scope="col" className="w-[26%] px-3 py-2 text-left">User</th>}
                  <th scope="col" className="w-[28%] px-3 py-2 text-left">Email</th>
                  <th scope="col" className="w-[15%] px-3 py-2 text-left">Role</th>
                  <th scope="col" className="w-[13%] px-3 py-2 text-left">Status</th>
                  <th scope="col" className="w-[18%] px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading users…
                      </span>
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      {supabaseConfigured
                        ? "No matching users found."
                        : "Connect Supabase to view and manage workspace users."}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((profile) => {
                    const isSelf = currentUser?.id === profile.id;
                    const busy = busyUserId === profile.id;
                    return (
                      <tr
                        key={profile.id}
                        className="h-row hover:bg-table-row-hover"
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2.5">
                            <Avatar className={getAvatarToneClass(profile.id || profile.fullName)}>
                              {getInitials(profile.fullName)}
                            </Avatar>
                            <span className="font-medium text-foreground">
                              {profile.fullName}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {profile.email}
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant={getRoleBadgeVariant(profile.role)}>
                            {getRoleDisplayLabel(profile.role)}
                          </Badge>
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            variant={getStatusBadgeVariant(profile.status)}
                            className="capitalize"
                          >
                            {profile.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 px-2.5 text-xs"
                              disabled={busy}
                              onClick={() => {
                                setEditTarget(profile);
                                setEditName(profile.fullName);
                                setEditRole(profile.role);
                                setEditError(null);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit
                            </Button>

                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="h-8 w-8"
                                  disabled={busy}
                                  aria-label={`More actions for ${profile.fullName}`}
                                >
                                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {profile.status === "invited" ? (
                                  <DropdownMenuItem
                                    disabled={busy}
                                    onSelect={() => void runUserAction(profile, "resend_invite")}
                                  >
                                    <Mail className="mr-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                    Resend Invite
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    disabled={busy || profile.status === "deactivated"}
                                    onSelect={() => void runUserAction(profile, "send_password_reset")}
                                  >
                                    <KeyRound className="mr-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                    Reset Password
                                  </DropdownMenuItem>
                                )}

                                {profile.status === "deactivated" ? (
                                  <DropdownMenuItem
                                    disabled={busy}
                                    onSelect={() => void runUserAction(profile, "reactivate")}
                                  >
                                    <UserCheck className="mr-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                    Reactivate
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    disabled={busy || isSelf}
                                    onSelect={() => void runUserAction(profile, "deactivate")}
                                  >
                                    <UserX className="mr-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                    Deactivate
                                  </DropdownMenuItem>
                                )}

                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  disabled={busy || isSelf || deleting}
                                  className="text-destructive focus:text-destructive"
                                  onSelect={() => {
                                    setDeleteEmail("");
                                    setDeleteError(null);
                                    setDeleteTarget(profile);
                                  }}
                                >
                                  <Trash2 className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                                  Delete User
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </DataTable>
          </TableViewport>
        </CardContent>
      </Card>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && !deleting && setDeleteTarget(null)}
      >
        <DialogContent className="max-w-sm" aria-busy={deleting}>
          <DialogHeader>
            <DialogTitle>Delete User Permanently?</DialogTitle>
            <DialogDescription>
              This action permanently removes the user&apos;s account and access to FynFlow.
              Existing reporting data and historical activity records will be preserved.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleDeleteUser} className="space-y-3">
            <label htmlFor="delete-user-email" className="block text-xs font-medium">
              Enter {deleteTarget?.email} to confirm
            </label>
            <Input
              id="delete-user-email"
              type="email"
              autoComplete="off"
              value={deleteEmail}
              onChange={(event) => setDeleteEmail(event.target.value)}
              disabled={deleting}
              required
            />
            {deleteError && <p role="alert" className="text-xs text-error">{deleteError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={!deleteConfirmed || deleting}>
                {deleting ? "Deleting…" : "Delete User"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add User Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Add User</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleInviteUser} className="space-y-4">
            <FormField label="Full Name" htmlFor="invite-full-name" required>
              <Input
                id="invite-full-name"
                placeholder="Jane Doe"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                disabled={inviting}
              />
            </FormField>

            <FormField label="Email Address" htmlFor="invite-email" required>
              <Input
                id="invite-email"
                type="email"
                placeholder="jane@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={inviting}
              />
            </FormField>

            <FormField label="Role" htmlFor="invite-role" required>
              <Select
                value={inviteRole}
                onValueChange={(v) => setInviteRole(v as UserRole)}
                disabled={inviting}
              >
                <SelectTrigger id="invite-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="administrator">Administrator</SelectItem>
                  <SelectItem value="project_manager">Project Manager</SelectItem>
                  <SelectItem value="management_viewer">Viewer</SelectItem>
                </SelectContent>
              </Select>
            </FormField>

            {inviteError ? (
              <p role="alert" className="text-xs text-error">
                {inviteError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={inviting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={inviting}>
                {inviting ? "Inviting…" : "Invite User"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => !open && setEditTarget(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Edit User</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <FormField label="Full Name" htmlFor="edit-user-name" required>
              <Input
                id="edit-user-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                disabled={savingEdit}
              />
            </FormField>

            <FormField label="Role" htmlFor="edit-user-role" required>
              <Select
                value={editRole}
                onValueChange={(v) => setEditRole(v as UserRole)}
                disabled={savingEdit || currentUser?.id === editTarget?.id}
              >
                <SelectTrigger id="edit-user-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="administrator">Administrator</SelectItem>
                  <SelectItem value="project_manager">Project Manager</SelectItem>
                  <SelectItem value="management_viewer">Viewer</SelectItem>
                </SelectContent>
              </Select>
            </FormField>

            {editError ? (
              <p role="alert" className="text-xs text-error">
                {editError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditTarget(null)}
                disabled={savingEdit}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? "Saving…" : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
