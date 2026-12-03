import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../assets/graph.js';
import { diffGraphs, edgeKey, parseEdgeKey, edgeKeys } from '../assets/diff.js';

const mod = id => ({ id, name: id, categories: [], cxxstd: '11' });
const graph = (ids, edges) => buildGraph({ modules: ids.map(mod), edges: edges.map(([from, to, kind = 'lib']) => ({ from, to, kind })) });
const sorted = set => [...set].sort();

test('edgeKey is kind-aware and parseEdgeKey inverts it', () => {
  assert.equal(edgeKey('lib', 'asio', 'system'), 'lib:asio>system');
  assert.notEqual(edgeKey('lib', 'a', 'b'), edgeKey('test', 'a', 'b'));
  assert.deepEqual(parseEdgeKey('test:numeric~conversion>core'), { kind: 'test', from: 'numeric~conversion', to: 'core' });
});

test('edgeKeys lists every kind of edge', () => {
  const g = graph(['a', 'b'], [['a', 'b'], ['a', 'b', 'test'], ['b', 'a', 'example']]);
  assert.deepEqual(sorted(edgeKeys(g)), ['example:b>a', 'lib:a>b', 'test:a>b']);
});

test('identical graphs differ in nothing', () => {
  const a = graph(['a', 'b'], [['a', 'b']]);
  const d = diffGraphs(a, graph(['b', 'a'], [['a', 'b']]));
  assert.deepEqual([d.addedNodes.size, d.removedNodes.size, d.addedEdges.size, d.removedEdges.size], [0, 0, 0, 0]);
  assert.deepEqual(sorted(d.keptNodes), ['a', 'b']);
});

test('added and removed libraries, with the edges that touch them', () => {
  // 1.77 -> develop: capy is new (and needs core), old is gone (core needed it)
  const from = graph(['core', 'old', 'url'], [['old', 'core'], ['url', 'core']]);
  const to = graph(['capy', 'core', 'url'], [['capy', 'core'], ['url', 'core']]);
  const d = diffGraphs(from, to);
  assert.deepEqual(sorted(d.addedNodes), ['capy']);
  assert.deepEqual(sorted(d.removedNodes), ['old']);
  assert.deepEqual(sorted(d.keptNodes), ['core', 'url']);
  assert.deepEqual(sorted(d.addedEdges), ['lib:capy>core']);
  assert.deepEqual(sorted(d.removedEdges), ['lib:old>core']);
});

test('edges between libraries both versions have: added, removed, kept', () => {
  const from = graph(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']]);
  const to = graph(['a', 'b', 'c'], [['a', 'b'], ['a', 'c']]);
  const d = diffGraphs(from, to);
  assert.deepEqual(sorted(d.addedEdges), ['lib:a>c']);
  assert.deepEqual(sorted(d.removedEdges), ['lib:b>c']);
  assert.equal(d.addedNodes.size + d.removedNodes.size, 0);
});

test('a direction change is a removed edge plus an added edge', () => {
  const d = diffGraphs(graph(['a', 'b'], [['a', 'b']]), graph(['a', 'b'], [['b', 'a']]));
  assert.deepEqual(sorted(d.addedEdges), ['lib:b>a']);
  assert.deepEqual(sorted(d.removedEdges), ['lib:a>b']);
});

test('kind-aware: a test edge is not the lib edge between the same libraries', () => {
  const from = graph(['a', 'b'], [['a', 'b']]);
  const to = graph(['a', 'b'], [['a', 'b'], ['a', 'b', 'test']]);
  const d = diffGraphs(from, to);
  assert.deepEqual(sorted(d.addedEdges), ['test:a>b']);
  assert.equal(d.removedEdges.size, 0);
  const back = diffGraphs(to, from);
  assert.deepEqual(sorted(back.removedEdges), ['test:a>b']);
  const swapped = diffGraphs(graph(['a', 'b'], [['a', 'b']]), graph(['a', 'b'], [['a', 'b', 'example']]));
  assert.deepEqual(sorted(swapped.addedEdges), ['example:a>b']);
  assert.deepEqual(sorted(swapped.removedEdges), ['lib:a>b']);
});

test('the diff is symmetric: added one way is removed the other', () => {
  const a = graph(['a', 'b'], [['a', 'b']]);
  const b = graph(['b', 'c'], [['c', 'b']]);
  const fwd = diffGraphs(a, b);
  const rev = diffGraphs(b, a);
  assert.deepEqual(sorted(fwd.addedNodes), sorted(rev.removedNodes));
  assert.deepEqual(sorted(fwd.removedNodes), sorted(rev.addedNodes));
  assert.deepEqual(sorted(fwd.addedEdges), sorted(rev.removedEdges));
  assert.deepEqual(sorted(fwd.removedEdges), sorted(rev.addedEdges));
});
