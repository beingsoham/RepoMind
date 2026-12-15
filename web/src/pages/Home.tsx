import { Link } from "react-router";
import { SITE } from "../site";
import { CreditCard } from "../components/Credit";
import { LayoutGrid, ShieldCheck, Cpu, WifiOff, EyeOff, Star } from "lucide-react";
import { Layout } from "../components/Layout";
import { OpenRepo } from "../components/OpenRepo";
import { GlassStage } from "../components/Glass";
import { ToolCard } from "../components/ToolCard";
import { IconTile } from "../components/ui";
import { categories, categoryById, readyCount, tools, toolsIn, toolById } from "../tools/registry";
import { useRepo } from "../lib/repo";

export function Home() {
  const { favorites, recentTools, mode } = useRepo();
  const hosted = mode === "hosted";
  const quick = tools.filter((t) => t.status === "ready" && t.featured);

  return (
    <Layout crumbs="Dashboard">
      <div className="mx-auto max-w-6xl px-6 py-10">
        {/* Hero */}
        <div className="grid items-center gap-8 xl:grid-cols-[1.1fr_1fr]">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-dim">
              <span className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1"><span className="h-1.5 w-1.5 rounded-full bg-accent" /> {mode === "hosted" ? "No sign-up · public repos" : "Runs on your machine"}</span>
              <span className="rounded-full border border-line px-2.5 py-1">Free & open source</span>
            </div>
            <h1 className="mt-5 text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">
              Every repo tool.<br /><span className="text-dim">One place.</span>
            </h1>
            <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-dim">
              Understand, run, search and document <b className="text-ink">any codebase</b>, without jumping between ten different sites.
              {" "}{tools.length} tools, {hosted ? "free for any public repository" : "all running locally"}. No sign-up and no AI guessing: every answer points to a real file and line.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link to="/tools" className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-bg">
                <LayoutGrid size={15} /> All {tools.length} tools
              </Link>
              <Link to="/tools/setup-doctor" className="inline-flex items-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm font-semibold hover:bg-raised">
                Run any repo with Setup Doctor
              </Link>
            </div>
          </div>
          <GlassStage height={400}>
            <OpenRepo glass />
          </GlassStage>
        </div>

        {/* Quick actions */}
        <section className="mt-12">
          <h2 className="mb-3 text-sm font-semibold text-dim">Popular tools <span className="font-normal text-faint">· {readyCount} in total</span></h2>
          <div className="flex flex-wrap gap-2">
            {quick.map((t) => (
              <Link key={t.id} to={`/tools/${t.id}`} className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm font-medium hover:bg-raised">
                <IconTile icon={t.icon} color={categoryById(t.category)!.color} size={22} /> {t.name}
              </Link>
            ))}
          </div>
        </section>

        {(favorites.length > 0 || recentTools.length > 0) && (
          <section className="mt-10 grid gap-6 md:grid-cols-2">
            {[["Your favorites", favorites], ["Recently used", recentTools]].map(([title, ids]) => (
              <div key={title as string}>
                <h2 className="mb-3 text-sm font-semibold text-dim">{title}</h2>
                {(ids as string[]).length === 0 ? (
                  <p className="text-sm text-faint">Nothing here yet.</p>
                ) : (
                  <div className="grid gap-2">
                    {(ids as string[]).slice(0, 4).map((id) => toolById(id)).filter(Boolean).map((t) => <ToolCard key={t!.id} tool={t!} />)}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Categories */}
        {categories.map((c, i) => {
          const list = toolsIn(c.id);
          const featured = list.filter((t) => t.featured);
          const rest = list.filter((t) => !t.featured);
          return (
            <section key={c.id} className="mt-14">
              <div className="mb-4 flex items-end justify-between gap-4 border-b border-line pb-3">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-faint">{String(i + 1).padStart(2, "0")}</span>
                  <IconTile icon={c.icon} color={c.color} size={30} />
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">{c.title}</h2>
                    <p className="text-sm text-dim">{c.blurb}</p>
                  </div>
                </div>
                <Link to={`/${c.id}`} className="shrink-0 text-sm text-dim hover:text-ink">{list.length} tools →</Link>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {featured.map((t) => <ToolCard key={t.id} tool={t} big />)}
                {rest.map((t) => <ToolCard key={t.id} tool={t} />)}
              </div>
            </section>
          );
        })}

        {/* Privacy */}
        <section className="mt-16 rounded-2xl border border-line bg-panel p-6">
          <h2 className="text-xl font-bold tracking-tight">{mode === "hosted" ? "Read-only, temporary, no account." : "Your code stays on your machine."}</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ...(hosted ? [
                [ShieldCheck, "Public repos only", "Paste a link; RepoMind clones it into a temporary folder that's deleted automatically."],
                [EyeOff, "Never runs code", "Only reads files. Install scripts and builds are never executed."],
                [Cpu, "No cloud AI", "Deterministic parsing. Every fact links to a file and line."],
                [WifiOff, "Private code?", "Run RepoMind on your own computer: it works offline and nothing is uploaded."],
              ] : [
                [ShieldCheck, "No uploads", "Files are read from disk by a server bound to 127.0.0.1."],
                [EyeOff, "Never runs code", "Only reads files. Install scripts and builds are never executed."],
                [Cpu, "No cloud AI", "Deterministic parsing. Every fact links to a file and line."],
                [WifiOff, "Works offline", "Only cloning a git URL needs the network."],
              ]),
            ].map(([Icon, title, text]: any) => (
              <div key={title}>
                <Icon size={18} className="text-accent" />
                <div className="mt-2 text-sm font-semibold">{title}</div>
                <div className="mt-1 text-sm text-dim">{text}</div>
              </div>
            ))}
          </div>
        </section>
        <footer className="mt-12 space-y-4 pb-8 text-center">
          <CreditCard />
          <div className="text-xs text-faint">
            RepoMind · MIT licensed · Made for developers who open unfamiliar repos
            {SITE.sourceCode && <> · <a href={SITE.sourceCode} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-semibold text-dim hover:text-ink"><Star size={12} className="text-c-amber" /> Star on GitHub</a></>}
          </div>
        </footer>
      </div>
    </Layout>
  );
}
