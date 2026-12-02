// Flows: the sequence diagrams of the overview.
//
// In CodeAtlas a flow is walked greedily from every `main`, always stepping to the dependency
// with the most road ahead (frontend/src/views/flows.ts). On llama.cpp that walk goes from the
// option parser into the logger and stops there: true, and of no use to a reader. So here the
// two ends of a flow are chosen by hand (probes/atlas-explain/project.py), and what the
// original guarantees is kept: every arrow between the ends is an edge that was measured, the
// shortest chain of them, found by the build and stored in explanations.json. A flow whose ends
// nothing connects is dropped there, not drawn with a gap.

import type { GraphIndex, GraphNode } from './graph';

export interface WrittenFlow {
  title: string;
  note: string;
  /** definitions, in order; `via` is the kind of the edge that leads to this one */
  steps: { id: string; via?: string }[];
}

export interface FlowHop {
  fromModule: string;
  toModule: string;
  /** the definition this hop lands on */
  node: GraphNode;
  via: string;
}

export interface Flow {
  title: string;
  note: string;
  /** where the flow starts */
  start: GraphNode;
  startModule: string;
  hops: FlowHop[];
  /** the modules it passes, in the order they first appear: the columns of its diagram */
  modules: string[];
}

/** A stored flow, resolved against the graph. Null when a step is not in this graph (the two
 *  files were built from different runs): better no diagram than one with a hole. */
export function resolveFlow(index: GraphIndex, written: WrittenFlow): Flow | null {
  const nodes: GraphNode[] = [];
  for (const step of written.steps) {
    const node = index.node(step.id);
    if (!node) return null;
    nodes.push(node);
  }
  const moduleOf = (node: GraphNode) => index.fileOf(node.id)?.label;
  const start = nodes[0];
  const startModule = start ? moduleOf(start) : undefined;
  if (!start || !startModule) return null;

  const modules = [startModule];
  const hops: FlowHop[] = [];
  let current = startModule;
  for (let i = 1; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    const toModule = moduleOf(node);
    if (!toModule) return null;
    if (!modules.includes(toModule)) modules.push(toModule);
    hops.push({ fromModule: current, toModule, node, via: written.steps[i]!.via ?? 'uses' });
    current = toModule;
  }
  return { title: written.title, note: written.note, start, startModule, hops, modules };
}
