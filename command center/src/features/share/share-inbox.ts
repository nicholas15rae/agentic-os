/**
 * Section 27.1, Share to Tony: what was shared into the phone app, and sending it where Nic
 * confirmed. Files are read back from the app's private cache (Rust checks the folder) and go
 * through the gateway's own upload, so they land on the desktop, never a cloud.
 */
import { create } from "zustand";
import { native } from "@/lib/platform";
import { cc, collections } from "@/lib/cc-api";
import { useNav } from "@/stores/nav";
import { blocked, destsFor, ideaTitle, isLink, scanKindFor, type ShareDest, type SharedItem } from "./share-route";

export interface InboxItem extends SharedItem {
  id: string;
  dest: ShareDest | null;
}

/** A receipt / bill waiting for the Finance scan panel (it takes them one at a time). */
export interface ScanHandoff {
  blob: Blob;
  name: string;
  kind: ReturnType<typeof scanKindFor>;
}

interface ShareState {
  items: InboxItem[];
  scans: ScanHandoff[];
  add: (items: SharedItem[]) => void;
  setDest: (id: string, dest: ShareDest) => void;
  clear: () => void;
  takeScan: () => ScanHandoff | null;
}

export const useShareInbox = create<ShareState>((set, get) => ({
  items: [],
  scans: [],
  add: (items) =>
    set((s) => ({
      items: [...s.items, ...items.map((it) => ({ ...it, id: crypto.randomUUID(), dest: destsFor(it)[0] ?? null }))],
    })),
  setDest: (id, dest) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, dest } : i)) })),
  clear: () => set({ items: [] }),
  takeScan: () => {
    const [first, ...rest] = get().scans;
    if (!first) return null;
    set({ scans: rest });
    return first;
  },
}));

export const sharePending = () => native<SharedItem[]>("share_pending");
const discard = (path: string) => native<void>("share_discard", { path }).catch(() => undefined);

async function readBlob(it: SharedItem): Promise<Blob> {
  const buf = await native<ArrayBuffer>("share_read", { path: it.path });
  return new Blob([buf], { type: it.mime || "application/octet-stream" });
}

/** Send one item to its destination; returns a short "where it went" line. */
export async function sendItem(it: InboxItem): Promise<string> {
  const dest = it.dest;
  if (!dest) throw new Error("Pick where it goes.");
  const why = blocked(it, dest);
  if (why) throw new Error(why);
  if (!it.path) {
    const text = (it.text ?? "").trim();
    await collections.create("ideas", { title: ideaTitle(text), idea: text, summary: "", tasks: [], spec: {}, status: "parked", tags: ["shared", ...(isLink(text) ? ["link"] : [])], savedAt: Date.now() });
    return "Idea board";
  }
  const blob = await readBlob(it);
  try {
    if (dest === "tony") {
      // A look through Tony's own model; the photo isn't stored (Section 33).
      const { visionLook } = await import("@/features/vision/vision-api");
      const { blobToDataUrl } = await import("@/features/vision/vision");
      const r = await visionLook({ image: await blobToDataUrl(blob), source: "upload", purpose: "auto" });

      return `Tony: ${r.answer}`;
    }
    if (dest === "finance") {
      useShareInbox.setState((s) => ({ scans: [...s.scans, { blob, name: it.name, kind: scanKindFor(it.name) }] }));
      return "Finance scan";
    }
    const file = await cc.upload(blob, it.name || "shared");
    if (dest === "ideas") {
      await collections.create("ideas", { title: it.name, idea: `Shared file: ${it.name}`, summary: "", tasks: [], spec: {}, status: "parked", tags: ["shared"], fileId: file.id, savedAt: Date.now() });
      return "Idea board";
    }
    // Scene Reader scripts and Director media wait in Documents, tagged for where they go.
    await collections.create("documents", {
      title: it.name,
      kind: dest === "director" ? "media" : "script",
      for: dest,
      fileId: file.id,
      mime: it.mime,
      size: it.size,
      source: "phone-share",
      notes: dest === "director" ? "Shared from the phone for the Director's media bin" : "Shared from the phone for Scene Reader",
    });
    return dest === "director" ? "Director media" : "Scene Reader";
  } finally {
    await discard(it.path);
  }
}

/** Send every confirmed item; opens the Finance scan when a receipt went there. */
export async function sendAll(items: InboxItem[]): Promise<{ ok: string[]; failed: { name: string; error: string }[] }> {
  const ok: string[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const it of items) {
    try {
      ok.push(await sendItem(it));
    } catch (e) {
      failed.push({ name: it.name || "Shared text", error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (useShareInbox.getState().scans.length) {
    useNav.getState().go("finance");
    void import("@/sections/FinanceSection").then((m) => m.goTo("scan"));
  }
  return { ok, failed };
}

/** Cancel: forget the items and delete their cached copies. */
export async function discardAll(items: InboxItem[]) {
  await Promise.all(items.filter((i) => i.path).map((i) => discard(i.path!)));
}
