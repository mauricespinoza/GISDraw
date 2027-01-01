/**
 * Georreferenciación de lo DIBUJADO (capas vectoriales e imágenes del
 * dibujo) por puntos de control.
 *
 * Un dibujo importado de Illustrator / PDF, un croquis hecho en modo Canvas o
 * una figura calcada quedan en coordenadas arbitrarias. Cada punto de control
 * une un lugar del dibujo (origen, en las coordenadas actuales del dibujo) con
 * su posición real (destino, en UTM 19S). Con la transformación ajustada
 * (Helmert, afín, polinomial o thin-plate spline, las mismas que para las
 * imágenes en georef.js) se mueven TODOS los nodos, manijas, puntos, textos e
 * imágenes de las capas elegidas. Las capas de imagen (rásters alineados a los
 * ejes) se remuestrean, porque un giro o un cizalle no caben en un rectángulo.
 */

import { TRANSFORMS, fitTransform } from './georef.js';
import { mapPoints, scaleWaves } from './vector.js';

export { TRANSFORMS };

/**
 * Ajuste entre coordenadas del dibujo y UTM. A diferencia de solveGeoref (que
 * parte de filas y columnas de una imagen) aquí ambos lados crecen hacia el
 * norte, así que no hay reflejo que deshacer.
 * gcps: [{ src: [x, y] del dibujo, dst: [E, N], on }]
 */
export function solveWorldGeoref(gcps, kind) {
  const used = gcps.filter((g) => g.on !== false && g.src && g.dst);
  const min = TRANSFORMS[kind]?.min ?? 3;
  if (used.length < min) throw new Error(`${TRANSFORMS[kind]?.label || kind} necesita al menos ${min} puntos`);
  const src = used.map((g) => g.src);
  const dst = used.map((g) => g.dst);
  const forward = fitTransform(kind, src, dst);
  const inverse = fitTransform(kind, dst, src);
  const residuals = gcps.map((g) => {
    if (!g.src || !g.dst) return null;
    const p = forward(g.src);
    return { dx: p[0] - g.dst[0], dy: p[1] - g.dst[1], d: Math.hypot(p[0] - g.dst[0], p[1] - g.dst[1]) };
  });
  const usedRes = residuals.filter((r, i) => r && gcps[i].on !== false);
  const rms = usedRes.length ? Math.sqrt(usedRes.reduce((s, r) => s + r.d * r.d, 0) / usedRes.length) : 0;
  return { forward, inverse, residuals, rms, n: used.length, kind };
}

/** Escala media (m de destino por unidad del dibujo) y giro (grados) de la transformación cerca de `p`. */
export function localScaleRotation(forward, p, d = 1) {
  const a = forward(p);
  const b = forward([p[0] + d, p[1]]);
  const c = forward([p[0], p[1] + d]);
  const det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return { scale: Math.sqrt(Math.abs(det)) / d, rotation: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI };
}

/** Aplica la transformación a una forma (y a sus hijos). */
export function georefShape(shape, forward) {
  if (shape.type === 'group') return { ...shape, children: shape.children.map((c) => georefShape(c, forward)) };
  const out = mapPoints(shape, (p) => {
    const [x, y] = forward([p.x, p.y]);
    return { ...p, x, y };
  });
  // las ondas de discordancia se miden en unidades del dibujo: toman la escala del lugar
  return shape.nodes?.length ? scaleWaves(out, localScaleRotation(forward, [shape.nodes[0].x, shape.nodes[0].y]).scale) : out;
}

/**
 * Documento con las capas vectoriales `layerIds` transformadas. Las capas de
 * imagen NO se tocan aquí (hay que remuestrearlas, ver imageLayerSol). Cada
 * capa guarda los puntos y la transformación en `georef` para poder revisarlos.
 */
export function georefVectorLayers(doc, layerIds, sol, gcps = []) {
  const ids = new Set(layerIds);
  const record = { kind: sol.kind, rms: sol.rms, n: sol.n, gcps: gcps.map((g) => ({ src: g.src, dst: g.dst, on: g.on !== false })), date: new Date().toISOString() };
  return {
    ...doc,
    layers: doc.layers.map((l) => (l.kind === 'vector' && ids.has(l.id) ? { ...l, items: l.items.map((s) => georefShape(s, sol.forward)), georef: record } : l)),
  };
}

/**
 * Para remuestrear una capa de imagen: transformación píxel (col, fila) de su
 * mapa de bits → UTM, a través de su rectángulo actual en el dibujo. Sirve
 * directamente para warpToUtm.
 */
export function imageLayerSol(rect, W, H, sol) {
  const sx = (rect.x1 - rect.x0) / W;
  const sy = (rect.y1 - rect.y0) / H;
  const toWorld = ([c, r]) => [rect.x0 + c * sx, rect.y1 - r * sy];
  const toPix = ([x, y]) => [(x - rect.x0) / sx, (rect.y1 - y) / sy];
  return { forward: (p) => sol.forward(toWorld(p)), inverse: (q) => toPix(sol.inverse(q)) };
}

/** Caja [x0, y0, x1, y1] de la imagen de `layers` (capas vectoriales) tras transformar (para hacer zoom). */
export function shapesBounds(items) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (p) => {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
    return p;
  };
  for (const s of items) mapPoints(s, add);
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/** Puntos de control en el formato .points de QGIS (origen = coordenadas del dibujo). */
export function gcpsToPoints(gcps, sol) {
  const lines = ['#CRS: EPSG:32719', 'mapX,mapY,sourceX,sourceY,enable,dX,dY,residual'];
  gcps.forEach((g, i) => {
    if (!g.dst) return;
    const r = sol?.residuals[i];
    lines.push([g.dst[0], g.dst[1], g.src[0], g.src[1], g.on === false ? 0 : 1, r?.dx ?? 0, r?.dy ?? 0, r?.d ?? 0].join(','));
  });
  return lines.join('\n');
}

export function pointsToGcps(text, newId = () => Math.random().toString(36).slice(2)) {
  const gcps = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#') || /mapX/i.test(line)) continue;
    const v = line.split(/[,\t]/).map(Number);
    if (v.length < 4 || v.slice(0, 4).some((x) => !Number.isFinite(x))) continue;
    gcps.push({ id: newId('G'), dst: [v[0], v[1]], src: [v[2], v[3]], on: v[4] !== 0 });
  }
  return gcps;
}
