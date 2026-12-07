/**
 * Forma compuesta: un grupo (`compound: true`) que se comporta como un solo
 * objeto y cuyo halo envuelve el CONTORNO EXTERIOR del conjunto (la unión de
 * todas sus formas), no cada forma por separado.
 *
 * El halo es una banda real (unión ensanchada menos la unión), calculada con
 * JSTS en coordenadas de mundo y guardada por grupo: como el grupo es
 * inmutable, la caché vale mientras no cambie. Al ser un trazado común sale
 * igual en pantalla, SVG, PDF e Illustrator (no usa máscaras).
 */

import { flattenNodes, flattenShape, imageCorners, makeGroup, shapeBBox } from './vector.js';
import { loadScript } from './io/loader.js';

export const COMPOUND_HALO = { halo: true, haloColor: '#ffffff', haloWidth: 0.5, haloOpacity: 1 };

/** Grupo nuevo de forma compuesta. Si algún hijo traía halo de trazo, el halo pasa al conjunto. */
export function makeCompound(children) {
  const withCasing = children.find((c) => (c.type === 'path' || c.type === 'point') && c.style?.casing);
  const halo = withCasing
    ? { halo: true, haloColor: withCasing.style.casingColor || '#ffffff', haloWidth: withCasing.style.casingWidth || 0.5, haloOpacity: withCasing.style.casingOpacity ?? 1 }
    : { ...COMPOUND_HALO };
  // el halo de cada forma se apaga: si no, cada una seguiría con el suyo
  const kids = children.map((c) => ((c.type === 'path' || c.type === 'point') && c.style?.casing ? { ...c, style: { ...c.style, casing: false } } : c));
  return { ...makeGroup(kids, { name: 'Forma compuesta' }), compound: true, ...halo };
}

let loading = null;
/** Pide JSTS si falta; `onReady` se llama cuando llega (para redibujar). */
export function ensureJsts(onReady) {
  if (globalThis.jsts) return true;
  if (!loading && typeof document !== 'undefined') {
    loading = loadScript('vendor/jsts.min.js')
      .then(() => {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('gisdraw:jsts'));
        onReady?.();
      })
      .catch(() => (loading = null));
  }
  return false;
}

/* --------------------------------------------------------------- geometría */

function cleanPts(pts) {
  const out = [];
  for (const p of pts) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-9) out.push(p);
  return out;
}

/**
 * Silueta (en metros) de cada forma del conjunto, con su trazo: el polígono
 * crece por el borde según la alineación, la línea es su trazo ensanchado,
 * el punto un círculo y el texto o la imagen su caja.
 */
function silhouettes(J, shapes, mmToM, tol, out = []) {
  const gf = new J.geom.GeometryFactory();
  const C = (p) => new J.geom.Coordinate(p[0], p[1]);
  const ring = (pts) => {
    const r = cleanPts(pts);
    if (r.length < 3) return null;
    return gf.createLinearRing([...r, r[0]].map(C));
  };
  const push = (g) => {
    if (g && !g.isEmpty()) out.push(g);
  };
  for (const s of shapes) {
    if (!s || s.visible === false) continue;
    if (s.type === 'group') {
      // grupo de recorte: cuenta lo que se ve, que es la máscara
      silhouettes(J, s.clip ? s.children.slice(0, 1) : s.children, mmToM, tol, out);
      continue;
    }
    const st = s.style || {};
    const stroke = st.stroke && st.stroke !== 'none' && st.strokeWidth > 0 ? st.strokeWidth * mmToM : 0;
    if (s.type === 'path') {
      if (s.closed) {
        const rings = flattenShape(s, tol);
        const outer = ring(rings[0].pts);
        if (!outer) continue;
        let poly = gf.createPolygon(outer, rings.slice(1).map((r) => ring(r.pts)).filter(Boolean));
        if (!poly.isValid()) poly = poly.buffer(0);
        const align = st.align || 'outside';
        const grow = align === 'outside' ? stroke : align === 'center' ? stroke / 2 : 0;
        push(grow > 0 ? poly.buffer(grow) : poly);
      } else {
        const pts = cleanPts(flattenNodes(s.nodes, false, tol));
        if (pts.length < 2 || !stroke) continue;
        const wave = st.wavy ? (st.waveAmp ?? 0.7) * mmToM : 0;
        push(gf.createLineString(pts.map(C)).buffer(stroke / 2 + wave));
      }
    } else if (s.type === 'point') {
      const r = ((st.pointSize || 2.5) * mmToM) / 2 + stroke / 2;
      push(gf.createPoint(new J.geom.Coordinate(s.x, s.y)).buffer(r));
    } else if (s.type === 'image') {
      const r = ring(imageCorners(s));
      if (r) push(gf.createPolygon(r, []));
    } else if (s.type === 'text') {
      const b = shapeBBox(s, { mmToM, ptToM: mmToM * 0.352778 });
      if (b.w > 0 && b.h > 0) {
        const r = ring([[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]);
        if (r) push(gf.createPolygon(r, []));
      }
    }
  }
  return out;
}

/** Unión de todas las siluetas del conjunto (geometría JSTS), o null. */
export function compoundUnion(J, g, mmToM, tol = 0.05) {
  const parts = silhouettes(J, g.children, mmToM, tol);
  if (!parts.length) return null;
  let u = parts[0];
  for (const p of parts.slice(1)) u = u.union(p);
  return u;
}

/** Banda del halo (unión ensanchada menos la unión), como anillos [[x, y]…] en metros. */
export function compoundHaloRings(J, g, mmToM, tol = 0.05) {
  const w = (g.haloWidth ?? 0.5) * mmToM;
  if (!(w > 0)) return [];
  const u = compoundUnion(J, g, mmToM, tol);
  if (!u || u.isEmpty()) return [];
  const band = u.buffer(w, 8).difference(u);
  const rings = [];
  const walk = (x) => {
    if (!x || x.isEmpty()) return;
    if (x.getGeometryType() === 'Polygon') {
      rings.push(x.getExteriorRing().getCoordinates().map((c) => [c.x, c.y]));
      for (let i = 0; i < x.getNumInteriorRing(); i++) rings.push(x.getInteriorRingN(i).getCoordinates().map((c) => [c.x, c.y]));
    } else for (let i = 0; i < x.getNumGeometries(); i++) walk(x.getGeometryN(i));
  };
  walk(band);
  return rings;
}

const cache = new WeakMap();
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * `<path>` del halo del conjunto, para dibujar por debajo de sus formas; ''
 * si no tiene halo o si JSTS aún no llegó (se pide y se redibuja al llegar).
 */
export function compoundHaloSvg(g, ctx, esc) {
  if (!g.compound || !g.halo || !(g.haloWidth > 0)) return '';
  if (!ensureJsts()) return '';
  // metros por mm de papel: del factor de la proyección de salida
  const [ax, ay] = ctx.P(0, 0);
  const [bx, by] = ctx.P(1000, 0);
  const pxPerM = Math.hypot(bx - ax, by - ay) / 1000;
  if (!(pxPerM > 0)) return '';
  const mmToM = ctx.mmToPx / pxPerM;
  const tolM = (ctx.flatTol ?? 0.3) / pxPerM;
  const key = `${mmToM.toPrecision(6)}|${g.haloWidth}`;
  let c = cache.get(g);
  if (!c || c.key !== key) {
    let rings = [];
    try {
      rings = compoundHaloRings(globalThis.jsts, g, mmToM, Math.max(tolM, mmToM * 0.02));
    } catch {
      rings = [];
    }
    c = { key, rings };
    cache.set(g, c);
  }
  if (!c.rings.length) return '';
  let d = '';
  for (const ring of c.rings) {
    d += `M${ring.map(([x, y]) => {
      const q = ctx.P(x, y);
      return `${r2(q[0])} ${r2(q[1])}`;
    }).join('L')}Z`;
  }
  const op = g.haloOpacity != null && g.haloOpacity < 1 ? ` fill-opacity="${g.haloOpacity}"` : '';
  return `<path d="${d}" fill="${esc(g.haloColor || '#ffffff')}"${op} fill-rule="evenodd" stroke="none" data-halo="compound"/>`;
}
