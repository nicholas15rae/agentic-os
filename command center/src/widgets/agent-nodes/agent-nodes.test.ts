import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/native-ext", () => ({ xcmd: vi.fn(), onExtEvent: vi.fn() }));

import { headerTone, nodeTone } from "./AgentNodes";

const gw = (detail: string) => ({ id: "gateway", up: false, detail });

describe("Active nodes: the gateway row is calm when it is only connectivity", () => {
  it("phone / browser: an unreachable or timed-out gateway is calm, never red", () => {
    for (const d of ["Gateway unreachable", "Gateway timed out", "TypeError: Failed to fetch", ""]) expect(nodeTone(gw(d), false)).toBe("calm");
  });

  it("real errors stay red: 401 / 403, a server error, a blocked origin", () => {
    for (const d of ["token rejected (401): enter the gateway token", "refused (403): only localhost and the NetBird mesh may connect", "500 Internal", "Gateway blocked for this window (origin x isn't allowed)"])
      expect(nodeTone(gw(d), false)).toBe("down");
  });

  it("the desktop app's local gateway being down is real (Start gateway), so it stays red", () => {
    expect(nodeTone(gw("Gateway unreachable"), true)).toBe("down");
  });

  it("other services keep their own tones", () => {
    expect(nodeTone({ id: "llm", up: false, detail: "Gateway unreachable" }, false)).toBe("down");
    expect(nodeTone({ id: "llm", up: true }, false)).toBe("up");
    expect(nodeTone({ id: "n8n", up: false, manual: true }, false)).toBe("idle");
  });
});

describe("Active nodes: the header dot matches the calm gateway row", () => {
  it("phone / browser: 'Gateway unreachable' or a timeout is amber, never the red 'down'", () => {
    for (const e of ["Gateway unreachable", "Gateway timed out"]) expect(headerTone(e, false, 0, 4)).toBe("warn");
  });

  it("real errors, and any error on the desktop app, stay red", () => {
    expect(headerTone("token rejected (401): enter the gateway token", false, 0, 4)).toBe("down");
    expect(headerTone("Gateway unreachable", true, 0, 4)).toBe("down");
  });

  it("no error: ok / warn / idle by how many are up", () => {
    expect(headerTone(null, false, 4, 4)).toBe("ok");
    expect(headerTone(null, false, 2, 4)).toBe("warn");
    expect(headerTone(null, true, 0, 4)).toBe("idle");
    expect(headerTone(null, true, 0, 0)).toBe("idle");
  });
});