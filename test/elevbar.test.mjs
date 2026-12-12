/**
 * Paleta «Elevación» y barra de elevación del layout.
 *
 *   node test/elevbar.test.mjs
 */

import { PALETTES, compose, customFrom, hexRgb, paletteDef, paletteLUT, paletteStops, rgbHex } from '../src/raster/hillshade.js';
import { composeLayout, defaultLayout, elevationLegend, elevBarSvg, scaleBarHeight, scaleBarSpec, scaleBarSpecFor, scaleBarSvg } from '../src/layout/compose.js';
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

// norte sin fondo por defecto
const nb = (o) => composeLayout(doc, { ...L, ...o }, []).svg.match(/data-el="north"[^]*?<\/g><\/g>/)?.[0] || '';
ok(nb({}).includes('<path') && !nb({}).includes('<rect'), 'el norte va sin placa por defecto');
ok(nb({ northBg: true }).includes('<rect'), 'con northBg lleva placa blanca');

// paleta personalizada
const cp = { abs: false, stops: [[1, 255, 0, 0], [0, 0, 0, 255]] };
ok(paletteDef('custom', cp).stops[0][0] === 0, 'paradas ordenadas por posición');
const lut = paletteLUT('custom', 0, 100, false, cp);
ok(lut.lut[0] === 0 && lut.lut[2] === 255 && lut.lut[(lut.N - 1) * 3] === 255, 'azul abajo, rojo arriba');
const abs = paletteLUT('custom', 0, 100, false, { abs: true, stops: [[0, 0, 0, 0], [50, 255, 255, 255]] });
ok(abs.lut[(lut.N - 1) * 3] === 255, 'en metros: sobre 50 m ya es blanco');
ok(paletteDef('custom', null).stops.length === 0, 'personalizada vacía = sin paleta');
const copy = customFrom('elevation');
ok(copy.stops.length === PALETTES.elevation.stops.length && copy.stops[0] !== PALETTES.elevation.stops[0], 'copia editable sin compartir arreglos');
ok(rgbHex(...hexRgb('#1f6fb2')) === '#1f6fb2', 'hex ↔ rgb');
const px = compose(new Float32Array([0, 100]), null, 2, 1, { palette: 'custom', customPalette: cp, paletteOpacity: 1, paletteBlend: 'normal' }, { min: 0, max: 100 });
ok(px[2] === 255 && px[4] === 255 && px[6] === 0, 'el relieve se pinta con la paleta personalizada');
const doc2 = newDocument();
doc2.layers = [...doc2.layers, makeRasterLayer('hillshade', 'R', { palette: 'custom', customPalette: cp, min: 0, max: 10 })];
const e2 = elevationLegend(doc2);
ok(e2 && e2.gradient.includes('#0000ff') && e2.gradient.includes('#ff0000'), 'la barra de elevación usa la paleta personalizada');

// tramos fijos de la escala gráfica
ok(scaleBarSpec(3520000, 80).parts === 5, 'tramos automáticos sin cambios');
const two = scaleBarSpec(3520000, 80, 2);
ok(two.parts === 2 && two.totalM === scaleBarSpec(3520000, 80).totalM, 'dos tramos con el mismo largo total');
ok((scaleBarSvg({ scale: 3520000, scaleParts: 2 }, 0, 0, 80, 'Arial').match(/<rect/g) || []).length === 2, 'la barra dibuja dos tramos');
ok(!scaleBarSvg({ scale: 3520000 }, 0, 0, 80, 'Arial').includes('stroke="#fff"'), 'sin halo por defecto');
// divisiones por defecto, alto y tamaño que recalcula la distancia
ok((scaleBarSvg({ scale: 3520000 }, 0, 0, 80, 'Arial').match(/<rect/g) || []).length === 2, 'por defecto dos bloques negro/blanco');
ok((scaleBarSvg({ scale: 3520000, scaleParts: 4 }, 0, 0, 80, 'Arial').match(/<rect/g) || []).length === 4, 'divisiones elegidas');
ok(scaleBarSvg({ scale: 100000, scaleBarHeight: 3 }, 0, 0, 80, 'Arial').includes('height="3"'), 'alto de la barra');
ok(scaleBarHeight({}) === 1.6, 'alto por defecto 1.6 mm');
for (const s of [0.6, 0.8, 1, 1.3, 2]) {
  const sp = scaleBarSpecFor({ scale: 3520000, scales: { scalebar: { s, a: [0, 0] } } }, 80);
  const shownMm = sp.mm * s; // el elemento se dibuja escalado por s
  ok(Math.abs((shownMm * 3520000) / 1000 - sp.totalM) < 1e-6, `escalada ×${s} la barra mide lo que dice (${sp.totalM / 1000} km)`);
}
ok(scaleBarSpecFor({ scale: 3520000, scales: { scalebar: { s: 2 } } }, 80).totalM > scaleBarSpecFor({ scale: 3520000 }, 80).totalM, 'más grande representa más distancia');
ok(scaleBarSvg({ scale: 3520000, scalebarHalo: true }, 0, 0, 80, 'Arial').includes('stroke="#fff"'), 'halo blanco en los rótulos si se pide');
console.log(`elevbar: ${pass} ok, ${fail} fallos`);
if (fail) process.exit(1);
