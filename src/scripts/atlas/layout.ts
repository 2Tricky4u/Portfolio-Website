// Pure geometry and naming for the atlas.
//
// Ported from CodeAtlas (frontend/src/views/layout.ts), unchanged in behaviour: everything here
// is a deterministic function of the data (no layout algorithm, no randomness, no measurement
// of the viewport), so two people looking at the same graph see the same picture.
// The one thing left out is the table of node colours: the original paints to a canvas and had
// to copy its colours into code; here nodes are SVG and take their colour from the stylesheet.

export interface PositionedNode {
  id: string;
  label: string;
  level?: number | null;
}

export interface PositionedEdge {
  source: string;
  target: string;
}

export interface Point {
  x: number;
  y: number;
}

const SPACING_X = 190;
const SPACING_Y = 130;

/** Below this a cycle is legible laid out flat; at or above it, it gets a ring. */
const RING_MIN = 3;

// --- naming ------------------------------------------------------------------

/**
 * The shortest names that stay unique within one view.
 *
 * A view scoped to one directory repeats that prefix on every node, and a whole-project matrix
 * has several files with the same name. Strip what everything shares, then keep just enough
 * trailing path to tell the rest apart.
 */
export function shortLabels(labels: readonly string[]): Map<string, string> {
  const unique = [...new Set(labels)];
  const stripped = new Map(unique.map((label) => [label, stripCommonPrefix(label, unique)]));

  // How many trailing segments each name needs. Grow only the names that collide.
  const depth = new Map(unique.map((label) => [label, 1]));
  const nameOf = (label: string) => tail(stripped.get(label)!, depth.get(label)!);

  for (let round = 0; round < 8; round += 1) {
    const byName = new Map<string, string[]>();
    for (const label of unique) {
      const name = nameOf(label);
      byName.set(name, [...(byName.get(name) ?? []), label]);
    }
    const colliding = [...byName.values()].filter((group) => group.length > 1).flat();
    if (colliding.length === 0) break;

    let grew = false;
    for (const label of colliding) {
      const next = depth.get(label)! + 1;
      if (next <= segments(stripped.get(label)!).length) {
        depth.set(label, next);
        grew = true;
      }
    }
    // Nothing left to reveal: the remaining collisions are genuinely identical paths.
    if (!grew) break;
  }

  return new Map(unique.map((label) => [label, nameOf(label)]));
}

function segments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function tail(path: string, count: number): string {
  const parts = segments(path);
  return parts.slice(Math.max(0, parts.length - count)).join('/');
}

function stripCommonPrefix(label: string, all: readonly string[]): string {
  if (all.length < 2) return label;
  const parts = all.map(segments);
  let shared = 0;
  const shortest = Math.min(...parts.map((p) => p.length));
  // Never consume the last segment: names that are all the same file in different directories
  // must keep the file name.
  while (shared < shortest - 1 && parts.every((p) => p[shared] === parts[0]![shared])) {
    shared += 1;
  }
  return segments(label).slice(shared).join('/');
}

// --- positions ---------------------------------------------------------------

/**
 * Positions from levels: levels stack bottom-up, members spread across a row.
 *
 * The one exception is a cycle. Levelization puts every member of a strongly connected
 * component on the same level, and a levelized view draws only cycle edges, so a large
 * component laid out in a straight row draws all of its edges along that row, on top of the
 * nodes. Those components are lifted onto a ring instead, which is also an honest signal: a
 * circle in a levelized diagram means a cycle.
 */
export function positionsFromLevels(
  nodes: readonly PositionedNode[],
  edges: readonly PositionedEdge[] = [],
  options: { spacingY?: number } = {},
): Map<string, Point> {
  const spacingY = options.spacingY ?? SPACING_Y;
  const byLevel = new Map<number, PositionedNode[]>();
  for (const node of nodes) {
    const level = node.level ?? 0;
    byLevel.set(level, [...(byLevel.get(level) ?? []), node]);
  }

  const positions = new Map<string, Point>();

  // Levels top to bottom, each given the vertical room it actually needs. A fixed step would
  // put the level above a ring inside it.
  const rows = [...byLevel.keys()]
    .sort((a, b) => b - a)
    .map((level) => {
      const groups = componentsWithin([...byLevel.get(level)!].sort(byLabel), edges);
      const halfHeight = Math.max(
        0,
        ...groups.map((group) => (group.length >= RING_MIN ? ringRadius(group.length) : 0)),
      );
      return { groups, halfHeight };
    });

  let cursorY = 0;
  for (const { groups, halfHeight } of rows) {
    cursorY += halfHeight;
    const y = cursorY;
    cursorY += halfHeight + spacingY;

    // Width each group needs along the row.
    const widths = groups.map((group) =>
      group.length >= RING_MIN ? 2 * ringRadius(group.length) + SPACING_X : group.length * SPACING_X,
    );
    const total = widths.reduce((sum, width) => sum + width, 0);

    let cursor = -total / 2;
    groups.forEach((group, index) => {
      const width = widths[index]!;
      const centre = cursor + width / 2;
      cursor += width;

      if (group.length >= RING_MIN) {
        const radius = ringRadius(group.length);
        group.forEach((node, position) => {
          const angle = (2 * Math.PI * position) / group.length - Math.PI / 2;
          positions.set(node.id, {
            x: centre + radius * Math.cos(angle),
            y: y + radius * Math.sin(angle),
          });
        });
      } else {
        group.forEach((node, position) => {
          positions.set(node.id, {
            x: centre + (position - (group.length - 1) / 2) * SPACING_X,
            y,
          });
        });
      }
    });
  }
  return positions;
}

/** Arc per ring member. Less than a row's spacing: `shortLabels` has already taken the shared
 *  prefix off, so a ring label is a file name, not a path. */
const RING_ARC = 120;

function ringRadius(size: number): number {
  return Math.max(80, (size * RING_ARC) / (2 * Math.PI));
}

function byLabel(a: PositionedNode, b: PositionedNode): number {
  return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
}

/**
 * Connected components among nodes of one level, using only the edges drawn inside that level.
 * Those edges are exactly the cycle edges: a levelized view carries every acyclic dependency in
 * the layout and draws none of it.
 */
function componentsWithin(
  members: readonly PositionedNode[],
  edges: readonly PositionedEdge[],
): PositionedNode[][] {
  const rank = new Map(members.map((node, index) => [node.id, index]));
  const parent = members.map((_, index) => index);

  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    let walk = index;
    while (parent[walk] !== walk) {
      const next = parent[walk]!;
      parent[walk] = root;
      walk = next;
    }
    return root;
  };

  for (const edge of edges) {
    const a = rank.get(edge.source);
    const b = rank.get(edge.target);
    if (a === undefined || b === undefined) continue;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  }

  const grouped = new Map<number, PositionedNode[]>();
  members.forEach((node, index) => {
    const root = find(index);
    grouped.set(root, [...(grouped.get(root) ?? []), node]);
  });
  // Keyed by the lowest member index, so group order follows label order.
  return [...grouped.entries()].sort((a, b) => a[0] - b[0]).map(([, group]) => group);
}

/**
 * A focused node and its neighbours: the focus in the middle, the rest on one ring.
 * (The original leaves this to its drawing library's "concentric" layout with a minimum node
 * spacing of 45; this is the same picture, computed here so it stays a function of the data.)
 */
export function positionsAround(focusId: string, others: readonly string[], spacing = 62): Map<string, Point> {
  const positions = new Map<string, Point>([[focusId, { x: 0, y: 0 }]]);
  const radius = Math.max(120, (others.length * spacing) / (2 * Math.PI));
  others.forEach((id, position) => {
    // half a step off the vertical, so that no neighbour sits exactly above or below the
    // focus, where a name written beside its dot would run into the next one
    const angle = (2 * Math.PI * (position + 0.5)) / others.length - Math.PI / 2;
    positions.set(id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
  });
  return positions;
}

// --- filtering ---------------------------------------------------------------

interface FilterableNode {
  id: string;
  label: string;
  kind: string;
}

interface FilterableEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
}

export interface Filters {
  /** Node kinds to keep. Absent means every kind. */
  kinds?: ReadonlySet<string>;
  /** Edge kinds to keep. Absent means every kind. */
  edgeKinds?: ReadonlySet<string>;
}

interface FilterResult<N, E> {
  nodes: N[];
  edges: E[];
  hiddenNodes: number;
  hiddenEdges: number;
}

/**
 * Narrow a neighbourhood by kind.
 *
 * Two rules the counts depend on. An edge whose other end was hidden goes with it. And the
 * node the reader named is never hidden: filtering away the thing just searched for produces a
 * blank page with no explanation.
 */
export function applyFilters<N extends FilterableNode, E extends FilterableEdge>(
  nodes: readonly N[],
  edges: readonly E[],
  filters: Filters,
  pinned?: string,
): FilterResult<N, E> {
  const keepNode = (node: N): boolean => {
    if (node.id === pinned) return true;
    if (filters.kinds && !filters.kinds.has(node.kind)) return false;
    return true;
  };

  const kept = nodes.filter(keepNode);
  const visible = new Set(kept.map((node) => node.id));
  const keptEdges = edges.filter(
    (edge) =>
      (!filters.edgeKinds || filters.edgeKinds.has(edge.kind)) &&
      visible.has(edge.source) &&
      visible.has(edge.target),
  );
  // a neighbour that lost its only edge to the focus has no reason to stay
  const linked = new Set(keptEdges.flatMap((edge) => [edge.source, edge.target]));
  const shown = kept.filter((node) => node.id === pinned || linked.has(node.id));

  return {
    nodes: shown,
    edges: keptEdges,
    hiddenNodes: nodes.length - shown.length,
    hiddenEdges: edges.length - keptEdges.length,
  };
}

// --- search ------------------------------------------------------------------

interface SearchableNode {
  id: string;
  label: string;
  kind?: string;
}

/**
 * Rank search hits so the thing the reader named comes first.
 *
 * A plain substring filter over thousands of nodes buries the function `llama_process` under
 * everything whose name contains "process". The reader named a thing; the first result has to
 * be that thing. A label is compared whole, and by its last part: after the last "/" for a
 * path, after the last "::" for a C++ name.
 */
export function rankMatches<T extends SearchableNode>(
  nodes: readonly T[],
  query: string,
  limit: number,
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];

  const scored: Array<{ node: T; score: number }> = [];
  for (const node of nodes) {
    const label = node.label.toLowerCase();
    const base = label.split(/\/|::/).pop() ?? label;
    let score: number;
    if (label === needle) score = 0;
    else if (base === needle) score = 1;
    else if (label.startsWith(needle)) score = 2;
    else if (base.startsWith(needle)) score = 3;
    else if (base.includes(needle)) score = 4;
    else if (label.includes(needle)) score = 5;
    else continue;
    scored.push({ node, score });
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.node.label.length - b.node.label.length ||
      a.node.label.localeCompare(b.node.label) ||
      a.node.id.localeCompare(b.node.id),
  );
  return scored.slice(0, limit).map((entry) => entry.node);
}
