import type { ReactNode } from "react";
import { isOfflineError } from "@/lib/gateway";

/**
 * A view's gateway error, said calmly. When the only problem is that the PC can't be reached right
 * now (no answer / timed out), it shows one muted line instead of a red banner: the view keeps
 * what it already has and the heartbeat reconnects on its own. Every other error (401 / 403 / 423,
 * a blocked origin, an unpaired phone, a server error) is shown as before: `children` when given
 * (the view's own wording), else "`label`: message" in the alert colour.
 */
export interface GatewayNoticeProps {
  /** The error (a GatewayError, an Error or the message string a view kept). Nothing when empty. */
  error: unknown;
  /** Data from an earlier answer is still on screen. */
  hasData?: boolean;
  /** Prefix for the explicit message ("Saved routes" → "Saved routes: 401 Unauthorized"). */
  label?: string;
  /** Extra sentence kept after the calm line (e.g. the Trading desk's kill-switch line). */
  note?: ReactNode;
  className?: string;
  /** The explicit (non-network) rendering; replaces the default `label: message` line. */
  children?: ReactNode;
}

/** The calm line's text. Pure. */
export const calmText = (hasData: boolean): string => (hasData ? "Showing local copy · reconnecting" : "Reconnecting to the PC…");

export function GatewayNotice({ error, hasData = true, label, note, className = "", children }: GatewayNoticeProps) {
  if (error == null || error === "" || error === false) return null;
  if (isOfflineError(error)) {
    return (
      <p role="status" data-gateway-notice="calm" className={`fs-11 text-ink-3 ${className}`}>
        {calmText(hasData)}
        {note ? <> {note}</> : null}
      </p>
    );
  }
  if (children !== undefined) return <>{children}</>;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <p data-gateway-notice="explicit" className={`fs-11 text-alert ${className}`}>
      {label ? `${label}: ` : ""}
      {msg}
    </p>
  );
}
