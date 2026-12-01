// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in node: a minimal <html> (inline style + dataset) and the globals stores/nav.ts reads on import.
const root = vi.hoisted(() => {
  const props = new Map<string, string>();
  const el = {
    style: { setProperty: (k: string, v: string) => void props.set(k, v), getPropertyValue: (k: string) => props.get(k) ?? "", removeProperty: (k: string) => void props.delete(k) },
    dataset: {} as Record<string, string>,
  };
  const g = globalThis as Record<string, unknown>;
  g.location = { hash: "#/command", pathname: "/", origin: "http://localhost", search: "" };
  g.history = { replaceState: () => undefined };
  const mem = new Map<string, string>();
  const localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  g.window = { addEventListener: () => undefined, removeEventListener: () => undefined, localStorage };
  g.document = { documentElement: el };
  return el;
});

import { applyTokens, installAppearance } from "./install";
import { DEFAULT_TOKENS, resolveTokens } from "./theme";
import { useAppearance } from "./appearance-store";
import { useLayout } from "@/core/widgets/layout-store";
import { useNav } from "@/stores/nav";
import { useSettings } from "@/stores/settings";

const v = (k: string) => root.style.getPropertyValue(k);
let off: () => void = () => undefined;

beforeEach(() => {
  useNav.setState({ section: "command", appId: null });
  useSettings.setState({ glassOpacity: 8 });
  const L = useLayout.getState();
  L.setPageLook(L.activePage, null);
  off = installAppearance();
});
afterEach(() => off());

describe("installAppearance (Section 23.4 page looks)", () => {
  it("writes the Settings ultra glass, and follows it", () => {
    expect(v("--ultra-alpha")).toBe("0.080");
    useSettings.setState({ glassOpacity: 40 });
    expect(v("--ultra-alpha")).toBe("0.400");
  });

  it("the shown page's look overrides accent, card glass and ultra glass, only on the named-pages section", () => {
    const appAccent = v("--color-amber");
    const appCard = v("--cc-card-bg");
    const L = useLayout.getState();
    L.setPageLook(L.activePage, { accent: "#22c55e", glassOpacity: 55, cardGlass: 20 });
    expect(v("--color-amber")).toBe("#22c55e");
    expect(v("--ultra-alpha")).toBe("0.550");
    expect(v("--cc-card-bg")).toBe(`rgba(24, 28, 38, 0.2)`);

    useNav.setState({ section: "trading" });
    expect(v("--color-amber")).toBe(appAccent);
    expect(v("--cc-card-bg")).toBe(appCard);
    expect(v("--ultra-alpha")).toBe("0.080");

    useNav.setState({ section: "command" });
    expect(v("--color-amber")).toBe("#22c55e");
    useLayout.getState().setPageLook(L.activePage, null);
    expect(v("--color-amber")).toBe(appAccent);
    expect(v("--ultra-alpha")).toBe("0.080");
  });

  it("a low-contrast page accent keeps the app-wide accent, not the shipped one", () => {
    useAppearance.setState({ app: { ...useAppearance.getState().app, accent: "#22c55e" } });
    expect(v("--color-amber")).toBe("#22c55e");
    const L = useLayout.getState();
    L.setPageLook(L.activePage, { accent: "#151515" });
    expect(v("--color-amber")).toBe("#22c55e");
    useAppearance.setState({ app: { ...useAppearance.getState().app, accent: undefined } });
  });
});

describe("applyTokens data attributes (Sections 23.1, 23.3)", () => {
  it("marks <html> only when text weight / shadow / scrollbar differ from the shipped look", () => {
    applyTokens(root as unknown as HTMLElement, resolveTokens({ fontWeight: 500, textShadow: 0.5, scrollbar: 8 }));
    expect(root.dataset).toMatchObject({ textWeight: "500", textShadow: "0.5", scrollbar: "thin" });
    expect(v("--cc-scrollbar")).toBe("8px");
    applyTokens(root as unknown as HTMLElement, DEFAULT_TOKENS);
    expect(root.dataset.textWeight).toBeUndefined();
    expect(root.dataset.textShadow).toBeUndefined();
    expect(root.dataset.scrollbar).toBeUndefined();
  });
});
