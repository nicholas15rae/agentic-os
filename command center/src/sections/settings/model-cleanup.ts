/**
 * 20.14: incomplete model folders (no weights, or an interrupted download) from the gateway's model
 * scan. The "Clean up" view only LISTS them, with their size and why; nothing here deletes, moves
 * or renames anything. Pure.
 */
export const CLEANUP_STATUSES = ["incomplete", "partial-download"] as const;

export interface CleanupRow {
  name: string;
  path: string;
  sizeGb: number;
  status: string;
  /** Short reason, from the scan's note. */
  note: string;
  /** The drive it is on ("C:", "D:"...), for the per-drive totals. */
  drive: string;
}

export interface CleanupList {
  rows: CleanupRow[];
  totalGb: number;
  byDrive: { drive: string; count: number; gb: number }[];
}

type ScanRow = { name: string; path: string; sizeGb: number; status: string; note: string };

const driveOf = (p: string): string => /^[A-Za-z]:/.exec(p)?.[0].toUpperCase() ?? "other";
const round = (n: number) => Math.round(n * 100) / 100;

/** Incomplete and partial-download folders across every group, biggest first, each path once. */
export function incompleteFolders(groups: Record<string, readonly ScanRow[]> | null | undefined): CleanupList {
  const seen = new Set<string>();
  const rows: CleanupRow[] = [];
  for (const list of Object.values(groups ?? {})) {
    for (const m of list) {
      if (!(CLEANUP_STATUSES as readonly string[]).includes(m.status) || seen.has(m.path.toLowerCase())) continue;
      seen.add(m.path.toLowerCase());
      rows.push({ name: m.name, path: m.path, sizeGb: Number.isFinite(m.sizeGb) ? m.sizeGb : 0, status: m.status, note: m.note, drive: driveOf(m.path) });
    }
  }
  rows.sort((a, b) => b.sizeGb - a.sizeGb || a.path.localeCompare(b.path));
  const drives = new Map<string, { count: number; gb: number }>();
  for (const r of rows) {
    const d = drives.get(r.drive) ?? { count: 0, gb: 0 };
    drives.set(r.drive, { count: d.count + 1, gb: d.gb + r.sizeGb });
  }
  return {
    rows,
    totalGb: round(rows.reduce((s, r) => s + r.sizeGb, 0)),
    byDrive: [...drives.entries()].map(([drive, v]) => ({ drive, count: v.count, gb: round(v.gb) })).sort((a, b) => a.drive.localeCompare(b.drive)),
  };
}

/** Plain text for the clipboard: one folder per line with its size and status (no commands). */
export function cleanupText(list: CleanupList): string {
  const head = `Incomplete model folders (${list.rows.length}, ${list.totalGb} GB). Listed only: nothing was deleted.`;
  return [head, ...list.rows.map((r) => `${r.path}\t${r.sizeGb} GB\t${r.status}`)].join("\n");
}
