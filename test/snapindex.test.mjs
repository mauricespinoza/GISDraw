/** Índice de snapping con segmentos reemplazados = índice rehecho. node test/snapindex.test.mjs */
import assert from 'node:assert/strict';
import { SnapIndex, buildGraph } from '../src/snapping.js';

let seed = 3;
const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const line = () => Array.from({ length: 12 }, () => [R() * 500, R() * 500]);
const shapes = Array.from({ length: 40 }, line);
shapes[7] = shapes[3].slice(); // vértices compartidos: a igual distancia manda el orden
const build = (list) => {
  const idx = new SnapIndex(64);
  const spans = list.map((pts, i) => {
    idx.order = i;
    const from = idx.segments.length;
    idx.addPolyline(pts, false, { id: i });
    return [from, idx.segments.length];
  });
  return { idx, spans };
};
const a = build(shapes);
const next = shapes.slice();
let idx = a.idx;
for (const i of [3, 20, 39]) {
  next[i] = line();
  idx = idx.fork();
  idx.drop(...a.spans[i]);
  idx.order = i;
  idx.addPolyline(next[i], false, { id: i });
}
const b = build(next).idx;
let n = 0;
for (let k = 0; k < 2000; k++) {
  const p = k % 3 ? [R() * 500, R() * 500] : next[k % 40][k % 12];
  const [x, y] = [idx.query(p, 10), b.query(p, 10)];
  assert.deepStrictEqual(x && [x.type, x.point, x.distSq, x.meta.id], y && [y.type, y.point, y.distSq, y.meta.id]);
  n++;
}
const edges = (g) => [...g.values()].reduce((s, v) => s + v.edges.length, 0);
// sin fusión de vértices el grafo es el mismo; con tolerancia depende del orden, y por eso el Trace rehace el índice (editor.traceFor)
assert.equal(edges(buildGraph(idx)), edges(buildGraph(b)));
console.log(`${n + 1} comprobaciones OK`);
