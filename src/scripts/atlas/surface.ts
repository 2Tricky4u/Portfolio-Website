// The drawing surface of the atlas: nodes at given positions, edges between them, in an SVG
// that can be dragged and zoomed. It stands in for the drawing library the original viewer
// uses (CodeAtlas draws with cytoscape on a canvas). Positions are always handed in: this file
// places nothing by itself. Colours come from the stylesheet, by class.

const NS = 'http://www.w3.org/2000/svg';
const MIN_ZOOM = 0.15;

export interface SurfaceNode {
  id: string;
  label: string;
  x: number;
  y: number;
  /** side or diameter, in drawing units */
  size: number;
  shape: 'box' | 'dot';
  /** classes for colour and state: "k-file", "cycle", "focus", "changed" */
  classes?: string;
  /** stroke width of the outline */
  border?: number;
  /** where the name goes; under the node unless said otherwise */
  labelSide?: 'below' | 'left' | 'right';
  title?: string;
}

export interface SurfaceEdge {
  source: string;
  target: string;
  width: number;
  classes?: string;
  label?: string;
}

export interface SurfaceOptions {
  maxZoom: number;
  padding: number;
  /** font size of node labels, in drawing units */
  labelSize?: number;
  onTap?: (id: string) => void;
  /** what a screen reader is told the drawing is */
  describe: string;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

let markerCount = 0;

/** Draw into `host`, replacing what was there. Returns a function that removes the listeners. */
export function drawGraph(host: HTMLElement, nodes: SurfaceNode[], edges: SurfaceEdge[], options: SurfaceOptions): () => void {
  host.replaceChildren();
  const labelSize = options.labelSize ?? 10;
  const svg = el('svg', { class: 'atlas-svg', role: 'group', 'aria-label': options.describe });
  const markerId = `atlas-arrow-${(markerCount += 1)}`;
  const defs = el('defs');
  for (const tone of ['', 'warn', 'hot']) {
    const marker = el('marker', {
      id: `${markerId}${tone}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7,
      orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse',
    });
    marker.append(el('path', { d: 'M0,1 L10,5 L0,9 Z', class: `atlas-head ${tone}` }));
    defs.append(marker);
  }
  const viewport = el('g', { class: 'atlas-viewport' });
  svg.append(defs, viewport);

  const byId = new Map(nodes.map((n) => [n.id, n]));

  // -- edges: a slight curve, so that A to B and B to A can be told apart ---------------------
  for (const edge of edges) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    // start and end on the outlines of the two nodes, not at their centres
    const x1 = a.x + ux * (a.size / 2 + 2);
    const y1 = a.y + uy * (a.size / 2 + 2);
    const x2 = b.x - ux * (b.size / 2 + 4);
    const y2 = b.y - uy * (b.size / 2 + 4);
    const bend = Math.min(40, length * 0.12);
    const cx = (x1 + x2) / 2 - uy * bend;
    const cy = (y1 + y2) / 2 + ux * bend;
    const tone = edge.classes?.includes('warn') ? 'warn' : edge.classes?.includes('hot') ? 'hot' : '';
    viewport.append(
      el('path', {
        d: `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`,
        class: `atlas-edge ${edge.classes ?? ''}`,
        'stroke-width': edge.width,
        'marker-end': `url(#${markerId}${tone})`,
      }),
    );
    if (edge.label) {
      const text = el('text', {
        x: ((x1 + 2 * cx + x2) / 4).toFixed(1), y: ((y1 + 2 * cy + y2) / 4 - 3).toFixed(1),
        class: 'atlas-edge-label', 'font-size': labelSize * 0.8,
      });
      text.textContent = edge.label;
      viewport.append(text);
    }
  }

  // -- nodes ----------------------------------------------------------------------------------
  for (const node of nodes) {
    const g = el('g', {
      class: `atlas-node ${node.classes ?? ''}`, transform: `translate(${node.x.toFixed(1)},${node.y.toFixed(1)})`,
      'data-id': node.id, tabindex: 0, role: 'button', 'aria-label': node.title ?? node.label,
    });
    const half = node.size / 2;
    if (node.classes?.includes('changed') || node.classes?.includes('focus')) {
      g.append(el('circle', { r: half + 7, class: 'atlas-halo' }));
    }
    const shape = node.shape === 'dot'
      ? el('circle', { r: half, class: 'atlas-shape' })
      : el('rect', { x: -half, y: -half, width: node.size, height: node.size, rx: Math.min(5, half / 2), class: 'atlas-shape' });
    if (node.border !== undefined) shape.setAttribute('stroke-width', String(node.border));
    const side = node.labelSide ?? 'below';
    const label = side === 'below'
      ? el('text', { y: half + labelSize + 3, class: 'atlas-label', 'font-size': labelSize })
      : el('text', { x: (side === 'right' ? 1 : -1) * (half + 6), y: labelSize * 0.35, class: `atlas-label ${side}`, 'font-size': labelSize });
    label.textContent = node.label;
    const title = el('title');
    title.textContent = node.title ?? node.label;
    g.append(shape, label, title);
    viewport.append(g);
  }

  // -- the view: fit, drag, zoom ----------------------------------------------------------------
  let scale = 1;
  let tx = 0;
  let ty = 0;
  const apply = () => viewport.setAttribute('transform', `translate(${tx.toFixed(1)},${ty.toFixed(1)}) scale(${scale.toFixed(4)})`);

  const fit = () => {
    const box = host.getBoundingClientRect();
    const width = box.width || 800;
    const height = box.height || 420;
    if (nodes.length === 0) return;
    // a label is roughly 0.6 of its font size per character
    const text = (n: SurfaceNode) => n.label.length * labelSize * 0.6;
    const reach = (n: SurfaceNode, to: 'left' | 'right') => {
      const side = n.labelSide ?? 'below';
      if (side === 'below') return Math.max(n.size / 2, text(n) / 2);
      return side === to ? n.size / 2 + 6 + text(n) : n.size / 2;
    };
    const minX = Math.min(...nodes.map((n) => n.x - reach(n, 'left')));
    const maxX = Math.max(...nodes.map((n) => n.x + reach(n, 'right')));
    const minY = Math.min(...nodes.map((n) => n.y - n.size / 2));
    const maxY = Math.max(...nodes.map((n) => n.y + n.size / 2 + labelSize + 6));
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    scale = Math.max(MIN_ZOOM, Math.min(options.maxZoom, (width - 2 * options.padding) / w, (height - 2 * options.padding) / h));
    tx = width / 2 - ((minX + maxX) / 2) * scale;
    ty = height / 2 - ((minY + maxY) / 2) * scale;
    apply();
  };

  const zoomAt = (factor: number, px: number, py: number) => {
    const next = Math.max(MIN_ZOOM, Math.min(options.maxZoom, scale * factor));
    const k = next / scale;
    tx = px - (px - tx) * k;
    ty = py - (py - ty) * k;
    scale = next;
    apply();
  };

  let drag: { x: number; y: number; moved: number; id: string | null } | null = null;
  const nodeOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<SVGGElement>('.atlas-node') : null);

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, moved: 0, id: nodeOf(e.target)?.dataset.id ?? null };
    svg.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.moved > 4) {
      svg.classList.add('dragging');
      tx += dx;
      ty += dy;
      apply();
    }
  };
  const onUp = () => {
    const done = drag;
    drag = null;
    svg.classList.remove('dragging');
    // a press that did not travel is a tap on whatever was under it
    if (done && done.moved <= 4 && done.id) options.onTap?.(done.id);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const box = svg.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0012), e.clientX - box.left, e.clientY - box.top);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const id = nodeOf(e.target)?.dataset.id;
    if (!id) return;
    e.preventDefault();
    options.onTap?.(id);
  };

  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onUp);
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('keydown', onKey);

  // -- buttons, for touch screens and keyboards ---------------------------------------------
  const tools = document.createElement('div');
  tools.className = 'atlas-tools';
  const button = (text: string, label: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', act);
    tools.append(b);
  };
  const centre = () => {
    const box = host.getBoundingClientRect();
    return [box.width / 2, box.height / 2] as const;
  };
  button('+', 'zoom in', () => zoomAt(1.3, ...centre()));
  button('−', 'zoom out', () => zoomAt(1 / 1.3, ...centre()));
  button('fit', 'show everything', fit);

  host.append(svg, tools);
  fit();
  const resized = new ResizeObserver(() => fit());
  resized.observe(host);

  return () => {
    resized.disconnect();
    host.replaceChildren();
  };
}
