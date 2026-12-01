import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/native-ext", () => ({ xcmd: vi.fn(), onExtEvent: vi.fn() }));

import { GatewayNotice } from "./GatewayNotice";
import { GatewayError, NETWORK_MESSAGE, PAIR_PHONE_MESSAGE, TIMEOUT_MESSAGE } from "@/lib/gateway";
import { ConnectionPill } from "@/features/lifecycle/ConnectionPill";
import { useHealth } from "@/features/lifecycle/health-store";
import { UNKNOWN_HEALTH } from "@/features/lifecycle/health";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("GatewayNotice: calm for network errors, explicit for everything else", () => {
  it("renders nothing without an error", () => {
    expect(html(<GatewayNotice error={null} />)).toBe("");
    expect(html(<GatewayNotice error="" />)).toBe("");
  });

  it("an unreachable or timed-out gateway is one muted line, never the alert colour", () => {
    for (const e of [NETWORK_MESSAGE, TIMEOUT_MESSAGE, new GatewayError(NETWORK_MESSAGE, undefined, "network"), "TypeError: Failed to fetch"]) {
      const out = html(<GatewayNotice error={e} label="Gateway" />);
      expect(out).toContain("Showing local copy · reconnecting");
      expect(out).not.toContain("text-alert");
      expect(out).toContain('role="status"');
    }
    expect(html(<GatewayNotice error={NETWORK_MESSAGE} hasData={false} />)).toContain("Reconnecting to the PC…");
  });

  it("keeps an extra note after the calm line", () => {
    expect(html(<GatewayNotice error={NETWORK_MESSAGE} note="The kill switch still works." />)).toContain("reconnecting The kill switch still works.");
  });

  it("401, 403, 423, a block and an unpaired phone stay explicit", () => {
    for (const e of ["401 Unauthorized", new GatewayError("403 Forbidden", 403), new GatewayError("Locked", 423), "Gateway blocked for this window (origin x isn't allowed)", PAIR_PHONE_MESSAGE]) {
      const out = html(<GatewayNotice error={e} label="Saved routes" />);
      expect(out).toContain("text-alert");
      expect(out).toContain("Saved routes: ");
      expect(out).not.toContain("reconnecting");
    }
  });

  it("the view's own wording replaces the default explicit line", () => {
    const out = html(
      <GatewayNotice error="500 Internal">
        <p className="mine">Desk unreachable: 500 Internal</p>
      </GatewayNotice>,
    );
    expect(out).toBe('<p class="mine">Desk unreachable: 500 Internal</p>');
  });
});

describe("ConnectionPill", () => {
  // Server rendering reads the store's initial state (Checking); connectionView's table covers the rest.
  it("is a 44 px button with a label, no red, that offers the gateway details", () => {
    expect(useHealth.getState().health).toEqual(UNKNOWN_HEALTH);
    const out = html(<ConnectionPill />);
    expect(out).toContain("min-h-11");
    expect(out).toContain('data-connection="checking"');
    expect(out).toContain(">Checking<");
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).not.toMatch(/alert/);
  });
});
