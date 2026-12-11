// Glass effects.
// - Default: lightweight CSS glass (backdrop blur + specular edge). Cheap on any laptop.
// - Opt-in: liquid-glass-react (MIT, https://github.com/rdev/liquid-glass-react) real refraction.
//   Its SVG displacement filter is GPU-heavy, and full refraction only works in Chromium browsers.
import LiquidGlass from "liquid-glass-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";

const KEY = "repomind:liquid-glass";
const EVENT = "repomind:liquid-glass-change";

export function useLiquidGlass() {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) === "on");
  useEffect(() => {
    const sync = () => setOn(localStorage.getItem(KEY) === "on");
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const set = (v: boolean) => { localStorage.setItem(KEY, v ? "on" : "off"); window.dispatchEvent(new Event(EVENT)); };
  return [on, set] as const;
}

export function LiquidGlassToggle() {
  const [on, set] = useLiquidGlass();
  return (
    <button
      onClick={() => set(!on)}
      title={on ? "Liquid glass: on (heavier, best in Chrome/Edge)" : "Liquid glass: off (turn on for real refraction)"}
      aria-pressed={on}
      className={`rounded-lg border p-2 ${on ? "border-accent/50 text-accent" : "border-line text-dim hover:text-ink"}`}
    >
      <Sparkles size={15} />
    </button>
  );
}


const MAX_CARD_WIDTH = 520;
const STAGE_GUTTER = 40;

export function GlassStage({ children, height, className = "", radius = 24 }: { children: ReactNode; height: number; className?: string; radius?: number }) {
  const stage = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [liquid] = useLiquidGlass();
  const [cardWidth, setCardWidth] = useState(MAX_CARD_WIDTH);

  // The card width follows the stage, so it never overflows at any window size.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setCardWidth(Math.max(260, Math.min(MAX_CARD_WIDTH, Math.floor(entry.contentRect.width - STAGE_GUTTER)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // liquid-glass-react measures its size only on mount and on window resize. When our content
  // changes size (recent list loads, fonts swap, errors appear), nudge it to re-measure.
  useEffect(() => {
    const el = content.current;
    if (!liquid || !el) return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    });
    ro.observe(el);
    // Layout can still be settling right after a width change (column switch, 0.2s transitions),
    // so re-measure once more after it has finished.
    const settle = setTimeout(() => window.dispatchEvent(new Event("resize")), 350);
    return () => { ro.disconnect(); cancelAnimationFrame(frame); clearTimeout(settle); };
  }, [liquid, cardWidth]);

  return (
    <div ref={stage} className={`relative ${className}`} style={{ height }}>
      <GlassBackdrop showText={!liquid} />
      {liquid ? (
        <LiquidGlass
          // Remount on width change so every internal layer re-measures together.
          key={cardWidth}
          mouseContainer={stage}
          cornerRadius={radius}
          padding="0"
          displacementScale={60}
          blurAmount={0.1}
          saturation={150}
          aberrationIntensity={2}
          // Elastic stretch is off: the library measures its size while stretched, which
          // misaligns its border layers. The refraction itself still follows the mouse.
          elasticity={0}
          // An explicit width stops `left: 50%` from shrinking the card to half the stage.
          style={{ position: "absolute", top: "50%", left: "50%", width: cardWidth }}
        >
          {/* Slight tint keeps text readable over bright colors. */}
          <div ref={content} className="bg-bg/35" style={{ width: cardWidth, borderRadius: radius }}>
            {children}
          </div>
        </LiquidGlass>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div
            className="relative overflow-hidden border border-white/15 bg-white/[0.06] shadow-[0_20px_60px_-20px_rgba(0,0,0,.6),inset_0_1px_0_rgba(255,255,255,.25),inset_0_-1px_0_rgba(255,255,255,.06)] backdrop-blur-xl backdrop-saturate-150"
            style={{ borderRadius: radius, width: cardWidth }}
          >
            {/* specular sheen */}
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-transparent opacity-60" />
            <div className="relative">{children}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Colorful shapes behind the glass. Glass over a flat color is invisible, so it needs something to refract. */
export function GlassBackdrop({ showText = true }: { showText?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[28px] border border-line">
      <div className="absolute -left-10 top-6 h-56 w-56 rounded-full bg-accent opacity-60 blur-2xl" />
      <div className="absolute right-0 top-0 h-64 w-64 rounded-full bg-c-blue opacity-60 blur-2xl" />
      <div className="absolute bottom-0 left-1/3 h-48 w-72 rounded-full bg-c-violet opacity-50 blur-2xl" />
      <div className="absolute bottom-8 right-10 h-24 w-24 rounded-full bg-c-amber opacity-70 blur-xl" />
      {/* Sharp text behind liquid glass shows through and hurts readability, so only show it under the blurred CSS glass. */}
      {showText && (
        <div className="absolute inset-0 select-none whitespace-pre p-6 font-mono text-[11px] leading-5 text-ink/25">
          {"src/\n  server/index.ts\n  routes/auth.ts\n  models/user.ts\n  services/billing.ts\npackage.json\ndocker-compose.yml\n.env.example\nREADME.md"}
        </div>
      )}
    </div>
  );
}
