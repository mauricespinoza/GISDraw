/**
 * Símbolos cinemáticos de perfil.
 *   node test/profile.test.mjs
 */
import { profileSvg, hasProfileSymbols, profilePreview, dipOf } from '../src/profileSymbols.js';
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

// medias flechas: un solo trazo, solo en el colgante (arriba de una falla inclinada)
{
  const pts = [[0, 0], [20, 20]]; // mantea hacia abajo a la derecha: el colgante está arriba a la derecha (x > y)
  const arrows = (svg) => [...svg.matchAll(/<path d="M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)" fill="none"[^>]*stroke-linejoin="miter"/g)].map((m) => m.slice(1).map(Number));
  const rev = arrows(profileSvg(pts, st({ profileDip: 'reverse' }), 1, '#000'));
  ok(rev.length === 1, 'inversa: una sola media flecha continua');
  ok(rev[0][0] > rev[0][1] && rev[0][4] > rev[0][5], 'en el colgante (cola y barba)');
  ok(rev[0][3] < rev[0][1], 'inversa: el colgante sube');
  const nor = arrows(profileSvg(pts, st({ profileDip: 'normal' }), 1, '#000'));
  ok(nor.length === 1 && nor[0][3] > nor[0][1] && nor[0][0] > nor[0][1], 'normal: baja, en el colgante');
  const inv = arrows(profileSvg(pts, st({ profileDip: 'inverted' }), 1, '#000'));
  ok(inv.length === 2 && inv.every((a) => a[0] > a[1]), 'invertida: dos, ambas en el colgante');
  const dist = (a) => (a[0] - a[1]) / Math.SQRT2;
  ok(inv[0][3] > inv[0][1] && inv[1][3] < inv[1][1] && dist(inv[0]) < dist(inv[1]), 'invertida: normal junto a la traza, inversa por fuera');
  // la barba sale hacia afuera de la traza
  ok(dist([rev[0][4], rev[0][5]]) > dist([rev[0][2], rev[0][3]]), 'barba hacia afuera');
  // sin puntas enteras ni rellenos
  ok(!/fill="#/.test(profileSvg(pts, st({ profileDip: 'inverted' }), 1, '#000')), 'sin puntas rellenas');
  // posición a lo largo de la línea
  const at = (k) => { const a = arrows(profileSvg(pts, st({ profileDip: 'reverse', profileHalfPos: k }), 1, '#000'))[0]; return (a[0] + a[2]) / 2; };
  ok(at(0.2) < at(0.8), 'se mueve con la posición');
  // nombres de v104
  ok(dipOf({ profileDip: 'reverseHalf' }) === 'reverse' && dipOf({ profileDip: 'normalHalf' }) === 'normal', 'alias v104');
  ok(arrows(profileSvg(pts, st({ profileDip: 'normalHalf' }), 1, '#000')).length === 1, 'dibujos de v104 siguen saliendo');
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

console.log(`profile: ${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
