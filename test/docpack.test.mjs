/** Guardado compacto en el navegador: ida y vuelta sin pérdida. node test/docpack.test.mjs */
import assert from 'node:assert/strict';
import { packDoc, unpackDoc, packNodes, unpackNodes } from '../src/io/docPack.js';
import { newDocument, makeVectorLayer } from '../src/doc.js';
import { defaultStyle } from '../src/style.js';

let n = 0;
const eq = (a, b, m) => (assert.deepStrictEqual(a, b, m), n++);
const N = (x, y, extra = {}) => ({ x, y, hIn: null, hOut: null, smooth: false, ...extra });
const ring = [N(0.1, 7300000.123456789), N(5, 5, { hIn: { x: 1, y: 2 }, smooth: true }), N(-3, 1e-9, { hOut: { x: 0, y: -0 }, frozen: true }), { x: 1, y: 2 }, { x: 3, y: 4, hIn: null }];
eq(packNodes(ring) instanceof Float64Array, true);
eq(unpackNodes(packNodes(ring)), ring, 'nodos');
for (const odd of [{ otro: 1 }, { hIn: { x: 1, y: 2, z: 3 } }, { smooth: undefined }, { frozen: false }, { x: '1' }]) {
  const r = [...ring, N(1, 1, odd)];
  eq(packNodes(r), r, 'lo que no cabe queda igual');
}

const st = () => ({ ...defaultStyle(), fill: '#abcdef' });
const path = (id, extra = {}) => ({ id, type: 'path', closed: true, nodes: ring, holes: [ring.slice(0, 3)], attrs: { a: 1 }, style: st(), ...extra });
const doc = newDocument();
doc.layers = [doc.layers[0], makeVectorLayer('x', { items: [path('a'), path('b', { style: { ...st(), raro: undefined } }), { id: 'g', type: 'group', children: [path('c'), { id: 't', type: 'text', x: 1, y: 2, text: 'hola', runs: [{ from: 0, to: 2, bold: true }], style: st() }] }, { id: 'p', type: 'point', x: 1, y: 2, style: st() }] })];
const before = structuredClone(doc);
const rec = structuredClone(packDoc(doc)); // lo mismo que hace IndexedDB
eq(unpackDoc(rec), doc, 'documento');
eq(doc, before, 'no modifica el original');
eq(rec.layers[1].items[0].style === rec.layers[1].items[3].style, true, 'estilos iguales compartidos');
eq(unpackDoc(doc), doc, 'documento sin empaquetar (versión anterior)');
eq(unpackDoc(undefined), undefined);
console.log(`${n} comprobaciones OK`);
