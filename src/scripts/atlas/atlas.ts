// The atlas: a project's source as a map that is explored by selecting things and reading what
// they are.
//
// A port to plain TypeScript of the viewing half of CodeAtlas (frontend/src/views/OverviewView.tsx,
// NarrativePanel.tsx, MapView.tsx, PathView.tsx, ModuleView.tsx, FlowsPanel.tsx). The views and
// their rules are the original's:
//
//   - it opens on an overview: the measured counts, the map of the packages, the main flows,
//     where to start, and beside them the cited account of what the project is;
//   - selecting a part, anywhere, shows its explanation (explain.ts);
//   - the whole graph is never drawn. Modules are shown one package at a time; a view that
//     would be a hairball is refused, and says so;
//   - positions are data: every node carries a level computed beforehand, so two people see
//     the same picture;
//   - in a levelized view only the cycles are drawn: the layering already says the rest;
//   - a matrix covers what node-link cannot; a neighbourhood answers "what is around X";
//     a shortest path answers "how does A reach B".
//
// What is different here: there is no server. Three static files are fetched (views.json,
// explanations.json, and graph.json when a view first needs it), a module is a header and its
// source file together, and "open the source" is a link to the repository at the exact commit.

import { createExplainer, prose, type Explanations, type Facts, type Selection } from './explain';
import { resolveFlow, type Flow } from './flows';
import { graphIndex, orderDefinitions, shortestPath, type GraphEdge, type GraphIndex, type GraphNode } from './graph';
import { applyFilters, positionsAround, positionsFromLevels, rankMatches, shortLabels, type Filters } from './layout';
import { drawGraph, type SurfaceEdge, type SurfaceNode } from './surface';

interface ViewNode extends Facts {
  id: string;
  kind: string;
  path?: string | null;
  value?: number;
}

interface ViewEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  weight?: number | null;
  violatesLevels?: boolean;
}

interface GraphView {
  id: string;
  kind: string;
  title: string;
  nodes: ViewNode[];
  edges: ViewEdge[];
  scope?: string | null;
  suppressedEdges?: number;
  notes?: string[];
}

interface Refusal {
  id: string;
  title: string;
  scope?: string | null;
  failedCheck: string;
  reason: string;
}

interface GraphViews {
  revision: string;
  repositoryId: string;
  counts: { packages: number; modules: number; files: number; symbols: number; edges: number };
  levels: number;
  cycles: { size: number; members: string[] }[];
  overview: {
    entryPoints: { key: string; reason: string }[];
    hubs: { dependedOn: ViewNode[]; dependsOn: ViewNode[]; mostChanged: ViewNode[] };
  };
  views: GraphView[];
  refused: Refusal[];
  notes: string[];
}

const NEIGHBOR_LIMIT = 24;
const DEFINITION_LIMIT = 12;
/** How many flows the overview draws before the rest wait behind a button. */
const FLOW_LIMIT = 2;

// -- small helpers for building the page ---------------------------------------------------------

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(text: string, tone = ''): HTMLSpanElement {
  return h('span', { class: `atlas-badge ${tone}` }, text);
}

function chip(text: string, act: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'atlas-chip', ...attrs }, text);
  b.addEventListener('click', act);
  return b;
}

const mapData = (value: number, max: number, from: number, to: number) => from + (Math.min(value, max) / Math.max(1, max)) * (to - from);
const thousands = (x: number) => x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

// -- the atlas -------------------------------------------------------------------------------------

function setup(root: HTMLElement) {
  const graphUrl = root.dataset.graph!;
  const repo = root.dataset.repo!;
  const tabs = root.querySelector<HTMLElement>('.atlas-tabs')!;
  const refusedBox = root.querySelector<HTMLElement>('.atlas-refused')!;
  const body = root.querySelector<HTMLElement>('.atlas-body')!;
  const panel = root.querySelector<HTMLElement>('.atlas-module')!;
  const explainBox = root.querySelector<HTMLElement>('.atlas-explain')!;

  let views: GraphViews;
  let activeId = '';
  let cleanup: (() => void) | null = null;
  // what the two search-driven views were last asked, so that leaving and coming back keeps it
  const focusState: { id: string | null; filters: Filters } = { id: null, filters: {} };
  const pathState: { from: string | null; to: string | null } = { from: null, to: null };
  let matrixScope = 'all';

  const sourceUrl = (path: string, start?: number, end?: number) =>
    `${repo}${path}${start ? `#L${start}${end && end !== start ? `-L${end}` : ''}` : ''}`;
  const sourceLink = (text: string, path: string, start?: number, end?: number) =>
    h('a', { href: sourceUrl(path, start, end), target: '_blank', rel: 'noopener', class: 'atlas-src' }, text);

  const setHash = (value: string) => history.replaceState(null, '', `#${value}`);
  const matrix = () => views.views.find((v) => v.kind === 'matrix')!;
  const packagesView = () => views.views.find((v) => v.id === 'packages')!;

  // ---- selection: one thing is selected at a time, and the panel on the right explains it ------

  const explainer = createExplainer(explainBox, {
    packageFacts: (name) => packagesView().nodes.find((n) => n.label === name),
    moduleFacts: (label) => matrix().nodes.find((n) => n.label === label),
    modulesOf: (name) => matrix().nodes.filter((n) => n.parent === `pkg:${name}`),
    get counts() {
      return views.counts;
    },
    graph: () => graphIndex(graphUrl),
    sourceUrl,
    select: (selection) => select(selection),
    openPackage: (name) => openPackage(name),
    openModulePage: (label, symbolId) => openModule(`file:${label}`, symbolId),
    focus: (id) => focusOn(id),
  });

  const selectedId = (selection: Selection) =>
    selection.kind === 'package' ? `pkg:${selection.name}`
    : selection.kind === 'module' ? `file:${selection.label}`
    : selection.kind === 'symbol' ? selection.id
    : '';

  /** Ring the selected thing wherever it is drawn. */
  function mark() {
    const id = selectedId(explainer.current());
    for (const node of root.querySelectorAll<SVGGElement>('.atlas-node')) node.classList.toggle('picked', node.dataset.id === id);
    for (const row of root.querySelectorAll<HTMLElement>('[data-select]')) row.classList.toggle('picked', row.dataset.select === id);
  }

  function select(selection: Selection, options: { hash?: boolean } = {}) {
    explainer.show(selection);
    mark();
    if (options.hash !== false) {
      if (selection.kind === 'package') setHash(`package=${encodeURIComponent(selection.name)}`);
      else if (selection.kind === 'module') setHash(`module=${encodeURIComponent(selection.label)}`);
    }
    // on a narrow screen the panel is under the drawing: bring it into sight
    if (window.matchMedia('(max-width: 1000px)').matches && selection.kind !== 'project') {
      explainBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  // ---- tabs -----------------------------------------------------------------------------------

  const TABS_BEFORE = [{ id: 'overview', title: 'Overview' }];
  const TABS_AFTER = [
    { id: 'focus', title: 'focus a symbol…' },
    { id: 'path', title: 'how does A reach B…' },
  ];

  function drawTabs() {
    tabs.replaceChildren(
      ...[...TABS_BEFORE, ...views.views, ...TABS_AFTER].map((view) => {
        const b = chip(view.title, () => open(view.id), { role: 'tab', 'aria-selected': String(view.id === activeId) });
        if (view.id === activeId) b.classList.add('on');
        return b;
      }),
    );
  }

  function open(id: string) {
    cleanup?.();
    cleanup = null;
    redrawLists = null;
    activeId = id;
    body.replaceChildren();
    if (id === 'focus') focusView();
    else if (id === 'path') pathView();
    else if (id === 'overview') {
      overviewView();
      setHash('view=overview');
    } else {
      const view = views.views.find((v) => v.id === id) ?? views.views[0]!;
      activeId = view.id;
      if (view.kind === 'matrix') matrixView(view);
      else levelizedView(view);
      setHash(`view=${view.id}`);
    }
    drawTabs();
    mark();
  }

  // ---- overview: the counts, the map, the flows, where to start ------------------------------------

  let redrawLists: (() => void) | null = null;

  function overviewView() {
    const c = views.counts;
    const tiles: [string, string, string][] = [
      ['packages', thousands(c.packages), ''],
      ['modules', thousands(c.modules), ''],
      ['definitions', thousands(c.symbols), ''],
      ['edges', thousands(c.edges), ''],
      ['levels', String(views.levels), ''],
      ['cycles', String(views.cycles.length), 'warn'],
    ];
    body.append(h('div', { class: 'atlas-tiles' }, ...tiles.map(([name, value, tone]) => h('div', { class: `atlas-tile ${tone}` }, h('span', { class: 'atlas-micro' }, name), h('strong', {}, value)))));

    // the global map: every package, by level
    const host = h('div', { class: 'atlas-canvas' });
    body.append(
      h('p', { class: 'atlas-micro' }, 'the whole project: select a package to read what it is'),
      mapLegend(packagesView()),
      host,
    );
    cleanup = drawLevelized(packagesView(), host, (node) => select({ kind: 'package', name: node.label }), true);

    // the main flows: they need the graph and the written half, whichever comes last
    const flowsBox = h('div', { class: 'atlas-panel' }, h('p', { class: 'atlas-micro' }, 'the main flows'), h('p', { class: 'atlas-note' }, 'loading the graph…'));
    body.append(flowsBox);
    const showFlows = () => {
      const written = explainer.data()?.project?.flows;
      if (!written) return;
      graphIndex(graphUrl).then((index) => {
        if (activeId !== 'overview') return;
        drawFlows(flowsBox, written.map((flow) => resolveFlow(index, flow)).filter((flow): flow is Flow => flow !== null));
      }).catch(() => flowsBox.replaceChildren(h('p', { class: 'atlas-note' }, 'the flows need the graph, which could not be loaded')));
    };
    showFlows();

    // where to start, and the three rankings
    const lists = h('div', { class: 'atlas-lists' });
    body.append(lists);
    const drawLists = () => {
      const startHere = explainer.data()?.project?.startHere ?? [];
      const ranking = (title: string, note: string, nodes: ViewNode[], unit: string) => h(
        'div', { class: 'atlas-panel' },
        h('p', { class: 'atlas-micro' }, title), h('p', { class: 'atlas-note' }, note),
        ...nodes.map((node) => moduleRow(node.label, `${node.value} ${unit}`)));
      lists.replaceChildren(
        h('div', { class: 'atlas-panel wide' },
          h('p', { class: 'atlas-micro' }, 'start here'),
          h('p', { class: 'atlas-note' }, startHere.length > 0 ? 'a reading order, with the reason for each place in it' : 'a reading order comes with the explanations'),
          h('ol', { class: 'atlas-start' }, ...startHere.map((entry) => h('li', {}, moduleRow(entry.key, ''), h('span', { class: 'why' }, ...prose(entry.reason)))))),
        ranking('most depended on', 'the modules the most others need', views.overview.hubs.dependedOn, 'modules'),
        ranking('depends on the most', 'the modules that need the most others', views.overview.hubs.dependsOn, 'modules'),
        ranking('most changed', 'commits that touched it in a year', views.overview.hubs.mostChanged, 'commits'),
      );
      mark();
    };
    drawLists();
    redrawLists = () => {
      drawLists();
      showFlows();
    };
  }

  /** A module as a row of a list: its name, a number, and the first sentence written about it. */
  function moduleRow(label: string, value: string): HTMLElement {
    const row = h('button', { type: 'button', class: 'atlas-member', 'data-select': `file:${label}` },
      h('span', { class: 'name k-file' }, label), value ? h('span', { class: 'count' }, value) : '',
      h('span', { class: 'what' }, ...prose(explainer.gist(label))));
    row.addEventListener('click', () => select({ kind: 'module', label }));
    return row;
  }

  /** One sequence diagram per flow: the columns are modules, every arrow is a measured edge,
   *  labelled with the definition it lands on. A step that stays inside a module is a loop on
   *  that module's line. */
  function drawFlows(box: HTMLElement, flows: Flow[]) {
    const head = [
      h('p', { class: 'atlas-micro' }, `the main flows · ${flows.length}`),
      h('p', { class: 'atlas-note' }, 'the two ends of each flow were chosen by hand; every arrow between them is a use that was measured, the shortest chain of them · a column is a module, a label is the definition the arrow lands on · select either to read what it is'),
    ];
    if (flows.length === 0) {
      box.replaceChildren(...head, h('p', { class: 'atlas-note' }, 'no flow could be drawn from this graph'));
      return;
    }
    const onKey = (target: SVGElement, act: () => void) => {
      target.setAttribute('tabindex', '0');
      target.setAttribute('role', 'button');
      target.addEventListener('click', act);
      target.addEventListener('keydown', (event) => {
        const pressed = (event as KeyboardEvent).key;
        if (pressed === 'Enter' || pressed === ' ') {
          event.preventDefault();
          act();
        }
      });
    };
    const one = (flow: Flow, number: number) => {
      const short = shortLabels(flow.modules);
      const COL = 190;
      const TOP = 36;
      const STEP = 36;
      // room on the right for the label of a loop on the last line
      const width = flow.modules.length * COL + 150;
      const height = TOP + (flow.hops.length + 1) * STEP + 16;
      const svg = s('svg', { class: 'atlas-flow', viewBox: `0 0 ${width} ${height}`, width, height, role: 'group', 'aria-label': `the flow: ${flow.title}` });
      const marker = s('marker', { id: `flow-arrow-${number}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto', markerUnits: 'userSpaceOnUse' });
      marker.append(s('path', { d: 'M0,1 L10,5 L0,9 Z', class: 'atlas-head hot' }));
      const defs = s('defs');
      defs.append(marker);
      svg.append(defs);
      const x = (module: string) => flow.modules.indexOf(module) * COL + COL / 2;
      const pickable = (label: SVGTextElement, node: GraphNode, how: string) => {
        label.append(s('title', {}, `${how} ${node.label}`));
        onKey(label, () => select({ kind: 'symbol', id: node.id }, { hash: false }));
      };
      const name = (node: GraphNode) => node.label.split('::').pop() ?? node.label;
      for (const module of flow.modules) {
        svg.append(s('line', { x1: x(module), y1: TOP - 6, x2: x(module), y2: height - 8, class: 'life' }));
        const g = s('g', { class: 'atlas-node k-file', 'data-id': `file:${module}` });
        g.append(s('rect', { x: x(module) - COL / 2 + 8, y: 4, width: COL - 16, height: 24, rx: 4, class: 'box' }), s('text', { x: x(module), y: 20, class: 'col' }, short.get(module) ?? module));
        g.append(s('title', {}, module));
        onKey(g, () => select({ kind: 'module', label: module }));
        svg.append(g);
      }
      // where it starts
      const startY = TOP + STEP * 0.55;
      svg.append(s('circle', { cx: x(flow.startModule), cy: startY, r: 4, class: 'start' }));
      const startLabel = s('text', { x: x(flow.startModule) + 10, y: startY + 3.5, class: 'via self' }, name(flow.start));
      pickable(startLabel, flow.start, 'starts at');
      svg.append(startLabel);
      flow.hops.forEach((hop, i) => {
        const y = TOP + (i + 1.55) * STEP;
        const from = x(hop.fromModule);
        const to = x(hop.toModule);
        let label: SVGTextElement;
        if (from === to) {
          // a step inside the module: out, down and back onto the same line
          svg.append(s('path', { d: `M${from},${y - 9} h22 v12 h-20`, class: 'hop', 'marker-end': `url(#${marker.id})` }));
          label = s('text', { x: from + 30, y: y + 1, class: 'via self' }, name(hop.node));
        } else {
          svg.append(s('line', { x1: from, y1: y, x2: to + (to > from ? -2 : 2), y2: y, class: 'hop', 'marker-end': `url(#${marker.id})` }));
          label = s('text', { x: (from + to) / 2, y: y - 6, class: 'via' }, name(hop.node));
        }
        pickable(label, hop.node, hop.via);
        svg.append(label);
      });
      return h('div', { class: 'atlas-flow-box' },
        h('p', { class: 'atlas-bar' }, h('strong', { class: 'flow-title' }, flow.title), h('span', { class: 'atlas-note' }, flow.note), badge(`${flow.modules.length} modules`), badge(`${flow.hops.length} steps`)),
        h('div', { class: 'scroll' }, svg));
    };
    const rest = flows.slice(FLOW_LIMIT);
    box.replaceChildren(...head, ...flows.slice(0, FLOW_LIMIT).map(one));
    if (rest.length > 0) {
      const more = chip(`show the other ${rest.length} flows`, () => {
        more.replaceWith(...rest.map((flow, i) => one(flow, i + FLOW_LIMIT)));
        mark();
      });
      box.append(more);
    }
    mark();
  }

  // ---- levelized node-link (packages, and one package's modules) -------------------------------

  function mapLegend(view: GraphView): HTMLElement {
    return h(
      'p', { class: 'atlas-legend' },
      h('span', {}, h('i', { class: `sw k-${view.nodes[0]?.kind ?? 'file'}` }), view.kind === 'package-dependencies' ? 'a package' : 'a module (a header and its source file)'),
      h('span', {}, h('i', { class: 'sw cycle' }), 'part of a cycle'),
      h('span', {}, h('i', { class: 'sw big' }), 'larger: more others depend on it'),
      h('span', {}, h('i', { class: 'sw thick' }), 'thicker edge: changed more often in a year'),
      h('span', {}, 'top rows depend on the rows below'),
    );
  }

  function drawLevelized(view: GraphView, host: HTMLElement, onTap: (node: ViewNode) => void, compact = false): () => void {
    // A package of a dozen levels at the full step is taller than any screen and would be
    // drawn too small to read: past six rows the step is tighter, and the drawing area below
    // takes the height the rows need.
    const rows = new Set(view.nodes.map((node) => node.level ?? 0)).size;
    // (compact: the overview, where the whole map should be in sight at once with names still readable)
    const positions = positionsFromLevels(view.nodes, view.edges, { spacingY: compact ? 68 : rows > 6 ? 84 : 130 });
    const ys = [...positions.values()].map((p) => p.y);
    const tall = Math.max(...ys) - Math.min(...ys);
    host.style.height = `${Math.round(Math.min(940, Math.max(420, tall + (compact ? 110 : 150))))}px`;
    // Within one view the shared path prefix is context the reader already has.
    const short = shortLabels(view.nodes.map((node) => node.label));
    const maxFanIn = Math.max(1, ...view.nodes.map((node) => node.fanIn ?? 0));
    const maxChurn = Math.max(1, ...view.nodes.map((node) => node.churn ?? 0));

    const nodes: SurfaceNode[] = view.nodes.map((node) => {
      const at = positions.get(node.id)!;
      const what = node.kind === 'package'
        ? `${node.modules} modules, ${node.symbols} definitions`
        : `level ${node.level}, ${node.fanIn} modules depend on it, depends on ${node.fanOut}, ${node.symbols} definitions`;
      return {
        id: node.id,
        label: short.get(node.label) ?? node.label,
        x: at.x,
        y: at.y,
        // Size carries fan-in, so a glance separates what everything depends on from the leaf
        // nobody uses. Border width carries churn: where the project actually gets edited.
        size: mapData(node.fanIn ?? 0, maxFanIn, 16, 38),
        border: mapData(node.churn ?? 0, maxChurn, 1, 6),
        shape: 'box',
        classes: `k-${node.kind}${node.inCycle ? ' cycle' : ''}`,
        title: `${node.label}: ${what}, changed ${node.churn ?? 0} times in a year`,
      };
    });
    const edges: SurfaceEdge[] = view.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      width: mapData(Math.max(0, (edge.weight ?? 1) - 1), 19, 1, 4),
      classes: edge.violatesLevels ? 'warn' : 'down',
    }));
    return drawGraph(host, nodes, edges, {
      // Without a ceiling, fitting a two-node view blows the labels up to headline size.
      maxZoom: 1.4,
      padding: 50,
      describe: view.title,
      onTap: (id) => {
        const node = view.nodes.find((n) => n.id === id);
        if (node) onTap(node);
      },
    });
  }

  function levelizedView(view: GraphView) {
    const notes = h('p', { class: 'atlas-note' }, ...(view.notes ?? []).map((n) => h('span', {}, n)));
    if ((view.suppressedEdges ?? 0) > 0) notes.append(badge(`${view.suppressedEdges} edges carried by the layout`, 'info'));
    const host = h('div', { class: 'atlas-canvas' });
    const hint = h('p', { class: 'atlas-note' },
      view.kind === 'package-dependencies'
        ? 'drag to move, scroll to zoom · select a package to read what it is; its explanation offers to open its modules'
        : 'drag to move, scroll to zoom · select a module to read what it is');
    body.append(notes, mapLegend(view), host, hint);
    cleanup = drawLevelized(view, host, (node) => select(node.kind === 'package' ? { kind: 'package', name: node.label } : { kind: 'module', label: node.label }));
  }

  /** A package's modules: its levelized view if one was drawn, else the matrix cut down to it. */
  function openPackage(name: string) {
    const view = views.views.find((v) => v.id === `modules:${name}`);
    if (view) open(view.id);
    else {
      matrixScope = name;
      open('matrix');
    }
    root.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ---- matrix --------------------------------------------------------------------------------------

  function matrixView(view: GraphView) {
    const packages = [...new Set(view.nodes.map((n) => (n.parent ?? '').replace(/^pkg:/, '')))].sort();
    const packageView = packagesView();
    const pick = h('select', { class: 'atlas-select', 'aria-label': 'which modules to show' });
    const options: [string, string][] = [
      ['all', `all modules (${view.nodes.length})`],
      ['packages', `packages (${packageView.nodes.length})`],
      ...packages.map((p) => [p, `${p} (${view.nodes.filter((n) => n.parent === `pkg:${p}`).length})`] as [string, string]),
    ];
    for (const [value, text] of options) {
      const option = h('option', { value }, text);
      if (value === matrixScope) option.selected = true;
      pick.append(option);
    }
    const note = h('p', { class: 'atlas-note' },
      'row depends on column · ordered by level, so a clean layering fills the lower triangle · cells above the diagonal are cycles · columns carry the same numbers as the rows');
    const readout = h('p', { class: 'atlas-readout' });
    const holder = h('div', { class: 'atlas-matrix' });
    body.append(h('p', { class: 'atlas-bar' }, h('span', { class: 'atlas-micro' }, 'show'), pick), note, readout, holder);

    const draw = () => {
      const source = matrixScope === 'packages' ? packageView : view;
      const nodes = matrixScope === 'all' || matrixScope === 'packages'
        ? [...source.nodes].sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.label.localeCompare(b.label))
        : source.nodes.filter((n) => n.parent === `pkg:${matrixScope}`);
      const index = new Map(nodes.map((node, i) => [node.id, i]));
      const cells = new Map<number, number>();
      for (const edge of source.edges) {
        const row = index.get(edge.source);
        const column = index.get(edge.target);
        if (row !== undefined && column !== undefined) cells.set(row * nodes.length + column, edge.weight ?? 1);
      }
      const short = shortLabels(nodes.map((node) => node.label));
      drawMatrix(holder, readout, nodes, cells, short, (node) => select(node.kind === 'package' ? { kind: 'package', name: node.label } : { kind: 'module', label: node.label }));
    };
    pick.addEventListener('change', () => {
      matrixScope = pick.value;
      draw();
    });
    draw();
  }

  function drawMatrix(
    holder: HTMLElement,
    readout: HTMLElement,
    nodes: ViewNode[],
    cells: Map<number, number>,
    short: Map<string, string>,
    onPick: (node: ViewNode) => void,
  ) {
    const n = nodes.length;
    // A cell is at most 14 px, the size at which a row can carry its name beside it. With more
    // rows than fit, cells shrink and the names move to the line above the matrix.
    const cell = Math.max(3, Math.min(14, Math.floor(700 / Math.max(1, n))));
    const named = cell >= 11;
    const names = nodes.map((node, i) => `${i + 1} ${short.get(node.label) ?? node.label}`);
    const left = named ? Math.max(...names.map((name) => name.length)) * 6.1 + 14 : 0;
    const top = named ? 16 : 0;
    const width = Math.ceil(left + n * cell) + 1;
    const height = top + n * cell + 1;
    const ratio = window.devicePixelRatio || 1;

    const canvas = h('canvas', { role: 'img', 'aria-label': `dependency matrix of ${n} rows; point at a cell to name both ends` });
    const over = h('canvas', { class: 'over', 'aria-hidden': 'true' });
    for (const c of [canvas, over]) {
      c.width = width * ratio;
      c.height = height * ratio;
      c.style.width = `${width}px`;
      c.style.height = `${height}px`;
    }
    const box = h('div', { class: 'atlas-matrix-box' }, canvas, over);
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
    holder.replaceChildren(box);

    const css = getComputedStyle(holder);
    const colour = (name: string) => css.getPropertyValue(name).trim();
    const ctx = canvas.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.font = `10px ${colour('--font-mono')}`;
    ctx.textBaseline = 'middle';

    const gap = cell > 4 ? 1 : 0;
    // the diagonal
    ctx.fillStyle = colour('--bg-2');
    for (let i = 0; i < n; i += 1) ctx.fillRect(left + i * cell, top + i * cell, cell - gap, cell - gap);
    // the cells: weight as opacity; above the diagonal a cell is a cycle
    for (const [key, weight] of cells) {
      const row = Math.floor(key / n);
      const column = key % n;
      if (row === column) continue;
      const cycle = column > row;
      ctx.globalAlpha = cycle ? 1 : Math.min(25 + weight * 8, 90) / 100;
      ctx.fillStyle = cycle ? colour('--amber') : colour('--blue');
      ctx.fillRect(left + column * cell, top + row * cell, cell - gap, cell - gap);
    }
    ctx.globalAlpha = 1;
    if (named) {
      ctx.textAlign = 'right';
      nodes.forEach((_, i) => {
        ctx.fillStyle = colour('--text-muted');
        ctx.fillText(names[i]!, left - 8, top + i * cell + cell / 2);
      });
      ctx.textAlign = 'center';
      ctx.font = `8px ${colour('--font-mono')}`;
      ctx.fillStyle = colour('--text-faint');
      // A number over every column runs into its neighbours. Tick every fifth.
      for (let i = 0; i < n; i += 1) if (i === 0 || (i + 1) % 5 === 0) ctx.fillText(String(i + 1), left + i * cell + cell / 2, 8);
    }

    const octx = over.getContext('2d')!;
    octx.scale(ratio, ratio);
    const idle = 'point at a cell to name both ends · click to select the module of its row and read what it is';
    readout.replaceChildren(h('span', { class: 'idle' }, idle));

    const at = (e: MouseEvent) => {
      const rect = over.getBoundingClientRect();
      const column = Math.floor((e.clientX - rect.left - left) / cell);
      const row = Math.floor((e.clientY - rect.top - top) / cell);
      return row >= 0 && row < n && column >= 0 && column < n ? { row, column } : null;
    };
    over.addEventListener('mousemove', (e) => {
      const hit = at(e);
      octx.clearRect(0, 0, width, height);
      if (!hit) {
        readout.replaceChildren(h('span', { class: 'idle' }, idle));
        return;
      }
      octx.strokeStyle = colour('--red');
      octx.lineWidth = 1;
      octx.strokeRect(left + 0.5, top + hit.row * cell - 0.5, n * cell, cell);
      octx.strokeRect(left + hit.column * cell - 0.5, top + 0.5, cell, n * cell);
      const weight = cells.get(hit.row * n + hit.column);
      const source = nodes[hit.row]!;
      const target = nodes[hit.column]!;
      readout.replaceChildren(
        h('strong', {}, source.label),
        hit.row === hit.column ? ' (the diagonal: a module and itself)' : weight === undefined ? ' does not depend on ' : ' → ',
        hit.row === hit.column ? '' : h('strong', {}, target.label),
        weight !== undefined && hit.row !== hit.column ? ` · ${weight} reference(s)${hit.column > hit.row ? ' · part of a cycle' : ''}` : '',
      );
    });
    over.addEventListener('mouseleave', () => {
      octx.clearRect(0, 0, width, height);
      readout.replaceChildren(h('span', { class: 'idle' }, idle));
    });
    over.addEventListener('click', (e) => {
      const hit = at(e);
      if (hit) onPick(nodes[hit.row]!);
    });
  }

  // ---- focus: search, then context, then expand ----------------------------------------------------

  // Never show everything: let the reader name what they care about, show its immediate
  // context, expand on demand.

  function searchBox(placeholder: string, label: string): HTMLInputElement {
    return h('input', { type: 'search', class: 'atlas-search', placeholder, 'aria-label': label, autocomplete: 'off', spellcheck: 'false' });
  }

  let focusDraw: (() => void) | null = null;

  function focusView() {
    const input = searchBox('search a function, a type or a module…  (at least 2 characters)', 'search the graph');
    const matches = h('div', { class: 'atlas-matches' });
    const bar = h('div', { class: 'atlas-filters' });
    const note = h('p', { class: 'atlas-note' });
    const stage = h('div', {});
    body.append(h('div', { class: 'atlas-panel' }, h('p', { class: 'atlas-micro' }, 'focus'), input, matches, bar, note), stage);
    stage.append(h('p', { class: 'atlas-empty' }, 'loading the graph…'));

    graphIndex(graphUrl).then((index) => {
      if (activeId !== 'focus') return;
      const drawMatches = () => {
        // Ranked, not filtered: a plain substring match buries the thing that was named.
        const found = rankMatches(index.nodes, input.value, 12);
        matches.replaceChildren(...matchChips(found, (node) => {
          focusState.id = node.id;
          draw();
        }));
      };
      input.addEventListener('input', drawMatches);

      const draw = () => {
        cleanup?.();
        cleanup = null;
        const focusId = focusState.id;
        const focus = focusId ? index.node(focusId) : undefined;
        if (!focusId || !focus) {
          bar.replaceChildren();
          note.replaceChildren();
          stage.replaceChildren(h('p', { class: 'atlas-empty' }, 'name what you care about: the whole graph is never drawn'));
          return;
        }
        setHash(`focus=${encodeURIComponent(focus.label)}`);
        // the thing in the middle is the thing that is explained
        select(focus.kind === 'file' ? { kind: 'module', label: focus.label } : { kind: 'symbol', id: focusId }, { hash: false });

        const touching = index.edgesOf(focusId);
        // Clockwise from the top: what the focus uses, then what uses it, each in name order.
        // (The original keeps the order the edges arrived in; with a cap of 24 that order
        // decides what is seen, so here it is one a reader can predict.)
        const name = (id: string) => index.node(id)?.label ?? '';
        const byName = (a: string, b: string) => name(a).localeCompare(name(b)) || a.localeCompare(b);
        const uses = [...new Set(touching.filter((e) => e.source === focusId).map((e) => e.target))].sort(byName);
        const users = [...new Set(touching.filter((e) => e.target === focusId).map((e) => e.source))].filter((id) => !uses.includes(id)).sort(byName);
        const neighbours = new Set<string>([focusId, ...uses, ...users]);
        const shown = new Set([...neighbours].slice(0, NEIGHBOR_LIMIT + 1));
        const total = neighbours.size - 1;
        const inScope = [...shown].map((id) => index.node(id)!);
        const scoped = touching.filter((edge) => shown.has(edge.source) && shown.has(edge.target));
        const filtered = applyFilters(inScope, scoped, focusState.filters, focusId);

        filterBar(bar, index.available, focusState.filters, (next) => {
          focusState.filters = next;
          draw();
        });

        const others = filtered.nodes.filter((n) => n.id !== focusId).map((n) => n.id);
        const positions = positionsAround(focusId, others);
        const short = shortLabels(filtered.nodes.map((n) => n.label));
        const nodes: SurfaceNode[] = filtered.nodes.map((node) => {
          const at = positions.get(node.id)!;
          const isFocus = node.id === focusId;
          return {
            id: node.id,
            label: isFocus ? node.label : (short.get(node.label) ?? node.label),
            x: at.x,
            y: at.y,
            size: isFocus ? 24 : 14,
            shape: 'dot',
            // a ring of names under their dots runs the names into each other: beside them
            labelSide: isFocus ? 'below' : at.x >= 0 ? 'right' : 'left',
            classes: `k-${node.kind}${isFocus ? ' focus' : ''}`,
            title: `${kindName(node.kind)} ${node.label} · ${whereOf(node)}`,
          };
        });
        const edges: SurfaceEdge[] = filtered.edges.map((edge: GraphEdge) => ({
          source: edge.source, target: edge.target, width: 1, label: edge.kind, classes: `e-${edge.kind}`,
        }));

        const module = focus.kind === 'file' ? focus : index.fileOf(focusId);
        note.replaceChildren(
          `one step away, clockwise from the top: the ${uses.length} it uses, then the ${users.length} that use it · select a neighbour to move there and read what it is`,
          focus.path ? ' · ' : '',
          focus.path ? sourceLink(`${focus.path}${focus.startLine ? `:${focus.startLine}` : ''}`, focus.path, focus.startLine, focus.endLine) : '',
          total > NEIGHBOR_LIMIT ? ` · showing ${NEIGHBOR_LIMIT} of ${total} neighbours: the rest are not drawn` : '',
          filtered.hiddenNodes + filtered.hiddenEdges > 0 ? ` · filters hid ${filtered.hiddenNodes} node(s) and ${filtered.hiddenEdges} edge(s)` : '',
        );

        const host = h('div', { class: 'atlas-canvas' });
        stage.replaceChildren(kindLegend(index.available.kinds), host);
        cleanup = drawGraph(host, nodes, edges, {
          // Higher than the levelized views allow: a neighbourhood is small by construction.
          maxZoom: 2.4,
          padding: 46,
          labelSize: 9,
          describe: `what is one step away from ${focus.label}`,
          onTap: (id) => {
            if (id !== focusId) {
              focusState.id = id;
              draw();
            } else if (module) {
              openModule(module.id, focus.kind === 'file' ? undefined : focusId);
            }
          },
        });
        mark();
      };
      focusDraw = draw;
      draw();
      if (!focusState.id) input.focus({ preventScroll: true });
    }).catch((error: Error) => stage.replaceChildren(h('p', { class: 'atlas-error' }, `the graph could not be loaded: ${error.message}`)));
  }

  /** Toggles for what a neighbourhood shows. Unset means "everything". */
  function filterBar(bar: HTMLElement, available: { kinds: string[]; edgeKinds: string[] }, filters: Filters, onChange: (f: Filters) => void) {
    const groups: { key: keyof Filters; label: string; values: string[]; name: (v: string) => string }[] = [
      { key: 'kinds', label: 'node', values: available.kinds, name: kindName },
      { key: 'edgeKinds', label: 'edge', values: available.edgeKinds, name: (v) => v },
    ];
    bar.replaceChildren(
      ...groups.filter((g) => g.values.length > 1).map((group) => h(
        'p', { class: 'atlas-bar' },
        h('span', { class: 'atlas-micro' }, group.label),
        ...group.values.map((value) => {
          const on = !filters[group.key] || filters[group.key]!.has(value);
          const b = chip(group.name(value), () => {
            const next = new Set(filters[group.key] ?? group.values);
            if (next.has(value)) next.delete(value);
            else next.add(value);
            // Back to every value means no filter at all, not a filter that matches everything.
            onChange({ ...filters, [group.key]: next.size === group.values.length ? undefined : next });
          }, { 'aria-pressed': String(on) });
          b.classList.toggle('on', on);
          b.classList.toggle('off', !on);
          return b;
        }),
      )),
    );
  }

  // ---- path: how does A reach B ----------------------------------------------------------------------

  // Shortest path only, dependency edges only, and when nothing connects the two it says so:
  // "nothing connects A to B" is an answer, not an empty drawing.

  let pathDraw: (() => void) | null = null;

  function pathView() {
    const pickers = h('div', { class: 'atlas-pickers' });
    const result = h('div', {});
    const stage = h('div', {});
    body.append(h('div', { class: 'atlas-panel' }, h('p', { class: 'atlas-micro' }, 'how does A reach B'), pickers, result), stage);
    stage.append(h('p', { class: 'atlas-empty' }, 'loading the graph…'));

    graphIndex(graphUrl).then((index) => {
      if (activeId !== 'path') return;
      const picker = (role: 'from' | 'to') => {
        // Only ends that can take part: a start must depend on something, an end must be depended on.
        const candidates = index.nodes.filter((node) => (role === 'from' ? index.uses(node.id).length > 0 : index.usedBy(node.id).length > 0));
        const chosen = h('span', { class: 'chosen' });
        const input = searchBox('search a function or a type…  (at least 2 characters)', `the ${role} end`);
        const found = h('div', { class: 'atlas-matches' });
        const show = () => {
          const id = pathState[role];
          chosen.textContent = id ? (index.node(id)?.label ?? '') : '';
        };
        input.addEventListener('input', () => {
          found.replaceChildren(...matchChips(rankMatches(candidates, input.value, 8), (node) => {
            pathState[role] = node.id;
            input.value = '';
            found.replaceChildren();
            show();
            draw();
          }));
        });
        show();
        return h('div', {}, h('p', { class: 'atlas-micro' }, role, ' ', chosen), input, found);
      };
      pickers.replaceChildren(picker('from'), picker('to'));

      const draw = () => {
        cleanup?.();
        cleanup = null;
        result.replaceChildren();
        const from = pathState.from ? index.node(pathState.from) : undefined;
        const to = pathState.to ? index.node(pathState.to) : undefined;
        if (!from || !to) {
          stage.replaceChildren(h('p', { class: 'atlas-empty' }, 'name both ends: the whole graph is never drawn'));
          return;
        }
        setHash(`path=${encodeURIComponent(from.label)}..${encodeURIComponent(to.label)}`);
        const path = shortestPath(index, from.id, to.id);
        if (path === null) {
          stage.replaceChildren();
          result.replaceChildren(h('p', { class: 'atlas-caveat' },
            `nothing in this graph connects ${from.label} to ${to.label}: no chain of calls, reads or includes leads from one to the other at this commit. `,
            'Calls made through a table of function pointers are not in the graph.'));
          return;
        }
        const fromFile = index.fileOf(from.id);
        const toFile = index.fileOf(to.id);
        result.replaceChildren(h('p', { class: 'atlas-note' },
          `${path.length - 1} hop(s), shortest route only: other routes may exist · select a step to read what it is`,
          fromFile ? ' · from ' : '', fromFile ? linkButton(fromFile.label, () => select({ kind: 'module', label: fromFile.label })) : '',
          toFile ? ' to ' : '', toFile ? linkButton(toFile.label, () => select({ kind: 'module', label: toFile.label })) : ''));

        const STEP_X = 210;
        const nodes: SurfaceNode[] = path.map((step, position) => ({
          id: step.node.id,
          label: step.node.label,
          x: position * STEP_X,
          y: (position % 2) * 46,
          size: 20,
          shape: 'box',
          classes: `k-${step.node.kind}`,
          title: `${kindName(step.node.kind)} ${step.node.label} · ${whereOf(step.node)}`,
        }));
        const edges: SurfaceEdge[] = path.slice(1).map((step, position) => ({
          source: path[position]!.node.id, target: step.node.id, width: 1.5, label: step.viaKind ?? '', classes: 'hot',
        }));
        const pick = (node: GraphNode) => select(node.kind === 'file' ? { kind: 'module', label: node.label } : { kind: 'symbol', id: node.id }, { hash: false });
        const steps = h('ol', { class: 'atlas-steps' },
          ...path.map((step) => h('li', {},
            step.viaKind ? h('span', { class: 'via' }, `${step.viaKind} → `) : '',
            linkButton(step.node.label, () => pick(step.node)), ' ',
            step.node.path ? sourceLink(`${step.node.path}${step.node.startLine ? `:${step.node.startLine}` : ''}`, step.node.path, step.node.startLine, step.node.endLine) : '')));
        const host = h('div', { class: 'atlas-canvas low' });
        stage.replaceChildren(host, steps);
        cleanup = drawGraph(host, nodes, edges, {
          maxZoom: 2.0,
          padding: 50,
          labelSize: 11,
          describe: `the shortest path from ${from.label} to ${to.label}`,
          onTap: (id) => {
            const node = index.node(id);
            if (node) pick(node);
          },
        });
        // the start of the path is where a reader begins
        pick(from);
      };
      pathDraw = draw;
      draw();
    }).catch((error: Error) => stage.replaceChildren(h('p', { class: 'atlas-error' }, `the graph could not be loaded: ${error.message}`)));
  }

  // ---- the module page: everything a module defines, and who uses it ---------------------------------

  const KIND_NAMES: Record<string, string> = { file: 'module', function: 'function', type: 'type', constant: 'global', package: 'package' };
  function kindName(kind: string): string {
    return KIND_NAMES[kind] ?? kind;
  }

  function whereOf(node: GraphNode): string {
    if (node.kind === 'file') return (node.files ?? []).join(', ');
    return `${node.path ?? ''}${node.startLine ? `:${node.startLine}` : ''}`;
  }

  /** One chip per search hit. Two hits with the same name (every program has a `main`) also
   *  say where they are (a file may hold eight overloads of one name): the name alone would make
   *  identical-looking chips. */
  function matchChips(found: GraphNode[], pick: (node: GraphNode) => void): HTMLButtonElement[] {
    const seen = new Map<string, number>();
    for (const node of found) seen.set(node.label, (seen.get(node.label) ?? 0) + 1);
    return found.map((node) => chip(
      `${kindName(node.kind)} · ${node.label}${(seen.get(node.label) ?? 0) > 1 && node.path ? ` · ${whereOf(node)}` : ''}`,
      () => pick(node),
      { title: whereOf(node) },
    ));
  }

  function kindLegend(kinds: string[]): HTMLElement {
    return h('p', { class: 'atlas-legend' }, ...kinds.map((kind) => h('span', {}, h('i', { class: `sw dot k-${kind}` }), kindName(kind))));
  }

  function linkButton(text: string, act: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button', class: 'atlas-link' }, text);
    b.addEventListener('click', act);
    return b;
  }

  function focusOn(id: string) {
    focusState.id = id;
    if (activeId === 'focus' && focusDraw) focusDraw();
    else open('focus');
    root.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function openModule(moduleId: string, symbolId?: string) {
    panel.hidden = false;
    panel.replaceChildren(h('p', { class: 'atlas-empty' }, 'loading the graph…'));
    graphIndex(graphUrl).then((index) => {
      const module = index.node(moduleId);
      if (!module) {
        panel.hidden = true;
        return;
      }
      const facts = matrix().nodes.find((n) => n.id === moduleId);
      const close = h('button', { type: 'button', class: 'atlas-close', 'aria-label': 'close the module page' }, 'close ×');
      close.addEventListener('click', () => {
        panel.hidden = true;
        panel.replaceChildren();
      });

      const head = h('div', { class: 'atlas-module-head' },
        h('h3', {}, module.label),
        h('p', { class: 'badges' },
          badge(module.package ?? '', 'pkg'),
          facts ? badge(`level ${facts.level}`) : '',
          facts ? badge(`${facts.fanIn} modules depend on it`) : '',
          facts ? badge(`depends on ${facts.fanOut}`) : '',
          badge(`${index.definitionsOf(moduleId).length} definitions`),
          facts && (facts.churn ?? 0) > 0 ? badge(`changed ${facts.churn}× in a year`) : '',
          facts?.inCycle ? badge(`in a cycle of ${facts.cycleSize}`, 'warn') : ''),
        h('p', { class: 'files' }, ...(module.files ?? []).flatMap((f, i) => [i ? ' · ' : '', sourceLink(f, f)])),
        close);

      // what it defines: types first, each group most-used first
      const defines = h('div', { class: 'atlas-col wide' }, h('p', { class: 'atlas-micro' }, 'what it defines'));
      for (const [kind, list] of orderDefinitions(index.definitionsOf(moduleId), index)) {
        const group = h('div', { class: 'atlas-group' }, h('p', { class: 'group-name' }, `${kindName(kind)}s · ${list.length}`));
        const rows = list.map((definition) => definitionRow(index, definition, moduleId, definition.id === symbolId));
        rows.forEach((row, i) => {
          // Past a dozen, the rest wait behind a button: a file with 148 functions is a list
          // nobody reads to the end. The one the reader came for is always shown.
          if (i >= DEFINITION_LIMIT && !row.classList.contains('open')) row.hidden = true;
          group.append(row);
        });
        const hiddenRows = rows.filter((r) => r.hidden);
        if (hiddenRows.length > 0) {
          const more = linkButton(`show the other ${hiddenRows.length}`, () => {
            hiddenRows.forEach((r) => (r.hidden = false));
            more.remove();
          });
          group.append(more);
        }
        defines.append(group);
      }
      if (index.definitionsOf(moduleId).length === 0) defines.append(h('p', { class: 'atlas-note' }, 'nothing is defined here that the atlas keeps (functions, types, globals); a file of macros or of declarations only reads this way'));

      const side = h('div', { class: 'atlas-col' },
        moduleList('its definitions are named in', index.moduleUsers(moduleId), 'no other module uses a definition of this one'),
        moduleList('it names definitions of', index.moduleImports(moduleId), 'its definitions use nothing outside this module'));

      panel.replaceChildren(head, h('div', { class: 'atlas-module-body' }, defines, side));
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      panel.querySelector('.atlas-def.open')?.scrollIntoView({ block: 'center' });
    }).catch((error: Error) => panel.replaceChildren(h('p', { class: 'atlas-error' }, `the graph could not be loaded: ${error.message}`)));

    function moduleList(title: string, groups: [GraphNode, GraphNode[]][], none: string): HTMLElement {
      const box = h('div', { class: 'atlas-group' }, h('p', { class: 'atlas-micro' }, `${title} · ${groups.length} module(s)`));
      if (groups.length === 0) box.append(h('p', { class: 'atlas-note' }, none));
      const rows = groups
        .sort((a, b) => b[1].length - a[1].length || a[0].label.localeCompare(b[0].label))
        .map(([file, symbols]) => h('p', { class: 'atlas-use' },
          linkButton(file.label, () => select({ kind: 'module', label: file.label })),
          h('span', { class: 'count' }, ` ${symbols.length}`),
          h('span', { class: 'names' }, ` ${symbols.slice(0, 4).map((symbol) => symbol.label).join(', ')}${symbols.length > 4 ? ', …' : ''}`)));
      rows.forEach((row, i) => {
        if (i >= DEFINITION_LIMIT) row.hidden = true;
        box.append(row);
      });
      if (rows.length > DEFINITION_LIMIT) {
        const more = linkButton(`show the other ${rows.length - DEFINITION_LIMIT}`, () => {
          rows.forEach((r) => (r.hidden = false));
          more.remove();
        });
        box.append(more);
      }
      return box;
    }
  }

  function definitionRow(index: GraphIndex, definition: GraphNode, moduleId: string, isOpen: boolean): HTMLElement {
    const users = index.usedBy(definition.id);
    const row = h('details', { class: `atlas-def${isOpen ? ' open' : ''}` });
    if (isOpen) row.open = true;
    row.append(h('summary', {},
      h('span', { class: `name k-${definition.kind}` }, definition.label),
      h('span', { class: 'count', title: 'definitions that use this one' }, `← ${users.length}`)));
    const fill = () => {
      if (row.dataset.filled) return;
      row.dataset.filled = 'true';
      const grouped = new Map<string, GraphNode[]>();
      for (const user of users) {
        const file = index.fileOf(user.id);
        if (!file) continue;
        grouped.set(file.id, [...(grouped.get(file.id) ?? []), user]);
      }
      const inside = h('div', { class: 'inside' },
        h('p', { class: 'atlas-note' },
          definition.path ? sourceLink(`${definition.path}:${definition.startLine}`, definition.path, definition.startLine, definition.endLine) : '',
          ' · ',
          linkButton('what is around it', () => focusOn(definition.id)),
          ` · uses ${index.uses(definition.id).length}, used by ${users.length}`));
      for (const [fileId, list] of [...grouped.entries()].sort((a, b) => (a[0] === moduleId ? -1 : b[0] === moduleId ? 1 : b[1].length - a[1].length))) {
        const file = index.node(fileId)!;
        inside.append(h('p', { class: 'atlas-use' },
          h('span', { class: 'from' }, fileId === moduleId ? 'here' : file.label),
          ...list.slice(0, 8).flatMap((user) => [' ', user.path ? sourceLink(`${user.label}:${user.startLine}`, user.path, user.startLine, user.endLine) : user.label]),
          list.length > 8 ? ` and ${list.length - 8} more` : ''));
      }
      row.append(inside);
    };
    row.addEventListener('toggle', () => {
      if (!row.open) return;
      fill();
      select({ kind: 'symbol', id: definition.id }, { hash: false });
    });
    if (isOpen) fill();
    return row;
  }

  // ---- start, and links that point into the atlas -----------------------------------------------

  /** #view=…, #package=name, #module=label, #focus=name, #path=a..b: so that a page can link to a
   *  place in the atlas. */
  function followHash(): boolean {
    const hash = decodeURIComponent(location.hash.slice(1));
    const [key, value = ''] = hash.split(/=(.*)/s);
    if (!value) return false;
    const show = () => root.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (key === 'view' && (value === 'overview' || views.views.some((v) => v.id === value))) {
      if (activeId !== value) open(value);
      show();
      return true;
    }
    if (key === 'package' && packagesView().nodes.some((n) => n.label === value)) {
      if (!activeId) open('overview');
      select({ kind: 'package', name: value });
      show();
      return true;
    }
    if (key === 'module') {
      const node = matrix().nodes.find((n) => n.label === value) ?? rankMatches(matrix().nodes, value, 1)[0];
      if (!node) return false;
      if (!activeId) open('overview');
      select({ kind: 'module', label: node.label });
      show();
      return true;
    }
    if (key === 'focus' || key === 'path') {
      const best = (index: GraphIndex, label: string) => rankMatches(index.nodes, label, 1)[0];
      graphIndex(graphUrl).then((index) => {
        if (key === 'focus') {
          const node = best(index, value);
          if (node) focusOn(node.id);
        } else {
          const [a = '', b = ''] = value.split('..');
          pathState.from = best(index, a)?.id ?? null;
          pathState.to = best(index, b)?.id ?? null;
          if (activeId === 'path' && pathDraw) pathDraw();
          else open('path');
          show();
        }
      });
      return true;
    }
    return false;
  }

  fetch(root.dataset.views!)
    .then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<GraphViews>;
    })
    .then((payload) => {
      views = payload;
      if (views.refused.length > 0) {
        // Folded away: a refusal is a stated decision, not an alarm. It names the check that failed.
        refusedBox.hidden = false;
        refusedBox.replaceChildren(h('details', {},
          h('summary', {}, `${views.refused.length} packages are not drawn as boxes: they would be hairballs. They open as a matrix.`),
          ...views.refused.map((refusal) => h('p', {},
            h('strong', {}, refusal.title), ` was not drawn: ${refusal.reason}. `,
            linkButton('open it as a matrix', () => openPackage((refusal.scope ?? '').replace(/^package:/, '')))))));
      }
      root.classList.add('ready');
      explainer.show({ kind: 'project' });
      if (!followHash()) open('overview');
      window.addEventListener('hashchange', followHash);

      // the written half arrives on its own: everything measured is usable without it
      fetch(root.dataset.explanations!)
        .then((response) => (response.ok ? (response.json() as Promise<Explanations>) : Promise.reject(new Error(String(response.status)))))
        .then((explanations) => {
          explainer.setData(explanations);
          redrawLists?.();
          mark();
        })
        .catch(() => explainer.setData(null));
    })
    .catch((error: Error) => {
      body.replaceChildren(h('p', { class: 'atlas-error' }, `the atlas could not be loaded: ${error.message}`));
    });
}

for (const root of document.querySelectorAll<HTMLElement>('[data-atlas]')) {
  if (root.dataset.atlasReady) continue;
  root.dataset.atlasReady = 'true';
  setup(root);
}

export {};
