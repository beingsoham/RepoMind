// Theme toggle with an animated transition (easy to remove, see THEME_ANIMATION).
//
// How it works: the View Transitions API snapshots the page before and after the theme flips,
// and the new theme is revealed as a circle growing out of the toggle button.
// Falls back to an instant switch when the browser lacks View Transitions or the user prefers reduced motion.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Moon, Sun } from "lucide-react";
import { PREF, motionReduced, resolvedTheme, setPref } from "../lib/prefs";

/** Set to false to remove the animation and keep a plain toggle. */
const THEME_ANIMATION = true;

const DURATION = 850;

export function applyTheme(light: boolean) {
  const root = document.documentElement;
  root.classList.toggle("light", light);
  root.classList.toggle("dark", !light);
}

export function ThemeToggle() {
  const [light, setLight] = useState(() => resolvedTheme() === "light");
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => applyTheme(light), [light]);
  // Follow changes made on the Settings page (or the OS, when the theme is "system").
  useEffect(() => {
    const sync = () => setLight(resolvedTheme() === "light");
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    window.addEventListener("repomind:prefs", sync);
    mq.addEventListener("change", sync);
    return () => { window.removeEventListener("repomind:prefs", sync); mq.removeEventListener("change", sync); };
  }, []);

  const toggle = () => {
    const next = !light;
    const save = () => setPref(PREF.theme, next ? "light" : "dark");
    const reduced = motionReduced();
    if (!THEME_ANIMATION || reduced || !document.startViewTransition) {
      setLight(next);
      save();
      return;
    }

    const rect = button.current!.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

    const transition = document.startViewTransition(() => {
      flushSync(() => setLight(next));
      applyTheme(next);
    });
    transition.finished.finally(save);

    transition.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: DURATION, easing: "cubic-bezier(.22,.9,.24,1)", pseudoElement: "::view-transition-new(root)" },
      );
    });
  };

  return (
    <>
      <button
        ref={button}
        onClick={toggle}
        className="theme-toggle relative rounded-lg border border-line p-2 text-dim hover:text-ink"
        aria-label={light ? "Switch to dark mode" : "Switch to light mode"}
        title={light ? "Dark mode" : "Light mode"}
      >
        <span key={String(light)} className="theme-toggle-icon block">
          {light ? <Moon size={15} /> : <Sun size={15} />}
        </span>
      </button>
    </>
  );
}
