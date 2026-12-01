/**
 * Droplet actions in tiers (section pass: Droplet control + system snapshot report, item 1).
 *
 *   status   automatic: "is the droplet up?" is Tony's read-only `system.status` tool (infra_status.rs).
 *   confirm  restarting a droplet service (n8n, Docker containers, NetBird): always the standard
 *            confirmation card first. NOT WIRED: the app has no remote restart path to the droplet
 *            (no droplet-agent API, no SSH tool), so an approved card runs nothing and says so.
 *            `DROPLET_RESTART_WIRED` is the one switch to flip once a real, existing path is added.
 *   never    destructive or lock-out-prone actions (wipe, rebuild, resize, firewall / ufw, volumes,
 *            reboot, shutdown, SSH settings): Tony never offers them. Nic does them by hand.
 */

export type DropletService = "n8n" | "docker" | "netbird";

export const SERVICE_LABEL: Record<DropletService, string> = {
  n8n: "n8n",
  docker: "the Docker containers",
  netbird: "NetBird",
};

/** No existing remote restart path: approving the card runs nothing. */
export const DROPLET_RESTART_WIRED = false;

export type DropletAction = { kind: "restart"; service: DropletService } | { kind: "never"; what: string };

const ON_DROPLET = /\b(droplet|digital ?ocean|do box|cloud box|cloud server)\b/i;
const RESTART = /\b(restart|re-?start|bounce|reload|kick|cycle)\b/i;
const NEVER: [RegExp, string][] = [
  [/\b(wipe|erase|destroy|rebuild|reinstall|re-?image|format)\b/i, "wiping or rebuilding the droplet"],
  [/\bresize\b|\bupgrade (the )?(plan|size)\b/i, "resizing the droplet"],
  [/\b(firewall|ufw|iptables|open (a |the )?port|close (a |the )?port)\b/i, "changing the droplet's firewall"],
  [/\b(volumes?|disks?)\b.*\b(delete|remove|detach|destroy)\b|\b(delete|remove|detach|destroy)\b.*\b(volumes?|disks?)\b/i, "deleting or detaching volumes"],
  [/\b(delete|remove)\b.*\b(snapshots?|backups?|droplet)\b/i, "deleting the droplet or its backups"],
  [/\b(reboot|shut ?down|power (off|cycle))\b/i, "rebooting or shutting down the droplet"],
  [/\b(ssh|sshd|authorized_keys|password login|root login)\b/i, "changing the droplet's SSH access"],
];

function service(s: string): DropletService | null {
  if (/\bn8n\b/i.test(s)) return "n8n";
  if (/\bnet ?bird\b/i.test(s)) return "netbird";
  if (/\b(docker|containers?)\b/i.test(s)) return "docker";
  return null;
}

/** Pure: a droplet action in Nic's words, or null (not about acting on the droplet). A plain
 * question ("is the droplet up?") is null: that is the read-only status tool's job. */
export function parseDropletAction(text: string): DropletAction | null {
  const s = text.trim();
  if (!ON_DROPLET.test(s)) return null;
  for (const [rx, what] of NEVER) if (rx.test(s)) return { kind: "never", what };
  const svc = service(s);
  if (RESTART.test(s) && svc) return { kind: "restart", service: svc };
  return null;
}

/** Tony's reply for a destructive action: never offered, Nic does it. */
export function neverReply(what: string): string {
  return `I won't do that one: ${what} is something you do yourself, in the DigitalOcean console or over SSH. I can check the droplet's status if that helps.`;
}

/** The card's headline for a restart. */
export function restartSummary(svc: DropletService): string {
  return `Restart ${SERVICE_LABEL[svc]} on the droplet${DROPLET_RESTART_WIRED ? "" : " (not wired yet: approving runs nothing)"}`;
}

/** The card's spoken read-back (plan.ts `readBackFor` adds "Proceed?"). */
export function restartReadBack(svc: DropletService): string {
  return DROPLET_RESTART_WIRED
    ? `Ready to restart ${SERVICE_LABEL[svc]} on the droplet.`
    : `Restarting ${SERVICE_LABEL[svc]} on the droplet isn't wired up yet, so approving won't run anything.`;
}

/** What an approved card does. Not wired: nothing runs, and the reply says so plainly. */
export async function runDropletRestart(svc: DropletService): Promise<{ text: string; meta: string }> {
  if (!DROPLET_RESTART_WIRED) {
    return {
      text: `Nothing was restarted. Restarting ${SERVICE_LABEL[svc]} on the droplet isn't wired up yet: the app has no remote restart path to the droplet (no droplet-agent API or SSH tool). To restart it now, do it yourself over SSH.`,
      meta: "droplet · restart not wired",
    };
  }
  // Unreachable until a real, existing remote restart path is added and DROPLET_RESTART_WIRED flips.
  throw new Error("droplet restart path missing");
}
