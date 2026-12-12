// "Buy chai": a UPI QR code for the author's UPI ID. No payment gateway: any UPI app pays the
// author's bank account directly, with no fees. The QR is generated in the browser (qrcode, MIT).
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { Coffee, Copy, Check, Heart, Smartphone, X } from "lucide-react";
import { setPref } from "../lib/prefs";
import { SITE } from "../site";

/** Set when a visitor says they paid; the sidebar then shows a small thank-you. Stored in this browser only. */
export const CHAI_THANKED = "repomind:chai-thanked";

const PRESETS = [
  { cups: 1, amount: 20 },
  { cups: 2, amount: 50 },
  { cups: 5, amount: 100 },
];

/** Standard UPI payment link (NPCI "upi://pay"). Leaving out the amount lets the payer type any amount. */
export function upiLink(amount: number | null) {
  const p = new URLSearchParams({ pa: SITE.upiId, pn: SITE.upiName || SITE.author, cu: "INR", tn: "Chai for RepoMind" });
  if (amount) p.set("am", amount.toFixed(2));
  return `upi://pay?${p.toString().replace(/\+/g, "%20").replace(/%40/g, "@")}`;
}

export function ChaiModal({ onClose }: { onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paid, setPaid] = useState(false);
  const link = useMemo(() => upiLink(amount), [amount]);

  useEffect(() => {
    let alive = true;
    QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#141519", light: "#ffffff" } })
      .then((svg) => alive && setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`));
    return () => { alive = false; };
  }, [link]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    await navigator.clipboard.writeText(SITE.upiId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const chip = (on: boolean) => `rounded-xl border px-3 py-2 text-left transition ${on ? "border-c-amber bg-c-amber/15" : "border-line hover:border-faint"}`;

  // Portal to <body> so the sidebar's own stacking and overflow can't clip the dialog.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label="Buy chai">
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="relative bg-c-amber px-6 pb-5 pt-6 text-[#16140f]">
          <button onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1 hover:bg-black/10" aria-label="Close"><X size={18} /></button>
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#16140f] text-c-amber"><Coffee size={22} strokeWidth={2.4} /></span>
            <div>
              <div className="text-xl font-black tracking-tight">Buy me a chai</div>
              <div className="text-sm opacity-75">RepoMind is free. If it helped you, chip in any amount.</div>
            </div>
          </div>
        </div>

        {paid ? <ThankYou amount={amount} onClose={onClose} /> : (
        <div className="space-y-5 p-6">
          <div className="grid grid-cols-4 gap-2">
            {PRESETS.map((p) => (
              <button key={p.amount} onClick={() => { setAmount(p.amount); setCustom(""); }} className={chip(amount === p.amount && !custom)}>
                <div className="text-base font-extrabold">₹{p.amount}</div>
                <div className="text-[11px] text-dim">{"☕".repeat(Math.min(p.cups, 3))}{p.cups > 3 ? "+" : ""}</div>
              </button>
            ))}
            <button onClick={() => { setAmount(null); setCustom(""); }} className={chip(amount === null)}>
              <div className="text-base font-extrabold">Any</div>
              <div className="text-[11px] text-dim">you choose</div>
            </button>
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-line px-3 focus-within:border-c-amber">
            <span className="font-bold text-dim">₹</span>
            <input inputMode="numeric" value={custom} placeholder="Or type an amount"
              onChange={(e) => {
                const v = e.target.value.replace(/[^\d]/g, "").slice(0, 6);
                setCustom(v);
                setAmount(v && Number(v) > 0 ? Number(v) : null);
              }}
              className="h-10 flex-1 bg-transparent text-sm outline-none" />
          </label>

          <div className="flex items-center gap-5">
            <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-2xl bg-white p-2.5 shadow-inner">
              {qr ? <img src={qr} alt={`UPI QR code to pay ${SITE.upiName || SITE.author}`} className="h-full w-full" /> : null}
            </div>
            <div className="min-w-0 space-y-3 text-sm">
              <p className="text-dim">Scan with <b className="text-ink">any UPI app</b>: GPay, PhonePe, Paytm, BHIM or your bank's app.</p>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-faint">UPI ID</div>
                <button onClick={copy} className="mt-0.5 inline-flex max-w-full items-center gap-1.5 font-mono text-[13px] font-semibold hover:text-accent">
                  <span className="truncate">{SITE.upiId}</span> {copied ? <Check size={13} className="text-c-green" /> : <Copy size={13} className="text-faint" />}
                </button>
              </div>
              <div className="text-lg font-black">{amount ? `₹${amount}` : "Any amount"}</div>
            </div>
          </div>

          <div className="grid gap-2">
            <a href={link} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink font-bold text-bg transition hover:opacity-90 md:hidden">
              <Smartphone size={18} /> Open my UPI app
            </a>
            <button onClick={() => { setPref(CHAI_THANKED, new Date().toISOString()); setPaid(true); }}
              className="flex h-11 items-center justify-center gap-2 rounded-xl border border-c-amber/60 font-bold text-c-amber transition hover:bg-c-amber/10">
              <Heart size={16} /> I've paid
            </button>
          </div>
          <p className="text-center text-[11px] text-faint">Goes straight to {SITE.author}'s bank account through UPI. No gateway, no fees, nothing stored by RepoMind. India only.</p>
        </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ThankYou({ amount, onClose }: { amount: number | null; onClose: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 pb-7 pt-8 text-center">
      <div className="chai-cup relative mb-4">
        <span className="chai-steam" /><span className="chai-steam" /><span className="chai-steam" />
        <span className="flex h-20 w-20 items-center justify-center rounded-3xl bg-c-amber text-[#16140f] shadow-[inset_0_1px_0_rgb(255_255_255/.45),0_12px_30px_rgb(0_0_0/.25)]">
          <Coffee size={40} strokeWidth={2.2} />
        </span>
      </div>
      <div className="text-2xl font-black tracking-tight">Thank you! 🙏</div>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-dim">
        {amount ? `Your ₹${amount} chai` : "Your chai"} keeps RepoMind free and open source for everyone. It genuinely means a lot.
      </p>
      <p className="mt-3 font-semibold">— {SITE.fullName}</p>
      <button onClick={onClose} className="mt-6 h-11 rounded-xl bg-ink px-8 font-bold text-bg transition hover:opacity-90">Back to RepoMind</button>
    </div>
  );
}
