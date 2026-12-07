/**
 * Forma compuesta: agrupar varias formas en un objeto cuyo halo envuelve el
 * contorno del conjunto (la unión), no cada forma por separado.
 *
 *   node test/compound.test.mjs
 */

import { createRequire } from 'node:module';
import { group, ungroup, transformShapes } from '../src/ops.js';
import { compoundHaloRings, compoundUnion } from '../src/compound.js';
import { makeNode, makePath, makeRectPath, scaleSizes } from '../src/vector.js';
import { defaultStyle, shapeToSvg } from '../src/style.js';
import { newDocument, addShapes } from '../src/doc.js';

globalThis.jsts = createRequire(import.meta.url)('../vendor/jsts.min.js');
const J = globalThis.jsts;

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

const base = newDocument();
const layerId = base.activeLayerId;
const items = (doc) => doc.layers.find((l) => l.id === layerId).items;
const noStroke = { ...defaultStyle(), fill: '#aabbcc', stroke: 'none' };
const a = makeRectPath(0, 0, 100, 100, noStroke);
const b = makeRectPath(50, 50, 150, 150, { ...noStroke, casing: true, casingColor: '#ff0000', casingWidth: 0.4 });
const doc0 = addShapes(base, layerId, [a, b]);

// agrupar como forma compuesta
const r = group(doc0, new Set([a.id, b.id]), { compound: true });
ok(r.id, 'crea el grupo');
const g = items(r.doc).find((s) => s.id === r.id);
ok(items(r.doc).length === 1 && g.type === 'group' && g.compound, 'queda un solo objeto, compuesto');
ok(g.halo && g.haloColor === '#ff0000' && g.haloWidth === 0.4, 'toma el halo que traía un hijo');
ok(g.children.every((c) => !c.style.casing), 'los hijos pierden su halo propio');

// el halo es la banda alrededor de la unión
const mmToM = 10; // 1 mm de papel = 10 m (1:10 000)
const u = compoundUnion(J, g, mmToM);
ok(Math.abs(u.getArea() - (2 * 100 * 100 - 50 * 50)) < 1e-6, 'unión de los dos cuadrados');
const rings = compoundHaloRings(J, g, mmToM);
const gf = new J.geom.GeometryFactory();
const poly = (pts) => gf.createPolygon(gf.createLinearRing(pts.map(([x, y]) => new J.geom.Coordinate(x, y))), []);
ok(rings.length === 2, `banda con un anillo exterior y uno interior (${rings.length})`);
const outer = poly(rings[0]);
const inner = poly(rings[1]);
const bandArea = outer.getArea() - inner.getArea();
const w = 0.4 * mmToM;
const perim = u.getLength();
ok(Math.abs(bandArea - perim * w) / (perim * w) < 0.05, `área de la banda ≈ perímetro × ancho (${bandArea.toFixed(1)} vs ${(perim * w).toFixed(1)})`);
ok(Math.abs(inner.getArea() - u.getArea()) < 1e-6, 'el borde interior de la banda es el contorno de la unión');
// la esquina interna (50,50) de b dentro de a no tiene halo: está dentro de la unión
ok(!outer.difference(inner).contains(gf.createPoint(new J.geom.Coordinate(50, 52))), 'sin halo en el cruce interior');

// en SVG: un path del halo por debajo de las formas
const ctx = { P: (x, y) => [x, -y], mmToPx: mmToM, ptToPx: mmToM * 0.352778, viewW: 1000, viewH: 1000, defs: [], uid: 't_', flatTol: 0.05 };
const svg = shapeToSvg(g, ctx);
const iHalo = svg.indexOf('data-halo="compound"');
ok(iHalo > 0 && iHalo < svg.indexOf(`data-id="${a.id}"`), 'el halo va antes (debajo) de las formas');
ok((svg.match(/data-halo/g) || []).length === 1, 'un solo halo');
ok(!shapeToSvg({ ...g, halo: false }, ctx).includes('data-halo'), 'sin halo si se apaga');

// una línea con trazo cuenta por su ancho
const ln = makePath([makeNode(200, 0), makeNode(300, 0)], { style: { ...defaultStyle(), strokeWidth: 1 } });
const doc1 = addShapes(base, layerId, [a, ln]);
const r1 = group(doc1, new Set([a.id, ln.id]), { compound: true });
const g1 = items(r1.doc).find((s) => s.id === r1.id);
const u1 = compoundUnion(J, g1, mmToM);
ok(Math.abs(u1.getArea() - (100 * 100 + 100 * 10 + Math.PI * 25)) < 5, `la línea suma su trazo (${u1.getArea().toFixed(1)})`);

// escalar tamaños escala el halo; mover lo mueve todo junto
ok(scaleSizes(g, 2).haloWidth === 0.8, 'escalar tamaños escala el halo');
const moved = transformShapes(r.doc, new Set([g.id]), { dx: 10, dy: 0 });
ok(items(moved)[0].children[0].nodes[0].x === 10 && items(moved)[0].compound, 'mover mueve las formas del conjunto y sigue compuesta');

// liberar: vuelven las formas originales
const back = ungroup(r.doc, new Set([g.id]));
ok(items(back.doc).length === 2 && back.ids.has(a.id) && back.ids.has(b.id), 'liberar devuelve las dos formas');

console.log(`${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
