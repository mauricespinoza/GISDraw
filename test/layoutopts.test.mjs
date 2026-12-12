/**
 * Layout: límites geográficos, opciones de grilla, fondos de elementos y tipos de norte.
 *
 *   node test/layoutopts.test.mjs
 */

import { composeLayout, defaultLayout, elementBg, fitGeoLimits, formatGeoLabel, frameExtent, geoLimitsBBox, labelSides, NORTH_STYLES, northArrow, normalizeGeoLimits, pageGeometry } from '../src/layout/compose.js';
import { lonLatBBox } from '../src/raster/dem.js';
import { newDocument } from '../src/doc.js';
import { pickStyle } from '../src/layout/styles.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

const doc = newDocument();
const L = { ...defaultLayout(doc, null), legend: false, scale: 100000, center: [350000, 6300000] };

// límites geográficos
const lim = normalizeGeoLimits({ west: -70, east: -70.5, south: -33, north: -33.5 });
ok(lim.west === -70.5 && lim.east === -70 && lim.south === -33.5 && lim.north === -33, 'límites ordenados');
ok(normalizeGeoLimits({ west: 'x', east: 1, south: 0, north: 1 }) === null, 'límites inválidos');
const bb = geoLimitsBBox(lim);
ok(bb.maxX > bb.minX && bb.maxY > bb.minY, 'caja UTM de los límites');
const g = pageGeometry(L);
const fit = fitGeoLimits(L, g, lim, { round: false, adjustFrame: true });
ok(fit.frame && fit.frame.w <= g.fw + 1e-6 && fit.frame.h <= g.fh + 1e-6, 'el marco se achica dentro del original');
const L2 = { ...L, ...fit };
const ext = frameExtent(L2, pageGeometry(L2));
ok(Math.abs(ext.maxX - ext.minX - (bb.maxX - bb.minX)) < 5 && Math.abs(ext.maxY - ext.minY - (bb.maxY - bb.minY)) < 5, 'el marco coincide con la caja de los límites');
const ll = lonLatBBox(ext);
ok(Math.abs(ll.west - lim.west) < 0.01 && Math.abs(ll.north - lim.north) < 0.01, 'bordes del marco en los límites');
const fitR = fitGeoLimits(L, g, lim, { round: true, adjustFrame: false });
ok(!fitR.frame && fitR.scale >= fit.scale, 'sin ajustar el marco: solo centro y escala');

// grilla
ok(formatGeoLabel(-70.5, false, 'dec', 0.5) === '70,5°W', 'grados decimales');
ok(formatGeoLabel(-33.25, true, 'dec', 0.25) === '33,25°S', 'decimales según el intervalo');
ok(formatGeoLabel(-70.5, false, 'dms') === "70°30'W", 'sexagesimal');
ok(!labelSides({ gridLabelSides: 'lb' }).top && labelSides({ gridLabelSides: 'lb' }).left, 'bordes con números');
const svgDec = composeLayout(doc, { ...L, grid: 'geo', geoFormat: 'dec', geoInterval: 6 }).svg;
ok(/\d,\d°W/.test(svgDec), 'rótulos decimales en la lámina');
const big = pageGeometry({ ...L, grid: 'geo', gridLabelSize: 24 });
ok(big.pad > pageGeometry({ ...L, grid: 'geo' }).pad, 'números grandes: más espacio fuera del marco');
const gNone = composeLayout(doc, { ...L, grid: 'geo', gridLabelSides: 'none' }).svg;
ok(!/°\d*'?[WS]</.test(gNone), 'sin números en los bordes');
const thick = composeLayout(doc, { ...L, grid: 'utm', gridStyle: 'lines', gridWidth: 0.5 }).svg;
ok(thick.includes('stroke-width="0.5" clip-path'), 'grosor de la grilla');
ok(pageGeometry({ ...L, zebraWidth: 3 }).zebra === 3, 'ancho de la cebra');
const many = composeLayout(doc, { ...L, grid: 'utm', gridStyle: 'lines', gridInterval: 1 }).svg;
ok(many.length < 2e6, 'un intervalo diminuto no genera miles de líneas');

// fondos
const el = (r, name) => r.parts.find((p) => p.el === name)?.svg || '';
const base = composeLayout(doc, L);
for (const name of ['north', 'scalebar', 'scalenum', 'title', 'info']) ok(!el(base, name).includes('data-bg'), `${name}: transparente por defecto`);
const withBg = composeLayout(doc, { ...L, elementBg: { north: { on: true, color: '#ffeeaa', opacity: 0.5, border: true }, title: { on: true, color: '#112233' } } });
ok(el(withBg, 'north').includes('fill="#ffeeaa" fill-opacity="0.5" stroke="#000"'), 'norte con relleno, opacidad y borde');
ok(el(withBg, 'title').includes('data-bg="1"') && el(withBg, 'title').includes('#112233'), 'título con relleno');
ok(elementBg({ scalebarBg: true, scaleBgColor: '#abcdef' }, 'scalebar').on && elementBg({ scalebarBg: true, scaleBgColor: '#abcdef' }, 'scalebar').color === '#abcdef', 'ajuste antiguo de la escala se respeta');
ok(!elementBg({ scalebarBg: null }, 'scalebar').on, 'antes automático, ahora transparente');
ok(elementBg({ northBg: true, elementBg: { north: { on: false } } }, 'north').on === false, 'el ajuste nuevo manda sobre el antiguo');
const side = composeLayout(doc, { ...L, legend: true, elementBg: { legend: { on: true } } });
ok(el(side, 'legend').includes('data-bg'), 'leyenda con fondo');

// nortes
for (const st of Object.keys(NORTH_STYLES)) {
  const n = northArrow(st, 50, 50, 3, 'Arial', 1);
  ok(n.svg.includes('>N<') && n.box.w > 4 && n.box.h > 10, `norte ${st}`);
  ok(el(composeLayout(doc, { ...L, northStyle: st }), 'north').includes('rotate('), `norte ${st} en la lámina`);
}
ok(northArrow('rose', 0, 0, 0, 'A').svg !== northArrow('classic', 0, 0, 0, 'A').svg, 'tipos distintos');

// estilos de layout
const st = pickStyle({ ...L, northStyle: 'rose', elementBg: { north: { on: true } }, geoFormat: 'dec', gridLabelSides: 'lb' });
ok(st.northStyle === 'rose' && st.elementBg.north.on && st.geoFormat === 'dec' && st.gridLabelSides === 'lb', 'las opciones nuevas van en los estilos');

console.log(`layoutopts: ${pass} ok, ${fail} fallos`);
if (fail) process.exit(1);
