// Architecture Diagram: folders as boxes, imports between them as arrows, laid out in layers
// (importers on the left, what they depend on to the right). Same areas as ARCHITECTURE.md.
import { dependencyGraph } from "./graph.ts";
import { architecture, mermaid } from "./docsgen.ts";

export interface DiagramNode { id: string; files: number; convention: string | null; keyFiles: string[]; layer: number; order: number }
export interface DiagramEdge { from: string; to: string; n: number; back: boolean }

/** Longest-path layering. Edges that close a cycle are marked "back" and ignored for layering. */
export function layout(names: string[], edges: { from: string; to: string; n: number }[]) {
  const out = new Map<string, string[]>(names.map((n) => [n, []]));
  for (const e of edges) out.get(e.from)?.push(e.to);
  const back = new Set<string>();
  const state = new Map<string, 0 | 1 | 2>(); // 0 new, 1 on stack, 2 done
  const visit = (v: string) => {
    state.set(v, 1);
    for (const w of out.get(v) ?? []) {
      if (state.get(w) === 1) back.add(`${v}\0${w}`);
      else if (!state.get(w)) visit(w);
    }
    state.set(v, 2);
  };
  // Start from folders nothing imports (entry-like), then the rest.
  const hasIn = new Set(edges.map((e) => e.to));
  for (const n of [...names.filter((x) => !hasIn.has(x)), ...names]) if (!state.get(n)) visit(n);

  const layer = new Map<string, number>(names.map((n) => [n, 0]));
  // Relax edges in the DAG (back edges removed) until stable; at most |V| passes.
  for (let i = 0; i < names.length; i++) {
    let changed = false;
    for (const e of edges) {
      if (back.has(`${e.from}\0${e.to}`)) continue;
      const want = layer.get(e.from)! + 1;
      if (want > layer.get(e.to)!) { layer.set(e.to, want); changed = true; }
    }
    if (!changed) break;
  }
  // Order within a layer by the average position of the folders that import it (one barycenter pass).
  const order = new Map<string, number>();
  const byLayer = new Map<number, string[]>();
  for (const n of names) byLayer.set(layer.get(n)!, [...(byLayer.get(layer.get(n)!) ?? []), n]);
  for (const l of [...byLayer.keys()].sort((a, b) => a - b)) {
    const list = byLayer.get(l)!;
    const score = (n: string) => {
      const parents = edges.filter((e) => e.to === n && order.has(e.from)).map((e) => order.get(e.from)!);
      return parents.length ? parents.reduce((s, x) => s + x, 0) / parents.length : list.indexOf(n);
    };
    list.sort((a, b) => score(a) - score(b) || a.localeCompare(b)).forEach((n, i) => order.set(n, i));
  }
  return { layer, order, back };
}

export async function architectureDiagram() {
  const graph = await dependencyGraph();
  const arch = architecture(graph);
  const areas = arch.areas.slice(0, 40);
  const names = areas.map((a) => a.name);
  const edges = arch.edges.filter((e) => names.includes(e.from) && names.includes(e.to));
  const { layer, order, back } = layout(names, edges);
  const nodes: DiagramNode[] = areas.map((a) => ({ id: a.name, files: a.files, convention: a.convention, keyFiles: a.keyFiles, layer: layer.get(a.name)!, order: order.get(a.name)! }));
  return {
    nodes,
    edges: edges.map((e): DiagramEdge => ({ ...e, back: back.has(`${e.from}\0${e.to}`) })),
    mermaid: mermaid(arch).replace(/^```mermaid\n|\n```$/g, ""),
    hiddenAreas: Math.max(0, arch.areas.length - areas.length),
  };
}
