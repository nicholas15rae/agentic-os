import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { cmd } from "@/lib/platform";
import { DEFAULT_TONY_FIXES, refreshTonyFixes, saveTonyFixes, type TonyFixes } from "@/features/honesty/tony-fixes";
import { Toggle } from "./os-ui";

interface Correction {
  heard: string;
  right: string;
}
interface NamesView {
  refreshedAt: number;
  count: number;
  bySource: Record<string, number>;
  corrections: Correction[];
  hints: string;
}

/**
 * Settings → Voice & Triggers: Tony's honesty fixes (tony-fixes.json, all ON; each switch puts the
 * old behaviour back) and the "names Tony gets wrong" list. End of turn lives in Voice detection.
 */
export function TonyHonestyCard() {
  const [v, setV] = useState<TonyFixes | null>(null);
  const [names, setNames] = useState<NamesView | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Correction>({ heard: "", right: "" });
  useEffect(() => {
    void refreshTonyFixes().then(setV, (e) => setMsg(String(e)));
    void cmd("names_get").then(setNames, (e) => setMsg(String(e)));
  }, []);
  const set = (patch: Partial<TonyFixes>) => {
    void saveTonyFixes({ ...(v ?? DEFAULT_TONY_FIXES), ...patch }).then(setV, (e) => setMsg(String(e)));
  };
  const saveCorrections = (corrections: Correction[]) => void cmd("names_set_corrections", { corrections }).then(setNames, (e) => setMsg(String(e)));
  const refresh = () => {
    setBusy(true);
    void cmd("names_refresh")
      .then(setNames, (e) => setMsg(String(e)))
      .finally(() => setBusy(false));
  };
  const when = names?.refreshedAt ? new Date(names.refreshedAt * 1000).toLocaleString() : "not yet";
  return (
    <Card title="Tony honesty" hint="On by default. Each switch puts back the old behaviour if a fix gets in your way.">
      <Toggle on={v?.honestyGuard ?? true} disabled={!v} onChange={(x) => set({ honestyGuard: x })} label="Only facts from a real check" hint="Inbox, calendar, booking, money and contact facts only from a tool that ran this turn. Otherwise he says he couldn't check and offers to try again." />
      <Toggle on={v?.fullThreads ?? true} disabled={!v} onChange={(x) => set({ fullThreads: x })} label="Read whole threads" hint="Every message in order, numbered, quotes and signatures trimmed. Answers name the message number." />
      <Toggle on={v?.readsNoConfirm ?? true} disabled={!v} onChange={(x) => set({ readsNoConfirm: x })} label="Reading never asks" hint="Reads just happen. Send, spend, trade and delete keep their card, and only a tap approves them (a spoken yes doesn't)." />
      <Toggle on={v?.nameMatch ?? true} disabled={!v} onChange={(x) => set({ nameMatch: x })} label="Check names before searching" hint="Heard names are matched to your contacts and recent senders. Unsure: he offers two. Not found: he asks instead of searching a guess." />
      <Toggle on={v?.ttsClean ?? true} disabled={!v} onChange={(x) => set({ ttsClean: x })} label="Clean speech" hint="No emoji or markdown is sent to ElevenLabs." />

      <div className="mt-3 border-t border-white/5 pt-3">
        <div className="mb-1 flex items-center justify-between text-sm text-ink-2">
          <span>Names Tony gets wrong</span>
          <button type="button" className="fs-11 text-teal disabled:opacity-50" disabled={busy} onClick={refresh}>
            {busy ? "Refreshing…" : "Refresh names now"}
          </button>
        </div>
        <p className="fs-11 text-ink-3">
          Fix one by voice: "it's Stella, S-T-E-L-L-A". Name list: {names?.count ?? 0} names, refreshed {when} (daily, kept on this PC).
        </p>
        <ul className="mt-2 space-y-1">
          {(names?.corrections ?? []).map((c, i) => (
            <li key={`${c.heard}-${i}`} className="flex items-center gap-2 text-sm">
              <span className="text-ink-3 line-through">{c.heard}</span>
              <span className="text-ink-3">→</span>
              <span className="text-ink">{c.right}</span>
              <button type="button" className="ml-auto fs-11 text-amber" aria-label={`Remove ${c.heard}`} onClick={() => saveCorrections((names?.corrections ?? []).filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center gap-2">
          <input className="w-28 rounded bg-white/5 px-2 py-1 text-sm" placeholder="Heard" value={draft.heard} onChange={(e) => setDraft({ ...draft, heard: e.target.value })} aria-label="Heard as" />
          <span className="text-ink-3">→</span>
          <input className="w-28 rounded bg-white/5 px-2 py-1 text-sm" placeholder="Right name" value={draft.right} onChange={(e) => setDraft({ ...draft, right: e.target.value })} aria-label="Right name" />
          <button
            type="button"
            className="fs-11 text-teal disabled:opacity-50"
            disabled={!draft.heard.trim() || !draft.right.trim()}
            onClick={() => {
              saveCorrections([...(names?.corrections ?? []).filter((c) => c.heard.toLowerCase() !== draft.heard.trim().toLowerCase()), { heard: draft.heard.trim(), right: draft.right.trim() }]);
              setDraft({ heard: "", right: "" });
            }}
          >
            Add
          </button>
        </div>
      </div>
      {msg && <p className="mt-2 text-xs text-amber">{msg}</p>}
    </Card>
  );
}
