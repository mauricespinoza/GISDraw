/**
 * Qué hay bajo el lápiz. Geométrico, no por el DOM: así funciona igual con
 * `pointer-events: none` en las capas, con capas bloqueadas por medio y con el
 * Pencil flotando (hover) antes de tocar.
 *
 * Las distancias van en PÍXELES de pantalla: el umbral es lo que el ojo y la
 * punta perciben, sea cual sea el zoom.
 */

import { allTopShapes } from './doc.js';
import { nearestOnPolyline, pointInRing } from './geom.js';
import { flattenShape, hullBox, imageCorners, shapeBBox } from './vector.js';
import { layoutText } from './textLayout.js';
import { textMeasurer } from './style.js';

/**
 * Margen (px de pantalla) alrededor de lo VISIBLE dentro del cual un toque
 * elige el objeto: el mínimo que aún permite atinar a una línea fina con
 * cada puntero (el dedo tapa más que el lápiz o el ratón).
 */
export const HIT_TOL = { mouse: 2, pen: 3, touch: 6 };

const flatCache = new WeakMap(); // shape -> {tol, rings}

export function flatRings(shape, tol) {
  const c = flatCache.get(shape);
  if (c && c.tol <= tol * 2 && c.tol >= tol / 2) return c.rings;
  const rings = flattenShape(shape, tol);
  flatCache.set(shape, { tol, rings });
  return rings;
}

/** Distancia (px) de un punto de pantalla a una forma; 0 si cae dentro de un relleno. */
export function shapeDistance(shape, sp, view, units) {
  const P = (x, y) => view.toScreen(x, y);
  switch (shape.type) {
    case 'point': {
      const [x, y] = P(shape.x, shape.y);
      const r = ((shape.style.pointSize || 2.5) * units.mmToPx) / 2;
      return Math.max(0, Math.hypot(sp[0] - x, sp[1] - y) - r);
    }
    case 'text': {
      const [x, y] = P(shape.x, shape.y);
      const fs = shape.fontSize * units.ptToPx;
      const m = layoutText(shape, fs, units.mmToPx, textMeasurer(shape));
      // el puntero, al sistema local del texto (sin girar): la caja sigue la orientación del texto
      const a = ((shape.rotation || 0) * Math.PI) / 180;
      const lx = (sp[0] - x) * Math.cos(a) + (sp[1] - y) * Math.sin(a);
      const ly = -(sp[0] - x) * Math.sin(a) + (sp[1] - y) * Math.cos(a);
      const dx = Math.max(m.x0 - lx, 0, lx - (m.x0 + m.width));
      const dy = Math.max(m.top - ly, 0, ly - (m.top + m.height));
      return Math.hypot(dx, dy);
    }
    case 'image': {
      const q = imageCorners(shape).map(([x, y]) => P(x, y));
      if (pointInRing(sp, q)) return 0;
      let best = Infinity;
      const n = nearestOnPolyline(sp, [...q, q[0]], false);
      if (n) best = Math.sqrt(n.distSq);
      return best;
    }
    case 'group': {
      if (shape.clip) {
        const mask = shape.children[0];
        const dm = mask ? shapeDistance({ ...mask, style: { ...mask.style, fill: '#000' } }, sp, view, units) : Infinity;
        return dm;
      }
      return Math.min(...shape.children.map((c) => shapeDistance(c, sp, view, units)));
    }
    default: {
      // solo cuenta lo que se ve: un trazo sin color (o de opacidad 0) no ensancha
      // el área, y una forma sin trazo ni relleno visibles no se elige tocando
      const st = shape.style || {};
      if ((st.opacity ?? 1) <= 0.02) return Infinity;
      const strokeOn = !!st.stroke && st.stroke !== 'none' && (st.strokeWidth || 0) > 0 && (st.strokeOpacity ?? 1) > 0.02;
      const filled = shape.closed && ((st.fill && st.fill !== 'none' && (st.fillOpacity ?? 1) > 0.02) || (st.pattern && st.pattern !== 'none' && (st.patternOpacity ?? 1) > 0.02));
      if (!strokeOn && !filled) return Infinity;
      const rings = flatRings(shape, view.mpp * 0.5);
      let best = Infinity;
      const scr = rings.map((r) => r.pts.map(([x, y]) => P(x, y)));
      for (let i = 0; i < scr.length; i++) {
        const n = nearestOnPolyline(sp, scr[i], false);
        if (n) best = Math.min(best, Math.sqrt(n.distSq));
      }
      if (filled && scr.length && pointInRing(sp, scr[0]) && !scr.slice(1).some((h) => pointInRing(sp, h))) return 0;
      // grosor visible: tocar el trazo cuenta desde su borde
      const half = strokeOn ? ((st.strokeWidth || 0) * units.mmToPx) / 2 : 0;
      return Math.max(0, best - half);
    }
  }
}

/** Descarte rápido: la caja del trazo (con su grosor) queda a más de `tol` px del punto. */
function outOfReach(shape, sp, view, units, tol) {
  const b = hullBox(shape);
  if (!b) return false;
  const [x0, y0] = view.toScreen(b[0], b[3]);
  const [x1, y1] = view.toScreen(b[2], b[1]);
  const reach = tol + ((shape.style?.strokeWidth || 0) * units.mmToPx) / 2 + 1;
  return sp[0] < x0 - reach || sp[0] > x1 + reach || sp[1] < y0 - reach || sp[1] > y1 + reach;
}

/** Forma de primer nivel más cercana bajo el punto, priorizando la de más arriba. */
export function pickShape(doc, sp, view, units, tol = HIT_TOL.pen, { includeLocked = false } = {}) {
  const all = allTopShapes(doc, { unlockedOnly: !includeLocked });
  let best = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const { shape, layer } = all[i];
    if (outOfReach(shape, sp, view, units, tol)) continue;
    const d = shapeDistance(shape, sp, view, units);
    if (d > tol) continue;
    // la de más arriba gana salvo que otra esté claramente más cerca
    if (!best || d < best.d - 1) best = { shape, layer, d };
    if (best && best.d <= 1) break; // ninguna de más abajo puede ganarle
  }
  return best;
}

/**
 * Caja real de un texto en el mundo: sus 4 esquinas (giradas), medida con la
 * fuente de verdad (la caja de `shapeBBox` es una estimación de 0,56 em por
 * letra, más ancha que el texto en casi todas las fuentes).
 */
export function textWorldCorners(shape, est) {
  const sizeM = est.ptToM * shape.fontSize;
  if (!(sizeM > 0)) return null;
  // se compone a 100 px y se escala: el lienzo mide mal con tamaños diminutos o enormes
  const k = 100 / sizeM;
  const m = layoutText(shape, 100, est.mmToM * k, textMeasurer(shape));
  const a = ((shape.rotation || 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [[m.x0, m.top], [m.x0 + m.width, m.top], [m.x0 + m.width, m.top + m.height], [m.x0, m.top + m.height]].map(([lx, ly]) => {
    const x = lx / k;
    const y = ly / k;
    // y local hacia abajo; en el mundo y crece hacia el norte
    return [shape.x + x * c - y * s, shape.y - (x * s + y * c)];
  });
}

const inBox = (p, b) => p[0] >= b.x && p[0] <= b.x + b.w && p[1] >= b.y && p[1] <= b.y + b.h;

/** ¿El segmento a–b toca el rectángulo? (Liang–Barsky) */
function segHitsBox(a, b, box) {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, a[0] - box.x) && clip(dx, box.x + box.w - a[0]) && clip(-dy, a[1] - box.y) && clip(dy, box.y + box.h - a[1]);
}

/** ¿Una polilínea (o anillo si `closed`) toca el rectángulo? Con `filled`, también si el rectángulo cae dentro. */
function polyHitsBox(pts, box, closed, filled) {
  if (!pts.length) return false;
  for (let i = 0; i < pts.length; i++) {
    if (inBox(pts[i], box)) return true;
    const j = i + 1 < pts.length ? i + 1 : closed ? 0 : -1;
    if (j >= 0 && segHitsBox(pts[i], pts[j], box)) return true;
  }
  return filled && closed && pointInRing([box.x + box.w / 2, box.y + box.h / 2], pts);
}

/** ¿La geometría REAL de una forma toca el rectángulo de mundo? */
export function shapeTouchesBox(shape, box, est) {
  const b = shapeBBox(shape, est);
  // descarte rápido (la caja de texto estimada puede ser menor que la real: se le da holgura)
  const pad = shape.type === 'text' || shape.type === 'group' ? Math.max(b.w, b.h) * 0.5 : 0;
  if (b.x - pad > box.x + box.w || b.x + b.w + pad < box.x || b.y - pad > box.y + box.h || b.y + b.h + pad < box.y) return false;
  switch (shape.type) {
    case 'point':
      return true;
    case 'image':
      return polyHitsBox(imageCorners(shape), box, true, true);
    case 'text': {
      const q = textWorldCorners(shape, est);
      return q ? polyHitsBox(q, box, true, true) : true;
    }
    case 'group': {
      const kids = shape.clip ? [shape.children[0]] : shape.children;
      return kids.some((c) => c && shapeTouchesBox(c, box, est));
    }
    default: {
      const st = shape.style || {};
      const filled = shape.closed && ((st.fill && st.fill !== 'none') || (st.pattern && st.pattern !== 'none'));
      const rings = flatRings(shape, est.mpp * 0.5);
      if (rings.some((r) => polyHitsBox(r.pts, box, !!shape.closed, false))) return true;
      // el marco entero dentro de un polígono relleno (fuera de sus huecos)
      return !!filled && rings[0] && polyHitsBox(rings[0].pts, box, true, true) && !rings.slice(1).some((h) => pointInRing([box.x + box.w / 2, box.y + box.h / 2], h.pts));
    }
  }
}

/** Caja real (con el texto medido de verdad) para «contener» con Alt. */
function realBBox(shape, est) {
  if (shape.type === 'text') {
    const q = textWorldCorners(shape, est);
    if (q) {
      const xs = q.map((p) => p[0]);
      const ys = q.map((p) => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
  }
  if (shape.type === 'group' && !shape.clip && shape.children.length) {
    const bs = shape.children.map((c) => realBBox(c, est));
    const x = Math.min(...bs.map((b) => b.x));
    const y = Math.min(...bs.map((b) => b.y));
    return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
  }
  return shapeBBox(shape, est);
}

/**
 * Formas que toca un marco de selección (rectángulo de mundo): solo las que
 * tienen algo de su geometría real dentro (el trazo, el texto, el punto; o el
 * marco cae dentro de un relleno). Con `contain`, las que quedan enteras dentro.
 */
export function shapesInBox(doc, box, est, { contain = false } = {}) {
  const out = [];
  for (const { shape } of allTopShapes(doc, { unlockedOnly: true })) {
    let hit;
    if (contain) {
      const b = realBBox(shape, est);
      hit = b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h;
    } else hit = shapeTouchesBox(shape, box, est);
    if (hit) out.push(shape.id);
  }
  return out;
}

/** Formas con algún vértice dentro de un lazo (anillo en coordenadas de mundo). */
export function shapesInLasso(doc, ring, est) {
  const out = [];
  for (const { shape } of allTopShapes(doc, { unlockedOnly: true })) {
    let pts;
    if (shape.type === 'point' || shape.type === 'text') pts = [[shape.x, shape.y]];
    else if (shape.type === 'image') pts = imageCorners(shape);
    else if (shape.type === 'group') {
      const b = shapeBBox(shape, est);
      pts = [[b.x + b.w / 2, b.y + b.h / 2]];
    } else pts = flatRings(shape, est.mpp * 2)[0]?.pts || [];
    if (pts.some((p) => pointInRing(p, ring))) out.push(shape.id);
  }
  return out;
}
