/**
 * Ajustes de imagen de las capas raster (pestaña Imagen).
 *
 *   node test/imageadjust.test.mjs
 */

import { ADJUSTMENTS, PRESETS, adjustKey, applyAdjustments, autoAdjust, histogram, isIdentity, normalizeAdjust } from '../src/raster/imageAdjust.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

const img = (w, h, f) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a = 255] = f(i % w, (i / w) | 0);
    d.set([r, g, b, a], i * 4);
  }
  return d;
};
const mean = (d) => {
  let s = 0;
  let n = 0;
  for (let p = 0; p < d.length; p += 4) {
    s += (d[p] + d[p + 1] + d[p + 2]) / 3;
    n++;
  }
  return s / n;
};

// normalización
const n = normalizeAdjust({ brightness: 250, sharpness: -40, contrast: '12.4', foo: 3 });
ok(n.brightness === 100 && n.sharpness === 0 && n.contrast === 12 && !('foo' in n), 'normalizeAdjust limita, redondea y descarta claves');
ok(Object.keys(normalizeAdjust(null)).length === ADJUSTMENTS.length, 'todos los ajustes con valor por defecto');
ok(isIdentity(null) && isIdentity(normalizeAdjust({})) && !isIdentity({ contrast: 5 }), 'isIdentity');
ok(adjustKey({ contrast: 5 }) !== adjustKey({ brightness: 5 }) && adjustKey(null) === adjustKey({}), 'adjustKey');
ok(PRESETS.every((p) => !isIdentity(normalizeAdjust(p.adjust))), 'preajustes válidos');

// identidad: no toca los píxeles
const grad = (x) => [x * 4, x * 4, x * 4];
const a0 = img(64, 8, grad);
const a1 = a0.slice();
applyAdjustments(a1, 64, 8, {});
ok(a1.every((v, i) => v === a0[i]), 'sin ajustes la imagen queda igual');

// brillo y exposición aclaran, negativos oscurecen
for (const k of ['brightness', 'exposure']) {
  const up = a0.slice();
  applyAdjustments(up, 64, 8, { [k]: 50 });
  const dn = a0.slice();
  applyAdjustments(dn, 64, 8, { [k]: -50 });
  ok(mean(up) > mean(a0) + 5 && mean(dn) < mean(a0) - 5, `${k} aclara (+) y oscurece (−)`);
}

// contraste: separa los extremos alrededor del gris medio
const c = a0.slice();
applyAdjustments(c, 64, 8, { contrast: 60 });
ok(c[0] <= a0[0] && c[63 * 4] >= a0[63 * 4] && c[10 * 4] < a0[10 * 4], 'contraste estira el rango');

// saturación −100: gris
const col = img(8, 8, () => [200, 60, 30]);
applyAdjustments(col, 8, 8, { saturation: -100 });
ok(Math.abs(col[0] - col[1]) < 2 && Math.abs(col[1] - col[2]) < 2, 'saturación −100 deja la imagen en grises');

// la transparencia se conserva
const tr = img(8, 8, (x) => [120, 120, 120, x < 4 ? 0 : 255]);
applyAdjustments(tr, 8, 8, { brightness: 40, contrast: 30 });
ok(tr[3] === 0 && tr[7 * 4 + 3] === 255, 'el canal alfa no cambia');

// histograma y auto ignoran lo transparente
const hb = histogram(img(16, 16, (x) => (x < 8 ? [0, 0, 0, 0] : [128, 128, 128])));
ok(hb[0] === 0 && hb[128] > 0, 'histograma sin los píxeles transparentes');

// auto: imagen apagada (rango 100–150) → abre blancos y negros
const dull = img(64, 64, (x, y) => {
  const v = 100 + ((x + y) % 50);
  return [v, v, v];
});
const auto = autoAdjust(dull);
ok(auto.blacks < 0 && auto.whites > 0, 'Auto estira niveles en una imagen apagada');
const warm = autoAdjust(img(32, 32, () => [200, 140, 90]));
ok(warm.temperature < 0, 'Auto enfría una dominante cálida');

console.log(`${pass} OK, ${fail} fallos`);
if (fail) process.exit(1);
