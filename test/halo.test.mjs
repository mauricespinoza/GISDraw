// Halo sin trazo: polígonos, líneas y puntos.
import assert from 'node:assert/strict';
import { shapeToSvg, defaultStyle } from '../src/style.js';

const ctx = () => ({ P: (x, y) => [x, y], mmToPx: 1, ptToPx: 1, viewW: 100, viewH: 100, defs: [], uid: 't' });
const node = (x, y) => ({ x, y });
const sq = [node(0, 0), node(10, 0), node(10, 10), node(0, 10)];
const st = (o) => ({ ...defaultStyle(), stroke: 'none', fill: '#00ff00', casing: true, casingColor: '#ff00ff', casingWidth: 2, ...o });

// polígono sin trazo: banda del halo recortada por fuera del relleno
let c = ctx();
let svg = shapeToSvg({ id: 'a', type: 'path', closed: true, nodes: sq, style: st() }, c);
assert.match(svg, /stroke="#ff00ff"[^>]*stroke-width="4"[^>]*clip-path="url\(#toa\)"/);
assert.ok(c.defs.some((d) => d.includes('id="toa"') && d.includes('evenodd')));
assert.ok(svg.indexOf('#ff00ff') < svg.indexOf('fill="#00ff00"'), 'halo debajo del relleno');

// sin halo activado: nada
c = ctx();
svg = shapeToSvg({ id: 'b', type: 'path', closed: true, nodes: sq, style: st({ casing: false }) }, c);
assert.ok(!svg.includes('#ff00ff'));

// línea sin trazo: sigue la traza con el doble del ancho
c = ctx();
svg = shapeToSvg({ id: 'l', type: 'path', closed: false, nodes: sq.slice(0, 2), style: st({ fill: 'none' }) }, c);
assert.match(svg, /stroke="#ff00ff" stroke-opacity="1" stroke-width="4"/);

// punto sin trazo
c = ctx();
svg = shapeToSvg({ id: 'p', type: 'point', x: 5, y: 5, style: st() }, c);
assert.match(svg, /stroke="#ff00ff"[^>]*stroke-width="4"[^>]*clip-path="url\(#thp\)"/);

// polígono con trazo: se mantiene el halo de siempre
c = ctx();
svg = shapeToSvg({ id: 's', type: 'path', closed: true, nodes: sq, style: st({ stroke: '#000000', strokeWidth: 1 }) }, c);
assert.match(svg, /stroke="#ff00ff"[^>]*stroke-width="6"/);

console.log('halo ok');
