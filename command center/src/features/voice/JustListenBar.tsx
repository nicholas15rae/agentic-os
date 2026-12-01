import { useEffect, useState } from "react";
import { Send, Square } from "lucide-react";
import { useSettings } from "@/stores/settings";
import { safety } from "@/lib/safety";
import { useVoice } from "./voice-store";
import { sendJustListen, stopJustListen } from "./voice-controller";
import { JUST_LISTENING_LABEL, timeLeftLabel } from "./just-listen";

/**
 * "Just listen" (fix list 3b): what you've said so far, the end cue to say, the time left before
 * the safety cap, and Send / Stop (Stop is Tony's stop for this mode: nothing is sent; it carries
 * the `tony-stop` safety mark so no layout or theme can hide it).
 */
export function JustListenBar() {
  const jl = useVoice((s) => s.justListen);
  const cue = useSettings((s) => s.justListen?.endCues?.[0] ?? "go ahead");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!jl) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [jl]);
  if (!jl) return null;
  return (
    <div className="mx-4 mb-2 flex items-start gap-3 r-14 border border-teal/25 bg-teal/[0.06] px-3 py-2">
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="label-caps text-teal">
          {JUST_LISTENING_LABEL} — say “{cue}” when you're done · {timeLeftLabel(jl.endsAt - now)} left
        </p>
        {jl.parts.length ? <p className="mt-1 max-h-32 overflow-y-auto text-sm text-ink">{jl.parts.join(" ")}</p> : <p className="mt-1 text-sm italic text-ink-3">Go on, I'm listening…</p>}
      </div>
      <div className="flex shrink-0 flex-col gap-1">
        <button onClick={sendJustListen} className="pill-glass !h-8 text-xs" aria-label="Send what you've said to Tony">
          <Send size={12} /> Send
        </button>
        <button {...safety("tony-stop")} onClick={stopJustListen} className="pill-glass !h-8 text-xs" aria-label="Stop listening, send nothing">
          <Square size={12} /> Stop
        </button>
      </div>
    </div>
  );
}
