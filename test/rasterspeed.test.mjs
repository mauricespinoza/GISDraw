// Relieve de la lámina: la forma cerrada del sombreado y el muestreo en píxeles de tesela
// deben dar lo mismo que el cálculo directo (trigonométrico / reproyectando cada píxel).
import assert from 'node:assert/strict';
import { hillshade } from '../src/raster/hillshade.js';
import { sampleGrid } from '../src/raster/dem.js';

const DEG = Math.PI / 180;
/** Sombreado de Horn tal como se calculaba antes (atan, atan2, sin, cos por celda). */
function hillshadeRef(z, w, h, cell, { azimuth = 315, altitude = 45, zFactor = 1, multidirectional = false } = {}) {
  const out = new Float32Array(w * h);
  const zen = (90 - altitude) * DEG;
  const azs = multidirectional ? [225, 270, 315, 360] : [azimuth];
  const wts = multidirectional ? [0.25, 0.25, 0.25, 0.25] : [1];
  const azRad = azs.map((a) => ((360 - a + 90) % 360) * DEG);
  const k = zFactor / (8 * cell);
  const at = (x, y) => z[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const e = z[y * w + x];
      if (Number.isNaN(e)) { out[y * w + x] = NaN; continue; }
      let [a, b, c, d, f, g, hh, i] = [at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1), at(x - 1, y), at(x + 1, y), at(x - 1, y + 1), at(x, y + 1), at(x + 1, y + 1)].map((v) => (v !== v ? e : v));
      const dzdx = (c + 2 * f + i - (a + 2 * d + g)) * k;
      const dzdy = (g + 2 * hh + i - (a + 2 * b + c)) * k;
      const slope = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
      let aspect;
      if (dzdx !== 0) { aspect = Math.atan2(dzdy, -dzdx); if (aspect < 0) aspect += 2 * Math.PI; }
      else aspect = dzdy > 0 ? Math.PI / 2 : dzdy < 0 ? 1.5 * Math.PI : 0;
      let s = 0;
      for (let j = 0; j < azRad.length; j++) s += wts[j] * (Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(azRad[j] - aspect));
      out[y * w + x] = s < 0 ? 0 : s > 1 ? 1 : s;
    }
  return out;
}

const w = 60, h = 45;
const z = new Float32Array(w * h);
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) z[y * w + x] = 2000 + 800 * Math.sin(x / 7) * Math.cos(y / 5) + 50 * rnd();
z[10 * w + 10] = NaN; // celda sin dato y vecinos que la reemplazan
for (let x = 20; x < 30; x++) z[30 * w + x] = 1500; // zona plana (pendiente 0)
for (const opts of [{ azimuth: 315, altitude: 40, zFactor: 2 }, { azimuth: 90, altitude: 60 }, { multidirectional: true, altitude: 45, zFactor: 1.5 }]) {
  const a = hillshade(z, w, h, 90, opts);
  const b = hillshadeRef(z, w, h, 90, opts);
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(b[i])) assert.ok(Number.isNaN(a[i]));
    else assert.ok(Math.abs(a[i] - b[i]) < 1e-5, `celda ${i}: ${a[i]} vs ${b[i]}`);
  }
}

// muestreo: un muestreador con atajo en píxeles (toPx/atPx) da lo mismo que llamarlo por lon/lat
const f = (px, py) => Math.sin(px / 40) * 100 + py * 0.5;
const toPx = (lon, lat) => [(lon + 180) * 1000, (90 - lat) * 1500];
const plain = (lon, lat) => f(...toPx(lon, lat));
const fast = Object.assign((lon, lat) => plain(lon, lat), { toPx, atPx: f });
const g1 = sampleGrid(plain, 300000, 7400000, 250, 70, 50);
const g2 = sampleGrid(fast, 300000, 7400000, 250, 70, 50);
let max = 0;
for (let i = 0; i < g1.length; i++) max = Math.max(max, Math.abs(g1[i] - g2[i]));
assert.ok(max < 0.05, `diferencia máxima ${max}`);
console.log('rasterspeed ok');
