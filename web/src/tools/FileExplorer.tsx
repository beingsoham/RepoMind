import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ChevronDown, ChevronRight, File, Folder, Search } from "lucide-react";
import { api, useApi, fmtBytes } from "../lib/api";
import { CopyButton, ErrorBox, Loading } from "../components/ui";

interface FileEntry { path: string; size: number }
interface Node { name: string; path: string; children?: Map<string, Node>; size?: number }

function buildTree(files: FileEntry[]): Node {
  const root: Node = { name: "", path: "", children: new Map() };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      const p = parts.slice(0, i + 1).join("/");
      if (!node.children!.has(part)) node.children!.set(part, isFile ? { name: part, path: p, size: f.size } : { name: part, path: p, children: new Map() });
      node = node.children!.get(part)!;
    });
  }
  return root;
}

const sorted = (n: Node) =>
  [...(n.children?.values() ?? [])].sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name));

function TreeNode({ node, depth, selected, openDirs, toggle, select }: {
  node: Node; depth: number; selected: string | null; openDirs: Set<string>;
  toggle: (p: string) => void; select: (p: string) => void;
}) {
  const isDir = Boolean(node.children);
  const isOpen = openDirs.has(node.path);
  return (
    <>
      <button
        onClick={() => (isDir ? toggle(node.path) : select(node.path))}
        className={`flex w-full items-center gap-1.5 rounded px-1.5 py-[3px] text-left text-[13px] ${selected === node.path ? "bg-ink text-bg" : "hover:bg-raised"}`}
        style={{ paddingLeft: depth * 12 + 6 }}
      >
        {isDir ? (isOpen ? <ChevronDown size={13} className="shrink-0 text-faint" /> : <ChevronRight size={13} className="shrink-0 text-faint" />) : <span className="w-[13px]" />}
        {isDir ? <Folder size={14} className="shrink-0 text-c-blue" /> : <File size={14} className="shrink-0 text-faint" />}
        <span className="truncate">{node.name}</span>
      </button>
      {isDir && isOpen && sorted(node).map((c) => (
        <TreeNode key={c.path} node={c} depth={depth + 1} selected={selected} openDirs={openDirs} toggle={toggle} select={select} />
      ))}
    </>
  );
}

interface FileData { path: string; content?: string; binary?: boolean; tooLarge?: boolean; size: number }

export function FileExplorer() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("path");
  const line = Number(params.get("line") ?? 0);
  const { data, error, loading } = useApi<{ files: FileEntry[] }>("/files");
  const [filter, setFilter] = useState("");
  const [openDirs, setOpenDirs] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<FileData | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const lineRef = useRef<HTMLDivElement>(null);

  const tree = useMemo(() => buildTree(data?.files ?? []), [data]);
  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? (data?.files ?? []).filter((f) => f.path.toLowerCase().includes(q)).slice(0, 300) : null;
  }, [filter, data]);

  // Expand the folders leading to the selected file.
  useEffect(() => {
    if (!selected) return;
    const parts = selected.split("/");
    setOpenDirs((prev) => new Set([...prev, ...parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"))]));
    setFile(null);
    setFileErr(null);
    api<FileData>(`/file?path=${encodeURIComponent(selected)}`).then(setFile).catch((e) => setFileErr(e.message));
  }, [selected]);

  useEffect(() => { if (file && line) lineRef.current?.scrollIntoView({ block: "center" }); }, [file, line]);

  const select = (p: string) => setParams({ path: p });
  const toggle = (p: string) => setOpenDirs((prev) => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n; });

  if (loading) return <Loading label="Loading file tree…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;

  const lines = file?.content?.split("\n") ?? [];

  return (
    <div className="grid h-full grid-cols-[300px_1fr]">
      <div className="flex min-h-0 flex-col border-r border-line">
        <label className="m-2 flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5">
          <Search size={14} className="text-dim" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter files…" className="h-8 flex-1 bg-transparent text-sm outline-none" />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
          {matches
            ? matches.map((f) => (
                <button key={f.path} onClick={() => select(f.path)} className={`block w-full truncate rounded px-2 py-1 text-left font-mono text-xs ${selected === f.path ? "bg-ink text-bg" : "hover:bg-raised"}`}>{f.path}</button>
              ))
            : sorted(tree).map((n) => <TreeNode key={n.path} node={n} depth={0} selected={selected} openDirs={openDirs} toggle={toggle} select={select} />)}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-col">
        {!selected ? (
          <div className="flex flex-1 items-center justify-center text-sm text-dim">Pick a file on the left.</div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
              <span className="truncate font-mono text-xs">{selected}</span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-faint">
                {file && <>{fmtBytes(file.size)}{file.content != null && <> · {lines.length} lines</>}</>}
                <CopyButton text={selected} label="Path" />
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {fileErr ? <div className="p-4"><ErrorBox message={fileErr} /></div>
                : !file ? <Loading label="Reading file…" />
                : file.binary ? <p className="p-6 text-sm text-dim">Binary file. Not shown.</p>
                : file.tooLarge ? <p className="p-6 text-sm text-dim">File is larger than 1 MB. Not shown.</p>
                : (
                  <pre className="py-2 font-mono text-[12.5px] leading-[1.6]">
                    {lines.map((l, i) => (
                      <div key={i} ref={i + 1 === line ? lineRef : undefined} className={`flex ${i + 1 === line ? "bg-c-amber/15" : ""}`}>
                        <span className="w-14 shrink-0 select-none pr-4 text-right text-faint">{i + 1}</span>
                        <code className="whitespace-pre pr-6">{l || " "}</code>
                      </div>
                    ))}
                  </pre>
                )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
