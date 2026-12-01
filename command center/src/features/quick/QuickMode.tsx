import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Camera, Fingerprint, Languages, Lock, Mic, X } from "lucide-react";
import { Toasts } from "@/components/Toasts";
import { MicButton } from "@/features/voice/VoiceParts";
import { Waveform } from "@/features/voice/Waveform";
import { useVoice, voiceLabel } from "@/features/voice/voice-store";
import { startListening, stopVoice } from "@/features/voice/voice-controller";
import { exitQuick, requestUnlock, useQuick } from "./quick-store";
import type { PickerOption } from "./config";
import { VISION_READY } from "./vision-flow";

const TranslateView = lazy(() => import("@/features/language/TranslateView").then((m) => ({ default: m.TranslateView })));

const TABS: { id: PickerOption; label: string; icon: typeof Mic }[] = [
  { id: "tony", label: "Tony", icon: Mic },
  { id: "vision", label: "Vision", icon: Camera },
  { id: "translate", label: "Translate", icon: Languages },
];

/**
 * Lock-screen quick launch: everything the locked phone shows (App.tsx renders only this while a
 * quick launch is live over the lock screen). Tony by voice, Language Hub live translate, or Tony
 * Vision; nothing else of the app is mounted. Past conversations aren't shown, only this one.
 * "Unlock" is the phone's own fingerprint unlock; "Done" goes back to the lock screen.
 */
export function QuickMode() {
  const action = useQuick((s) => s.view?.action) || "tony";
  const [tab, setTab] = useState<PickerOption>(action === "picker" || action === "off" ? "tony" : (action as PickerOption));
  useEffect(() => setTab(action === "picker" || action === "off" ? "tony" : (action as PickerOption)), [action]);
  return (
    <div className="flex h-dvh flex-col bg-[#07090d] text-ink" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <header className="flex items-center gap-2 px-4 py-3">
        <span className="flex items-center gap-1.5 fs-11 text-ink-3">
          <Lock size={12} aria-hidden /> Phone locked · quick use
        </span>
        <span className="ml-auto" />
        <button className="pill-glass" onClick={() => void requestUnlock()} aria-label="Unlock with your fingerprint">
          <Fingerprint size={14} /> Unlock
        </button>
        <button className="pill-glass" onClick={() => (stopVoice(), void exitQuick())} aria-label="Done, back to the lock screen">
          <X size={14} /> Done
        </button>
      </header>
      <nav className="flex gap-2 px-4" aria-label="Quick launch">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id} className={`flex flex-1 items-center justify-center gap-2 r-16 border py-3 text-sm ${tab === t.id ? "border-teal/60 bg-teal/15 text-ink" : "border-white/10 text-ink-2"}`}>
              <Icon size={16} aria-hidden /> {t.label}
            </button>
          );
        })}
      </nav>
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {tab === "tony" && <QuickTony />}
        {tab === "vision" && <QuickVision />}
        {tab === "translate" && (
          <Suspense fallback={<p className="text-center font-mono text-xs text-ink-3">loading…</p>}>
            <TranslateView compact />
            <p className="mt-3 text-center fs-11 text-ink-3">Saving to your phrase library needs the unlock.</p>
          </Suspense>
        )}
      </main>
      <p className="px-6 pb-3 text-center fs-11 text-ink-3">Messages, Finance, the vault, trading and contacts ask for your fingerprint first.</p>
      <Toasts />
    </div>
  );
}

/** Tony by voice: listening starts at once; only this session's lines are shown. */
function QuickTony() {
  const state = useVoice((s) => s.state);
  const partial = useVoice((s) => s.partial);
  const stateLabel = useVoice(voiceLabel);
  const since = useRef(Date.now());
  const turns = useVoice((s) => s.turns.filter((t) => t.at >= since.current && (t.who === "user" || t.who === "agent")).slice(-6));
  useEffect(() => {
    startListening();
    return () => stopVoice();
  }, []);
  return (
    <div className="flex h-full flex-col items-center gap-4">
      <div className="w-full flex-1 space-y-2 overflow-y-auto">
        {turns.map((t) => (
          <p key={t.id} className={`r-16 px-3 py-2 text-sm ${t.who === "user" ? "ml-10 bg-white/5 text-ink-2" : "mr-10 bg-teal/10 text-ink"}`}>
            {t.text}
          </p>
        ))}
        {partial && <p className="ml-10 r-16 px-3 py-2 text-sm italic text-ink-3">{partial}</p>}
      </div>
      <Waveform state={state} height={64} className="w-full" />
      <MicButton size={88} />
      <p className="font-mono fs-11 text-ink-3">{stateLabel}</p>
    </div>
  );
}

/** Tony Vision: the flow is in vision-flow.ts; the model arrives with Section 33. */
function QuickVision() {
  if (!VISION_READY)
    return (
      <div className="glass mx-auto mt-6 max-w-sm r-20 p-5 text-center">
        <Camera size={28} className="mx-auto text-ink-3" aria-hidden />
        <h2 className="mt-3 text-base text-ink">Tony Vision is coming soon</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">
          Once Tony's vision model is in (Section 33): take a photo, Tony says what it looks like and offers the next step (a receipt or document to Finance, a rough estimate, translating a sign). He shows it to you first and saves nothing until you say yes.
        </p>
      </div>
    );
  return null;
}
