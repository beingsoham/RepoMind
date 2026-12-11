// Small client-side preferences shared by Settings and the components that use them.
// Everything is stored in this browser only (localStorage).
import { useEffect, useState } from "react";

const EVENT = "repomind:prefs";

export const PREF = {
  theme: "repomind:theme",              // "light" | "dark" | "system"
  reduceMotion: "repomind:reduce-motion", // "on" | "off"
  liquidGlass: "repomind:liquid-glass", // "on" | "off"
  favorites: "repomind:favorites",
  recentTools: "repomind:recent-tools",
} as const;

export function getPref(key: string, fallback = "") {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function setPref(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
  // Other hooks listen for "storage", which doesn't fire in the same tab.
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
}

/** Re-renders when the pref changes in this tab or another one. */
export function usePref(key: string, fallback = "") {
  const [value, setValue] = useState(() => getPref(key, fallback));
  useEffect(() => {
    const sync = () => setValue(getPref(key, fallback));
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener("storage", sync); };
  }, [key, fallback]);
  return [value, (v: string | null) => setPref(key, v)] as const;
}

export const systemPrefersLight = () => window.matchMedia("(prefers-color-scheme: light)").matches;
export const motionReduced = () => getPref(PREF.reduceMotion) === "on" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** "light" | "dark" after resolving "system". */
export function resolvedTheme() {
  const t = getPref(PREF.theme, "dark");
  return t === "system" ? (systemPrefersLight() ? "light" : "dark") : t;
}
