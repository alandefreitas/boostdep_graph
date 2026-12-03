// Difference between two graphs from buildGraph(): which libraries and which dependency edges one has and the other lacks.
// Pure (no DOM), so it is testable in Node. Used to animate and highlight a Boost version switch.

/** Key of an edge, aware of its kind: "lib:asio>system", "test:asio>system". */
export function edgeKey(kind, from, to) {
  return `${kind}:${from}>${to}`;
}

/** Split an edge key back into its parts. */
export function parseEdgeKey(key) {
  const colon = key.indexOf(':');
  const gt = key.indexOf('>', colon);
  return { kind: key.slice(0, colon), from: key.slice(colon + 1, gt), to: key.slice(gt + 1) };
}

/** Every edge key of a graph, over all kinds. */
export function edgeKeys(g) {
  const keys = new Set();
  for (const [from, kinds] of g.out) {
    for (const [kind, targets] of Object.entries(kinds)) {
      for (const to of targets) keys.add(edgeKey(kind, from, to));
    }
  }
  return keys;
}

/**
 * What changes going from graph `a` (shown now) to graph `b` (target).
 * Nodes are libraries by id. An edge counts as the same only with the same kind, source and target, so a `test` edge
 * between two libraries is a different edge from their `lib` edge. Edges touching an added or removed library are
 * added or removed too.
 * @returns {{addedNodes: Set<string>, removedNodes: Set<string>, keptNodes: Set<string>, addedEdges: Set<string>, removedEdges: Set<string>}}
 */
export function diffGraphs(a, b) {
  const addedNodes = new Set();
  const removedNodes = new Set();
  const keptNodes = new Set();
  for (const id of b.modules.keys()) (a.modules.has(id) ? keptNodes : addedNodes).add(id);
  for (const id of a.modules.keys()) if (!b.modules.has(id)) removedNodes.add(id);
  const before = edgeKeys(a);
  const after = edgeKeys(b);
  const addedEdges = new Set([...after].filter(k => !before.has(k)));
  const removedEdges = new Set([...before].filter(k => !after.has(k)));
  return { addedNodes, removedNodes, keptNodes, addedEdges, removedEdges };
}
