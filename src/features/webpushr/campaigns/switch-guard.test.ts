import { describe, expect, it } from "vitest";
import {
  EMPTY_WEBSITE_GUARDS,
  resolveWebsiteSwitchDecision,
} from "./switch-guard";

describe("resolveWebsiteSwitchDecision", () => {
  it("returns noop when choosing the already-active website", () => {
    expect(
      resolveWebsiteSwitchDecision("site-a", "site-a", EMPTY_WEBSITE_GUARDS),
    ).toBe("noop");
  });

  it("switches immediately when no unsaved changes or critical submissions exist", () => {
    expect(
      resolveWebsiteSwitchDecision("site-a", "site-b", EMPTY_WEBSITE_GUARDS),
    ).toBe("switch");
  });

  it("requires confirmation when scheduler, history, or report has unsaved changes", () => {
    expect(
      resolveWebsiteSwitchDecision("site-a", "site-b", {
        ...EMPTY_WEBSITE_GUARDS,
        scheduler: { dirty: true, busy: false },
      }),
    ).toBe("confirm");

    expect(
      resolveWebsiteSwitchDecision("site-a", "site-b", {
        ...EMPTY_WEBSITE_GUARDS,
        report: { dirty: true, busy: false },
      }),
    ).toBe("confirm");
  });

  it("blocks switching during critical non-interruptible submissions even if dirty", () => {
    expect(
      resolveWebsiteSwitchDecision("site-a", "site-b", {
        ...EMPTY_WEBSITE_GUARDS,
        scheduler: { dirty: true, busy: true },
      }),
    ).toBe("blocked");

    expect(
      resolveWebsiteSwitchDecision("site-a", "site-b", {
        ...EMPTY_WEBSITE_GUARDS,
        history: { dirty: false, busy: true },
      }),
    ).toBe("blocked");
  });
});
