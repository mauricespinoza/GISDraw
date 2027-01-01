/** Aristas de discordancia: geometría, edición y transformaciones (sin navegador). */
import { expandWaves, edgeWave, hasWave, setEdgeWave, sideSegments, wavePartner, waveRuns } from '../src/waveEdge.js';
import { makeNode, makePath, makeRectPath, flattenShape, hullBox, measure, nearestOnPath, reflectShape, rotateShape, scaleSizes, shapeBBox, splitNodes, translateShape, cloneShape } from '../src/vector.js';
import { defaultStyle, pathToSvg, shapeD } from '../src/style.js';
import { reverseNodes } from '../src/ops.js';
import { nodeInto } from '../src/tidy.js';
import { georefShape } from '../src/vectorGeoref.js';
import { packNodes, unpackNodes } from '../src/io/docPack.js';
import { newDocument, addLayer, addShapes, makeVectorLayer, allTopShapes } from '../src/doc.js';

let fails = 0;
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  ok   ${name}`);
  else { fails++; console.log(`  FAIL ${name} ${extra}`); }
};
const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const X = 500000;
const Y = 7400000;
const W = { amp: 5, len: 20, c: 0 };
const rect = () => makeRectPath(X, Y, X + 100, Y + 50, defaultStyle());
const top = (s) => flattenShape(s, 0.01)[0].pts.filter((p) => p[1] > Y + 25);
/** ¿Las dos curvas son la misma? (cada punto de una está sobre la otra, a menos de 1 mm en 100 m) */
const match = (a, b) => a.length > 50 && [[a, b], [b, a]].every(([p, q]) => p.every((u) => q.some((v) => Math.hypot(u[0] - v[0], u[1] - v[1]) < 1e-3)));

console.log('== geometría ==');
{
  const r = rect();
  ok('sin ondas, los mismos nodos', expandWaves(r.nodes, true) === r.nodes);
  const t = setEdgeWave(r, 't', W);
  const b = setEdgeWave(t, 'b', { ...W, c: -1 });
  ok('no agrega nodos', b.nodes.length === 4 && edgeWave(b, 't').c === 0 && edgeWave(b, 'b').c === -1);
  const box = shapeBBox(t);
  ok('el techo sube y baja la amplitud', near(box.y + box.h, Y + 55, 0.01) && near(box.y, Y), JSON.stringify(box));
  ok('los lados no cambian', near(box.x, X, 1e-6) && near(box.w, 100, 1e-6));
  const h = hullBox(t);
  ok('la caja rápida contiene la onda', h[3] >= Y + 55 - 0.01 && h[3] < Y + 57);
  ok('ida y vuelta: área igual con onda simétrica', near(measure(t).area, 5000, 1), measure(t).area);
  const up = measure(setEdgeWave(r, 't', { ...W, c: 1 })).area;
  const dn = measure(setEdgeWave(r, 't', { ...W, c: -1 })).area;
  ok('cóncava hacia arriba quita área al techo; hacia abajo, agrega', near(up, 5000 - 750, 2) && near(dn, 5000 + 750, 2), `${up} ${dn}`);
  const maxima = (c) => {
    const p = top(setEdgeWave(r, 't', { ...W, c })).sort((a, q) => a[0] - q[0]);
    return p.filter((q, i) => i && i < p.length - 1 && q[1] > p[i - 1][1] && q[1] >= p[i + 1][1]).length;
  };
  ok('cinco ondas en 100 m con 20 m por onda', maxima(0) === 5 && maxima(1) === 4 && maxima(-1) === 5, `${maxima(0)} ${maxima(1)}`);
  const pen = makePath([makeNode(X, Y), makeNode(X + 100, Y), makeNode(X + 90, Y + 50), makeNode(X + 40, Y + 60), makeNode(X + 10, Y + 50)], { closed: true });
  ok('techo de varios tramos', sideSegments(pen.nodes, 't').join() === '2,3' && sideSegments(pen.nodes, 'b').join() === '0');
  const cw = { ...pen, nodes: reverseNodes(pen.nodes, true) };
  ok('no importa el sentido del polígono', sideSegments(cw.nodes, 't').length === 2 && sideSegments(cw.nodes, 'b').length === 1);
  const d = shapeD(t, (x, y) => [x - X, Y - y]);
  ok('el dibujo sale con curvas', (d.match(/C/g) || []).length === 40 && !/NaN/.test(d));
  const ctx = { P: (x, y) => [x - X, Y + 60 - y], mmToPx: 1, ptToPx: 1, viewW: 200, viewH: 200, defs: [], uid: 'u' };
  const svg = pathToSvg({ ...t, style: { ...defaultStyle(), fill: '#ffcc00', pattern: 'dots' } }, ctx);
  const ds = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  ok('relleno, trama y contorno usan la misma curva', ds.length >= 3 && new Set(ds).size === 1 && ds[0].includes('C'));
}

console.log('== cajas vecinas ==');
for (const c of [0, 0.6, 1, -1]) {
  const below = setEdgeWave(rect(), 't', { ...W, c });
  const above = setEdgeWave(makeRectPath(X, Y + 50, X + 100, Y + 90, defaultStyle()), 'b', { ...W, c });
  ok(`techo de una = base de la otra (c = ${c})`, match(top(below), flattenShape(above, 0.01)[0].pts.filter((p) => p[1] < Y + 75)));
}

console.log('== vértices ==');
{
  const s = setEdgeWave(rect(), 't', W); // nodos: 0 abajo-izq, 1 abajo-der, 2 arriba-der, 3 arriba-izq
  ok('los dos extremos van juntos', wavePartner(s.nodes, true, 2) === 3 && wavePartner(s.nodes, true, 3) === 2);
  ok('los de la arista recta, no', wavePartner(s.nodes, true, 0) === -1 && wavePartner(s.nodes, true, 1) === -1);
  const both = setEdgeWave(s, 'b', W);
  ok('cada arista con la suya', wavePartner(both.nodes, true, 0) === 1 && wavePartner(both.nodes, true, 2) === 3);
  const near2 = nearestOnPath(s.nodes, true, { x: X + 50, y: Y + 54 });
  ok('tocar la cresta es tocar la arista', near2.segIndex === 2 && near2.dist < 1e-9);
  const split = { ...s, nodes: splitNodes(s.nodes, true, 2, 0.5) };
  ok('con un nodo agregado se mueven solos', split.nodes.every((_, i) => wavePartner(split.nodes, true, i) === -1));
  ok('y sigue siendo una sola onda', waveRuns(split.nodes, true).length === 1 && waveRuns(split.nodes, true)[0].count === 2);
  ok('sin cambiar la curva', match(top(split), top(s)));
  const back = { ...s, nodes: split.nodes.filter((_, i) => i !== 3) };
  ok('al borrar el nodo vuelven a ir juntos', wavePartner(back.nodes, true, 2) === 3);
  const r = { ...s, nodes: [...s.nodes.slice(3), ...s.nodes.slice(0, 3)] };
  ok('no importa dónde empieza el anillo', match(top(r), top(s)) && wavePartner(r.nodes, true, 0) === 3);
  const rs = { ...split, nodes: [...split.nodes.slice(3), ...split.nodes.slice(0, 3)] };
  ok('ni si la onda pasa por el nodo 0', match(top(rs), top(s)));
  const inv = { ...s, nodes: reverseNodes(s.nodes, true) };
  ok('invertir el sentido no cambia nada', match(top(inv), top(s)));
  ok('quitar la onda', !hasWave(setEdgeWave(s, 't', null).nodes));
  // otra caja que se apoya en la mitad del techo no le mete un nodo
  const l = makeVectorLayer('A');
  const doc = addShapes(addLayer(newDocument(), l), l.id, [s, rect()]);
  const res = nodeInto(doc, [{ x: X + 50, y: Y + 50 }], { tol: 0.1 });
  const got = allTopShapes(res.doc).map((x) => x.shape.nodes.length);
  ok('Move Joined no agrega nodos a la discordancia', got.join() === '4,5', got.join());
}

console.log('== transformaciones ==');
{
  const s = setEdgeWave(rect(), 't', { ...W, c: 1 });
  const o = { x: X + 50, y: Y + 25 };
  const c = (q) => edgeWave(q, 't').c;
  ok('mover no cambia la onda', c(translateShape(s, 10, 20)) === 1);
  ok('girar media vuelta', c(rotateShape(s, o, 180)) === -1);
  ok('girar poco', c(rotateShape(s, o, 30)) === 1);
  ok('reflejar arriba ↔ abajo', c(reflectShape(s, o, 0)) === -1);
  ok('reflejar izquierda ↔ derecha', c(reflectShape(s, o, 90)) === 1);
  const turned = rotateShape(s, o, 180);
  ok('media vuelta: la misma figura girada', match(flattenShape(turned, 0.01)[0].pts, flattenShape(s, 0.01)[0].pts.map(([x, y]) => [2 * o.x - x, 2 * o.y - y])));
  const k = edgeWave(scaleSizes(s, 2), 't');
  ok('escalar los tamaños escala la onda', k.amp === 10 && k.len === 40);
  const g = edgeWave(georefShape(s, ([x, y]) => [3 * x, 3 * y]), 't');
  ok('georreferenciar lleva la onda a la escala del lugar', near(g.amp, 15, 1e-4) && near(g.len, 60, 1e-4));
  ok('copiar conserva la onda', edgeWave(cloneShape(s), 't').amp === 5);
  ok('el guardado automático no la pierde', JSON.stringify(unpackNodes(packNodes(s.nodes))) === JSON.stringify(s.nodes));
}

console.log(fails ? `\n${fails} FALLOS` : '\nTodo en orden');
process.exit(fails ? 1 : 0);
