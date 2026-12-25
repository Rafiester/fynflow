"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Calculator,
  CalendarRange,
  ChevronDown,
  Database,
  FileSpreadsheet,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  PanelLeft,
  Plug,
  RefreshCw,
  Settings,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { z } from "zod";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { BrandLogo } from "@/components/shared/brand-logo";
import { SmoothScrollProvider } from "@/components/layout/smooth-scroll-provider";
import {
  canManageUsers,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { resolveSidebarAccountSummary } from "@/lib/auth/user-profile";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils/cn";
import {
  formatTimestampJakarta,
  getNextDailySyncJakarta,
} from "@/lib/utils/date";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { SectionMessage } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTrigger,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/controls";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section: "REPORTING" | "ADDITIONAL_TOOLS" | "SYSTEM";
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/overview", label: "Dashboard", icon: LayoutDashboard, section: "REPORTING" },
  { href: "/timeline", label: "Master Timeline", icon: CalendarRange, section: "REPORTING" },
  { href: "/workload", label: "Team Workload", icon: Users, section: "REPORTING" },
  { href: "/tools/website-pricing-calculator", label: "Price Calculator", icon: Calculator, section: "ADDITIONAL_TOOLS" },
  { href: "/tools/quotation", label: "Quotation", icon: FileSpreadsheet, section: "ADDITIONAL_TOOLS" },
  { href: "/tools/push-notification", label: "Webpushr", icon: Bell, section: "ADDITIONAL_TOOLS" },
  { href: "/tools/email-marketing-report", label: "Mailjet", icon: Mail, section: "ADDITIONAL_TOOLS" },
  { href: "/integration", label: "Integration Center", icon: Plug, section: "SYSTEM" },
  {
    href: "/users",
    label: "User Management",
    icon: UsersRound,
    section: "SYSTEM",
    adminOnly: true,
  },
  { href: "/settings", label: "Settings", icon: Settings, section: "SYSTEM" },
];

const ROUTE_META: Record<string, { title: string; description: string }> = {
  "/overview": {
    title: "Dashboard",
    description: "Track project activity, workload, and reporting at a glance.",
  },
  "/timeline": {
    title: "Master Timeline",
    description: "Project activities and weekly reporting.",
  },
  "/workload": {
    title: "Team Workload",
    description: "Resource allocation and individual workload.",
  },
  "/tools/website-pricing-calculator": {
    title: "Website Pricing Calculator",
    description: "Estimate website package pricing with add-ons, custom items, and markup.",
  },
  "/tools/quotation": {
    title: "Quotation",
    description: "Build client-ready quotations with grouped packages, ASF/VAT, and Excel export.",
  },
  "/tools/push-notification": {
    title: "Webpushr Push Notification",
    description: "Plan campaigns, manage delivery schedules, and review notification performance.",
  },
  "/tools/push-notification-report": {
    title: "Webpushr Push Notification",
    description: "Plan campaigns, manage delivery schedules, and review notification performance.",
  },
  "/tools/email-marketing-report": {
    title: "Mailjet Email Marketing",
    description: "Browse and analyze email campaign performance.",
  },
  "/tools/email-campaign-report": {
    title: "Mailjet Email Marketing",
    description: "Browse and analyze email campaign performance.",
  },
  "/integration": {
    title: "Integration Center",
    description: "Manage connected projects and synchronization.",
  },
  "/users": {
    title: "User Management",
    description: "Manage application users, roles, and access.",
  },
  "/settings": {
    title: "Settings",
    description: "Manage preferences and master data.",
  },
};

const changePasswordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, effectiveRole, supabaseConfigured } = useAuthSession();
  const {
    dataset,
    isHydrated,
    isSyncing,
    lastSyncBanner,
    dismissSyncBanner,
    simulateSync,
  } = useReportingStore();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const handleSignOut = async () => {
    if (supabaseConfigured) {
      try {
        const supabase = createSupabaseBrowserClient();
        await supabase.auth.signOut();
      } catch {
        // Fallback to redirecting to login
      }
    }
    router.replace("/login");
    router.refresh();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    const parsed = changePasswordSchema.safeParse({
      password: newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setPwError(parsed.error.issues[0]?.message ?? "Invalid password.");
      return;
    }
    if (!supabaseConfigured) {
      setPwError(
        "Password updates require Supabase authentication to be configured."
      );
      return;
    }
    setSavingPw(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });
      if (error) {
        setPwError(error.message || "Unable to update password.");
        return;
      }
      setPwSuccess(true);
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setPwError("Unable to update password.");
    } finally {
      setSavingPw(false);
    }
  };

  const currentRouteMeta = useMemo(() => {
    const match = Object.entries(ROUTE_META).find(([route]) =>
      pathname.startsWith(route)
    );
    return (
      match?.[1] ?? {
        title: "Dashboard",
        description: "Track project activity, workload, and reporting at a glance.",
      }
    );
  }, [pathname]);

  const formattedLastSync = useMemo(
    () => formatTimestampJakarta(dataset.lastSyncedAt),
    [dataset.lastSyncedAt]
  );
  const formattedNextSync = useMemo(
    () => formatTimestampJakarta(getNextDailySyncJakarta()),
    // Re-evaluate only after hydration or sync completion
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isHydrated, dataset.lastSyncedAt]
  );

  const isToolsRoute = pathname.startsWith("/tools");
  const isIntegrationRoute = pathname.startsWith("/integration");
  const isSettingsRoute = pathname.startsWith("/settings");
  const hideGlobalSync =
    !isHydrated || isToolsRoute || isIntegrationRoute || isSettingsRoute;
  const isAdmin = canManageUsers(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const compactSidebar = dataset.settings.appearance.sidebarDensity === "compact";

  const {
    displayName,
    roleLabel: displayRole,
    initials: displayInitials,
  } = resolveSidebarAccountSummary(user);

  return (
    <TooltipProvider delayDuration={180}>
      <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-background focus:px-3 focus:py-2 focus:text-body focus:font-medium focus:text-link"
        >
          Skip to main content
        </a>

        <aside
          id="desktop-sidebar"
          className={cn(
            "hidden h-full shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-(--motion-layout) ease-interface lg:flex",
            collapsed ? "w-sidebar-collapsed" : "w-sidebar",
          )}
        >
          <div className={cn("flex min-h-shell-header items-center border-b border-border", collapsed ? "justify-center" : "px-4")}>
            <Link href="/overview" aria-label="FynFlow dashboard" className="flex min-w-0 rounded-control" translate="no">
              <BrandLogo compact={collapsed} subtitle="Less Chaos. More Flow." />
            </Link>
          </div>
          <SidebarNavigation pathname={pathname} collapsed={collapsed} compact={compactSidebar} isAdmin={isAdmin} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="relative z-30 flex min-h-shell-header shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-raised px-gutter py-1.5">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <IconButton
                className="hidden lg:inline-flex"
                label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-controls="desktop-sidebar"
                aria-expanded={!collapsed}
                onClick={() => setCollapsed((prev) => !prev)}
              >
                <PanelLeft className="size-[18px]" aria-hidden="true" />
              </IconButton>
              <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
                <DialogTrigger asChild>
                  <IconButton label="Open navigation" className="lg:hidden">
                    <PanelLeft className="size-[18px]" aria-hidden="true" />
                  </IconButton>
                </DialogTrigger>
                <DialogContent
                  className="top-0 left-0 flex h-dvh max-h-dvh w-[min(19rem,calc(100vw-2rem))] translate-x-0 translate-y-0 flex-col rounded-none p-0 sm:p-0"
                  aria-describedby={undefined}
                  onOpenAutoFocus={(event) => {
                    if (!(event.currentTarget instanceof HTMLElement)) return;
                    const currentLink = event.currentTarget.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
                    if (currentLink) {
                      event.preventDefault();
                      currentLink.focus();
                    }
                  }}
                >
                  <DialogTitle className="sr-only">Main navigation</DialogTitle>
                  <div className="flex min-h-shell-header items-center border-b border-border px-4 pr-12">
                    <BrandLogo subtitle="Less Chaos. More Flow." />
                  </div>
                  <SidebarNavigation pathname={pathname} compact={compactSidebar} isAdmin={isAdmin} onNavigate={() => setMobileNavOpen(false)} />
                </DialogContent>
              </Dialog>
              <div className="min-w-0">
                <h1 className="text-subsection font-semibold leading-tight tracking-tight text-foreground wrap-anywhere sm:text-section xl:text-title">
                  {currentRouteMeta.title}
                </h1>
                <p className="hidden truncate text-support font-normal text-muted-foreground xl:block">
                  {currentRouteMeta.description}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
            {!hideGlobalSync ? (
              <div className="flex shrink-0 items-center gap-2">
                <div className="hidden xl:flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Database className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Last Sync:</span>
                  <span
                    className="tabular-nums-mono text-foreground"
                    suppressHydrationWarning
                  >
                    {isHydrated ? formattedLastSync : "07 Dec 2026, 09:00"}
                  </span>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label="Synchronization schedule details">
                        <Info className="size-4" aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent
                      side="bottom"
                      align="end"
                      className="space-y-1 text-left"
                    >
                      {dataset.settings.sync.dailyAutoSyncEnabled ? (
                        <>
                          <div className="font-medium">
                            Automatic synchronization runs daily at 09:00 WIB
                          </div>
                          <div
                            className="text-[11px] opacity-85 tabular-nums-mono"
                            suppressHydrationWarning
                          >
                            Next scheduled:{" "}
                            {isHydrated
                              ? `${formattedNextSync} WIB`
                              : "08 Dec 2026, 09:00 WIB"}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="font-medium">
                            Automatic daily synchronization is disabled
                          </div>
                          <div className="text-[11px] opacity-85">
                            Daily 09:00 WIB schedule is paused in Settings. Use
                            Sync Now to trigger manually.
                          </div>
                        </>
                      )}
                    </TooltipContent>
                  </Tooltip>
                </div>

                {canSync ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={isSyncing}
                    onClick={() => {
                      void simulateSync();
                    }}
                  >
                    <RefreshCw
                      className={cn(
                        "h-3.5 w-3.5",
                        isSyncing && "animate-spin"
                      )}
                      aria-hidden="true"
                    />
                    <span>{isSyncing ? "Syncing…" : "Sync Now"}</span>
                  </Button>
                ) : null}
              </div>
            ) : null}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label={`Account menu for ${displayName}`} tooltip="Account menu" className="size-control lg:w-auto lg:gap-1.5 lg:px-1.5">
                    <Avatar className="size-7">{displayInitials}</Avatar>
                    <ChevronDown className="hidden size-4 lg:block" aria-hidden="true" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>
                    <div className="truncate text-body font-medium text-foreground">{displayName}</div>
                    <div className="truncate">{displayRole}</div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/settings">
                      <Settings className="size-4" aria-hidden="true" />
                      Account Settings
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setPwError(null);
                      setPwSuccess(false);
                      setChangePwOpen(true);
                    }}
                  >
                    <KeyRound className="size-4" aria-hidden="true" />
                    Change Password
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void handleSignOut()}>
                    <LogOut className="size-4" aria-hidden="true" />
                    Sign Out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {/* Polite Live Sync / Action Feedback Banner */}
          {!hideGlobalSync && lastSyncBanner ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 border-b border-border bg-muted/70 px-4 py-1.5 text-xs text-foreground"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Badge variant="info">Mock Mode</Badge>
                <span className="truncate">{lastSyncBanner}</span>
              </div>
              <IconButton label="Dismiss status notice" onClick={dismissSyncBanner}>
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          ) : null}

          <main
            id="main-content"
            tabIndex={-1}
            className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
          >
            <SmoothScrollProvider
              className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-workspace px-gutter py-4 sm:py-6 [&>*]:min-w-0"
            >
              {children}
            </SmoothScrollProvider>
          </main>
        </div>
      </div>

      {/* Change Password Dialog */}
      <Dialog open={changePwOpen} onOpenChange={setChangePwOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Change Password</DialogTitle>
            <DialogDescription>Update the password for your FynFlow account.</DialogDescription>
          </DialogHeader>
          {pwSuccess ? (
            <div className="space-y-3">
              <SectionMessage tone="success" role="status">Your password has been updated.</SectionMessage>
              <DialogFooter>
                <Button onClick={() => setChangePwOpen(false)}>Close</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="shell-new-pw"
                  className="block text-body font-medium"
                >
                  New Password
                </label>
                <Input
                  id="shell-new-pw"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimum 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={savingPw}
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="shell-confirm-pw"
                  className="block text-body font-medium"
                >
                  Confirm Password
                </label>
                <Input
                  id="shell-confirm-pw"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={savingPw}
                />
              </div>
              {pwError ? (
                <SectionMessage tone="danger" role="alert">{pwError}</SectionMessage>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setChangePwOpen(false)}
                  disabled={savingPw}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingPw}>
                  {savingPw ? "Saving…" : "Update Password"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}


const navigationGroups = [
  { id: "REPORTING", label: "Reporting" },
  { id: "ADDITIONAL_TOOLS", label: "Additional Tools" },
  { id: "SYSTEM", label: "System" },
] as const;

function SidebarNavigation({
  pathname,
  compact,
  isAdmin,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  compact: boolean;
  isAdmin: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Primary navigation" data-lenis-prevent className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-3 py-4">
      {navigationGroups.map((group) => (
        <div key={group.id} role="group" aria-label={group.label} className="space-y-1">
          {collapsed ? (
            <div aria-hidden="true" className="mx-auto mb-2 h-px w-6 bg-border" />
          ) : (
            <div aria-hidden="true" className="px-2.5 pb-1 text-support font-medium uppercase tracking-wide text-muted-foreground">
              {group.label}
            </div>
          )}
          {NAV_ITEMS.filter((item) => item.section === group.id && (!item.adminOnly || isAdmin)).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const link = (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-label={collapsed ? item.label : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex items-center rounded-control font-normal transition-colors duration-(--motion-control) focus-visible:outline-offset-[-2px]",
                  collapsed ? "mx-auto size-control-large justify-center" : "gap-3 px-3 py-1.5",
                  !collapsed && (compact ? "min-h-control-compact text-table" : "min-h-control text-body"),
                  active
                    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:start-0 before:inset-y-2 before:w-[3px] before:rounded-full before:bg-navigation-indicator"
                    : "text-text-secondary hover:bg-muted hover:text-foreground active:bg-hover-surface",
                )}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden={true} />
                {!collapsed ? <span>{item.label}</span> : null}
              </Link>
            );

            return collapsed ? (
              <Tooltip key={item.href}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{item.label}</TooltipContent>
              </Tooltip>
            ) : link;
          })}
        </div>
      ))}
    </nav>
  );
}
