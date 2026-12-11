// About, Contact, Privacy and Settings pages (the footer links, like jellykit's).
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { AtSign, Briefcase, Camera, Code2, Coffee, Keyboard, Mail, Monitor, Moon, ShieldCheck, Sparkles, Sun, Trash2, Zap } from "lucide-react";
import { Layout } from "../components/Layout";
import { Panel } from "../components/ui";
import { api, useApi } from "../lib/api";
import { PREF, usePref } from "../lib/prefs";
import { useRepo } from "../lib/repo";
import { SITE } from "../site";
import { readyCount, tools } from "../tools/registry";

function Page({ title, crumb, lead, children }: { title: string; crumb: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <Layout crumbs={crumb}>
      <div className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight">{title}</h1>
          {lead && <p className="mt-2 text-dim">{lead}</p>}
        </div>
        {children}
      </div>
    </Layout>
  );
}

interface Info { mode: "local" | "hosted"; dataDir: string | null; version: string }

export function About() {
  const info = useApi<Info>("/info");
  return (
    <Page title="About RepoMind" crumb="About" lead={SITE.tagline}>
      <Panel>
        <div className="space-y-3 p-5 text-sm leading-relaxed text-dim">
          <p><b className="text-ink">RepoMind</b> puts every tool you need to understand a codebase in one place: what it's built with, how to run it, how the pieces connect, what breaks when you change a file, who knows the code, and what's risky. {readyCount} of {tools.length} tools, no switching between sites.</p>
          <p><b className="text-ink">No AI guessing.</b> Every answer comes from reading the code, manifests and git history, and links to the exact file and line. When RepoMind can't know something, it says so.</p>
          <p><b className="text-ink">Your code stays yours.</b> {info.data?.mode === "hosted"
            ? "This hosted version analyses public repositories you point it at, in a temporary folder that's deleted automatically. For private code, run RepoMind on your own computer."
            : "RepoMind runs on your computer. Nothing is uploaded, there's no account, and it never runs the code it analyses."}</p>
          <p>Made by {SITE.author}. Free and open source (MIT).</p>
        </div>
      </Panel>
      <div className="flex flex-wrap gap-2 text-sm">
        <Link to="/tools" className="rounded-lg bg-ink px-4 py-2 font-semibold text-bg">Browse all tools</Link>
        <Link to="/contact" className="rounded-lg border border-line px-4 py-2 font-semibold hover:bg-raised">Contact</Link>
        <Link to="/privacy" className="rounded-lg border border-line px-4 py-2 font-semibold hover:bg-raised">Privacy</Link>
      </div>
      {info.data && <p className="text-xs text-faint">Version {info.data.version} · {info.data.mode === "hosted" ? "hosted" : "running locally"}</p>}
    </Page>
  );
}

export function Contact() {
  const links = [
    { show: SITE.email, href: `mailto:${SITE.email}`, icon: Mail, label: "Email", value: SITE.email },
    { show: SITE.linkedin, href: SITE.linkedin, icon: Briefcase, label: "LinkedIn", value: SITE.linkedin.replace(/^https?:\/\/(www\.)?/, "") },
    { show: SITE.instagram, href: SITE.instagram, icon: Camera, label: "Instagram", value: SITE.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//, "@").replace(/\/$/, "") },
    { show: SITE.github, href: SITE.github, icon: Code2, label: "GitHub", value: SITE.github.replace(/^https?:\/\/(www\.)?/, "") },
    { show: SITE.support, href: SITE.support, icon: Coffee, label: "Support", value: "Buy me a coffee" },
  ].filter((l) => l.show);
  return (
    <Page title="Contact" crumb="Contact" lead={`Questions, ideas, bugs or a tool you'd like to see? ${SITE.author} reads everything.`}>
      <div className="grid gap-3 sm:grid-cols-2">
        {links.map((l) => (
          <a key={l.label} href={l.href} target={l.href.startsWith("mailto:") ? undefined : "_blank"} rel="noreferrer noopener"
            className="group flex items-center gap-3 rounded-xl border border-line bg-panel p-4 hover:border-faint">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-raised text-accent"><l.icon size={18} /></span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{l.label}</span>
              <span className="block truncate text-xs text-dim group-hover:text-ink">{l.value}</span>
            </span>
          </a>
        ))}
      </div>
      <Panel title={<span className="flex items-center gap-1.5"><AtSign size={14} /> Reporting a bug</span>}>
        <ul className="list-disc space-y-1 p-5 pl-9 text-sm text-dim">
          <li>Which tool, and what you expected vs. what you saw.</li>
          <li>The repository, if it's public. For private code, a small example that shows the problem.</li>
          <li>Never send secrets, .env files or private code by email.</li>
        </ul>
      </Panel>
    </Page>
  );
}

export function Privacy() {
  const info = useApi<Info>("/info");
  const hosted = info.data?.mode === "hosted";
  const rows: [string, string][] = hosted ? [
    ["What's analysed", "Only public git repositories you paste a link to (GitHub, GitLab, Codeberg, Bitbucket)."],
    ["Where", "Cloned into a temporary folder on the server, used only for your session, and deleted automatically within hours."],
    ["Code execution", "Never. RepoMind only reads files and git history; it never installs, builds or runs the repository."],
    ["Accounts & tracking", "No account, no ads, no analytics cookies. One session cookie remembers which repo you opened."],
    ["Your settings", "Theme, favorites and recent tools stay in your browser (localStorage)."],
    ["Private code", "Don't paste private repositories here. Run RepoMind on your own computer instead."],
  ] : [
    ["What's analysed", "Folders on your computer, or git URLs you choose to clone."],
    ["Where", `Everything runs on this machine. The server listens on 127.0.0.1 only. Your data lives in ${info.data?.dataDir ?? "~/.repomind"}.`],
    ["Code execution", "Never. RepoMind only reads files and runs fixed inspection commands (git, ripgrep, version checks)."],
    ["Network", "None, except cloning a git URL you entered, or a vulnerability check you explicitly start (database download or osv.dev lookup)."],
    ["Accounts & tracking", "No account, no analytics, no cloud AI."],
    ["Secrets", "Secret scan results are always redacted. Context packs and docs never include .env files or flagged lines."],
  ];
  return (
    <Page title="Privacy" crumb="Privacy" lead={hosted ? "The hosted version, in plain words." : "Your code never leaves your computer."}>
      <Panel>
        <dl className="divide-y divide-line">
          {rows.map(([k, v]) => (
            <div key={k} className="grid gap-1 px-5 py-3 sm:grid-cols-[180px_1fr]">
              <dt className="text-sm font-semibold">{k}</dt>
              <dd className="text-sm text-dim">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <p className="flex items-center gap-1.5 text-xs text-faint"><ShieldCheck size={13} /> Questions? <Link to="/contact" className="text-accent hover:underline">Contact</Link>.</p>
    </Page>
  );
}

function Choice<T extends string>({ value, options, onChange }: { value: T; options: [T, string, typeof Sun][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex gap-1 rounded-xl border border-line bg-bg p-1">
      {options.map(([v, label, Icon]) => (
        <button key={v} onClick={() => onChange(v)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${value === v ? "bg-ink font-semibold text-bg" : "text-dim hover:text-ink"}`}>
          <Icon size={14} /> {label}
        </button>
      ))}
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div><div className="text-sm font-semibold">{title}</div>{hint && <div className="text-xs text-dim">{hint}</div>}</div>
      {children}
    </div>
  );
}

export function Settings() {
  const [theme, setTheme] = usePref(PREF.theme, "dark");
  const [motion, setMotion] = usePref(PREF.reduceMotion, "off");
  const [glass, setGlass] = usePref(PREF.liquidGlass, "off");
  const { favorites, recentTools } = useRepo();
  const info = useApi<Info>("/info");
  const [done, setDone] = useState<string | null>(null);
  const flash = (msg: string) => { setDone(msg); setTimeout(() => setDone(null), 2000); };

  return (
    <Page title="Settings" crumb="Settings" lead="Stored in this browser only.">
      <Panel title="Appearance">
        <div className="divide-y divide-line">
          <Row title="Theme">
            <Choice value={theme as "light" | "dark" | "system"} onChange={(v) => setTheme(v)}
              options={[["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Monitor]]} />
          </Row>
          <Row title="Reduce motion" hint="Turns off the theme reveal and other animations.">
            <Choice value={motion as "on" | "off"} onChange={(v) => setMotion(v)} options={[["off", "Off", Zap], ["on", "On", Zap]]} />
          </Row>
          <Row title="Liquid glass" hint="Real refraction on the home card. Heavier on the GPU; best in Chrome and Edge.">
            <Choice value={glass as "on" | "off"} onChange={(v) => setGlass(v)} options={[["off", "Off", Sparkles], ["on", "On", Sparkles]]} />
          </Row>
        </div>
      </Panel>

      <Panel title="Your data">
        <div className="divide-y divide-line">
          <Row title="Favorite tools" hint={`${favorites.length} pinned`}>
            <button onClick={() => { localStorage.setItem(PREF.favorites, "[]"); window.dispatchEvent(new StorageEvent("storage", { key: PREF.favorites, newValue: "[]" })); flash("Favorites cleared"); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink"><Trash2 size={14} /> Clear</button>
          </Row>
          <Row title="Recently used tools" hint={`${recentTools.length} remembered`}>
            <button onClick={() => { localStorage.setItem(PREF.recentTools, "[]"); window.dispatchEvent(new StorageEvent("storage", { key: PREF.recentTools, newValue: "[]" })); flash("Recent tools cleared"); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink"><Trash2 size={14} /> Clear</button>
          </Row>
          <Row title="Recent repositories" hint={info.data?.mode === "hosted" ? "Not stored on the hosted version." : `Saved in ${info.data?.dataDir ?? "~/.repomind"}`}>
            <button disabled={info.data?.mode === "hosted"} onClick={async () => { await api("/recent", { method: "DELETE", body: "{}" }); flash("Recent repositories cleared"); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink disabled:opacity-40"><Trash2 size={14} /> Clear</button>
          </Row>
        </div>
      </Panel>

      <Panel title={<span className="flex items-center gap-1.5"><Keyboard size={14} /> Keyboard</span>}>
        <div className="divide-y divide-line text-sm">
          <Row title="Search tools"><kbd className="rounded border border-line bg-raised px-2 py-0.5 font-mono text-xs">Ctrl K</kbd></Row>
          <Row title="Close dialogs"><kbd className="rounded border border-line bg-raised px-2 py-0.5 font-mono text-xs">Esc</kbd></Row>
        </div>
      </Panel>
      {done && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-bg shadow-xl">{done}</div>}
    </Page>
  );
}
