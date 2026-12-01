import { useEffect } from "react";
import { native } from "@/lib/platform";
import { isAndroidApp } from "@/stores/settings";
import { useNav } from "@/stores/nav";
import { useToasts } from "@/features/reminders/notify";
import { handleInput, startListening } from "@/features/voice/voice-controller";
import { accentHex, useQuickConfig } from "./config";
import { exitQuick, takePendingAsk, useQuick } from "./quick-store";
import { ensureLockscreenToken } from "./token";
import { startTokenKeeper } from "@/features/lifecycle/token-keeper";

/**
 * Lock-screen quick launch, in the unlocked app (MainApp): keep the Android side's copy of the
 * gesture settings current, mint the lock-screen token, send a private ask that waited for the
 * fingerprint, and run a quick launch that came while the phone was already unlocked (straight to
 * Tony, to the translator, or the Vision note).
 */
export function useQuickLaunch(): void {
  const cfg = useQuickConfig((s) => `${s.single}|${s.double}|${s.picker.join(",")}`);
  useEffect(() => {
    if (!isAndroidApp()) return;
    const { single, double, picker } = useQuickConfig.getState();
    void native("quick_config_set", { config: { single, double, picker, accent: accentHex() } }).catch(() => undefined);
  }, [cfg]);

  useEffect(() => {
    void ensureLockscreenToken();
  }, []);

  // Remote readiness: keep the gateway tokens working while Nic is out (resume, back online and
  // every 5 min), silently; "Pair this phone" only when the PC really signed this phone out.
  useEffect(() => (isAndroidApp() ? startTokenKeeper() : undefined), []);

  const view = useQuick((s) => s.view);
  useEffect(() => {
    const ask = takePendingAsk();
    if (ask) {
      void handleInput(ask, { channel: "voice" });
      return;
    }
    if (!view?.active || view.keyguardLocked) return;
    const action = view.action;
    void exitQuick();
    if (action === "tony") startListening();
    else if (action === "translate") useNav.getState().go("language");
    else if (action === "vision") useToasts.getState().push({ title: "Tony Vision is coming soon", body: "It arrives with Section 33 (Tony's vision model).", tone: "info" });
  }, [view]);
}
