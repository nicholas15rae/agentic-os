import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { cmd } from "@/lib/platform";
import type { FastPathSettings } from "@/features/engine/engine";
import { Toggle } from "./os-ui";

/**
 * Settings → Engine / Models: Tony's latency fast path (fastpath.json, all OFF by default). Works on
 * every turn (desktop, phone, inbox), on LM Studio or the built-in engine alike.
 */
export function FastPathCard() {
  const [v, setV] = useState<FastPathSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    void cmd("fastpath_get").then(setV, (e) => setMsg(String(e)));
  }, []);
  const set = (patch: Partial<FastPathSettings>) => {
    if (!v) return;
    void cmd("fastpath_set", { value: { ...v, ...patch } }).then(setV, (e) => setMsg(String(e)));
  };
  return (
    <Card title="Fast replies (latency)" hint="Off by default. Each one shaves a model or tool call off common turns; anything they can't answer goes the normal way.">
      <Toggle on={!!v?.smallTalkSkipsTools} disabled={!v} onChange={(x) => set({ smallTalkSkipsTools: x })} label="Small talk skips tools" hint="“Hey Tony”, “thanks, that's all”: no tool planner or router, straight to the reply." />
      <Toggle on={!!v?.instantCues} disabled={!v} onChange={(x) => set({ instantCues: x })} label="Instant answers" hint="Time, date, weather and PC stats answered with no model run (weather and stats need the cache below)." />
      <Toggle on={!!v?.statsCache} disabled={!v} onChange={(x) => set({ statsCache: x })} label="Stats cache" hint="CPU, RAM, GPU, VRAM, GPU temperature and network every 5 s, home weather every 10 min; Tony reads these instead of looking them up live, and phone turns get the time, weather and stats from it too." />
      <Toggle on={!!v?.stableHistory} disabled={!v} onChange={(x) => set({ stableHistory: x })} label="Keep the conversation cached" hint="Desktop: Tony's history moves in steps of 6 messages instead of sliding every turn, so the model doesn't re-read it each time (about 0.5-0.7 s on your turns, down to about 0.2 s on two turns in three). He sees 6-10 earlier messages instead of 6." />
      {msg && <p className="mt-2 text-xs text-amber">{msg}</p>}
    </Card>
  );
}
