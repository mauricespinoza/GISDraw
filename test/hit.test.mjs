/**
 * Área de selección: solo lo visible, con un margen mínimo.
 *
 *   node test/hit.test.mjs
 */

import { HIT_TOL, shapeDistance, shapesInBox } from '../src/hit.js';
import { makeVectorLayer } from '../src/doc.js';
import { makeNode, makePath, makeRectPath, makeGroup, makeText } from '../src/vector.js';
import { defaultStyle } from '../src/style.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

// vista: 1 m = 1 px, y hacia abajo; 1 mm de papel = 4 px
const view = { mpp: 1, toScreen: (x, y) => [x, -y] };
const units = { mmToPx: 4 };
const st = (o) => ({ ...defaultStyle(), ...o });
const d = (s, x, y) => shapeDistance(s, [x, y], view, units);

ok(HIT_TOL.mouse <= 2 && HIT_TOL.pen <= 3 && HIT_TOL.touch <= 6, 'márgenes mínimos');

// línea de 1 mm (4 px): el borde visible está a 2 px del eje
const line = makePath([makeNode(0, 0), makeNode(100, 0)], { style: st({ stroke: '#000', strokeWidth: 1 }) });
ok(d(line, 50, 0) === 0 && d(line, 50, 2) === 0, 'tocar el trazo visible');
ok(Math.abs(d(line, 50, 5) - 3) < 1e-9, 'distancia desde el borde del trazo');

// trazo sin color: el grosor no cuenta
const noStroke = makeRectPath(0, -50, 50, 0, st({ stroke: 'none', strokeWidth: 10, fill: '#f00', fillOpacity: 1 }));
ok(d(noStroke, 25, 25) === 0, 'dentro del relleno');
ok(Math.abs(d(noStroke, 55, 25) - 5) < 1e-9, 'un trazo invisible no ensancha el área');

// sin trazo ni relleno visibles: no se elige tocando
const ghost = makeRectPath(0, -50, 50, 0, st({ stroke: 'none', fill: 'none' }));
ok(d(ghost, 0, 25) === Infinity, 'forma invisible no se elige');
const transp = makePath([makeNode(0, 0), makeNode(100, 0)], { style: st({ stroke: '#000', strokeOpacity: 0 }) });
ok(d(transp, 50, 0) === Infinity, 'trazo de opacidad 0 no se elige');

// un grupo con un rectángulo invisible grande (típico de Illustrator) solo se elige por lo visible
const g = makeGroup([makeRectPath(-500, -500, 500, 500, st({ stroke: 'none', fill: 'none' })), line]);
ok(d(g, 300, 300) > 100 && d(g, 50, 0) === 0, 'grupo: lo invisible no amplía el área');

// trama sin relleno: cuenta como relleno
const pat = makeRectPath(0, -50, 50, 0, st({ stroke: 'none', fill: 'none', pattern: 'sandstone' }));
ok(d(pat, 25, 25) === 0, 'trama visible se elige');

// marco de selección: solo lo que su geometría real toca
{
  const diag = makePath([makeNode(0, 0), makeNode(100, 100)], { style: st({ stroke: '#000' }) });
  const ring = makeRectPath(200, 0, 300, 100, st({ stroke: '#000', fill: 'none' }));
  const solid = makeRectPath(400, 0, 500, 100, st({ stroke: '#000', fill: '#f00', fillOpacity: 1 }));
  const txt = makeText(600, 50, 'Hola', st({ fill: '#000' }), 10);
  const g = makeGroup([makePath([makeNode(700, 0), makeNode(800, 100)], { style: st({ stroke: '#000' }) })]);
  const doc = { layers: [{ ...makeVectorLayer('A'), items: [diag, ring, solid, txt, g] }] };
  const est = { mmToM: 1, ptToM: 1, mpp: 1 };
  const sel = (x, y, w, h, o) => shapesInBox(doc, { x, y, w, h }, est, o);
  ok(!sel(70, 0, 20, 20).includes(diag.id), 'línea diagonal: su caja se toca pero la línea no → no se elige');
  ok(sel(45, 45, 10, 10).includes(diag.id), 'línea diagonal: el marco la cruza → se elige');
  ok(!sel(240, 40, 20, 20).includes(ring.id), 'dentro de un contorno sin relleno → no se elige');
  ok(sel(440, 40, 20, 20).includes(solid.id), 'dentro de un polígono relleno → se elige');
  ok(sel(195, 40, 10, 10).includes(ring.id), 'cruza el borde → se elige');
  ok(sel(605, 45, 5, 5).includes(txt.id) && !sel(560, 45, 20, 5).includes(txt.id), 'texto: solo su caja real');
  ok(!sel(770, 0, 20, 20).includes(g.id) && sel(745, 45, 10, 10).includes(g.id), 'grupo: por la geometría de sus elementos');
  ok(sel(-10, -10, 120, 120, { contain: true }).includes(diag.id) && !sel(-10, -10, 60, 60, { contain: true }).includes(diag.id), 'Alt: contener entero');
}

console.log(`${pass} OK, ${fail} fallos`);
if (fail) process.exit(1);
