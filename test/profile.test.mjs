/**
 * Símbolos cinemáticos de perfil.
 *   node test/profile.test.mjs
 */
import { profileSvg, profileParts, hasProfileSymbols, profileHaloDefaults, profilePreview, dipOf } from '../src/profileSymbols.js';
import { defaultStyle, pathToSvg } from '../src/style.js';
import { makePath, makeNode, scaleSizes } from '../src/vector.js';

let pass = 0;
let fail = 0;
const ok = (c, m) => (c ? pass++ : (fail++, console.error('✗', m)));
const near = (a, b, t, m) => ok(Math.abs(a - b) <= t, `${m}: ${a} ≠ ${b}`);
const nums = (s) => (s.match(/-?\d+(\.\d+)?/g) || []).map(Number);

const st = (p) => ({ strokeWidth: 0.35, ...p });

// rumbo: ⊗ a la izquierda y ⊙ a la derecha en la dextral
{
  const pts = [[0, 0], [0, 20]];
  const circles = (svg) => [...svg.matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="([\d.]+)" fill="#ffffff"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const dots = (svg) => [...svg.matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="[\d.]+" fill="#00f"/g)].map((m) => Number(m[1]));
  const dex = profileSvg(pts, st({ profileStrike: 'dextral' }), 1, '#00f');
  const c = circles(dex);
  ok(c.length === 2 && c[0][0] < 0 && c[1][0] > 0, 'un círculo a cada lado');
  ok(dots(dex).length === 1 && dots(dex)[0] > 0, 'dextral: punto a la derecha');
  const sin = profileSvg(pts, st({ profileStrike: 'sinistral' }), 1, '#00f');
  ok(dots(sin)[0] < 0, 'sinestral: punto a la izquierda');
  // posición a lo largo de la línea
  near(circles(profileSvg(pts, st({ profileStrike: 'dextral', profilePos: 0.25 }), 1, '#00f'))[0][1], 5, 0.01, 'posición 25 %');
  near(circles(profileSvg(pts, st({ profileStrike: 'dextral', profilePos: 0.9 }), 1, '#00f'))[0][1], 18, 0.01, 'posición 90 %');
  // al revés: el punto sigue a la derecha de la hoja
  ok(dots(profileSvg([[0, 20], [0, 0]], st({ profileStrike: 'dextral' }), 1, '#00f'))[0] > 0, 'dextral independiente del sentido');
}

// medias flechas: UN polígono relleno en el colgante (arriba de una falla inclinada)
{
  const pts = [[0, 0], [20, 20]]; // mantea hacia abajo a la derecha: el colgante está arriba a la derecha (x > y)
  const polys = (svg) => [...svg.matchAll(/<path d="M([^"]+)Z" fill="([^"]+)" stroke="none"\/>/g)].map((m) => ({ pts: m[1].split('L').map((q) => q.trim().split(' ').map(Number)), fill: m[2] }));
  const dist = ([x, y]) => (x - y) / Math.SQRT2; // distancia a la traza, positiva hacia el colgante
  const rev = polys(profileSvg(pts, st({ profileDip: 'reverse' }), 1, '#000'));
  ok(rev.length === 1 && rev[0].fill === '#000' && rev[0].pts.length === 5, 'inversa: un solo polígono relleno (eje + media punta)');
  ok(!/stroke-width/.test(profileSvg(pts, st({ profileDip: 'inverted' }), 1, '#000')), 'sin trazos: todo relleno');
  ok(rev[0].pts.every((q) => dist(q) > 0), 'todo en el colgante');
  const top = rev[0].pts.reduce((m, q) => (q[1] < m[1] ? q : m));
  const far = rev[0].pts.reduce((m, q) => (dist(q) > dist(m) ? q : m));
  ok(far[1] - top[1] < 3 && far[1] > top[1], 'inversa: punta arriba con la barba hacia afuera');
  const nor = polys(profileSvg(pts, st({ profileDip: 'normal' }), 1, '#000'));
  ok(nor.length === 2 && nor[1].fill === '#ffffff', 'normal: punta hueca (interior blanco)');
  const white = nor[1].pts.map((q) => q[1]);
  const ys = nor[0].pts.map((q) => q[1]);
  ok(Math.max(...white) > (Math.min(...ys) + Math.max(...ys)) / 2 + 1, 'normal: la punta hueca abajo');
  const inv = polys(profileSvg(pts, st({ profileDip: 'inverted' }), 1, '#000'));
  ok(inv.length === 2 && inv[0].pts.length === 6, 'invertida: la misma línea con las dos puntas');
  ok(Math.max(...inv[1].pts.map((q) => q[1])) > 1 + (Math.min(...inv[0].pts.map((q) => q[1])) + Math.max(...inv[0].pts.map((q) => q[1]))) / 2, 'invertida: hueca abajo, sólida arriba');
  // posición a lo largo de la línea
  const at = (k) => polys(profileSvg(pts, st({ profileDip: 'reverse', profileHalfPos: k }), 1, '#000'))[0].pts[0][0];
  ok(at(0.2) < at(0.8), 'se mueve con la posición');
  // nombres de v104
  ok(dipOf({ profileDip: 'reverseHalf' }) === 'reverse' && dipOf({ profileDip: 'normalHalf' }) === 'normal', 'alias v104');
  ok(polys(profileSvg(pts, st({ profileDip: 'normalHalf' }), 1, '#000')).length === 2, 'dibujos de v104 siguen saliendo');
}

// en el dibujo: pathToSvg los agrega, y escalar la forma escala los símbolos
{
  ok(!hasProfileSymbols(defaultStyle()), 'por defecto sin símbolos');
  const style = { ...defaultStyle(), fill: 'none', stroke: '#0000ff', profileDip: 'inverted', profileStrike: 'sinistral' };
  const p = makePath([makeNode(0, 0), makeNode(10, -20)], { style });
  const ctx = { P: (x, y) => [x, -y], mmToPx: 1, ptToPx: 0.352778, viewW: 1000, viewH: 1000, defs: [], uid: 't', flatTol: 0.05 };
  const svg = pathToSvg(p, ctx);
  ok(svg.includes('data-profile="1"'), 'pathToSvg dibuja los símbolos');
  const big = scaleSizes({ ...p, style: { ...style, profileSize: 1, profileGap: 1 } }, 2);
  ok(big.style.profileSize === 2 && big.style.profileGap === 2, 'escalar agranda los símbolos');
  ok(profilePreview({ profileDip: 'reverse' }).startsWith('<svg'), 'miniatura');
  ok(nums(svg).every(Number.isFinite), 'números finitos');
}

// halo de los símbolos: color, ancho, opacidad; debajo de la traza en el dibujo
{
  const pts = [[0, 0], [0, 20]];
  ok(profileParts(pts, st({ profileDip: 'reverse' }), 1, '#000').halo === '', 'sin halo por defecto');
  const h = profileParts(pts, st({ profileDip: 'inverted', profileStrike: 'dextral', profileHalo: true, profileHaloColor: '#ffee00', profileHaloWidth: 0.5, profileHaloOpacity: 0.6 }), 2, '#000');
  ok(h.halo.includes('data-profile-halo="1"') && h.halo.includes('opacity="0.6"'), 'halo con su opacidad');
  ok((h.halo.match(/fill="#ffee00" stroke="#ffee00"/g) || []).length === 3, 'halo de la media flecha y los dos círculos');
  ok((h.halo.match(/stroke-width="2"/g) || []).length === 3, 'ancho a cada lado (0,5 mm × 2 × 2 px/mm)');
  ok(!h.symbols.includes('#ffee00'), 'los símbolos no cambian');
  ok(profileParts(pts, st({ profileDip: 'reverse', profileHalo: true, profileHaloWidth: 0 }), 1, '#000').halo === '', 'ancho 0 = sin halo');
  ok(profileParts(pts, st({ profileStrike: 'dextral', profileHalo: true, profileHaloColor: '"><x' }), 1, '#000').halo.includes('&quot;&gt;&lt;x'), 'color escapado');
  const d = profileHaloDefaults({ casing: true, casingColor: '#eeeeee', casingWidth: 0.7, casingOpacity: 0.8 });
  ok(d.profileHaloColor === '#eeeeee' && d.profileHaloWidth === 0.7 && d.profileHaloOpacity === 0.8, 'toma los valores del halo de la línea');
  const d0 = profileHaloDefaults({});
  ok(d0.profileHaloColor === '#ffffff' && d0.profileHaloWidth === 0.4 && d0.profileHaloOpacity === 1, 'por defecto blanco 0,4 mm');
  const style = { ...defaultStyle(), fill: 'none', stroke: '#0000ff', profileDip: 'reverse', profileHalo: true };
  const svg = pathToSvg(makePath([makeNode(0, 0), makeNode(10, -20)], { style }), { P: (x, y) => [x, -y], mmToPx: 1, ptToPx: 0.352778, viewW: 1000, viewH: 1000, defs: [], uid: 't', flatTol: 0.05 });
  const iH = svg.indexOf('data-profile-halo');
  const iLine = svg.indexOf('stroke="#0000ff"');
  const iSym = svg.indexOf('data-profile="1"');
  ok(iH >= 0 && iH < iLine && iLine < iSym, 'halo bajo la traza, símbolos encima');
  const big = scaleSizes(makePath([makeNode(0, 0), makeNode(1, 1)], { style: { ...style, profileHaloWidth: 0.4 } }), 2);
  ok(big.style.profileHaloWidth === 0.8, 'escalar agranda el halo');
}

console.log(`profile: ${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
