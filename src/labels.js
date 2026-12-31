/**
 * Etiquetado de capas por atributos.
 *
 * Qué texto: un campo; varios campos unidos con un separador (los vacíos se
 * omiten, así no quedan separadores sueltos); o una plantilla —
 * "{codigo} ({edad:1} Ma)" — con decimales (`{campo:2}`), filtros
 * (`{campo|upper}`: upper, lower, title) y alternativas si el campo está vacío
 * (`{codigo||nombre}`).
 * Dónde:
 *  - puntos y textos: a la derecha y arriba del símbolo, a `offset` mm;
 *  - líneas: CURVADA a lo largo del trazo, centrada en el tramo más largo y
 *    siempre legible de izquierda a derecha (si la línea va hacia el oeste se
 *    recorre al revés); o paralela y recta si se pide "horizontal";
 *  - polígonos: en el polo de inaccesibilidad (el punto interior más alejado
 *    del borde), que es donde un cartógrafo pone el rótulo de una unidad y que,
 *    a diferencia del centroide, cae siempre dentro aunque la forma sea una C.
 *
 * Tipo «geocronología» (`style: 'geochron'`): rotula una edad y su error
 * («6.7 ± 0.4») en una caja junto al punto, con una línea guía opcional desde
 * el punto hasta el borde más cercano de la caja. La caja se puede arrastrar
 * en el lienzo (herramienta Selección); su posición se guarda por objeto en
 * `cfg.offsets[id] = [dx, dy]` (mm de papel, centro de la caja respecto del
 * punto), así acompaña al punto y escala con los símbolos.
 *
 * Las colisiones se resuelven con prioridad por orden de capa (arriba gana) y,
 * dentro de la capa, por tamaño del elemento: una etiqueta que pisaría a otra
 * ya puesta no se dibuja. Es lo mismo que hace QGIS con su motor PAL, en
 * versión greedy.
 */

import { esc } from './style.js';
import { flattenShape, polylineLength } from './vector.js';
import { fieldValue } from './symbology.js';
import { measureText } from './textLayout.js';
import { updateLayer } from './doc.js';

/* --------------------------------------------------------- texto de la etiqueta */

/** Separadores para unir varios campos: id → [etiqueta, función que une los valores]. */
export const LABEL_SEPARATORS = {
  space: ['Espacio', (v) => v.join(' ')],
  dash: ['Guion ( – )', (v) => v.join(' – ')],
  comma: ['Coma ( , )', (v) => v.join(', ')],
  slash: ['Barra ( / )', (v) => v.join(' / ')],
  pipe: ['Barra vertical ( | )', (v) => v.join(' | ')],
  none: ['Sin separador', (v) => v.join('')],
  paren: ['Paréntesis: a (b, c)', (v) => (v.length > 1 ? `${v[0]} (${v.slice(1).join(', ')})` : v.join(''))],
};

const FILTERS = {
  upper: (s) => s.toUpperCase(),
  lower: (s) => s.toLowerCase(),
  title: (s) => s.toLowerCase().replace(/(^|[\s(/-])(\S)/g, (_, a, b) => a + b.toUpperCase()),
  trim: (s) => s.trim(),
};

/** Valor de un campo como texto: los números sin ceros de sobra, con `dec` decimales si se piden. */
function valueText(v, dec) {
  if (v == null || v === '') return '';
  if (dec != null && dec !== '' && Number.isFinite(Number(v))) return Number(v).toFixed(Number(dec));
  if (typeof v === 'number') return String(+v.toPrecision(12));
  return String(v);
}

/** Interior de `{…}`: alternativas `a||b`, cada una con `:decimales` y `|filtros`. */
export function parsePlaceholder(inner) {
  return String(inner)
    .split('||')
    .map((alt) => {
      const [head, ...filters] = alt.split('|').map((x) => x.trim());
      const m = /^(.*?)(?::(\d+))?$/.exec(head);
      return { field: m[1].trim(), dec: m[2] ?? null, filters: filters.filter((f) => FILTERS[f]) };
    });
}

export function evalTemplate(template, shape) {
  return template.replace(/\{([^}]+)\}/g, (_, inner) => {
    for (const a of parsePlaceholder(inner)) {
      let t = valueText(fieldValue(shape, a.field), a.dec).trim();
      if (!t) continue;
      for (const f of a.filters) t = FILTERS[f](t);
      return t;
    }
    return '';
  });
}

/** ¿La configuración de etiquetas tiene de dónde sacar el texto? */
export function hasLabelSource(cfg) {
  if (cfg?.style === 'geochron') return !!cfg.ageField;
  return !!(cfg && ((cfg.template && cfg.template.trim()) || (cfg.fields && cfg.fields.length) || cfg.field));
}

/** Texto «edad ± error» de un objeto; sin edad no hay etiqueta, sin error va solo la edad. */
export function geochronText(shape, cfg) {
  const age = valueText(fieldValue(shape, cfg.ageField), cfg.ageDec).trim();
  if (!age) return '';
  const err = cfg.errField ? valueText(fieldValue(shape, cfg.errField), cfg.errDec ?? cfg.ageDec).trim() : '';
  const unit = cfg.ageUnit && String(cfg.ageUnit).trim() ? ` ${String(cfg.ageUnit).trim()}` : '';
  return err ? `${age} ± ${err}${unit}` : `${age}${unit}`;
}

export function labelText(shape, cfg) {
  if (cfg.style === 'geochron') return geochronText(shape, cfg);
  let t;
  if (cfg.template && cfg.template.trim()) {
    t = evalTemplate(cfg.template, shape);
  } else if (cfg.fields && cfg.fields.length) {
    const vals = cfg.fields.map((f) => valueText(fieldValue(shape, f)).trim()).filter(Boolean);
    t = (LABEL_SEPARATORS[cfg.sep] || LABEL_SEPARATORS.space)[1](vals);
  } else if (cfg.field) {
    t = valueText(fieldValue(shape, cfg.field));
  }
  if (t == null) return '';
  t = String(t).trim();
  return cfg.upper ? t.toUpperCase() : t;
}

/* ------------------------------------------------------------- polylabel */

function pointToRingsDist(x, y, rings) {
  let inside = false;
  let minSq = Infinity;
  for (const ring of rings) {
    for (let i = 0, len = ring.length, j = len - 1; i < len; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      let px = b[0];
      let py = b[1];
      let dx = a[0] - px;
      let dy = a[1] - py;
      if (dx !== 0 || dy !== 0) {
        const t = ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy);
        if (t > 1) {
          px = a[0];
          py = a[1];
        } else if (t > 0) {
          px += dx * t;
          py += dy * t;
        }
      }
      dx = x - px;
      dy = y - py;
      minSq = Math.min(minSq, dx * dx + dy * dy);
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(minSq);
}

/** Polo de inaccesibilidad (algoritmo de Mapbox `polylabel`). */
export function polylabel(rings, precision = 1) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of rings[0]) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (cellSize === 0) return { x: minX, y: minY, d: 0 };
  let h = cellSize / 2;
  const cell = (x, y, hh) => {
    const d = pointToRingsDist(x, y, rings);
    return { x, y, h: hh, d, max: d + hh * Math.SQRT2 };
  };
  const queue = [];
  for (let x = minX; x < maxX; x += cellSize) for (let y = minY; y < maxY; y += cellSize) queue.push(cell(x + h, y + h, h));
  // centroide como primera apuesta
  let A = 0;
  let cx = 0;
  let cy = 0;
  const ring = rings[0];
  for (let i = 0, len = ring.length, j = len - 1; i < len; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const f = a[0] * b[1] - b[0] * a[1];
    cx += (a[0] + b[0]) * f;
    cy += (a[1] + b[1]) * f;
    A += f * 3;
  }
  let best = A ? cell(cx / A, cy / A, 0) : cell(minX + width / 2, minY + height / 2, 0);
  const bboxCell = cell(minX + width / 2, minY + height / 2, 0);
  if (bboxCell.d > best.d) best = bboxCell;
  let guard = 0;
  // la cola se mantiene ordenada insertando cada celda en su lugar (después de las iguales)
  queue.sort((a, b) => a.max - b.max);
  const enqueue = (c) => {
    let lo = 0;
    let hi = queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (queue[mid].max <= c.max) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, c);
  };
  while (queue.length && guard++ < 5000) {
    const c = queue.pop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    h = c.h / 2;
    enqueue(cell(c.x - h, c.y - h, h));
    enqueue(cell(c.x + h, c.y - h, h));
    enqueue(cell(c.x - h, c.y + h, h));
    enqueue(cell(c.x + h, c.y + h, h));
  }
  return { x: best.x, y: best.y, d: best.d };
}

const poles = new WeakMap(); // forma -> { mpp, dx, dy, d }

/**
 * Polo de una forma en pantalla. Con `ctx.placeCache` (la pantalla) se guarda
 * respecto de su primer nodo: al desplazar o editar otra forma no se recalcula.
 */
function poleOf(s, ctx, scrRings) {
  const precision = 1.5 * (ctx.pxUnit ?? 1);
  if (!ctx.placeCache) return polylabel(scrRings(), precision);
  const [ox, oy] = ctx.P(s.nodes[0].x, s.nodes[0].y);
  let c = poles.get(s);
  if (!c || c.mpp !== ctx.mpp) {
    const p = polylabel(scrRings(), precision);
    c = { mpp: ctx.mpp, dx: p.x - ox, dy: p.y - oy, d: p.d };
    poles.set(s, c);
  }
  return { x: ox + c.dx, y: oy + c.dy, d: c.d };
}

/* --------------------------------------------------------------- colisiones */

/** Cajas ya puestas, en una grilla: con miles de etiquetas no se compara cada una con todas. */
class Occupancy {
  constructor(cell) {
    this.cell = cell;
    this.grid = new Map();
  }
  cells(b, f) {
    const c = this.cell;
    for (let x = Math.floor(b.x0 / c); x <= Math.floor(b.x1 / c); x++) {
      for (let y = Math.floor(b.y0 / c); y <= Math.floor(b.y1 / c); y++) if (f(`${x},${y}`)) return true;
    }
    return false;
  }
  hits(b) {
    return this.cells(b, (k) => this.grid.get(k)?.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0));
  }
  add(b) {
    this.cells(b, (k) => {
      const arr = this.grid.get(k);
      if (arr) arr.push(b);
      else this.grid.set(k, [b]);
      return false;
    });
  }
}

/* ---------------------------------------------------------- medida de texto */

export { measureText };

/* ------------------------------------------------------------- render */

const r2 = (v) => Math.round(v * 100) / 100;

/** Tramo más recto y largo de la polilínea donde cabe `need` px. */
function bestStretch(pts, need) {
  // ventana deslizante sobre la longitud acumulada; puntúa por rectitud
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  if (total < need * 1.05) return null;
  let best = null;
  const step = Math.max(need / 4, total / 40);
  for (let s = 0; s + need <= total; s += step) {
    const a = pointAt(pts, cum, s);
    const b = pointAt(pts, cum, s + need);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const straight = chord / need; // 1 = recto
    const centrality = 1 - Math.abs(s + need / 2 - total / 2) / total;
    const score = straight * 2 + centrality;
    if (!best || score > best.score) best = { start: s, end: s + need, score, straight };
  }
  return best && best.straight > 0.6 ? best : null;
}

function pointAt(pts, cum, d) {
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const t = (d - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
  return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
}

function slicePolyline(pts, from, to) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const out = [pointAt(pts, cum, from)];
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > from && cum[i] < to) out.push(pts[i]);
  out.push(pointAt(pts, cum, to));
  return out;
}

/** Polilínea corrida `d` perpendicularmente (positivo: hacia abajo si avanza a la derecha). */
function offsetPolyline(pts, d) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / L) * d, p[1] + ((b[0] - a[0]) / L) * d];
  });
}

/**
 * SVG de las etiquetas de todas las capas visibles.
 * @param layers capas vectoriales en orden de pintado (abajo→arriba)
 * @param ctx { P, mmToPx, ptToPx, viewW, viewH, scale, uid }; con `parts`
 *   devuelve { defs, out } (listas de marcado, una por etiqueta) en vez del texto
 */
export function renderLabels(layers, ctx) {
  const out = [];
  const defs = [];
  // los márgenes están pensados en píxeles de pantalla: en la lámina, en mm
  const px = ctx.pxUnit ?? 1;
  const occ = new Occupancy(Math.max(ctx.viewW, ctx.viewH) / 16 || 100 * px);
  let n = 0;
  // arriba gana: se recorren de la capa superior a la inferior
  for (let li = layers.length - 1; li >= 0; li--) {
    const layer = layers[li];
    const cfg = layer.labels;
    if (!layer.visible || !cfg?.enabled || !hasLabelSource(cfg)) continue;
    if (cfg.minScale && ctx.scale > cfg.minScale) continue;
    const fs = cfg.fontSize * ctx.ptToPx;
    // en pantalla, menos de 3 px no se lee; en el layout las unidades son mm
    if (fs < (ctx.minFont ?? 3)) continue;
    const haloW = cfg.halo ? 2 * cfg.haloWidth * ctx.mmToPx : 0;
    const fontAttrs = `font-family="${esc(cfg.fontFamily)}" font-size="${ctx.ai ? +fs.toFixed(6) : r2(fs)}" font-weight="${cfg.fontWeight}"${cfg.italic ? ' font-style="italic"' : ''}`;
    const fillPaint = `${fontAttrs} fill="${esc(cfg.color)}"`;
    // halo = texto aparte por debajo con trazo grueso; el de relleno lo tapa por
    // dentro y el halo solo se ve por fuera (no depende de paint-order, que el PDF ignora)
    const haloPaint = cfg.halo
      ? `${fontAttrs} fill="${esc(cfg.haloColor)}" stroke="${esc(cfg.haloColor)}" stroke-width="${r2(haloW)}" stroke-linejoin="round" stroke-linecap="round"`
      : null;
    const T = (attrs, inner) => (haloPaint ? `<text ${attrs} ${haloPaint}>${inner}</text>` : '') + `<text ${attrs} ${fillPaint}>${inner}</text>`;

    if (cfg.style === 'geochron') {
      geochronLayer(layer, cfg, ctx, occ, out, { fs, fontAttrs, haloPaint });
      continue;
    }

    // candidatos con prioridad: los elementos grandes primero
    const cands = [];
    for (const s of layer.items) {
      if (s.visible === false) continue;
      const text = labelText(s, cfg);
      if (!text) continue;
      cands.push({ s, text });
    }

    for (const { s, text } of cands) {
      const tw = measureText(text, fs, cfg.fontFamily, cfg.fontWeight, cfg.italic);
      const th = fs * 1.15;
      const pad = haloW / 2 + px;

      if (s.type === 'point' || s.type === 'text') {
        const [x, y] = ctx.P(s.x, s.y);
        const off = cfg.offset * ctx.mmToPx + (s.type === 'point' ? ((s.style.pointSize || 2.5) * ctx.mmToPx) / 2 : 0);
        const tx = x + off;
        const ty = y - off * 0.4;
        const box = { x0: tx - pad, y0: ty - th + fs * 0.2 - pad, x1: tx + tw + pad, y1: ty + fs * 0.25 + pad };
        if (offscreen(box, ctx)) continue;
        if (cfg.avoidOverlap && occ.hits(box)) continue;
        occ.add(box);
        out.push(bg(cfg, box, px) + T(`x="${r2(tx)}" y="${r2(ty)}"`, esc(text)));
        continue;
      }

      if (s.type !== 'path') continue;
      const project = () => flattenShape(s, ctx.mpp * 0.5).map((r) => ({ ...r, scr: r.pts.map(([x, y]) => ctx.P(x, y)) }));

      if (s.closed && cfg.placement !== 'curved' && s.nodes.length > 1) {
        const pl = poleOf(s, ctx, () => project().map((r) => r.scr));
        if (pl.d < Math.min(tw, th) * 0.2 && cfg.avoidOverlap) continue; // polígono muy chico a esta escala
        const box = { x0: pl.x - tw / 2 - pad, y0: pl.y - th / 2 - pad, x1: pl.x + tw / 2 + pad, y1: pl.y + th / 2 + pad };
        if (offscreen(box, ctx)) continue;
        if (cfg.avoidOverlap && occ.hits(box)) continue;
        occ.add(box);
        out.push(bg(cfg, box, px) + T(`x="${r2(pl.x)}" y="${r2(pl.y + fs * 0.35)}" text-anchor="middle"`, esc(text)));
        continue;
      }

      // líneas (o contorno de polígono con placement curvo)
      const rings = project();
      if (!rings.length || rings[0].scr.length < 2) continue;
      let pts = rings[0].scr;
      const total = polylineLength(pts);
      const need = tw + fs * 0.6;
      const reps = cfg.repeat > 0 ? Math.max(1, Math.floor(total / (cfg.repeat * ctx.mmToPx + need))) : 1;
      const stretches = [];
      if (reps === 1) {
        const st = bestStretch(pts, need);
        if (st) stretches.push(st);
      } else {
        const seg = total / reps;
        for (let k = 0; k < reps; k++) {
          const sub = slicePolyline(pts, k * seg, (k + 1) * seg);
          const st = bestStretch(sub, need);
          if (st) stretches.push({ ...st, sub });
        }
      }
      for (const st of stretches) {
        let piece = slicePolyline(st.sub || pts, st.start, st.end);
        // legible: de izquierda a derecha
        if (piece[piece.length - 1][0] < piece[0][0]) piece = piece.slice().reverse();
        const xs = piece.map((p) => p[0]);
        const ys = piece.map((p) => p[1]);
        const box = {
          x0: Math.min(...xs) - fs * 0.6,
          y0: Math.min(...ys) - fs * 0.9 - pad,
          x1: Math.max(...xs) + fs * 0.6,
          y1: Math.max(...ys) + fs * 0.4 + pad,
        };
        if (offscreen(box, ctx)) continue;
        if (cfg.avoidOverlap && occ.hits(box)) continue;
        occ.add(box);
        if (cfg.placement === 'horizontal') {
          const mid = piece[Math.floor(piece.length / 2)];
          out.push(T(`x="${r2(mid[0])}" y="${r2(mid[1] - cfg.offset * ctx.mmToPx)}" text-anchor="middle"`, esc(text)));
          continue;
        }
        const pid = `${ctx.uid}lp${n++}`;
        // desplazada sobre la línea (offset) para no tapar el trazo
        const dy = -(cfg.offset * ctx.mmToPx);
        if (ctx.ai) {
          // Illustrator no sigue `dy` ni el ancla central en un texto sobre trazado: se corre el trazado
          // y el texto parte donde corresponde
          const path = offsetPolyline(piece, dy);
          defs.push(`<path id="${pid}" d="M${path.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}"/>`);
          out.push(T('', `<textPath href="#${pid}" startOffset="${r2(Math.max(0, (polylineLength(path) - tw) / 2))}">${esc(text)}</textPath>`));
          continue;
        }
        defs.push(`<path id="${pid}" d="M${piece.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}"/>`);
        out.push(
          T(`dy="${r2(dy)}"`, `<textPath href="#${pid}" startOffset="50%" text-anchor="middle">${esc(text)}</textPath>`),
        );
      }
    }
  }
  if (ctx.parts) return { defs, out };
  return `<defs>${defs.join('')}</defs>${out.join('')}`;
}

/* ------------------------------------------------------- geocronología */

/** Punto de anclaje de un objeto: el punto, el texto, el interior del polígono o el medio de la línea. */
function anchorOf(s, ctx) {
  if (s.type === 'point' || s.type === 'text') {
    const [x, y] = ctx.P(s.x, s.y);
    return { x, y, r: s.type === 'point' ? ((s.style?.pointSize || 2.5) * ctx.mmToPx) / 2 : 0 };
  }
  if (s.type !== 'path') return null;
  const project = () => flattenShape(s, ctx.mpp * 0.5).map((r) => r.pts.map(([x, y]) => ctx.P(x, y)));
  if (s.closed && s.nodes.length > 1) {
    const pl = poleOf(s, ctx, project);
    return { x: pl.x, y: pl.y, r: 0 };
  }
  const rings = project();
  if (!rings.length || rings[0].length < 2) return null;
  const pts = rings[0];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const [x, y] = pointAt(pts, cum, cum[cum.length - 1] / 2);
  return { x, y, r: 0 };
}

/** Color del símbolo de un objeto (relleno, o el trazo si no tiene relleno). */
function symbolColor(s) {
  const st = s.style || {};
  if (st.fill && st.fill !== 'none') return st.fill;
  if (st.stroke && st.stroke !== 'none') return st.stroke;
  return null;
}

/**
 * Caja de una etiqueta de geocronología en pantalla: centro según `offsets`
 * o, por defecto, a la derecha del punto.
 */
export function geochronBox(anchor, tw, fs, cfg, id, mmToPx) {
  const padX = fs * 0.3;
  const padY = fs * 0.12;
  const bw = tw + 2 * padX;
  const bh = fs * 1.2 + 2 * padY;
  const man = cfg.offsets?.[id];
  const cx = man ? anchor.x + man[0] * mmToPx : anchor.x + anchor.r + (cfg.offset ?? 1.2) * mmToPx + bw / 2;
  const cy = man ? anchor.y + man[1] * mmToPx : anchor.y;
  return { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2, cx, cy, manual: !!man };
}

/** Línea guía: del borde del símbolo al punto más cercano del borde de la caja (null si se tocan). */
export function leaderLine(anchor, box, minGap = 0) {
  const qx = Math.min(Math.max(anchor.x, box.x0), box.x1);
  const qy = Math.min(Math.max(anchor.y, box.y0), box.y1);
  const d = Math.hypot(qx - anchor.x, qy - anchor.y);
  if (d <= anchor.r + minGap) return null;
  const k = anchor.r / d;
  return [anchor.x + (qx - anchor.x) * k, anchor.y + (qy - anchor.y) * k, qx, qy];
}

/** Documento con la caja de etiqueta de `shapeId` movida a `off` (mm), o devuelta a su lugar con `null`. */
export function setLabelOffset(doc, layerId, shapeId, off) {
  return updateLayer(doc, layerId, (l) => {
    const offsets = { ...(l.labels?.offsets || {}) };
    if (off) offsets[shapeId] = off;
    else delete offsets[shapeId];
    return { ...l, labels: { ...l.labels, offsets } };
  });
}

function geochronLayer(layer, cfg, ctx, occ, out, { fs, fontAttrs, haloPaint }) {
  const lines = [];
  const boxes = [];
  const cands = [];
  for (const s of layer.items) {
    if (s.visible === false) continue;
    const text = geochronText(s, cfg);
    if (text) cands.push({ s, text });
  }
  // las movidas a mano primero: el usuario ya eligió dónde van
  cands.sort((a, b) => !!cfg.offsets?.[b.s.id] - !!cfg.offsets?.[a.s.id]);
  const lw = (cfg.leaderWidth ?? 0.25) * ctx.mmToPx;
  for (const { s, text } of cands) {
    const a = anchorOf(s, ctx);
    if (!a) continue;
    const tw = measureText(text, fs, cfg.fontFamily, cfg.fontWeight, cfg.italic);
    const box = geochronBox(a, tw, fs, cfg, s.id, ctx.mmToPx);
    const boxOff = offscreen(box, ctx);
    const anchorOff = offscreen({ x0: a.x, y0: a.y, x1: a.x, y1: a.y }, ctx);
    if (boxOff && anchorOff) continue;
    if (boxOff || anchorOff) ctx.crosses = true;
    if (!box.manual && cfg.avoidOverlap && occ.hits(box)) continue;
    occ.add(box);
    const col = (cfg.colorFromSymbol && symbolColor(s)) || cfg.color;
    if (cfg.leader) {
      const ln = leaderLine(a, box, 0.4 * ctx.mmToPx);
      if (ln) {
        const lc = cfg.leaderFromText ? col : cfg.leaderColor || '#111827';
        lines.push(`<line x1="${r2(ln[0])}" y1="${r2(ln[1])}" x2="${r2(ln[2])}" y2="${r2(ln[3])}" stroke="${esc(lc)}" stroke-width="${r2(lw)}" stroke-linecap="round"/>`);
      }
    }
    let g = '';
    if (cfg.box !== false) {
      const border = cfg.boxBorder ? ` stroke="${esc(cfg.boxBorderColor || '#111827')}" stroke-width="${r2(lw)}"` : '';
      g += `<rect x="${r2(box.x0)}" y="${r2(box.y0)}" width="${r2(box.x1 - box.x0)}" height="${r2(box.y1 - box.y0)}" fill="${esc(cfg.boxColor || '#ffffff')}" fill-opacity="${cfg.boxOpacity ?? 1}"${border}/>`;
    }
    const attrs = `x="${r2(box.cx)}" y="${r2(box.cy + fs * 0.36)}" text-anchor="middle"`;
    if (haloPaint && cfg.box === false) g += `<text ${attrs} ${haloPaint}>${esc(text)}</text>`;
    g += `<text ${attrs} ${fontAttrs} fill="${esc(col)}">${esc(text)}</text>`;
    boxes.push(g);
    ctx.labelHits?.push({ layerId: layer.id, shapeId: s.id, box, anchor: [a.x, a.y], mmToPx: ctx.mmToPx });
  }
  // las líneas por debajo de todas las cajas: una guía nunca tacha otra etiqueta
  out.push(lines.join('') + boxes.join(''));
}

function offscreen(b, ctx) {
  const off = b.x1 < 0 || b.y1 < 0 || b.x0 > ctx.viewW || b.y0 > ctx.viewH;
  // `crosses`: alguna etiqueta queda cortada por el borde (hay que recortar la capa)
  if (!off && (b.x0 < 0 || b.y0 < 0 || b.x1 > ctx.viewW || b.y1 > ctx.viewH)) ctx.crosses = true;
  return off;
}

function bg(cfg, box, px = 1) {
  if (!cfg.background) return '';
  return `<rect x="${r2(box.x0)}" y="${r2(box.y0)}" width="${r2(box.x1 - box.x0)}" height="${r2(box.y1 - box.y0)}" rx="${r2(2 * px)}" fill="${esc(
    cfg.backgroundColor,
  )}" fill-opacity="0.85"/>`;
}
