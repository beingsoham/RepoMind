// About, Contact, Privacy and Settings pages (the footer links, like jellykit's).
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Briefcase, Bug, Camera, Code2, Coffee, Keyboard, Lightbulb, Mail, MessageCircle, Monitor, Moon, ShieldCheck, Sparkles, Star, Sun, Trash2, Zap } from "lucide-react";
import { Layout } from "../components/Layout";
import { Panel } from "../components/ui";
import { CreditCard } from "../components/Credit";
import { ChaiModal } from "../components/ChaiModal";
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
          <p>Made by {SITE.fullName}, a {SITE.role}. Free and open source (MIT){SITE.sourceCode && <>: the code is on <a href={SITE.sourceCode} target="_blank" rel="noreferrer noopener" className="font-semibold text-ink underline underline-offset-2">GitHub</a></>}.</p>
        </div>
      </Panel>
      <div className="flex flex-wrap gap-2 text-sm">
        <Link to="/tools" className="rounded-lg bg-ink px-4 py-2 font-semibold text-bg">Browse all tools</Link>
        <Link to="/contact" className="rounded-lg border border-line px-4 py-2 font-semibold hover:bg-raised">Contact</Link>
        <Link to="/privacy" className="rounded-lg border border-line px-4 py-2 font-semibold hover:bg-raised">Privacy</Link>
        {SITE.sourceCode && (
          <a href={SITE.sourceCode} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-4 py-2 font-semibold hover:bg-raised">
            <Star size={14} className="text-c-amber" /> Star on GitHub
          </a>
        )}
      </div>
      <CreditCard />
      {info.data && <p className="text-xs text-faint">Version {info.data.version} · {info.data.mode === "hosted" ? "hosted" : "running locally"}</p>}
    </Page>
  );
}

export function Contact() {
  const [chai, setChai] = useState(false);
  const mail = (subject: string) => `mailto:${SITE.email}?subject=${encodeURIComponent(subject)}`;
  const socials = [
    { show: SITE.linkedin, href: SITE.linkedin, icon: Briefcase, label: "LinkedIn" },
    { show: SITE.instagram, href: SITE.instagram, icon: Camera, label: SITE.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//, "@").replace(/\/$/, "") + " on Instagram" },
    { show: SITE.github, href: SITE.github, icon: Code2, label: SITE.github.replace(/^https?:\/\/(www\.)?github\.com\//, "@") + " on GitHub" },
  ].filter((l) => l.show);
  const cards = [
    { icon: Bug, title: "Report a bug", text: "Which tool, what you did and what you saw instead. Don't send private code or .env files: describe them, or share a small public example.", subject: "RepoMind bug: " },
    { icon: Lightbulb, title: "Request a tool", text: "Is there something you still open another site for? Tell me the job, and I'll see if RepoMind can do it from the code and git history.", subject: "RepoMind tool idea: " },
    { icon: MessageCircle, title: "Say hi", text: "Feedback, ideas, or a note that RepoMind saved you an afternoon. All welcome.", subject: "Hi from a RepoMind user" },
  ];
  const btn = "inline-flex h-14 items-center gap-3 rounded-lg px-6 text-[15px] font-bold shadow-sm transition hover:-translate-y-0.5";
  return (
    <Layout crumbs="Contact">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <h1 className="text-6xl font-black tracking-[-0.06em]">Contact</h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-dim">
          RepoMind is built by {SITE.fullName}, a {SITE.role} (<Link to="/about" className="font-semibold text-ink underline underline-offset-2">about RepoMind</Link>). The fastest way to reach me is by email{socials.length ? " or on the links below" : ""}.
        </p>
        <hr className="my-8 border-line" />
        <div className="flex flex-wrap gap-4">
          <a href={`mailto:${SITE.email}`} className={`${btn} bg-c-amber text-[#16140f]`}><Mail size={20} /> {SITE.email}</a>
          {socials.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer noopener" className={`${btn} bg-ink text-bg`}><l.icon size={20} /> {l.label}</a>
          ))}
        </div>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {cards.map((c) => (
            <div key={c.title} className="flex flex-col rounded-2xl border border-line bg-panel p-6 shadow-[0_8px_30px_rgba(0,0,0,.18)]">
              <c.icon size={24} strokeWidth={2.2} />
              <h2 className="mt-4 text-lg font-extrabold uppercase tracking-tight">{c.title}</h2>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-dim">{c.text}</p>
              <a href={mail(c.subject)} className="mt-5 self-start text-sm font-bold underline underline-offset-4 hover:text-accent">Email me →</a>
            </div>
          ))}
        </div>
        <p className="mt-10 text-sm text-dim">
          RepoMind is free.{SITE.upiId ? <> If it helps you, you can <button onClick={() => setChai(true)} className="inline-flex items-center gap-1 font-bold text-ink underline underline-offset-2"><Coffee size={14} /> buy me a chai</button>.</>
            : SITE.support && <> If it helps you, you can <a href={SITE.support} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-bold text-ink underline underline-offset-2"><Coffee size={14} /> buy me a chai</a>.</>} Read how your code is handled in the <Link to="/privacy" className="font-bold text-ink underline underline-offset-2">Privacy page</Link>.
        </p>
        {chai && <ChaiModal onClose={() => setChai(false)} />}
      </div>
    </Layout>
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
