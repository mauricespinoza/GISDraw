/**
 * Símbolos cinemáticos de perfil.
 *   node test/profile.test.mjs
 */
import { profileSvg, lineEnds, hasProfileSymbols, profilePreview } from '../src/profileSymbols.js';
import { defaultStyle, pathToSvg } from '../src/style.js';
import { makePath, makeNode, scaleSizes } from '../src/vector.js';

let pass = 0;
let fail = 0;
const ok = (c, m) => (c ? pass++ : (fail++, console.error('✗', m)));
const near = (a, b, t, m) => ok(Math.abs(a - b) <= t, `${m}: ${a} ≠ ${b}`);
const nums = (s) => (s.match(/-?\d+(\.\d+)?/g) || []).map(Number);

// extremos: el de arriba de la hoja (y menor) sea cual sea el sentido de la línea
{
  for (const pts of [[[0, 0], [10, 20]], [[10, 20], [0, 0]]]) {
    const e = lineEnds(pts, 3);
    ok(e.top.y === 0 && e.bottom.y === 20, 'extremo superior e inferior');
    ok(e.top.dy < 0 && e.bottom.dy > 0, 'direcciones hacia afuera');
  }
}

const st = (p) => ({ strokeWidth: 0.35, ...p });
const tips = (svg) => [...svg.matchAll(/<path d="M(-?[\d.]+) (-?[\d.]+)L/g)].map((m) => [Number(m[1]), Number(m[2])]);

// inversa: una flecha sólida arriba; normal: una blanca abajo; invertida: las dos
{
  const pts = [[0, 0], [10, 20]];
  const rev = profileSvg(pts, st({ profileDip: 'reverse' }), 1, '#00f');
  ok((rev.match(/<path/g) || []).length === 1 && rev.includes('fill="#00f"'), 'inversa sólida');
  ok(tips(rev)[0][1] < 0.5, 'inversa en el extremo superior');
  const nor = profileSvg(pts, st({ profileDip: 'normal' }), 1, '#00f');
  ok(nor.includes('fill="#ffffff"') && tips(nor)[0][1] > 19.5, 'normal blanca abajo');
  const inv = profileSvg(pts, st({ profileDip: 'inverted' }), 1, '#00f');
  ok(inv.includes('fill="#ffffff"') && inv.includes('fill="#00f" stroke="none"'), 'invertida: blanca y sólida');
  // diseños de punta
  ok(profileSvg(pts, st({ profileDip: 'reverse', profileHead: 'white' }), 1, '#00f').includes('#ffffff'), 'punta blanca elegida');
  ok(profileSvg(pts, st({ profileDip: 'reverse', profileHead: 'open' }), 1, '#00f').includes('fill="none"'), 'punta abierta');
  // la línea al revés da lo mismo
  const rev2 = profileSvg([[10, 20], [0, 0]], st({ profileDip: 'reverse' }), 1, '#00f');
  ok(tips(rev2)[0][1] < 0.5, 'inversa arriba aunque la línea vaya hacia abajo');
}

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

// medias flechas: el colgante (arriba de una falla inclinada) sube en la inversa
{
  const pts = [[0, 0], [20, 20]]; // mantea hacia la derecha-abajo: el colgante está arriba a la derecha
  const svg = profileSvg(pts, st({ profileDip: 'reverseHalf' }), 1, '#000');
  const lines = [...svg.matchAll(/<path d="M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)" fill="none"/g)].map((m) => m.slice(1).map(Number));
  ok(lines.length === 2, 'dos medias flechas');
  // el tramo del lado colgante (x−y > 0) va hacia arriba (y disminuye)
  const hw = lines.find(([x0, y0]) => x0 - y0 > 0);
  const fw = lines.find(([x0, y0]) => x0 - y0 < 0);
  ok(hw && hw[3] < hw[1], 'colgante sube en la inversa');
  ok(fw && fw[3] > fw[1], 'yacente baja en la inversa');
  const nsvg = profileSvg(pts, st({ profileDip: 'normalHalf' }), 1, '#000');
  const nl = [...nsvg.matchAll(/<path d="M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)" fill="none"/g)].map((m) => m.slice(1).map(Number));
  const nhw = nl.find(([x0, y0]) => x0 - y0 > 0);
  ok(nhw && nhw[3] > nhw[1], 'colgante baja en la normal');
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
