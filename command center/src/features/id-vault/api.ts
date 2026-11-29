/**
 * Section 29: the ID vault's contract (src-tauri/src/commands/id_vault.rs). The webview never holds
 * a key: it gets entry metadata while open, and one image at a time as bytes it keeps in memory
 * (a blob URL it revokes on close / lock). Nothing here writes to storage.
 */
import { native } from "@/lib/platform";

export interface VaultSide {
  side: "front" | "back" | "image";
  file: string;
  mime: string;
  bytes: number;
}

export interface VaultEntry {
  id: string;
  kind: "id" | "signature";
  category: string;
  label: string;
  expiry: string | null;
  remindDays: number;
  notes: string;
  sides: VaultSide[];
  updated: number;
}

export interface VaultStatus {
  setUp: boolean;
  open: boolean;
  keyOnThisPc: boolean;
  idleSecs: number;
}

export interface EntryInput {
  id?: string;
  kind: "id" | "signature";
  category: string;
  label: string;
  expiry?: string | null;
  remindDays?: number;
  notes: string;
  images: { side: string; mime: string; data: string }[];
  dropSides: string[];
}

export const ID_CATEGORIES = [
  "Driver's licence",
  "Passport",
  "SIN",
  "Work permit",
  "ACTRA card",
  "Union card",
  "Health card (OHIP)",
  "Car insurance",
  "Health insurance",
  "Liability insurance",
  "Business registration",
  "HST number",
] as const;

export const vaultApi = {
  status: () => native<VaultStatus>("vault_ids_status"),
  setup: (pin?: string) => native<{ recoveryCode: string }>("vault_ids_setup", pin ? { pin } : {}),
  unlock: (pin?: string) => native<{ open: boolean; entries: number }>("vault_ids_unlock", pin ? { pin } : {}),
  recover: (code: string, pin?: string) => native<{ open: boolean; entries: number }>("vault_ids_recover", { code, ...(pin ? { pin } : {}) }),
  lock: () => native<{ locked: boolean }>("vault_ids_lock"),
  list: () => native<VaultEntry[]>("vault_ids_list"),
  image: (id: string, side: string) => native<ArrayBuffer>("vault_ids_image", { id, side }),
  save: (input: EntryInput) => native<VaultEntry>("vault_ids_save", { input }),
  remove: (id: string) => native<{ deleted: boolean }>("vault_ids_delete", { id }),
  expiries: () => native<{ category: string; expiry: string | null; remindDays: number }[]>("vault_ids_expiries"),
  exportSave: (id: string, purpose: string, format: "pdf" | "png", data: string) => native<string>("vault_ids_export_save", { id, purpose, format, data }),
  screenGuard: (on: boolean) => native<boolean>("vault_ids_screen_guard", { on }).catch(() => false),
};

export const isLockedError = (e: unknown) => /VAULT_LOCKED/.test(String(e instanceof Error ? e.message : e));

/** Days until `expiry` (YYYY-MM-DD) from `today`; negative when past. Pure. */
export function daysLeft(expiry: string | null | undefined, today: string): number | null {
  if (!expiry) return null;
  return Math.round((Date.parse(`${expiry}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

/** A File → base64 (no data: prefix). */
export async function fileToBase64(f: Blob): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
