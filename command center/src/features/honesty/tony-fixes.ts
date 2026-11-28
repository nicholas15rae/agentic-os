/**
 * Tony honesty fixes (test drive 11-27): the switches in `tony-fixes.json` (Rust honesty.rs), one
 * per fix, every one ON unless set to false. Cached here so pure code (the planner, the card rule,
 * the TTS cleaner) can read them synchronously; the first read starts a refresh from Rust.
 */
import { cmd, isTauri } from "@/lib/platform";

export interface TonyFixes {
  /** 1. No pretend tool calls. */
  honestyGuard: boolean;
  /** 2. Read whole threads. */
  fullThreads: boolean;
  /** 3. Reads never ask; one card per send / spend / trade / delete, tapped. */
  readsNoConfirm: boolean;
  /** 5. Heard names matched against contacts and recent senders. */
  nameMatch: boolean;
  /** 6. No emoji or markdown reach ElevenLabs. */
  ttsClean: boolean;
}

export const DEFAULT_TONY_FIXES: TonyFixes = { honestyGuard: true, fullThreads: true, readsNoConfirm: true, nameMatch: true, ttsClean: true };

let cached: TonyFixes = { ...DEFAULT_TONY_FIXES };
let loaded = false;

/** The switches as last read (all on until Rust answers). */
export function tonyFixes(): TonyFixes {
  if (!loaded) {
    loaded = true;
    void refreshTonyFixes();
  }
  return cached;
}

export async function refreshTonyFixes(): Promise<TonyFixes> {
  if (!isTauri()) return cached;
  try {
    cached = { ...DEFAULT_TONY_FIXES, ...(await cmd("tony_fixes_get")) };
  } catch {
    /* keep the last good switches */
  }
  return cached;
}

export async function saveTonyFixes(fixes: TonyFixes): Promise<TonyFixes> {
  cached = { ...DEFAULT_TONY_FIXES, ...(await cmd("tony_fixes_set", { fixes })) };
  return cached;
}

/** Tests: set the cache directly. */
export function setTonyFixesForTest(f: Partial<TonyFixes>) {
  loaded = true;
  cached = { ...DEFAULT_TONY_FIXES, ...f };
}
