// Checks of the two pure modules of the atlas. Not part of the site: run it by hand after
// changing layout.ts or graph.ts.
//
//     node src/scripts/atlas/selftest.ts
//
// The cases pin the behaviours CodeAtlas pins in its own tests (frontend/src/views/layout.test.ts
// and frontend/src/graph.test.ts), on this port's data format.
import assert from 'node:assert/strict';
import { buildIndex, orderDefinitions, shortestPath, type AtlasPayload } from './graph.ts';
import { applyFilters, positionsAround, positionsFromLevels, rankMatches, shortLabels } from './layout.ts';

let passed = 0;
const check = (name: string, run: () => void) => {
  run();
  passed += 1;
  console.log(`ok  ${name}`);
};

// -- shortLabels ----------------------------------------------------------------------------------
check('shortLabels strips the prefix every label shares', () => {
  const short = shortLabels(['src/models/llama.cpp', 'src/models/gemma.cpp']);
  assert.equal(short.get('src/models/llama.cpp'), 'llama.cpp');
});
check('shortLabels keeps enough path to stay unique', () => {
  const short = shortLabels(['tools/cli/main.cpp', 'tools/server/main.cpp', 'tools/server/server.cpp']);
  assert.equal(short.get('tools/cli/main.cpp'), 'cli/main.cpp');
  assert.equal(short.get('tools/server/main.cpp'), 'server/main.cpp');
  assert.equal(short.get('tools/server/server.cpp'), 'server.cpp');
});
check('shortLabels never collapses two labels onto one name, and never empties a single label', () => {
  const labels = ['a/x/mod', 'b/x/mod', 'c/y/mod', 'c/y/other'];
  assert.equal(new Set(shortLabels(labels).values()).size, labels.length);
  assert.equal(shortLabels(['src/llama.cpp']).get('src/llama.cpp'), 'llama.cpp');
});
check('shortLabels does not depend on the order of its input', () => {
  const labels = ['a/x/mod', 'b/x/mod', 'c/y/mod'];
  assert.deepEqual([...shortLabels(labels)].sort(), [...shortLabels([...labels].reverse())].sort());
});

// -- positionsFromLevels ----------------------------------------------------------------------------
const n = (id: string, level: number) => ({ id, label: id, level });
check('levels stack so that what is depended on sits below', () => {
  const at = positionsFromLevels([n('app', 1), n('lib', 0)]);
  assert.ok(at.get('app')!.y < at.get('lib')!.y);
});
check('a level spreads horizontally, in label order', () => {
  const at = positionsFromLevels([n('b', 0), n('a', 0)]);
  assert.equal(at.get('a')!.y, at.get('b')!.y);
  assert.ok(at.get('a')!.x < at.get('b')!.x);
});
check('a cycle of three is lifted onto a ring; a mutual pair stays in the row', () => {
  const ring = positionsFromLevels([n('a', 0), n('b', 0), n('c', 0)], [
    { source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' },
  ]);
  assert.equal(new Set([...ring.values()].map((p) => Math.round(p.y))).size > 1, true);
  const pair = positionsFromLevels([n('a', 0), n('b', 0)], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }]);
  assert.equal(pair.get('a')!.y, pair.get('b')!.y);
});
check('a ring gets vertical room: the level above it does not sit inside it', () => {
  const members = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => n(id, 0));
  const edges = members.map((m, i) => ({ source: m.id, target: members[(i + 1) % members.length]!.id }));
  const at = positionsFromLevels([...members, n('top', 1)], edges);
  const highest = Math.min(...members.map((m) => at.get(m.id)!.y));
  assert.ok(at.get('top')!.y < highest);
});
check('edges that cross levels do not make a cycle', () => {
  const at = positionsFromLevels([n('a', 0), n('b', 0), n('c', 0), n('up', 1)], [
    { source: 'up', target: 'a' }, { source: 'up', target: 'b' }, { source: 'up', target: 'c' },
  ]);
  assert.equal(new Set(['a', 'b', 'c'].map((id) => at.get(id)!.y)).size, 1);
});
check('positions are a pure function of the data', () => {
  const nodes = [n('a', 0), n('b', 1), n('c', 1)];
  assert.deepEqual([...positionsFromLevels(nodes)], [...positionsFromLevels(nodes)]);
  assert.deepEqual(positionsAround('x', ['a', 'b']).get('x'), { x: 0, y: 0 });
});

// -- applyFilters -------------------------------------------------------------------------------------
const fn = [
  { id: 'f', label: 'f', kind: 'function' }, { id: 'g', label: 'g', kind: 'function' }, { id: 'T', label: 'T', kind: 'type' },
];
const fe = [
  { id: 'f->g', source: 'f', target: 'g', kind: 'calls' }, { id: 'f->T', source: 'f', target: 'T', kind: 'reads' },
];
check('filters keep everything when nothing is filtered out', () => {
  const r = applyFilters(fn, fe, {}, 'f');
  assert.equal(r.nodes.length, 3);
  assert.equal(r.hiddenNodes + r.hiddenEdges, 0);
});
check('a hidden kind takes its edges with it and is counted', () => {
  const r = applyFilters(fn, fe, { kinds: new Set(['function']) }, 'f');
  assert.deepEqual(r.nodes.map((x) => x.id), ['f', 'g']);
  assert.equal(r.hiddenNodes, 1);
  assert.equal(r.hiddenEdges, 1);
});
check('the node the reader named is never hidden', () => {
  const r = applyFilters(fn, fe, { kinds: new Set(['type']) }, 'f');
  assert.ok(r.nodes.some((x) => x.id === 'f'));
});

// -- rankMatches ---------------------------------------------------------------------------------------
const names = ['llama_process', 'llama_context::process_ubatch', 'common_process_x', 'src/llama-context', 'Process'].map((label) => ({ id: label, label }));
check('search puts the thing that was named first, whatever its case', () => {
  assert.equal(rankMatches(names, 'llama_process', 5)[0]!.label, 'llama_process');
  assert.equal(rankMatches(names, 'PROCESS', 5)[0]!.label, 'Process');
});
check('search matches the last part of a C++ name and of a path', () => {
  assert.equal(rankMatches(names, 'process_ubatch', 5)[0]!.label, 'llama_context::process_ubatch');
  assert.equal(rankMatches(names, 'llama-context', 5)[0]!.label, 'src/llama-context');
});
check('search honours its limit and ignores a query of one character', () => {
  assert.equal(rankMatches(names, 'process', 2).length, 2);
  assert.equal(rankMatches(names, 'p', 5).length, 0);
});

// -- the index ---------------------------------------------------------------------------------------
// two modules: a (a.h + a.cpp) defines A and fa; b defines fb and T. fa calls fb twice over
// (calls and reads), fb reads T, fb calls fa: a cycle between the modules.
const payload: AtlasPayload = {
  revision: 'r', repository: 'o/n',
  files: ['a.cpp', 'a.h', 'b.cpp', 'c.cpp'],
  modules: [
    { label: 'a', package: 'p', files: [0, 1] }, { label: 'b.cpp', package: 'p', files: [2] }, { label: 'c.cpp', package: 'q', files: [3] },
  ],
  kinds: ['function', 'type', 'constant'], edgeKinds: ['calls', 'reads', 'extends', 'implements'],
  symbols: {
    label: ['A', 'fa', 'fb', 'T', 'lonely'], kind: [1, 0, 0, 1, 0], module: [0, 0, 1, 1, 2], file: [1, 0, 2, 2, 3],
    start: [3, 10, 5, 1, 1], end: [8, 20, 9, 3, 2],
  },
  // fa reads fb, fa calls fb, fb reads T, fb calls fa, fa reads A
  edges: [1, 2, 1, 1, 2, 0, 2, 3, 1, 2, 1, 0, 1, 0, 1],
  includes: [0, 1],
};
const index = buildIndex(payload);
const id = (label: string) => index.nodes.find((x) => x.label === label)!.id;
check('a module is a header and its source; it opens on the source file', () => {
  assert.deepEqual(index.node('file:a')!.files, ['a.cpp', 'a.h']);
  assert.equal(index.node('file:a')!.path, 'a.cpp');
  assert.equal(index.fileByPath('a.h')!.id, 'file:a');
});
check('definitions belong to the module their file is in, and know their own file', () => {
  assert.deepEqual(index.definitionsOf('file:a').map((x) => x.label), ['A', 'fa']);
  assert.equal(index.node(id('A'))!.path, 'a.h');
  assert.equal(index.fileOf(id('fb'))!.label, 'b.cpp');
  assert.deepEqual(index.definitionsOf('file:nothing'), []);
});
check('a pair with two edges counts its neighbour once, and is named by the strongest edge', () => {
  assert.deepEqual(index.uses(id('fa')).map((x) => x.label), ['A', 'fb']);
  assert.deepEqual(index.usedBy(id('fb')).map((x) => x.label), ['fa']);
  assert.equal(index.edgeKind(id('fa'), id('fb')), 'calls');
  assert.equal(index.edgeKind(id('fb'), id('T')), 'reads');
  assert.equal(index.edgeKind(id('T'), id('fb')), undefined);
});
check('the shortest path names the real kind of each hop', () => {
  const path = shortestPath(index, id('fa'), id('T'))!;
  assert.deepEqual(path.map((s) => s.node.label), ['fa', 'fb', 'T']);
  assert.deepEqual(path.map((s) => s.viaKind), [undefined, 'calls', 'reads']);
});
check('a path is absent rather than invented, a cycle terminates, and a node reaches itself', () => {
  assert.equal(shortestPath(index, id('T'), id('fa')), null);
  assert.equal(shortestPath(index, id('fa'), id('lonely')), null);
  assert.deepEqual(shortestPath(index, id('fa'), id('fa'))!.map((s) => s.node.label), ['fa']);
  assert.equal(shortestPath(index, 'sym:999', id('fa')), null);
});
check('module rollups group by module and leave out traffic inside the module', () => {
  assert.deepEqual(index.moduleImports('file:a').map(([m, list]) => [m.label, list.map((x) => x.label)]), [['b.cpp', ['fb']]]);
  assert.deepEqual(index.moduleUsers('file:a').map(([m, list]) => [m.label, list.map((x) => x.label)]), [['b.cpp', ['fb']]]);
  assert.deepEqual(index.moduleUsers('file:c.cpp'), []);
});
check('an #include is an edge between modules, of its own kind', () => {
  assert.equal(index.edgeKind('file:a', 'file:b.cpp'), 'imports');
  assert.ok(index.edgesOf('file:a').some((e) => e.kind === 'imports'));
});
check('definitions are listed types first, each group most-used first', () => {
  const groups = orderDefinitions(index.definitionsOf('file:b.cpp'), index);
  assert.deepEqual(groups.map(([kind]) => kind), ['type', 'function']);
});
check('an empty graph gives an empty index, not a crash', () => {
  const empty = buildIndex({ ...payload, files: [], modules: [], symbols: { label: [], kind: [], module: [], file: [], start: [], end: [] }, edges: [], includes: [] });
  assert.equal(empty.nodes.length, 0);
  assert.deepEqual(empty.uses('x'), []);
});

console.log(`${passed} checks passed`);
