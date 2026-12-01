import { describe, expect, it } from "vitest";
import type { InstagramStatus } from "@/lib/platform";
import { IG_REMIND_DAYS_DEFAULT, igRemindDays, instagramBadge, instagramReconnect, instagramTokenReminder, mapsBadge, tokenExpiryLine } from "./live-status";

const ig = (p: Partial<InstagramStatus>): InstagramStatus => ({
  status: "ok",
  source: "env-file",
  username: null,
  accountType: null,
  followers: null,
  mediaCount: null,
  tokenExpiresAt: null,
  refreshedAt: null,
  detail: "",
  ...p,
});

describe("live integration status", () => {
  it("Instagram badge follows the backend status", () => {
    expect(instagramBadge(null)).toEqual({ label: "CHECKING…", tone: "idle" });
    expect(instagramBadge(ig({ username: "gabagool" }))).toEqual({ label: "CONNECTED · @gabagool", tone: "ok" });
    expect(instagramBadge(ig({ status: "missing" })).label).toBe("NO TOKEN");
    expect(instagramBadge(ig({ status: "error" })).tone).toBe("down");
    expect(instagramBadge(ig({ status: "blocked" })).tone).toBe("warn");
  });

  it("maps badge", () => {
    expect(mapsBadge({ provider: "osm", status: "ok", detail: "", homeSet: false, latencyMs: 120 })).toEqual({ label: "ONLINE · 120 ms", tone: "ok" });
    expect(mapsBadge({ provider: "osm", status: "error", detail: "OSRM timed out", homeSet: false, latencyMs: null }).label).toBe("UNREACHABLE");
  });

  it("token expiry line", () => {
    expect(tokenExpiryLine({ tokenExpiresAt: null })).toMatch(/unknown/);
    expect(tokenExpiryLine({ tokenExpiresAt: 1000 + 52 * 86_400 }, 1000)).toBe("Renews automatically · expires in 52 days.");
    expect(tokenExpiryLine({ tokenExpiresAt: 10 }, 1000)).toMatch(/expired/);
  });
});

describe("Instagram reconnect + expiry reminder (21.2)", () => {
  const NOW = 1_800_000_000;
  const DAY = 86_400;

  it("shows Connect with no token and Reconnect when Meta refuses it or it has lapsed", () => {
    expect(instagramReconnect(null)).toBeNull();
    expect(instagramReconnect(ig({ status: "missing" }), NOW)).toBe("connect");
    expect(instagramReconnect(ig({ status: "ok", tokenExpiresAt: NOW + 30 * DAY }), NOW)).toBeNull();
    expect(instagramReconnect(ig({ status: "ok", tokenExpiresAt: NOW - 1 }), NOW)).toBe("reconnect");
    expect(instagramReconnect(ig({ status: "error", detail: "Instagram token is invalid or expired — paste a fresh INSTAGRAM_ACCESS_TOKEN" }), NOW)).toBe("reconnect");
    // A network hiccup isn't a dead token.
    expect(instagramReconnect(ig({ status: "error", detail: "graph.instagram.com timed out" }), NOW)).toBeNull();
  });

  it("reminds only inside the lead time, and never when off, blocked or missing", () => {
    expect(instagramTokenReminder(ig({ tokenExpiresAt: NOW + 20 * DAY }), 7, NOW)).toBeNull();
    const soon = instagramTokenReminder(ig({ tokenExpiresAt: NOW + 5 * DAY + 60 }), 7, NOW);
    expect(soon?.title).toBe("Instagram token expires in 5 days");
    expect(soon?.key).toBe(`ig-token:soon:${NOW + 5 * DAY + 60}`);
    expect(instagramTokenReminder(ig({ tokenExpiresAt: NOW + DAY + 60 }), 7, NOW)?.title).toMatch(/tomorrow/);
    expect(instagramTokenReminder(ig({ tokenExpiresAt: NOW - DAY }), 7, NOW)?.title).toBe("Instagram needs reconnecting");
    expect(instagramTokenReminder(ig({ tokenExpiresAt: null }), 7, NOW)).toBeNull();
    for (const status of ["off", "blocked", "missing"] as const) expect(instagramTokenReminder(ig({ status, tokenExpiresAt: NOW - DAY }), 7, NOW)).toBeNull();
    // The lead time is clamped; nonsense falls back to the default (7).
    expect(instagramTokenReminder(ig({ tokenExpiresAt: NOW + 25 * DAY }), 99, NOW)).not.toBeNull();
    expect(instagramTokenReminder(ig({ tokenExpiresAt: NOW + 8 * DAY + 60 }), "x", NOW)).toBeNull();
    expect(igRemindDays(0)).toBe(1);
    expect(igRemindDays(NaN)).toBe(IG_REMIND_DAYS_DEFAULT);
  });

  it("never carries anything but dates (no token text in a reminder)", () => {
    const r = instagramTokenReminder(ig({ status: "error", detail: "Error validating access token: IGAAsecret", tokenExpiresAt: NOW + DAY * 3 }), 7, NOW);
    expect(r).not.toBeNull();
    expect(JSON.stringify(r)).not.toContain("IGAA");
  });
});
