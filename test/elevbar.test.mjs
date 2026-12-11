/**
 * Paleta «Elevación» y barra de elevación del layout.
 *
 *   node test/elevbar.test.mjs
 */

import { PALETTES, paletteStops } from '../src/raster/hillshade.js';
import { composeLayout, defaultLayout, elevationLegend } from '../src/layout/compose.js';
import { makeRasterLayer, newDocument } from '../src/doc.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

ok(PALETTES.elevation && PALETTES.elevation.stops.length >= 5, 'existe la paleta elevation');
const st = paletteStops('elevation', 0, 6000);
ok(st.length === 17 && st[0][0] === 0 && st[16][0] === 1, '17 paradas de 0 a 1');
ok(st[16][1] === '#ffffff', 'la cima es blanca');
ok(/^#[0-9a-f]{6}$/.test(st[5][1]), 'colores en hex');

const doc = newDocument();
ok(elevationLegend(doc) === null, 'sin relieve no hay barra');
const hs = makeRasterLayer('hillshade', 'Relieve', { palette: 'elevation', rangeMode: 'manual', min: 0, max: 6140 });
doc.layers = [...doc.layers, hs];
const e = elevationLegend(doc);
ok(e && e.min === 0 && e.max === 6140, 'rango manual de la capa');
const ranges = Object.assign([], { ranges: { [hs.id]: { min: 120, max: 5000 } } });
ok(elevationLegend(doc, ranges).max === 5000, 'el rango con que se pintó la lámina manda');
ok(elevationLegend({ ...doc, layers: doc.layers.map((l) => (l.id === hs.id ? { ...l, visible: false } : l)) }) === null, 'relieve oculto: sin barra');

const L = { ...defaultLayout(doc, null), legend: false, elevbar: true, elevbarTitle: 'Elevation m a.s.l.' };
const out = composeLayout(doc, L, []);
ok(out.svg.includes('data-el="elevbar"'), 'la barra es un elemento del layout');
ok(out.svg.includes('elevbar_grad') && out.svg.includes('Elevation m a.s.l.'), 'degradado y título');
ok(/>6\D?140</.test(out.svg), 'cota máxima (con separador de miles)');
ok(!composeLayout(doc, { ...L, elevbar: false }, []).svg.includes('elevbar'), 'desactivada no sale');
const side = composeLayout(doc, { ...L, legend: true }, []);
ok(side.svg.includes('data-el="elevbar"'), 'también con columna lateral');

console.log(`elevbar: ${pass} ok, ${fail} fallos`);
if (fail) process.exit(1);
