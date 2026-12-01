import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Coins, X } from "lucide-react";
import { safety } from "@/lib/safety";
import { answerClaim, useCoins } from "./coins-store";

/**
 * Fix pass 12-01 (item 5): the confirm card for a coin claim the app can't check ("I hit the gym"
 * with no check-in, "learned my lines", "good day"). Tony's `tony.award_coins` tool, Nic's own
 * line or the nightly wrap-up raised it on the gateway; nothing is paid until Yes. Anchored at the
 * bottom (not a full-screen overlay, so it never blocks the action ConfirmCard), one claim at a
 * time, the oldest first. Neither button is focused by default.
 */
export function CoinClaimCard() {
  const claims = useCoins((x) => x.claims);
  const s = useCoins((x) => x.s);
  const [busy, setBusy] = useState(false);
  const claim = claims[0];
  useEffect(() => setBusy(false), [claim?.id]);
  if (!claim || !s.enabled) return null;
  const coins = s.rules[claim.kind as keyof typeof s.rules] ?? 0;
  const answer = (yes: boolean) => {
    setBusy(true);
    void answerClaim(claim.id, yes);
  };
  return createPortal(
    <div
      {...safety("confirm-card")}
      role="dialog"
      aria-labelledby="coin-claim-title"
      className="fixed bottom-24 left-1/2 z-[85] w-[min(420px,calc(100%-32px))] -translate-x-1/2 glass r-18 border border-amber/60 p-4"
    >
      <div className="flex items-center gap-2">
        <Coins size={15} className="text-amber" />
        <h2 id="coin-claim-title" className="label-caps text-amber">
          {s.name}: confirm?
        </h2>
        {claims.length > 1 && <span className="ml-auto fs-11 text-ink-3">1 of {claims.length}</span>}
      </div>
      <p className="mt-2 text-sm text-ink">
        {claim.label}: <b className="font-mono text-amber-light">+{coins}</b>
      </p>
      {claim.note && <p className="mt-1 line-clamp-2 fs-12 text-ink-2">“{claim.note}”</p>}
      <p className="mt-1 fs-11 text-ink-3">The app can't see this one, so it pays only if you say it happened. Once a day per kind.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className="pill-glass !h-8 fs-12" disabled={busy} onClick={() => answer(false)}>
          <X size={13} /> No
        </button>
        <button type="button" className="pill-glass !h-8 border-amber/60 fs-12 text-amber-light" disabled={busy} onClick={() => answer(true)}>
          <Check size={13} /> Yes, it happened
        </button>
      </div>
    </div>,
    document.body,
  );
}
