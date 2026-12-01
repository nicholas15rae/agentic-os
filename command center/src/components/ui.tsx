import { useEffect, useRef, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes } from "react";
import { pillScrollLeft } from "./pill-scroll";

/** Small shared form/data primitives so new tabs and widgets look like one system. */

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span className="label-caps text-ink-3">{label}</span>
      {children}
    </label>
  );
}

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={`field appearance-none leading-normal bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-8 ${className}`} style={{ backgroundImage: CHEVRON }}>
      {children}
    </select>
  );
}

const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 4l4 4 4-4' fill='none' stroke='%23A1A8B8' stroke-width='1.5'/%3E%3C/svg%3E")`;

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`field ${props.className ?? ""}`} />;
}

/** `fill`: the card fills its panel and its body is a flex column (for a FillBox chart). */
export function Card({ title, hint, action, children, className = "", fill = false }: { title?: string; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; fill?: boolean }) {
  return (
    <section className={`glass r-20 p-5 ${fill ? "flex h-full min-h-0 flex-col" : ""} ${className}`}>
      {(title || action) && (
        <div className="mb-1 flex flex-wrap items-center gap-2">
          {title && <h2 className="label-caps text-amber-soft">{title}</h2>}
          {action && <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">{action}</div>}
        </div>
      )}
      {hint && <p className="mb-3 text-xs leading-relaxed text-ink-3">{hint}</p>}
      <div className={`${title && !hint ? "mt-3" : ""} ${fill ? "flex min-h-0 flex-1 flex-col" : ""}`}>{children}</div>
    </section>
  );
}

export function Chip({ active, onClick, children, tone = "amber" }: { active?: boolean; onClick?: () => void; children: ReactNode; tone?: "amber" | "teal" }) {
  const on = tone === "amber" ? "border-amber/60 bg-amber/15 text-ink" : "border-teal/60 bg-teal/15 text-ink";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`h-8 shrink-0 rounded-full border px-3 fs-12 transition-colors ${active ? on : "border-white/10 bg-[rgba(11,13,17,0.45)] text-ink-2 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

export function Stat({ label, value, sub, tone = "ink" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "ink" | "teal" | "amber" | "alert" }) {
  const color = { ink: "text-ink", teal: "text-teal-soft", amber: "text-amber-light", alert: "text-alert" }[tone];
  return (
    <div className="min-w-0 r-14 border border-white/[0.06] bg-white/[0.02] p-3">
      <p className="label-caps truncate text-ink-3">{label}</p>
      <p className={`mt-1 truncate font-mono text-xl font-semibold tabular ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 truncate fs-11 text-ink-3">{sub}</p>}
    </div>
  );
}

/**
 * Pill tabs. `scroll`: one row that scrolls sideways on a narrow screen (and never turns the page:
 * data-no-swipe). On the phone every tab is a 44 px touch target. `label` names the tab list.
 */
export function SubTabs<T extends string>({ tabs, value, onChange, scroll = false, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void; scroll?: boolean; label?: string }) {
  const row = useRef<HTMLDivElement>(null);
  // A sideways row keeps the active pill in view (a Settings swipe or a deep link changed it).
  // Only the row scrolls, never the page (no scrollIntoView).
  useEffect(() => {
    const el = row.current;
    if (!scroll || !el) return;
    const pill = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!pill) return;
    const left = pillScrollLeft({ scrollLeft: el.scrollLeft, width: el.clientWidth, scrollWidth: el.scrollWidth }, { left: pill.offsetLeft, width: pill.offsetWidth });
    if (left === el.scrollLeft) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
    else el.scrollLeft = left;
  }, [value, scroll]);
  return (
    <div ref={row} role="tablist" aria-label={label} data-no-swipe={scroll ? "" : undefined} className={`well relative flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-full p-1 [scrollbar-width:none] ${scroll ? "flex-nowrap overscroll-x-contain" : ""}`}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`shrink-0 rounded-full px-3.5 py-1.5 fs-13 transition-colors max-md:min-h-11 ${value === t.id ? "border border-white/10 bg-raised text-ink" : "text-ink-2 hover:text-ink"}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-ink-3">{children}</p>;
}

export const money = (n: number | null | undefined, currency = "CAD") =>
  n == null || Number.isNaN(n) ? "—" : n.toLocaleString(undefined, { style: "currency", currency, maximumFractionDigits: 2 });

export const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export const fromLocalInput = (s: string) => (s ? new Date(s).getTime() : NaN);

/** Download text as a file (CSV exports). */
export function downloadText(name: string, text: string, mime = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCsv(rows: Record<string, unknown>[], cols: { key: string; label: string }[]): string {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(","))].join("\n");
}
