export interface WebsiteTabGuardState {
  dirty: boolean;
  busy: boolean;
}

export type WebsiteGuardMap = Record<
  "scheduler" | "history" | "report",
  WebsiteTabGuardState
>;

export const EMPTY_WEBSITE_GUARDS: WebsiteGuardMap = {
  scheduler: { dirty: false, busy: false },
  history: { dirty: false, busy: false },
  report: { dirty: false, busy: false },
};

export type WebsiteSwitchDecision =
  | "noop"
  | "switch"
  | "confirm"
  | "blocked";

/**
 * Pure decision helper for switching the active Webpushr website connection.
 * - Same website -> noop
 * - Any non-interruptible submission in flight -> blocked
 * - Any unsaved form / dialog / preview state -> confirm
 * - Otherwise -> switch immediately
 */
export function resolveWebsiteSwitchDecision(
  currentConnectionId: string | null,
  nextConnectionId: string,
  guards: WebsiteGuardMap,
): WebsiteSwitchDecision {
  if (!nextConnectionId || nextConnectionId === currentConnectionId) {
    return "noop";
  }
  const states = Object.values(guards);
  if (states.some((s) => s.busy)) {
    return "blocked";
  }
  if (states.some((s) => s.dirty)) {
    return "confirm";
  }
  return "switch";
}
