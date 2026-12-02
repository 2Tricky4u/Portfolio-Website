// The explanation panel: whatever is selected in the atlas, said in words.
//
// This is the half of CodeAtlas that makes its map worth exploring: the cited narrative of the
// overview ("what this project is") and the explanation of the part on screen. There, a model
// writes them on request and every claim is checked against the revision. Here they were
// written once, ahead of time, for the project, each package and each module, under the same
// rule: a claim carries citations, a script checked every citation against the source and the
// graph, and claims that failed were deleted and counted (explanations.json, "dropped").
//
// A citation is something the reader can open: a place in the source, a definition, a module,
// a package.

import type { WrittenFlow } from './flows';
import type { GraphIndex, GraphNode } from './graph';

export interface Citation {
  kind: 'source' | 'symbol' | 'module' | 'package';
  path?: string;
  startLine?: number;
  endLine?: number;
  label?: string;
  key?: string;
  name?: string;
}

export interface Claim {
  section: string;
  text: string;
  citations: Citation[];
}

export interface Explained {
  summary: string;
  claims: Claim[];
  definitions?: { label: string; path: string; startLine: number; text: string }[];
}

export interface Explanations {
  revision: string;
  counts: { modules: number; claims: number; definitions: number; dropped: number };
  project?: {
    summary: string;
    sections: { id: string; title: string; claims: Claim[] }[];
    notes?: string[];
    startHere?: { key: string; reason: string }[];
    flows?: WrittenFlow[];
  };
  /** what the checks removed, and why: stated, not hidden */
  dropped?: { where: string; text: string; why: string }[];
  packages?: Record<string, Explained>;
  modules: Record<string, Explained>;
}

export type Selection =
  | { kind: 'project' }
  | { kind: 'package'; name: string }
  | { kind: 'module'; label: string }
  | { kind: 'symbol'; id: string };

/** What is known about a part without reading it: the measured side of the panel. */
export interface Facts {
  label: string;
  level?: number | null;
  fanIn?: number | null;
  fanOut?: number | null;
  churn?: number | null;
  inCycle?: boolean;
  cycleSize?: number;
  symbols?: number;
  modules?: number;
  files?: string[];
  parent?: string | null;
}

export interface ExplainHost {
  /** the measured facts of a package or of a module */
  packageFacts(name: string): Facts | undefined;
  moduleFacts(label: string): Facts | undefined;
  modulesOf(packageName: string): Facts[];
  counts: { packages: number; modules: number; symbols: number; edges: number };
  graph(): Promise<GraphIndex>;
  sourceUrl(path: string, start?: number, end?: number): string;
  /** navigation the panel can ask for */
  select(selection: Selection): void;
  openPackage(name: string): void;
  openModulePage(label: string, symbolId?: string): void;
  focus(id: string): void;
}

const SECTION_TITLES: Record<string, string> = {
  what: 'What it does',
  structure: 'How it is organised',
  entry: 'Where to start reading',
  hotspots: 'What leans on it',
  caution: 'What will surprise you',
};
const SECTION_ORDER = ['what', 'structure', 'entry', 'hotspots', 'caution'];

/** Past this many claims the project's sections start folded, as in the original. */
const COLLAPSE_ABOVE = 8;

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

/** Text with `names` between backticks, as nodes. */
export function prose(text: string): (Node | string)[] {
  return text.split('`').map((part, i) => (i % 2 === 1 ? h('code', {}, part) : part));
}

function firstSentence(text: string): string {
  const cut = text.search(/\.(\s|$)/);
  return cut < 0 ? text : text.slice(0, cut + 1);
}

export function createExplainer(panel: HTMLElement, host: ExplainHost) {
  let data: Explanations | null = null;
  let failed = false;
  let current: Selection = { kind: 'project' };
  let projectOpen = false;

  const button = (text: string, act: () => void, cls = 'atlas-chip') => {
    const b = h('button', { type: 'button', class: cls }, text);
    b.addEventListener('click', act);
    return b;
  };

  // ---- citations: each one opens what it points at --------------------------------------------
  function chip(citation: Citation): HTMLElement {
    if (citation.kind === 'source' && citation.path) {
      const name = citation.path.split('/').pop() ?? citation.path;
      return h('a', {
        class: 'atlas-cite src', href: host.sourceUrl(citation.path, citation.startLine, citation.endLine),
        target: '_blank', rel: 'noopener', title: `${citation.path}: open the source`,
      }, `${name}${citation.startLine ? `:${citation.startLine}` : ''}`);
    }
    if (citation.kind === 'symbol' && citation.label && citation.path) {
      const { label, path } = citation;
      const b = button(label.split('::').pop() ?? label, () => {
        host.graph().then((index) => {
          const node = index.nodes.find((n) => n.label === label && n.path === path);
          if (node) host.select({ kind: 'symbol', id: node.id });
        });
      }, 'atlas-cite sym');
      b.title = `${label} in ${path}: select this definition`;
      return b;
    }
    if (citation.kind === 'module' && citation.key) {
      const key = citation.key;
      const b = button(key.split('/').pop() ?? key, () => host.select({ kind: 'module', label: key }), 'atlas-cite mod');
      b.title = `${key}: select this module`;
      return b;
    }
    const name = citation.name ?? '';
    const b = button(name, () => host.select({ kind: 'package', name }), 'atlas-cite pkg');
    b.title = `${name}: select this package`;
    return b;
  }

  function claimItem(claim: Claim): HTMLElement {
    return h('li', {}, ...prose(claim.text), ' ', ...claim.citations.map(chip));
  }

  function sections(claims: Claim[]): HTMLElement[] {
    const out: HTMLElement[] = [];
    const known = new Set(SECTION_ORDER);
    for (const id of [...SECTION_ORDER, ...new Set(claims.map((c) => c.section).filter((s) => !known.has(s)))]) {
      const list = claims.filter((c) => c.section === id);
      if (list.length === 0) continue;
      out.push(h('div', { class: 'atlas-section' }, h('h4', {}, SECTION_TITLES[id] ?? id), h('ul', {}, ...list.map(claimItem))));
    }
    return out;
  }

  function badges(facts: Facts | undefined, kind: 'package' | 'module'): HTMLElement {
    const row = h('p', { class: 'badges' });
    const add = (text: string, tone = '') => row.append(h('span', { class: `atlas-badge ${tone}` }, text));
    if (!facts) return row;
    if (kind === 'package') {
      add(`${facts.modules} modules`);
      add(`${facts.symbols} definitions`);
    }
    add(`level ${facts.level ?? 0}`);
    add(`${facts.fanIn ?? 0} ${kind}s depend on it`);
    add(`depends on ${facts.fanOut ?? 0}`);
    if ((facts.churn ?? 0) > 0) add(`changed ${facts.churn}× in a year`);
    if (facts.inCycle) add(kind === 'module' && facts.cycleSize ? `in a cycle of ${facts.cycleSize}` : 'in a cycle', 'warn');
    return row;
  }

  const head = (kind: string, title: string, back?: { text: string; to: Selection }) =>
    h('div', { class: 'atlas-explain-head' },
      h('p', { class: 'atlas-micro' }, kind, back ? ' · ' : '', back ? button(back.text, () => host.select(back.to), 'atlas-link') : ''),
      h('h3', {}, title));

  const waiting = () => h('p', { class: 'atlas-note' }, failed ? 'the explanations could not be loaded; the measured facts stand on their own' : 'loading the explanations…');
  const none = (what: string) => h('p', { class: 'atlas-note' }, `no explanation was written for this ${what}; what is measured about it is above`);

  // ---- the project ------------------------------------------------------------------------------
  function project(): Node[] {
    const out: Node[] = [head('the project', 'llama.cpp')];
    const c = host.counts;
    out.push(h('p', { class: 'badges' },
      h('span', { class: 'atlas-badge' }, `${c.packages} packages`), h('span', { class: 'atlas-badge' }, `${c.modules} modules`),
      h('span', { class: 'atlas-badge' }, `${c.symbols} definitions`), h('span', { class: 'atlas-badge' }, `${c.edges} edges`)));
    const explained = data?.project;
    if (!explained) {
      out.push(data ? none('project') : waiting());
      return out;
    }
    out.push(h('p', { class: 'atlas-summary' }, ...prose(explained.summary)));
    const count = explained.sections.reduce((n, s) => n + s.claims.length, 0);
    const collapsible = count > COLLAPSE_ABOVE;
    const show = projectOpen || !collapsible;
    if (collapsible) {
      out.push(button(show ? 'hide the detail' : `${count} cited statements across ${explained.sections.length} sections: read them`, () => {
        projectOpen = !projectOpen;
        render();
      }));
    }
    if (show) {
      for (const section of explained.sections) {
        if (section.claims.length === 0) continue;
        out.push(h('div', { class: 'atlas-section' }, h('h4', {}, section.title), h('ul', {}, ...section.claims.map(claimItem))));
      }
    }
    for (const note of explained.notes ?? []) out.push(h('p', { class: 'atlas-note' }, ...prose(note)));
    if (data) {
      const k = data.counts;
      out.push(h('p', { class: 'atlas-receipt' },
        `Written for ${k.modules} modules: ${k.claims} statements and ${k.definitions} definitions, each with a citation that a script checked against this commit. `,
        k.dropped > 0 ? `${k.dropped} did not pass and were removed.` : 'None had to be removed.'));
    }
    out.push(h('p', { class: 'atlas-hint' }, 'Select a box of the map, a row of a list or a result of a search: its explanation appears here.'));
    return out;
  }

  // ---- a package --------------------------------------------------------------------------------
  function pkg(name: string): Node[] {
    const facts = host.packageFacts(name);
    const out: Node[] = [head('package', name, { text: 'llama.cpp', to: { kind: 'project' } }), badges(facts, 'package')];
    const explained = data?.packages?.[name];
    if (explained) {
      out.push(h('p', { class: 'atlas-summary' }, ...prose(explained.summary)), ...sections(explained.claims));
    } else out.push(data ? none('package') : waiting());

    // its modules, each with the first sentence of its own explanation
    const members = host.modulesOf(name).sort((a, b) => (b.fanIn ?? 0) - (a.fanIn ?? 0) || a.label.localeCompare(b.label));
    const list = h('div', { class: 'atlas-members' });
    const fill = (filter: string) => {
      const shown = members.filter((m) => m.label.toLowerCase().includes(filter));
      list.replaceChildren(...shown.map((m) => {
        const row = h('button', { type: 'button', class: 'atlas-member' },
          h('span', { class: 'name k-file' }, m.label.split('/').pop() ?? m.label),
          h('span', { class: 'what' }, ...prose(firstSentence(data?.modules[m.label]?.summary ?? ''))));
        row.addEventListener('click', () => host.select({ kind: 'module', label: m.label }));
        return row;
      }));
    };
    fill('');
    const box = h('div', { class: 'atlas-section' }, h('h4', {}, `Its modules · ${members.length}, the most depended on first`));
    if (members.length > 14) {
      const input = h('input', { type: 'search', class: 'atlas-search small', placeholder: 'filter by name…', 'aria-label': `filter the modules of ${name}` });
      input.addEventListener('input', () => fill(input.value.trim().toLowerCase()));
      box.append(input);
    }
    box.append(list);
    out.push(box, h('p', { class: 'atlas-actions' }, button('open its modules on the map →', () => host.openPackage(name))));
    return out;
  }

  // ---- a module -----------------------------------------------------------------------------------
  function module(label: string, symbol?: GraphNode): Node[] {
    const facts = host.moduleFacts(label);
    const packageName = (facts?.parent ?? '').replace(/^pkg:/, '');
    const out: Node[] = [
      head('module', label, packageName ? { text: packageName, to: { kind: 'package', name: packageName } } : undefined),
      badges(facts, 'module'),
    ];
    const explained = data?.modules[label];
    if (explained) {
      out.push(h('p', { class: 'atlas-summary' }, ...prose(explained.summary)), ...sections(explained.claims));
      if (explained.definitions && explained.definitions.length > 0) {
        out.push(h('div', { class: 'atlas-section' }, h('h4', {}, 'Definitions to know'),
          h('dl', { class: 'atlas-defs' }, ...explained.definitions.flatMap((d) => {
            const name = button(d.label, () => {
              host.graph().then((index) => {
                const node = index.nodes.find((n) => n.label === d.label && n.path === d.path);
                if (node) host.select({ kind: 'symbol', id: node.id });
              });
            }, 'atlas-link');
            return [
              h('dt', { class: symbol?.label === d.label ? 'on' : '' }, name, ' ',
                h('a', { class: 'atlas-cite src', href: host.sourceUrl(d.path, d.startLine), target: '_blank', rel: 'noopener' }, `:${d.startLine}`)),
              h('dd', {}, ...prose(d.text)),
            ];
          }))));
      }
    } else out.push(data ? none('module') : waiting());
    out.push(
      h('p', { class: 'atlas-files' }, ...(facts?.files ?? []).flatMap((f, i) => [i ? ' · ' : '', h('a', { class: 'atlas-cite src', href: host.sourceUrl(f), target: '_blank', rel: 'noopener' }, f)])),
      h('p', { class: 'atlas-actions' },
        button('everything it defines, and who uses it →', () => host.openModulePage(label, symbol?.id)),
        button('what is around it', () => host.focus(`file:${label}`))));
    return out;
  }

  // ---- a definition: its own sentence if one was written, and always its module ---------------------
  function symbol(id: string): Node[] {
    const holder = h('div', {}, h('p', { class: 'atlas-note' }, 'loading the graph…'));
    host.graph().then((index) => {
      const node = index.node(id);
      if (!node) {
        holder.replaceChildren(h('p', { class: 'atlas-note' }, 'this definition is not in the graph'));
        return;
      }
      if (node.kind === 'file') {
        holder.replaceChildren(...module(node.label));
        return;
      }
      const home = index.fileOf(id);
      const kind = node.kind === 'constant' ? 'global' : node.kind;
      const written = home ? data?.modules[home.label]?.definitions?.find((d) => d.label === node.label && d.path === node.path) : undefined;
      const top: Node[] = [
        head(kind, node.label, home ? { text: home.label, to: { kind: 'module', label: home.label } } : undefined),
        h('p', { class: 'badges' },
          h('span', { class: 'atlas-badge' }, `uses ${index.uses(id).length}`),
          h('span', { class: 'atlas-badge' }, `used by ${index.usedBy(id).length}`),
          node.path ? h('a', { class: 'atlas-cite src', href: host.sourceUrl(node.path, node.startLine, node.endLine), target: '_blank', rel: 'noopener' }, `${node.path}:${node.startLine}`) : ''),
      ];
      if (written) top.push(h('p', { class: 'atlas-summary' }, ...prose(written.text)));
      else if (data) top.push(h('p', { class: 'atlas-note' }, 'No sentence was written for this definition alone. It belongs to the module explained below; its lines are one click away.'));
      top.push(h('p', { class: 'atlas-actions' },
        button('what is around it', () => host.focus(id)),
        home ? button('where it is used →', () => host.openModulePage(home.label, id)) : ''));
      holder.replaceChildren(...top, ...(home ? [h('hr', {}), ...module(home.label, node)] : []));
    });
    return [holder];
  }

  function render() {
    const body =
      current.kind === 'project' ? project()
      : current.kind === 'package' ? pkg(current.name)
      : current.kind === 'module' ? module(current.label)
      : symbol(current.id);
    panel.replaceChildren(...body);
    panel.scrollTop = 0;
  }

  return {
    show(selection: Selection) {
      current = selection;
      render();
    },
    current: () => current,
    setData(explanations: Explanations | null) {
      data = explanations;
      failed = explanations === null;
      render();
    },
    /** the first sentence written about a module, for lists elsewhere in the atlas */
    gist: (label: string) => firstSentence(data?.modules[label]?.summary ?? ''),
    data: () => data,
  };
}
