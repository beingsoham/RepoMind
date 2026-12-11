import { useState, type ReactNode } from "react";
import { Check, Copy, Loader2, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export function IconTile({ icon: Icon, color, size = 32 }: { icon: LucideIcon; color: string; size?: number }) {
  // Solid colour tile with a dark glyph, with a light top edge and a dark bottom edge so it reads as a raised button.
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.28), background: color, color: "#141519",
        boxShadow: "inset 0 1px 0 rgb(255 255 255 / .45), inset 0 -1.5px 0 rgb(0 0 0 / .22), 0 1px 2px rgb(0 0 0 / .25)",
      }}
    >
      <Icon size={Math.round(size * 0.58)} strokeWidth={2.3} />
    </span>
  );
}

export function Panel({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h3 className="text-sm font-semibold">{title}</h3>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3">
      <div className="text-xs text-dim">{label}</div>
      <div className="mt-1 text-2xl font-bold tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-faint">{hint}</div>}
    </div>
  );
}

export function Loading({ label = "Analyzing…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-8 text-sm text-dim">
      <Loader2 className="animate-spin" size={16} /> {label}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-c-rose/40 bg-c-rose/10 p-4 text-sm text-c-rose">
      <TriangleAlert size={16} className="mt-0.5 shrink-0" /> {message}
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }}
      className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink"
      aria-label={label ?? "Copy"}
    >
      {done ? <Check size={13} /> : <Copy size={13} />} {label}
    </button>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "fail" | "accent" }) {
  const tones = {
    neutral: "border-line text-dim",
    ok: "border-c-green/40 text-c-green bg-c-green/10",
    warn: "border-c-amber/40 text-c-amber bg-c-amber/10",
    fail: "border-c-rose/40 text-c-rose bg-c-rose/10",
    accent: "border-accent/40 text-accent bg-accent/10",
  };
  return <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-dim">{children}</kbd>;
}
