// The graph index: one fetch, pure lookups for every drill-down view.
//
// Ported from CodeAtlas (frontend/src/graph.ts). Two rules are kept from it:
//
// "Defined in" is a measured relation (which file a definition's own lines are in), never a
// guess from names.
//
// "Uses" means a dependency edge between two definitions: calls, reads, extends, implements.
// Shortest paths run over exactly those edges, so a path is a chain a reader can check link by
// link in the source.
//
// What changed for C and C++: the unit the original calls a file is here a *module*, a header
// and the source file of the same name taken together, because that pair is one thing to a
// reader. Every definition still knows the real file and lines it is in.

/** The file the atlas ships: columns instead of objects, to keep it small. */
export interface AtlasPayload {
  revision: string;
  repository: string;
  /** every source file a definition can be in */
  files: string[];
  modules: { label: string; package: string; files: number[] }[];
  /** kinds of definition, as indices into this list */
  kinds: string[];
  edgeKinds: string[];
  symbols: {
    label: string[];
    kind: number[];
    module: number[];
    file: number[];
    start: number[];
    end: number[];
  };
  /** symbol to symbol: source, target, kind, repeated */
  edges: number[];
  /** module to module through #include: source, target, repeated */
  includes: number[];
}

export interface GraphNode {
  id: string;
  label: string;
  /** "file" (a module), "function", "type" or "constant" */
  kind: string;
  /** the file to open: for a module its source file, for a definition the file it is in */
  path?: string;
  startLine?: number;
  endLine?: number;
  /** for a module: every file it is made of, and its package */
  files?: string[];
  package?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
}

/** Edge kinds that mean "depends on". */
const DEPENDENCY_KINDS = new Set(['calls', 'reads', 'imports', 'implements', 'extends']);

/** When one pair carries several dependency edges, the strongest interaction names it. */
const EDGE_KIND_RANK = new Map([
  ['calls', 0],
  ['implements', 1],
  ['extends', 2],
  ['reads', 3],
  ['imports', 4],
]);

function byLabel(a: GraphNode, b: GraphNode): number {
  return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
}

export interface GraphIndex {
  revision: string;
  repository: string;
  nodes: GraphNode[];
  node(id: string): GraphNode | undefined;
  fileByPath(path: string): GraphNode | undefined;
  /** What this module defines. */
  definitionsOf(fileId: string): GraphNode[];
  /** The module a definition is in. */
  fileOf(symbolId: string): GraphNode | undefined;
  /** Definitions that depend on this one. */
  usedBy(symbolId: string): GraphNode[];
  uses(symbolId: string): GraphNode[];
  /** This module's outgoing dependencies, grouped by the module they land in. */
  moduleImports(fileId: string): [GraphNode, GraphNode[]][];
  /** Who uses this module's definitions, grouped by the module they come from. */
  moduleUsers(fileId: string): [GraphNode, GraphNode[]][];
  /** The dependency edge kind between two nodes, if one exists. */
  edgeKind(sourceId: string, targetId: string): string | undefined;
  /** Every edge that touches this node, in either direction. */
  edgesOf(id: string): GraphEdge[];
  /** The kinds of node and of edge this graph actually contains. */
  available: { kinds: string[]; edgeKinds: string[] };
}

export function buildIndex(payload: AtlasPayload): GraphIndex {
  const modules: GraphNode[] = payload.modules.map((m) => {
    const files = m.files.map((f) => payload.files[f]!);
    return {
      id: `file:${m.label}`,
      label: m.label,
      kind: 'file',
      // the source file when the module has one, else its header
      path: files.find((f) => /\.(c|cc|cpp)$/.test(f)) ?? files[0],
      files,
      package: m.package,
    };
  });
  const s = payload.symbols;
  const symbols: GraphNode[] = s.label.map((label, i) => ({
    id: `sym:${i}`,
    label,
    kind: payload.kinds[s.kind[i]!]!,
    path: payload.files[s.file[i]!],
    startLine: s.start[i],
    endLine: s.end[i],
  }));
  const nodes = [...modules, ...symbols];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const definitions = new Map<string, GraphNode[]>();
  const definedIn = new Map<string, string>();
  const usedByMap = new Map<string, GraphNode[]>();
  const usesMap = new Map<string, GraphNode[]>();
  const edgeKinds = new Map<string, string>();
  const touching = new Map<string, GraphEdge[]>();

  symbols.forEach((symbol, i) => {
    const module = modules[s.module[i]!]!;
    definitions.set(module.id, [...(definitions.get(module.id) ?? []), symbol]);
    definedIn.set(symbol.id, module.id);
  });

  const link = (source: GraphNode, target: GraphNode, kind: string) => {
    const edge = { id: `${source.id}->${target.id}`, source: source.id, target: target.id, kind };
    for (const end of [source.id, target.id]) {
      const list = touching.get(end);
      if (list) list.push(edge);
      else touching.set(end, [edge]);
    }
    if (!DEPENDENCY_KINDS.has(kind)) return;
    const users = usedByMap.get(target.id);
    if (users) users.push(source);
    else usedByMap.set(target.id, [source]);
    const used = usesMap.get(source.id);
    if (used) used.push(target);
    else usesMap.set(source.id, [target]);
    const pair = `${source.id}|${target.id}`;
    const held = edgeKinds.get(pair);
    if (held === undefined || (EDGE_KIND_RANK.get(kind) ?? 99) < (EDGE_KIND_RANK.get(held) ?? 99)) {
      edgeKinds.set(pair, kind);
    }
  };

  for (let i = 0; i < payload.edges.length; i += 3) {
    link(symbols[payload.edges[i]!]!, symbols[payload.edges[i + 1]!]!, payload.edgeKinds[payload.edges[i + 2]!]!);
  }
  for (let i = 0; i < payload.includes.length; i += 2) {
    link(modules[payload.includes[i]!]!, modules[payload.includes[i + 1]!]!, 'imports');
  }

  const dedupe = (list: GraphNode[]) => [...new Map(list.map((n) => [n.id, n])).values()];

  // Deduped here, once, so every fan-in count downstream counts neighbours rather than edges.
  for (const map of [definitions, usedByMap, usesMap]) {
    for (const [key, list] of map) {
      map.set(key, dedupe(list).sort(byLabel));
    }
  }

  const files = new Map<string, GraphNode>();
  for (const module of modules) for (const f of module.files ?? []) files.set(f, module);

  const groupByFile = (list: GraphNode[]): [GraphNode, GraphNode[]][] => {
    const grouped = new Map<string, GraphNode[]>();
    for (const symbol of list) {
      const fileId = definedIn.get(symbol.id);
      if (!fileId) continue;
      grouped.set(fileId, [...(grouped.get(fileId) ?? []), symbol]);
    }
    return [...grouped.entries()]
      .flatMap(([fileId, members]) => {
        const file = byId.get(fileId);
        return file ? [[file, dedupe(members).sort(byLabel)] as [GraphNode, GraphNode[]]] : [];
      })
      .sort(([a], [b]) => byLabel(a, b));
  };

  return {
    revision: payload.revision,
    repository: payload.repository,
    nodes,
    node: (id) => byId.get(id),
    fileByPath: (path) => files.get(path),
    definitionsOf: (fileId) => definitions.get(fileId) ?? [],
    fileOf: (symbolId) => {
      const fileId = definedIn.get(symbolId);
      return fileId ? byId.get(fileId) : undefined;
    },
    usedBy: (symbolId) => usedByMap.get(symbolId) ?? [],
    uses: (symbolId) => usesMap.get(symbolId) ?? [],
    moduleImports: (fileId) => {
      const own = definitions.get(fileId) ?? [];
      const targets = own.flatMap((symbol) => usesMap.get(symbol.id) ?? []);
      return groupByFile(targets.filter((t) => definedIn.get(t.id) !== fileId));
    },
    moduleUsers: (fileId) => {
      const own = definitions.get(fileId) ?? [];
      const callers = own.flatMap((symbol) => usedByMap.get(symbol.id) ?? []);
      return groupByFile(callers.filter((c) => definedIn.get(c.id) !== fileId));
    },
    edgeKind: (sourceId, targetId) => edgeKinds.get(`${sourceId}|${targetId}`),
    edgesOf: (id) => touching.get(id) ?? [],
    available: {
      kinds: [...new Set(nodes.map((n) => n.kind))].sort(),
      edgeKinds: [...new Set([...payload.edgeKinds, 'imports'])].sort(),
    },
  };
}

// --- path-finding ------------------------------------------------------------

export interface PathStep {
  node: GraphNode;
  /** The edge kind that led here; undefined on the first step. */
  viaKind?: string;
}

/**
 * The shortest dependency path from one node to another, or null.
 * Breadth-first over the same dependency edges the usages use.
 */
export function shortestPath(index: GraphIndex, fromId: string, toId: string): PathStep[] | null {
  const from = index.node(fromId);
  const to = index.node(toId);
  if (!from || !to) return null;
  if (fromId === toId) return [{ node: from }];

  const parent = new Map<string, { previous: string; viaKind: string }>();
  const queue = [fromId];
  const seen = new Set([fromId]);

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    for (const next of index.uses(current)) {
      if (seen.has(next.id)) continue;
      seen.add(next.id);
      parent.set(next.id, {
        previous: current,
        viaKind: index.edgeKind(current, next.id) ?? 'depends-on',
      });
      if (next.id === toId) {
        return reconstruct(index, parent, fromId, toId);
      }
      queue.push(next.id);
    }
  }
  return null;
}

function reconstruct(
  index: GraphIndex,
  parent: Map<string, { previous: string; viaKind: string }>,
  fromId: string,
  toId: string,
): PathStep[] {
  const steps: PathStep[] = [];
  let cursor: string | undefined = toId;
  while (cursor !== undefined && cursor !== fromId) {
    const entry = parent.get(cursor);
    steps.unshift({ node: index.node(cursor)!, viaKind: entry?.viaKind });
    cursor = entry?.previous;
  }
  steps.unshift({ node: index.node(fromId)! });
  return steps;
}

// --- the module page ---------------------------------------------------------

// Types before functions: a file's types are its vocabulary and the reason a reader opens it.
const KIND_ORDER = ['type', 'constant', 'function'];

/** Definitions grouped by kind, each group most-used first: fan-in is why a definition matters. */
export function orderDefinitions(definitions: GraphNode[], index: GraphIndex): [string, GraphNode[]][] {
  const grouped = new Map<string, GraphNode[]>();
  for (const definition of definitions) {
    grouped.set(definition.kind, [...(grouped.get(definition.kind) ?? []), definition]);
  }
  for (const list of grouped.values()) {
    list.sort(
      (a, b) => index.usedBy(b.id).length - index.usedBy(a.id).length || a.label.localeCompare(b.label),
    );
  }
  return [...grouped.entries()].sort(
    ([a], [b]) => (KIND_ORDER.indexOf(a) + 1 || 99) - (KIND_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b),
  );
}

// --- the shared, memoised fetch ----------------------------------------------

const cache = new Map<string, Promise<GraphIndex>>();

/** The index behind a URL. Fetched once; every later call is the same promise. A failed fetch
 *  is forgotten, so one network blip does not break the page for good. */
export function graphIndex(url: string): Promise<GraphIndex> {
  let promise = cache.get(url);
  if (!promise) {
    promise = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return response.json() as Promise<AtlasPayload>;
      })
      .then(buildIndex);
    promise.catch(() => cache.delete(url));
    cache.set(url, promise);
  }
  return promise;
}
