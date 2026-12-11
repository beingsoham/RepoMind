// Theme toggle with an animated transition (easy to remove, see THEME_ANIMATION).
//
// How it works: the View Transitions API snapshots the page before and after the theme flips,
// and the new theme is revealed as a circle growing out of the toggle button.
// Falls back to an instant switch when the browser lacks View Transitions or the user prefers reduced motion.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Moon, Sun } from "lucide-react";

/** Set to false to remove the animation and keep a plain toggle. */
export const THEME_ANIMATION = true;

const DURATION = 850;

function applyTheme(light: boolean) {
  const root = document.documentElement;
  root.classList.toggle("light", light);
  root.classList.toggle("dark", !light);
  localStorage.setItem("repomind:theme", light ? "light" : "dark");
}

export function ThemeToggle() {
  const [light, setLight] = useState(() => localStorage.getItem("repomind:theme") === "light");
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => applyTheme(light), [light]);

  const toggle = () => {
    const next = !light;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!THEME_ANIMATION || reduced || !document.startViewTransition) {
      setLight(next);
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
