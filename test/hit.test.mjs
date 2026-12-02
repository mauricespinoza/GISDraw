/**
 * Área de selección: solo lo visible, con un margen mínimo.
 *
 *   node test/hit.test.mjs
 */

import { HIT_TOL, shapeDistance } from '../src/hit.js';
import { makeNode, makePath, makeRectPath, makeGroup } from '../src/vector.js';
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

console.log(`${pass} OK, ${fail} fallos`);
if (fail) process.exit(1);
