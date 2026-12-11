// A small Markdown renderer for RepoMind's generated docs. It builds React elements directly
// (never innerHTML), so text from the analysed repository can't inject HTML or scripts.
// Supports: headings, paragraphs, lists, fenced code, tables, blockquotes, `code`, **bold**, _italic_, [links](…).
import type { ReactNode } from "react";

function inline(text: string, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))|(<br\/?>)/g;
  let last = 0, i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("`")) out.push(<code key={k} className="rounded bg-raised px-1 py-0.5 font-mono text-[0.85em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith("_")) out.push(<em key={k} className="text-dim">{inline(t.slice(1, -1), k)}</em>);
    else if (t.startsWith("<br")) out.push(<br key={k} />);
    else {
      const [, label, href] = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      // Only plain web links are clickable; relative links (other docs) render as text.
      out.push(/^https?:\/\//.test(href)
        ? <a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">{label}</a>
        : <span key={k} className="text-accent">{label}</span>);
    }
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^<!--.*-->\s*$/.test(line) || !line.trim()) { i++; continue; }

    const fence = line.match(/^\s*```(\w*)/);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++].replace(/^ {3}/, ""));
      i++;
      blocks.push(
        <div key={k++} className="my-3">
          {fence[1] === "mermaid" && <div className="mb-1 text-[11px] text-faint">Mermaid diagram · renders as a picture on GitHub and GitLab</div>}
          <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs leading-relaxed">{body.join("\n")}</pre>
        </div>,
      );
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const cls = ["", "text-2xl font-extrabold mt-2", "text-xl font-bold mt-6", "text-base font-semibold mt-5", "text-sm font-semibold mt-4"][h[1].length];
      blocks.push(<div key={k++} className={`${cls} mb-2 tracking-tight`}>{inline(h[2], `h${k}`)}</div>);
      i++;
      continue;
    }

    if (line.startsWith("|") && lines[i + 1]?.match(/^\|[\s:|-]+\|?$/)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={k++} className="my-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-faint">{head.map((c, j) => <th key={j} className="px-2 py-1.5 font-medium">{inline(c, `th${k}${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri} className="border-b border-line last:border-0">{r.map((c, j) => <td key={j} className="px-2 py-1.5 align-top">{inline(c, `td${k}${ri}${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || (/^\s{3,}\S/.test(lines[i]) && !/^\s*```/.test(lines[i])))) {
        if (/^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""));
        else items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={k++} className={`my-2 space-y-1 pl-5 text-sm ${ordered ? "list-decimal" : "list-disc"}`}>{items.map((it, j) => <li key={j}>{inline(it, `li${k}${j}`)}</li>)}</List>);
      continue;
    }

    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={k++} className="my-3 border-l-2 border-c-amber pl-3 text-sm text-dim">{inline(quote.join(" "), `q${k}`)}</blockquote>);
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) { para.push(lines[i++]); }
    blocks.push(<p key={k++} className="my-2 text-sm leading-relaxed">{inline(para.join(" "), `p${k}`)}</p>);
  }
  return <div>{blocks}</div>;
}
