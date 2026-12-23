/**
 * SVG → formas de GISDrawer, con su estilo.
 *
 * Es la puerta de entrada de Illustrator: al copiar, Illustrator deja en el
 * portapapeles el CÓDIGO SVG de lo seleccionado (Preferencias → Gestión del
 * portapapeles → «Copiar como: código SVG»), y aquí se traduce a trazos con
 * nodos Bézier, rellenos, trazos, segmentados, degradados, textos, grupos y
 * máscaras de recorte. También abre archivos .svg (de Illustrator, Inkscape,
 * QGIS…), con una capa por cada capa de primer nivel del archivo.
 *
 * Medidas: un SVG de Illustrator mide en puntos (1 unidad = 1 pt = 0,3528 mm);
 * uno con `width="210mm"` y `viewBox` se mide con esa relación; uno sin
 * unidades de otro programa, a 96 px por pulgada. Las medidas de papel se
 * llevan al terreno con la escala de referencia del documento, así que un
 * trazo de 1 pt en Illustrator es un trazo de 0,35 mm en el mapa impreso a
 * esa escala, y un texto de 9 pt sigue siendo de 9 pt.
 *
 * Funciona sin DOM (pruebas en Node): trae su propio lector de XML mínimo si
 * no hay `DOMParser`.
 */

import { svgSeal } from './aiSvg.js';
import { normalizeRuns } from '../richText.js';
import { makeGroup, makePath, makeText } from '../vector.js';
import { defaultStyle } from '../style.js';

export const PT_MM = 25.4 / 72;
export const PX_MM = 25.4 / 96;

/* ================================================================ colores */

const NAMED = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff',
  aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000',
  olive: '#808000', lime: '#00ff00', navy: '#000080', purple: '#800080', teal: '#008080', orange: '#ffa500', brown: '#a52a2a',
  pink: '#ffc0cb', gold: '#ffd700', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', lightgray: '#d3d3d3', lightgrey: '#d3d3d3',
  darkblue: '#00008b', darkgreen: '#006400', darkred: '#8b0000', skyblue: '#87ceeb', beige: '#f5f5dc', tan: '#d2b48c',
  khaki: '#f0e68c', salmon: '#fa8072', violet: '#ee82ee', indigo: '#4b0082', crimson: '#dc143c', coral: '#ff7f50',
};

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** Color CSS → { color: '#rrggbb', alpha } | 'none' | null (no entendido). */
export function parseColor(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (s === 'none' || s === 'transparent') return 'none';
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { color: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (x) => (x.endsWith('%') ? (parseFloat(x) * 255) / 100 : parseFloat(x));
    const a = p[3] == null ? 1 : p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
    return { color: `#${hex2(ch(p[0]))}${hex2(ch(p[1]))}${hex2(ch(p[2]))}`, alpha: Number.isFinite(a) ? a : 1 };
  }
  if (NAMED[s]) return { color: NAMED[s], alpha: 1 };
  // cualquier otro color CSS (hsl(), nombres raros): que lo resuelva el navegador
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = '#010203';
    c.fillStyle = s;
    if (c.fillStyle !== '#010203') return parseColor(c.fillStyle);
  }
  return null;
}

/* ============================================================ transformaciones */

const ID = [1, 0, 0, 1, 0, 0];

export function mul(m, n) {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** `transform="…"` → matriz [a b c d e f]. */
export function parseTransform(s) {
  let m = ID;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(s))) {
    const a = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n = ID;
    switch (t[1]) {
      case 'matrix':
        if (a.length === 6) n = a;
        break;
      case 'translate':
        n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
        break;
      case 'scale':
        n = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const r = ((a[0] || 0) * Math.PI) / 180;
        const c = Math.cos(r);
        const sn = Math.sin(r);
        n = [c, sn, -sn, c, 0, 0];
        if (a.length >= 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX':
        n = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        n = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
    }
    m = mul(m, n);
  }
  return m;
}

/** Factor de escala medio de una matriz (para grosores y tamaños de letra). */
const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

/* ================================================================ trazados */

/**
 * `d` de un <path> → subtrayectos con nodos Bézier en el espacio del elemento:
 * [{ nodes: [{x, y, hIn, hOut}], closed }]. Las cuadráticas y los arcos se
 * pasan a cúbicas, que es lo que guarda GISDrawer.
 */
export function parsePathD(d, M = null) {
  const s = String(d || '');
  let i = 0;
  const N = s.length;
  const skip = () => {
    // espacio, coma, tabulación, saltos de línea
    let c;
    while (i < N && ((c = s.charCodeAt(i)) === 32 || c === 44 || c === 10 || c === 13 || c === 9 || c === 12)) i++;
  };
  // número SVG: signo, enteros, decimales y exponente; sin regex ni subcadenas
  const num = () => {
    skip();
    const st = i;
    let c = s.charCodeAt(i);
    if (c === 45 || c === 43) c = s.charCodeAt(++i);
    let digits = 0;
    while (c >= 48 && c <= 57) {
      c = s.charCodeAt(++i);
      digits++;
    }
    if (c === 46) {
      c = s.charCodeAt(++i);
      while (c >= 48 && c <= 57) {
        c = s.charCodeAt(++i);
        digits++;
      }
    }
    if (!digits) {
      i = st;
      return null;
    }
    if (c === 101 || c === 69) {
      let j = i + 1;
      let e = s.charCodeAt(j);
      if (e === 45 || e === 43) e = s.charCodeAt(++j);
      if (e >= 48 && e <= 57) {
        while (e >= 48 && e <= 57) e = s.charCodeAt(++j);
        i = j;
      }
    }
    return +s.substring(st, i);
  };
  const flag = () => {
    skip();
    const c = s.charCodeAt(i);
    if (c === 48 || c === 49) {
      i++;
      return c === 49;
    }
    return null;
  };
  const isLetter = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const subs = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastC = null; // último control de cúbica (para S)
  let lastQ = null; // último control de cuadrática (para T)
  let cmd = null;
  // con una matriz, los nodos salen ya transformados (sin una segunda copia de cada trazo)
  const ma = M ? M[0] : 1;
  const mb = M ? M[1] : 0;
  const mc = M ? M[2] : 0;
  const md = M ? M[3] : 1;
  const me = M ? M[4] : 0;
  const mf = M ? M[5] : 0;
  const pt = (px, py) => ({ x: ma * px + mc * py + me, y: mb * px + md * py + mf });
  const start = (px, py) => {
    const q = pt(px, py);
    cur = { nodes: [{ x: q.x, y: q.y, hIn: null, hOut: null }], closed: false };
    subs.push(cur);
  };
  const lineTo = (px, py) => {
    if (!cur) start(x, y);
    const q = pt(px, py);
    cur.nodes.push({ x: q.x, y: q.y, hIn: null, hOut: null });
  };
  const cubicTo = (c1x, c1y, c2x, c2y, px, py) => {
    if (!cur) start(x, y);
    cur.nodes[cur.nodes.length - 1].hOut = pt(c1x, c1y);
    const q = pt(px, py);
    cur.nodes.push({ x: q.x, y: q.y, hIn: pt(c2x, c2y), hOut: null });
  };
  while (i < s.length) {
    skip();
    if (i >= s.length) break;
    if (isLetter(s.charCodeAt(i))) cmd = s[i++];
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    if (C === 'Z') {
      if (cur) {
        cur.closed = true;
        x = sx;
        y = sy;
        cur = null;
      }
      lastC = lastQ = null;
      cmd = null;
      continue;
    }
    if (C === 'M') {
      const a = num();
      const b = num();
      if (a == null || b == null) break;
      x = ox + a;
      y = oy + b;
      sx = x;
      sy = y;
      start(x, y);
      cmd = rel ? 'l' : 'L'; // pares siguientes = líneas
      lastC = lastQ = null;
      continue;
    }
    if (C === 'L') {
      const a = num();
      const b = num();
      if (a == null || b == null) break;
      x = ox + a;
      y = oy + b;
      lineTo(x, y);
      lastC = lastQ = null;
    } else if (C === 'H') {
      const a = num();
      if (a == null) break;
      x = (rel ? x : 0) + a;
      lineTo(x, y);
      lastC = lastQ = null;
    } else if (C === 'V') {
      const a = num();
      if (a == null) break;
      y = (rel ? y : 0) + a;
      lineTo(x, y);
      lastC = lastQ = null;
    } else if (C === 'C') {
      const v = [num(), num(), num(), num(), num(), num()];
      if (v.some((q) => q == null)) break;
      cubicTo(ox + v[0], oy + v[1], ox + v[2], oy + v[3], ox + v[4], oy + v[5]);
      lastC = [ox + v[2], oy + v[3]];
      x = ox + v[4];
      y = oy + v[5];
      lastQ = null;
    } else if (C === 'S') {
      const v = [num(), num(), num(), num()];
      if (v.some((q) => q == null)) break;
      const c1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
      cubicTo(c1[0], c1[1], ox + v[0], oy + v[1], ox + v[2], oy + v[3]);
      lastC = [ox + v[0], oy + v[1]];
      x = ox + v[2];
      y = oy + v[3];
      lastQ = null;
    } else if (C === 'Q' || C === 'T') {
      let q;
      let p;
      if (C === 'Q') {
        const v = [num(), num(), num(), num()];
        if (v.some((z) => z == null)) break;
        q = [ox + v[0], oy + v[1]];
        p = [ox + v[2], oy + v[3]];
      } else {
        const v = [num(), num()];
        if (v.some((z) => z == null)) break;
        q = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
        p = [ox + v[0], oy + v[1]];
      }
      cubicTo(x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y), p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1]), p[0], p[1]);
      lastQ = q;
      lastC = null;
      x = p[0];
      y = p[1];
    } else if (C === 'A') {
      const rx = num();
      const ry = num();
      const rot = num();
      const large = flag();
      const sweep = flag();
      const ex = num();
      const ey = num();
      if ([rx, ry, rot, large, sweep, ex, ey].some((q) => q == null)) break;
      const px = ox + ex;
      const py = oy + ey;
      for (const c of arcToCubics(x, y, rx, ry, rot, large, sweep, px, py)) cubicTo(...c);
      x = px;
      y = py;
      lastC = lastQ = null;
    } else {
      break;
    }
  }
  return subs.filter((sp) => sp.nodes.length >= 2 || sp.closed);
}

/** Arco elíptico de SVG → cúbicas [c1x, c1y, c2x, c2y, x, y]. */
function arcToCubics(x1, y1, rx, ry, angle, large, sweep, x2, y2) {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const step = dt / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const pt = (t) => {
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    return [cx + cos * ex - sin * ey, cy + sin * ex + cos * ey];
  };
  const der = (t) => {
    const ex = -rx * Math.sin(t);
    const ey = ry * Math.cos(t);
    return [cos * ex - sin * ey, sin * ex + cos * ey];
  };
  const out = [];
  for (let j = 0; j < n; j++) {
    const a = t1 + j * step;
    const b = a + step;
    const p0 = pt(a);
    const p3 = pt(b);
    const d0 = der(a);
    const d3 = der(b);
    out.push([p0[0] + k * d0[0], p0[1] + k * d0[1], p3[0] - k * d3[0], p3[1] - k * d3[1], p3[0], p3[1]]);
  }
  return out;
}

/** Elementos básicos → `d` equivalente. */
function shapeToD(el) {
  const n = (k, def = 0) => {
    const v = parseFloat(el.getAttribute(k));
    return Number.isFinite(v) ? v : def;
  };
  switch (el.tagName.toLowerCase().replace(/^svg:/, '')) {
    case 'path':
      return el.getAttribute('d') || '';
    case 'rect': {
      const x = n('x');
      const y = n('y');
      const w = n('width');
      const h = n('height');
      if (w <= 0 || h <= 0) return '';
      let rx = el.hasAttribute('rx') ? n('rx') : el.hasAttribute('ry') ? n('ry') : 0;
      let ry = el.hasAttribute('ry') ? n('ry') : rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case 'circle':
    case 'ellipse': {
      const cx = n('cx');
      const cy = n('cy');
      const rx = el.tagName.toLowerCase().endsWith('circle') ? n('r') : n('rx');
      const ry = el.tagName.toLowerCase().endsWith('circle') ? n('r') : n('ry');
      if (rx <= 0 || ry <= 0) return '';
      return `M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`;
    }
    case 'line':
      return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline':
    case 'polygon': {
      const p = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      if (p.length < 4) return '';
      let d = `M${p[0]} ${p[1]}`;
      for (let k = 2; k + 1 < p.length; k += 2) d += `L${p[k]} ${p[k + 1]}`;
      return el.tagName.toLowerCase().endsWith('polygon') ? `${d}Z` : d;
    }
    default:
      return '';
  }
}

/* ================================================================== CSS */

const STYLE_PROPS = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'visibility', 'opacity', 'display', 'clip-path', 'mix-blend-mode',
  'letter-spacing', 'word-spacing',
];
const INHERITED = new Set(['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'visibility', 'letter-spacing', 'word-spacing']);

/** Hojas de estilo de Illustrator (`.cls-1{fill:#fff;}`) → reglas simples. */
export function parseCss(text) {
  const rules = [];
  const clean = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
  let order = 0;
  for (const block of clean.split('}')) {
    const [sel, body] = block.split('{');
    if (!body) continue;
    const decls = parseDecls(body);
    for (const one of sel.split(',')) {
      const s = one.trim();
      if (!s || /[\s>+~:[]/.test(s)) continue; // solo selectores simples
      const parts = s.match(/[.#]?[^.#]+/g) || [];
      const spec = parts.reduce((a, p) => a + (p[0] === '#' ? 100 : p[0] === '.' ? 10 : 1), 0);
      rules.push({ parts, spec, order: order++, decls });
    }
  }
  return rules.sort((a, b) => a.spec - b.spec || a.order - b.order);
}

function parseDecls(body) {
  const out = {};
  for (const d of String(body).split(';')) {
    const k = d.indexOf(':');
    if (k < 0) continue;
    const name = d.slice(0, k).trim().toLowerCase();
    const val = d.slice(k + 1).replace(/!important/, '').trim();
    if (name) out[name] = val;
  }
  return out;
}

function matches(el, parts) {
  const tag = el.tagName.toLowerCase();
  const cls = new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean));
  return parts.every((p) => (p[0] === '.' ? cls.has(p.slice(1)) : p[0] === '#' ? el.getAttribute('id') === p.slice(1) : p === '*' || p.toLowerCase() === tag));
}

/* ================================================================ XML */

/** DOMParser si existe (navegador); si no, un lector mínimo suficiente para SVG. */
export function parseXml(text) {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (!doc.querySelector('parsererror')) return doc.documentElement;
    const doc2 = new DOMParser().parseFromString(text, 'text/html');
    const svg = doc2.querySelector('svg');
    if (svg) return new DOMParser().parseFromString(new XMLSerializer().serializeToString(svg), 'image/svg+xml').documentElement;
    throw new Error('SVG mal formado');
  }
  return miniXml(text);
}

function miniXml(text) {
  const src = String(text).replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[\s\S]*?>/i, '');
  const root = { tagName: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const ent = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, '&');
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) {
      top.children.push({ tagName: '#text', text: m[1] });
    } else if (m[6] != null) {
      if (m[6].trim()) top.children.push({ tagName: '#text', text: ent(m[6]) });
    } else if (m[2]) {
      if (stack.length > 1) stack.pop();
    } else {
      const attrs = {};
      const ar = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4]))) attrs[a[1]] = ent(a[3] ?? a[4]);
      const el = { tagName: m[3], attrs, children: [], parent: top };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  const wrap = (n) => {
    if (n.tagName === '#text') return { nodeType: 3, textContent: n.text, tagName: '#text' };
    const kids = n.children.map(wrap);
    const el = {
      nodeType: 1,
      tagName: n.tagName,
      childNodes: kids,
      get children() {
        return kids.filter((k) => k.nodeType === 1);
      },
      getAttribute: (k) => (k in n.attrs ? n.attrs[k] : null),
      hasAttribute: (k) => k in n.attrs,
      get textContent() {
        return kids.map((k) => k.textContent).join('');
      },
    };
    for (const k of kids) k.parentNode = el;
    return el;
  };
  const r = wrap(root);
  const svg = r.children.find((c) => c.tagName.replace(/^svg:/, '') === 'svg');
  if (!svg) throw new Error('No hay un elemento <svg>');
  return svg;
}

function* descendants(el) {
  for (const c of el.children || []) {
    yield c;
    yield* descendants(c);
  }
}

/* ============================================================ unidades */

function lengthMm(v) {
  const m = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px|)\s*$/i.exec(String(v ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  return { n, unit: u, mm: u === 'mm' ? n : u === 'cm' ? n * 10 : u === 'in' ? n * 25.4 : u === 'pt' ? n * PT_MM : u === 'pc' ? n * 12 * PT_MM : null };
}

/**
 * Huellas de Illustrator. Lo copiado como código SVG suele venir sin el
 * comentario «Generator» ni `data-name`: lo delatan el límite de esquina 10
 * que Illustrator escribe en cada trazo, el id de la capa (Layer_1, Capa_1…),
 * las clases cortas de «Copiar como SVG» (`.a{…}`) o el `x="0px" y="0px"` de
 * «Guardar como SVG». Sin esto, un SVG sin unidades se lee a 96 px/pulgada y
 * lo pegado de Illustrator queda al 75 % de su tamaño.
 */
const ILLUSTRATOR_RE = /Adobe Illustrator|data-name=|class="cls-\d|stroke-miterlimit\s*(?::\s*|=\s*["'])10(?![\d.])|id="(?:Layer|Capa|Calque|Ebene|Livello|Camada)_\d+"|<style[^>]*>\s*\.[a-z]{1,2}\s*\{|\bx="0px"\s+y="0px"/;

/**
 * Lo exportado por GISDrawer lleva dentro sus capas originales: si nadie lo
 * cambió después, se devuelven con las imágenes del propio SVG (`hrefs`: por
 * id de la forma, o de la capa si es ráster). null si fue editado en otro
 * programa: entonces vale lo que se dibuja, no lo guardado.
 */
function sealedRegion(root, data, raw) {
  if (!Array.isArray(data.layers) || !(data.refScale > 0) || data.seal !== svgSeal(raw)) return null;
  const rasters = new Set(data.layers.map((l) => l.raster).filter(Boolean));
  const hrefs = {};
  for (const el of descendants(root)) {
    if (el.tagName.toLowerCase() !== 'image') continue;
    for (let p = el; p?.getAttribute; p = p.parentNode) {
      const id = p.getAttribute('data-id') || (rasters.has(p.getAttribute('id')) ? p.getAttribute('id') : null);
      if (!id) continue;
      hrefs[id] = el.getAttribute('xlink:href') || el.getAttribute('href');
      break;
    }
  }
  return { ...data, hrefs };
}

/** mm de papel por unidad del SVG. */
export function unitMmOf(svgEl, text, fallback = null) {
  const vb = (svgEl.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const w = lengthMm(svgEl.getAttribute('width'));
  const illustrator = ILLUSTRATOR_RE.test(text);
  const base = fallback ?? (illustrator ? PT_MM : PX_MM);
  if (w && w.mm != null) return vb.length === 4 && vb[2] > 0 ? w.mm / vb[2] : w.mm / w.n;
  if (w && vb.length === 4 && vb[2] > 0 && w.n > 0) return (w.n * base) / vb[2];
  return base;
}

/* ============================================================ importación */

const DEFAULT_NAMES = { path: 'Trazado', rect: 'Rectángulo', circle: 'Círculo', ellipse: 'Elipse', line: 'Línea', polyline: 'Polilínea', polygon: 'Polígono' };

/**
 * @param {string} text SVG
 * @param {{refScale: number, center?: [number, number], unitMm?: number}} opts
 * @returns {{ shapes, layers: {name, shapes}[], warnings: string[], gisdrawer: object|null, region?: object }}
 *   `shapes`: todo lo importado (grupos conservados), en coordenadas de mundo,
 *   centrado en `center`. `layers`: lo mismo repartido por capa de primer
 *   nivel. `gisdrawer`: si el SVG lo copió GISDrawer, sus formas originales.
 */
export function importSvg(text, { refScale = 25000, center = [0, 0], unitMm = null, extraBox = null, anchor = null } = {}) {
  const raw = String(text);
  const at = raw.search(/<svg[\s>]/i);
  if (at < 0) throw new Error('No es SVG');
  // lo que venga antes de <svg (texto suelto del portapapeles) sobra, salvo la cabecera XML
  const root = parseXml(/^\s*<(\?xml|!--|!DOCTYPE)/i.test(raw) ? raw : raw.slice(at));
  const warnings = new Set();

  // ---- copiado por GISDrawer: sus formas exactas
  for (const el of descendants(root)) {
    if (el.tagName.toLowerCase().replace(/^svg:/, '') === 'metadata' && el.getAttribute('id') === 'gisdrawer') {
      try {
        const data = JSON.parse(el.textContent);
        if (data?.app === 'GISDrawer' && data.kind === 'region') {
          const region = sealedRegion(root, data, raw);
          if (region) return { shapes: [], layers: [], warnings: [], gisdrawer: null, region };
        } else if (data?.app === 'GISDrawer' && Array.isArray(data.shapes)) return { shapes: [], layers: [], warnings: [], gisdrawer: data };
      } catch {
        /* metadatos ilegibles: se importa como SVG común */
      }
    }
  }

  const k = unitMm ?? unitMmOf(root, text);
  const byId = new Map();
  let css = [];
  for (const el of descendants(root)) {
    const id = el.getAttribute('id');
    if (id) byId.set(id, el);
    if (el.tagName.toLowerCase().replace(/^svg:/, '') === 'style') css = css.concat(parseCss(el.textContent));
  }
  css.sort((a, b) => a.spec - b.spec || a.order - b.order);
  for (const r of css) r.picked = pick(r.decls); // una sola vez, no por elemento
  const usesId = css.some((r) => r.parts.some((q) => q[0] === '#'));

  // raíz: viewBox desplazado
  const vb = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const rootM = vb.length === 4 ? [1, 0, 0, 1, -vb[0], -vb[1]] : ID;

  // Los selectores son simples (etiqueta, clase, id): el estilo de un elemento depende solo de su padre y de sus
  // propios atributos. Miles de trazos hermanos con la misma clase comparten el cálculo.
  const memo = new WeakMap(); // objeto de estilo del padre → Map(clave → estilo)
  const computed = (el, parent) => {
    const own = {};
    let key = el.tagName;
    if (css.length) key += `|${el.getAttribute('class') || ''}${usesId ? `|${el.getAttribute('id') || ''}` : ''}`;
    for (const p of STYLE_PROPS) {
      const v = el.getAttribute(p);
      if (v != null) {
        own[p] = v;
        key += `|${p}=${v}`;
      }
    }
    const styleAttr = el.getAttribute('style');
    if (styleAttr != null) key += `|style=${styleAttr}`;
    let table = parent ? memo.get(parent) : null;
    if (parent && !table) memo.set(parent, (table = new Map()));
    const hit = table?.get(key);
    if (hit) return hit;
    if (css.length) for (const r of css) if (matches(el, r.parts)) Object.assign(own, r.picked);
    if (styleAttr != null) Object.assign(own, pick(parseDecls(styleAttr)));
    const out = {};
    for (const k2 in parent || {}) if (INHERITED.has(k2)) out[k2] = parent[k2];
    for (const k2 in own) if (own[k2] !== 'inherit') out[k2] = own[k2];
    table?.set(key, out);
    return out;
  };

  const images = []; // imágenes incrustadas: esquinas (sup. izq., sup. der., inf. izq.) en unidades del SVG
  const linked = new Set(); // nombres de archivos vinculados que no vienen dentro del SVG
  let topEl = null; // elemento de primer nivel que se está recorriendo (para ubicar las imágenes entre las capas)
  const walk = (el, m, parentStyle, opacity) => {
    const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
    if (['defs', 'clippath', 'mask', 'pattern', 'lineargradient', 'radialgradient', 'style', 'title', 'desc', 'metadata', 'symbol', 'marker', 'filter', 'script', 'foreignobject'].includes(tag)) return [];
    const cs = computed(el, parentStyle);
    if (cs.display === 'none' || cs.visibility === 'hidden') return [];
    let M = mul(m, parseTransform(el.getAttribute('transform')));
    const op = opacity * (cs.opacity != null ? clamp01(parseFloat(cs.opacity)) : 1);
    if (tag !== 'image' && cs['mix-blend-mode'] && cs['mix-blend-mode'] !== 'normal') warnings.add(`modo de fusión «${cs['mix-blend-mode']}» aplicado como normal en algunos objetos`);
    let out = [];
    switch (tag) {
      case 'svg':
      case 'g':
      case 'a':
      case 'switch': {
        if (tag === 'svg' && el !== root) {
          const x = parseFloat(el.getAttribute('x')) || 0;
          const y = parseFloat(el.getAttribute('y')) || 0;
          M = mul(M, [1, 0, 0, 1, x, y]);
          const v2 = (el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
          const w = parseFloat(el.getAttribute('width'));
          const hh = parseFloat(el.getAttribute('height'));
          if (v2.length === 4 && w > 0 && hh > 0) M = mul(M, [w / v2[2], 0, 0, hh / v2[3], -v2[0] * (w / v2[2]), -v2[1] * (hh / v2[3])]);
        }
        for (const c of el.children) for (const q of walk(c, M, cs, op)) out.push(q);
        out = mergeTextHalos(out);
        const name = el.getAttribute('data-name') || (el.getAttribute('id') || '').replace(/_/g, ' ') || null;
        out = withClip(el, out, M, cs);
        if (out.length > 1 || (out.length === 1 && name)) {
          const g = makeGroup(out, { name: name || 'Grupo' });
          g._svgName = name;
          g._svgId = el.getAttribute('id') || null;
          return [g];
        }
        return out;
      }
      case 'use': {
        const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
        const target = byId.get(href.replace(/^#/, ''));
        if (!target) return [];
        const x = parseFloat(el.getAttribute('x')) || 0;
        const y = parseFloat(el.getAttribute('y')) || 0;
        const tt = target.tagName.toLowerCase().replace(/^svg:/, '');
        const node = tt === 'symbol' ? { ...target, tagName: 'g', getAttribute: (q) => (q === 'transform' ? null : target.getAttribute(q)), hasAttribute: (q) => q !== 'transform' && target.hasAttribute(q), children: target.children } : target;
        out = walk(node, mul(M, [1, 0, 0, 1, x, y]), cs, op);
        return withClip(el, out, M, cs);
      }
      case 'path':
      case 'rect':
      case 'circle':
      case 'ellipse':
      case 'line':
      case 'polyline':
      case 'polygon': {
        const subs = parsePathD(shapeToD(el), M);
        if (!subs.length) return [];
        const style = styleFor(cs, scaleOf(M) * k, op);
        const name = el.getAttribute('data-name') || el.getAttribute('id') || DEFAULT_NAMES[tag];
        out = subsToShapes(subs, style, name);
        const gref = style.gradient && /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(cs.fill || '');
        const g = gref && gradientOf(byId, gref[1]);
        if (g) {
          // cada forma con su recuadro: el degradado se ajusta para que los colores queden donde estaban
          const fit = (sh) => {
            if (sh.type === 'group') return sh.children.forEach(fit);
            const box = subsBox([{ nodes: sh.nodes, closed: sh.closed }]);
            if (box) sh.style = { ...sh.style, gradient: fitGradient(g, M, box) };
          };
          out.forEach(fit);
        }
        return withClip(el, out, M, cs);
      }
      case 'text':
        out = [...el.children].some(isTextPath) ? pathText(el, M, cs, op, k, computed, byId) : textShapes(el, M, cs, op, k, computed);
        return withClip(el, out, M, cs);
      case 'image': {
        // imagen incrustada (data:…) → capa de imagen; vinculada (archivo aparte) → aviso con su nombre
        const href = (el.getAttribute('href') || el.getAttribute('xlink:href') || '').trim();
        const w = parseFloat(el.getAttribute('width'));
        const hh = parseFloat(el.getAttribute('height'));
        if (!href || !(w > 0) || !(hh > 0)) return [];
        if (!/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml)[;,]/i.test(href)) {
          const file = decodeURIComponent(href.replace(/^file:\/+/, '').split(/[?#]/)[0]).split(/[\\/]/).pop() || href.slice(0, 40);
          if (/^data:/i.test(href)) warnings.add(`una imagen incrustada en un formato que el navegador no lee (${href.slice(5, href.indexOf(';') > 0 ? href.indexOf(';') : 20)}): guárdala como PNG o JPEG`);
          else linked.add(file);
          return [];
        }
        const x = parseFloat(el.getAttribute('x')) || 0;
        const y = parseFloat(el.getAttribute('y')) || 0;
        const at = (u, v) => {
          const q = [x + u * w, y + v * hh];
          return [M[0] * q[0] + M[2] * q[1] + M[4], M[1] * q[0] + M[3] * q[1] + M[5]];
        };
        images.push({ href, corners: [at(0, 0), at(1, 0), at(0, 1)], opacity: op, blend: cs['mix-blend-mode'] || 'normal', top: topEl });
        return [];
      }
      default:
        return [];
    }
  };

  /** clip-path de un elemento → grupo de recorte de GISDrawer (máscara primero). */
  const withClip = (el, shapes, M, cs) => {
    const ref = /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(cs['clip-path'] || '')?.[1];
    if (!ref || !shapes.length) return shapes;
    const cp = byId.get(ref);
    if (!cp) return shapes;
    const cm = mul(M, parseTransform(cp.getAttribute('transform')));
    const geo = [];
    for (const c of cp.children) {
      const d = shapeToD(c);
      if (!d) continue;
      const cmm = mul(cm, parseTransform(c.getAttribute('transform')));
      for (const sp of parsePathD(d, cmm)) geo.push({ ...sp, closed: true });
    }
    if (!geo.length) return shapes;
    const mask = subsToShapes(geo, { ...defaultStyle(), fill: 'none', stroke: 'none' }, 'Máscara')[0];
    if (!mask || mask.type !== 'path') return shapes;
    return [makeGroup([mask, ...shapes], { clip: true })];
  };

  // el mismo estilo calculado (mismas propiedades, escala y opacidad) se reutiliza, con copia propia para cada forma
  const styles = new WeakMap(); // estilo calculado del elemento → Map(escala|opacidad → estilo)
  const styleFor = (cs, kMm, op) => {
    let t = styles.get(cs);
    if (!t) styles.set(cs, (t = new Map()));
    const key = `${kMm}|${op}`;
    let st = t.get(key);
    if (!st) t.set(key, (st = toGdStyle(cs, kMm, op, byId, warnings)));
    return { ...st, gradient: st.gradient && { ...st.gradient, stops: st.gradient.stops.map((q) => q.slice()) } };
  };

  const shapesMm = [];
  const rootKids = [...root.children];
  for (const c of root.children) {
    topEl = c;
    const got = walk(c, rootM, computed(root, null), 1);
    for (const g of got) if (g.type === 'group') g._svgTop = c;
    shapesMm.push(...got);
  }
  if (linked.size) warnings.add(`${linked.size === 1 ? 'una imagen vinculada' : `${linked.size} imágenes vinculadas`} (${[...linked].slice(0, 4).join(', ')}${linked.size > 4 ? '…' : ''}) no viene dentro del SVG y no se puede leer: en Illustrator incrústala (Vínculos → Incrustar imagen) o abre el .ai directamente`);

  // capas: grupos de primer nivel con nombre (Illustrator: id="Capa_1" data-name="Capa 1")
  const layersMm = [];
  const loose = [];
  for (const s of shapesMm) {
    if (s.type === 'group' && !s.clip && s._svgName) layersMm.push({ name: s._svgName, svgId: s._svgId, top: s._svgTop, shapes: s.children });
    else loose.push(s);
  }
  // un SVG de Illustrator con una sola capa la declara en el propio <svg>
  if (loose.length) layersMm.unshift({ name: root.getAttribute('data-name') || (root.getAttribute('id') || '').replace(/_/g, ' ') || 'SVG', shapes: loose });

  // de mm de papel (y hacia abajo) al terreno, centrado
  let box = bboxMm(shapesMm);
  for (const im of images) {
    const xs = [im.corners[0][0], im.corners[1][0], im.corners[2][0], im.corners[1][0] + im.corners[2][0] - im.corners[0][0]];
    const ys = [im.corners[0][1], im.corners[1][1], im.corners[2][1], im.corners[1][1] + im.corners[2][1] - im.corners[0][1]];
    const b = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  // algo más que debe quedar en su lugar junto a las formas (las imágenes de un PDF)
  if (extraBox) {
    const [a, b, c, d] = extraBox;
    box = box ? { minX: Math.min(box.minX, a), minY: Math.min(box.minY, b), maxX: Math.max(box.maxX, c), maxY: Math.max(box.maxY, d) } : { minX: a, minY: b, maxX: c, maxY: d };
  }
  const mPerMm = refScale / 1000;
  const cx = box ? (box.minX + box.maxX) / 2 : 0;
  const cy = box ? (box.minY + box.maxY) / 2 : 0;
  // anchor { svg: [x, y], world: [X, Y] }: ese punto del SVG cae justo en ese punto del mundo (en vez de centrar las formas)
  if (anchor) center = [anchor.world[0] - (anchor.svg[0] - cx) * k * mPerMm, anchor.world[1] + (anchor.svg[1] - cy) * k * mPerMm];
  const toWorld = (x, y) => [center[0] + (x - cx) * k * mPerMm, center[1] - (y - cy) * k * mPerMm];
  // una sola pasada sobre los objetos recién creados; `shapes` y `layers` comparten los mismos objetos
  const placed = new Set();
  const place = (s) => {
    if (placed.has(s)) return s;
    placed.add(s);
    delete s._svgName;
    delete s._svgId;
    delete s._svgTop;
    if (s.type === 'group') s.children.forEach(place);
    else mapPointsInPlace(s, toWorld);
    return s;
  };
  const shapes = shapesMm.map(place);
  const layers = layersMm.map((l) => ({ name: l.name, ...(l.svgId ? { svgId: l.svgId } : {}), shapes: l.shapes.map(place) }));
  // imágenes en el terreno, cada una junto a la capa de primer nivel que la contiene (índice en `layers`; -1: debajo de todo)
  const outImages = images.map((im) => ({
    href: im.href,
    name: im.top?.getAttribute('data-name') || (im.top?.getAttribute('id') || '').replace(/_/g, ' ') || null,
    corners: im.corners.map(([x, y]) => toWorld(x, y)),
    opacity: im.opacity,
    blend: im.blend,
    layer: layersMm.findIndex((l) => l.top === im.top),
    // sin capa propia (un grupo que solo trae la imagen): encima de la última capa que la precede
    after: layersMm.reduce((k, l, i) => (l.top && rootKids.indexOf(l.top) < rootKids.indexOf(im.top) ? i : k), -1),
  }));
  return { shapes, layers, images: outImages, linked: [...linked], warnings: [...warnings], gisdrawer: null, toWorld, sizeMm: box ? [(box.maxX - box.minX) * k, (box.maxY - box.minY) * k] : [0, 0] };
}

const pick = (decls) => Object.fromEntries(Object.entries(decls).filter(([key]) => STYLE_PROPS.includes(key)));
const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);

/** Subtrayectos → trazos de GISDrawer. Cerrados con relleno: el primero es el contorno y el resto huecos. */
function subsToShapes(subs, style, name) {
  const close = (sp) => {
    const nodes = sp.nodes.slice();
    if (sp.closed && nodes.length > 2) {
      const a = nodes[0];
      const b = nodes[nodes.length - 1];
      if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) {
        nodes.pop();
        nodes[0] = { ...a, hIn: b.hIn };
      }
    }
    for (const n of nodes) n.smooth = !!(n.hIn && n.hOut && Math.abs((n.hIn.x - n.x) * (n.hOut.y - n.y) - (n.hIn.y - n.y) * (n.hOut.x - n.x)) < 1e-6);
    return nodes;
  };
  // un relleno sin trazo: el SVG cierra solo los subtrayectos abiertos; GISDrawer no rellena un trazado abierto
  if (style.fill && style.fill !== 'none' && !(style.strokeWidth > 0)) subs = subs.map((sp) => (!sp.closed && sp.nodes.length > 2 ? { ...sp, closed: true } : sp));
  const closedAll = subs.every((sp) => sp.closed);
  if (subs.length > 1 && closedAll) {
    const [first, ...rest] = subs;
    const p = makePath(close(first), { closed: true, style, name, holes: rest.map(close) });
    return [p];
  }
  // cerrado con 3 nodos o más, o con 2 si alguno es curvo (una lente)
  const canClose = (sp) => sp.nodes.length > 2 || (sp.nodes.length === 2 && sp.nodes.some((n) => n.hIn || n.hOut));
  const out = subs.map((sp) => makePath(close(sp), { closed: !!sp.closed && canClose(sp), style: { ...style }, name }));
  return out.length > 1 ? [makeGroup(out, { name })] : out;
}

function toGdStyle(cs, kMm, opacity, byId, warnings) {
  const st = { ...defaultStyle(), align: 'center', fill: 'none', stroke: 'none' };
  const fillV = cs.fill ?? '#000000';
  const grad = /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(fillV);
  if (grad) {
    const g = gradientOf(byId, grad[1]);
    if (g) {
      st.fill = g.stops[0]?.[1] || '#888888';
      st.fillType = g.type;
      st.gradient = { angle: g.angle, stops: g.stops };
      st.fillOpacity = clamp01(parseFloat(cs['fill-opacity'] ?? 1));
    } else {
      st.fill = '#cccccc';
      st.fillOpacity = 0.5;
      warnings.add('rellenos de motivo (pattern) de SVG aproximados con gris');
    }
  } else {
    const f = parseColor(fillV);
    if (f && f !== 'none') {
      st.fill = f.color;
      st.fillOpacity = clamp01(parseFloat(cs['fill-opacity'] ?? 1)) * f.alpha;
    }
  }
  let s;
  let strokeAlpha = 1;
  const sg = /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(cs.stroke || '');
  if (sg) {
    // GISDrawer no tiene trazos en degradado: el color más intenso (el más lejos del blanco) y una opacidad
    // que refleja cuánto se ve el degradado sobre fondo claro (un trazo que se desvanece a blanco queda más tenue)
    const g = gradientOf(byId, sg[1]);
    if (g) {
      const far = (c) => Math.max(...[1, 3, 5].map((i) => 255 - parseInt(c.slice(i, i + 2), 16))) / 255;
      const strength = g.stops.map((q) => q[2] * far(q[1]));
      const top = g.stops[strength.indexOf(Math.max(...strength))];
      const peak = Math.max(...strength);
      s = { color: top[1], alpha: 1 };
      strokeAlpha = peak > 0.02 ? strength.reduce((acc, v) => acc + v, 0) / strength.length / peak : g.stops.reduce((acc, q) => acc + q[2], 0) / g.stops.length;
      warnings.add('los degradados en trazos se aproximan con un color');
    } else s = { color: '#808080', alpha: 1 };
  } else s = parseColor(cs.stroke);
  if (s && s !== 'none') {
    st.stroke = s.color;
    st.strokeOpacity = +(clamp01(parseFloat(cs['stroke-opacity'] ?? 1)) * s.alpha * strokeAlpha).toFixed(3);
    const sw = parseFloat(cs['stroke-width'] ?? 1);
    st.strokeWidth = +((Number.isFinite(sw) ? sw : 1) * kMm).toFixed(4);
    st.cap = { butt: 'butt', round: 'round', square: 'square' }[cs['stroke-linecap']] || 'butt';
    st.join = { miter: 'miter', round: 'round', bevel: 'bevel' }[cs['stroke-linejoin']] || 'miter';
    const da = String(cs['stroke-dasharray'] || 'none');
    if (da !== 'none') {
      const parts = da.split(/[\s,]+/).map(parseFloat).filter(Number.isFinite);
      if (parts.length && parts.some((v) => v > 0)) {
        const w = Number.isFinite(sw) && sw > 0 ? sw : 1;
        const seq = parts.length % 2 ? [...parts, ...parts] : parts;
        st.dash = seq.map((v) => +(v / w).toFixed(3)).join(' ');
      }
    }
  } else {
    st.strokeWidth = 0;
  }
  st.opacity = +opacity.toFixed(3);
  return st;
}

function gradientOf(byId, id, depth = 0) {
  const el = byId.get(id);
  if (!el || depth > 5) return null;
  const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
  if (tag !== 'lineargradient' && tag !== 'radialgradient') return null;
  let stops = [...el.children].filter((c) => c.tagName.toLowerCase().replace(/^svg:/, '') === 'stop').map((c) => {
    const st = { ...parseDecls(c.getAttribute('style') || '') };
    const col = parseColor(c.getAttribute('stop-color') ?? st['stop-color'] ?? '#000') || { color: '#000000', alpha: 1 };
    const off = String(c.getAttribute('offset') ?? '0');
    const o = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    const a = parseFloat(c.getAttribute('stop-opacity') ?? st['stop-opacity'] ?? 1);
    return [clamp01(o), col === 'none' ? '#ffffff' : col.color, clamp01(a) * (col === 'none' ? 0 : col.alpha)];
  });
  // las paradas van crecientes (una menor que la anterior vale como la anterior)
  for (let i = 1; i < stops.length; i++) if (stops[i][0] < stops[i - 1][0]) stops[i][0] = stops[i - 1][0];
  const href = el.getAttribute('href') || el.getAttribute('xlink:href');
  const parent = href ? gradientOf(byId, href.replace(/^#/, ''), depth + 1) : null;
  if (!stops.length && parent) stops = parent.stops.map((q) => q.slice());
  if (!stops.length) return null;
  // atributos propios, o heredados del degradado al que remite
  const attr = (k2) => el.getAttribute(k2) ?? parent?.attrs[k2] ?? null;
  const attrs = {};
  for (const k2 of ['x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'gradientUnits', 'gradientTransform']) attrs[k2] = attr(k2);
  const units = attrs.gradientUnits === 'userSpaceOnUse' ? 'user' : 'box';
  const n = (k2, d) => {
    const v = attrs[k2];
    if (v == null) return d;
    return String(v).endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
  };
  const m = parseTransform(attrs.gradientTransform);
  const type = tag === 'radialgradient' ? 'radial' : 'linear';
  const [ax, ay] = apply(m, n('x1', 0), n('y1', 0));
  const [bx, by] = apply(m, n('x2', 1), n('y2', 0));
  return {
    type, stops, attrs, units, m,
    x1: n('x1', 0), y1: n('y1', 0), x2: n('x2', 1), y2: n('y2', 0), cx: n('cx', 0.5), cy: n('cy', 0.5), r: n('r', 0.5),
    angle: Math.round((-Math.atan2(by - ay, bx - ax) * 180) / Math.PI),
  };
}

/** Color de las paradas en `o` (interpolado; fuera de rango, el del extremo). */
function stopAt(stops, o) {
  if (o <= stops[0][0]) return [stops[0][1], stops[0][2]];
  const last = stops[stops.length - 1];
  if (o >= last[0]) return [last[1], last[2]];
  for (let i = 1; i < stops.length; i++) {
    const [o1, c1, a1] = stops[i];
    if (o > o1) continue;
    const [o0, c0, a0] = stops[i - 1];
    const f = o1 > o0 ? (o - o0) / (o1 - o0) : 1;
    const ch = (c, k) => parseInt(c.slice(1 + 2 * k, 3 + 2 * k), 16);
    return [`#${[0, 1, 2].map((k) => hex2(ch(c0, k) + (ch(c1, k) - ch(c0, k)) * f)).join('')}`, a0 + (a1 - a0) * f];
  }
  return [last[1], last[2]];
}

/** Paradas llevadas por `f` a otra escala y recortadas a [0, 1] (con el color que toca en cada extremo). */
function remapStops(stops, f) {
  const moved = stops.map(([o, c, a]) => [f(o), c, a]);
  const out = [[0, ...stopAt(moved, 0)]];
  for (const q of moved) if (q[0] > 1e-4 && q[0] < 1 - 1e-4) out.push([+q[0].toFixed(4), q[1], q[2]]);
  out.push([1, ...stopAt(moved, 1)]);
  return out.map(([o, c, a]) => [o, c, +a.toFixed(3)]);
}

/** Recuadro de los subtrayectos (curvas incluidas, muestreadas) en coordenadas del SVG. */
function subsBox(nodesList) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x, y) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const { nodes, closed } of nodesList) {
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      add(a.x, a.y);
      if (i === n - 1 && !closed) break;
      const b = nodes[(i + 1) % n];
      if (!a.hOut && !b.hIn) continue;
      const c1 = a.hOut || a;
      const c2 = b.hIn || b;
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        const u = 1 - t;
        add(u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y);
      }
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Degradado del SVG (en el espacio del usuario, como los escribe Illustrator,
 * o en el del recuadro) → ángulo y paradas de GISDrawer, que se dibujan sobre
 * el recuadro de la forma: se ajustan para que cada color quede donde estaba.
 * `M` es la matriz del elemento y `box` su recuadro ya transformado.
 */
export function fitGradient(g, M, box) {
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  if (!(w > 1e-9 && h > 1e-9)) return { angle: g.angle, stops: g.stops.map((q) => q.slice()) };
  if (g.type === 'radial') {
    // GISDrawer: círculo (elipse) inscrito en el recuadro, desde su centro
    let ratio;
    if (g.units === 'user') {
      const T = mul(M, g.m);
      ratio = (g.r * scaleOf(T)) / (Math.sqrt(w * h) / 2);
    } else ratio = (g.r * scaleOf(g.m)) / 0.5;
    if (!(ratio > 1e-6)) ratio = 1;
    return { angle: g.angle, stops: remapStops(g.stops, (o) => o * ratio) };
  }
  // t(u, v) = gu·u + gv·v + c en el recuadro normalizado (u, v ∈ [0, 1], v hacia abajo)
  let gu;
  let gv;
  let tc;
  if (g.units === 'user') {
    const T = mul(M, g.m);
    const [ax, ay] = apply(T, g.x1, g.y1);
    const [bx, by] = apply(T, g.x2, g.y2);
    const dx = bx - ax;
    const dy = by - ay;
    const dd = dx * dx + dy * dy;
    if (dd < 1e-18) return { angle: 0, stops: [[0, ...stopAt(g.stops, 1)], [1, ...stopAt(g.stops, 1)]] };
    gu = (w * dx) / dd;
    gv = (h * dy) / dd;
    const cx = box.minX + w / 2;
    const cy = box.minY + h / 2;
    tc = ((cx - ax) * dx + (cy - ay) * dy) / dd;
  } else {
    const [ax, ay] = apply(g.m, g.x1, g.y1);
    const [bx, by] = apply(g.m, g.x2, g.y2);
    const dx = bx - ax;
    const dy = by - ay;
    const dd = dx * dx + dy * dy;
    if (dd < 1e-18) return { angle: 0, stops: [[0, ...stopAt(g.stops, 1)], [1, ...stopAt(g.stops, 1)]] };
    gu = dx / dd;
    gv = dy / dd;
    tc = ((0.5 - ax) * dx + (0.5 - ay) * dy) / dd;
  }
  const L = Math.hypot(gu, gv);
  const angle = +((Math.atan2(-gv, gu) * 180) / Math.PI).toFixed(2);
  // GISDrawer pone t = 0,5 en el centro del recuadro y recorre 1 a lo largo de él en la dirección del ángulo
  return { angle, stops: remapStops(g.stops, (o) => 0.5 + (o - tc) / L) };
}

/** Ancho aproximado de un renglón, en las unidades del SVG (canvas si hay navegador). */
let measureCtx;
function measureLine(text, fs, family, bold, italic) {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}100px ${family}`;
    return (measureCtx.measureText(text).width / 100) * fs;
  }
  return text.length * fs * (bold ? 0.58 : 0.53);
}

const famList = (v) => String(v ?? 'Helvetica').replace(/['"]/g, '').split(',').map((q) => q.trim()).filter(Boolean);

/**
 * Familia de una lista `font-family`. Manda la primera, que es con la que se
 * dibuja; Illustrator pone antes el nombre PostScript de la variante
 * («Arial-BoldMT, Arial»), y entonces la familia es la que sigue.
 */
function familyOf(list) {
  const std = 'Helvetica, Arial, sans-serif';
  const names = list.filter((n) => !/^(sans-serif|serif|monospace|cursive|fantasy|system-ui)$/i.test(n));
  if (!names.length) return /^serif/i.test(list[0] || '') ? "'Times New Roman', Times, serif" : /^mono/i.test(list[0] || '') ? "'Courier New', monospace" : std;
  const norm = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
  let name = names[0];
  if (names[1] && norm(name) !== norm(names[1]) && norm(name).startsWith(norm(names[1]))) name = names[1];
  else if (/^(Arial|TimesNewRoman|CourierNew|Helvetica|Georgia|Calibri)(PS)?(MT)?(-\w+)?$/.test(name)) name = name.replace(/(PS)?(MT)?(-\w+)?$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  if (/^(arial|helvetica)$/i.test(name)) return std;
  if (/^times( new roman)?$/i.test(name)) return "'Times New Roman', Times, serif";
  if (/^courier( new)?$/i.test(name)) return "'Courier New', monospace";
  return `${/\s/.test(name) ? `'${name}'` : name}, ${std}`;
}

/** Texto con halo dibujado como dos textos iguales (uno con trazo debajo): vuelve a ser uno solo. */
function mergeTextHalos(shapes) {
  const out = [];
  for (const s of shapes) {
    const p = out[out.length - 1];
    if (s.type === 'text' && !s.halo && p?.type === 'text' && p.halo && p.text === s.text && p.fontSize === s.fontSize && p.rotation === s.rotation && Math.hypot(p.x - s.x, p.y - s.y) < 1e-3) {
      out[out.length - 1] = { ...s, halo: true, haloColor: p.haloColor, haloWidth: p.haloWidth, ...(p.style.opacity < s.style.opacity ? { haloOpacity: +(p.style.opacity / s.style.opacity).toFixed(3) } : {}) };
    } else out.push(s);
  }
  return out;
}

const isTextPath = (c) => c.tagName.toLowerCase().replace(/^svg:/, '') === 'textpath';

/** Texto sobre un trazado: GISDrawer no tiene textos curvos, queda recto, en su lugar y con la inclinación del trazado. */
function pathText(el, M, cs, op, k, computed, byId) {
  const tp = [...el.children].find(isTextPath);
  const d = byId.get((tp.getAttribute('href') || tp.getAttribute('xlink:href') || '').replace(/^#/, ''))?.getAttribute('d');
  const pts = d ? (parsePathD(d, ID)[0]?.nodes || []).map((n) => [n.x, n.y]) : [];
  if (pts.length < 2) return [];
  const st = { ...cs, ...computed(tp, cs) };
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  const at = (s) => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < s) i++;
    const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
  };
  const so = String(tp.getAttribute('startOffset') || '0');
  const s0 = Math.min(total, Math.max(0, so.endsWith('%') ? (parseFloat(so) / 100) * total : parseFloat(so) || 0));
  const w = measureLine(tp.textContent, parseFloat(st['font-size']) || 16, familyOf(famList(st['font-family'])), false, false);
  const a = { start: 0, middle: 0.5, end: 1 }[st['text-anchor']] ?? 0;
  const p = at(Math.max(0, s0 - a * w));
  const q = at(Math.min(total, s0 + (1 - a) * w));
  const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
  const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const flat = {
    childNodes: tp.childNodes,
    hasAttribute: (n) => n === 'x' || n === 'y',
    getAttribute: (n) => (n === 'x' ? '0' : n === 'y' ? el.getAttribute('dy') || '0' : null),
  };
  const R = [Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), mid[0], mid[1]];
  return textShapes(flat, mul(M, R), { ...st, 'text-anchor': 'middle' }, op, k, computed);
}

/**
 * <text> con sus <tspan>: una línea por cada cambio de `y`, como en
 * Illustrator. Cada renglón guarda su `x` y su `text-anchor`: Illustrator no
 * escribe la alineación, sino dónde empieza cada renglón, así que se deduce
 * de qué borde (inicio, centro o fin) coincide; si ninguno, cada renglón
 * sale como un texto aparte en su sitio.
 */
function textShapes(el, M, cs, opacity, kMm, computed) {
  const lines = [];
  let line = null;
  let curY = null;
  // renglón partido en trozos con su propia x (texto justificado, kerning): hay un espacio donde queda un hueco
  const jump = (x, st) => {
    const fs = parseFloat(st['font-size']) || 16;
    const bold = /^(bold|[6-9]00)$/.test(String(st['font-weight'] ?? ''));
    const w = measureLine(line.chunk, fs, familyOf(famList(st['font-family'])), bold, /italic|oblique/.test(st['font-style'] || '')) + (parseFloat(st['letter-spacing']) || 0) * line.chunk.length;
    if (/\S$/.test(line.text) && (st['text-anchor'] || 'start') === 'start' && x - (line.cx + w) > 0.12 * fs) {
      line.text += ' ';
      line.segs.push({ t: ' ', style: st });
    }
    line.cx = x;
    line.chunk = '';
  };
  const x0 = parseFloat(el.getAttribute('x')) || 0;
  const y0 = parseFloat(el.getAttribute('y')) || 0;
  const visit = (node, style, inheritedX, inheritedY) => {
    for (const c of node.childNodes || []) {
      if (c.nodeType === 3) {
        const t = c.textContent.replace(/[\r\n\t]+/g, ' ');
        if (!t.trim() && !line) continue;
        if (!line) {
          line = { text: '', style, segs: [], x: inheritedX ?? x0, y: inheritedY ?? curY ?? y0, anchor: style['text-anchor'], cx: inheritedX ?? x0, chunk: '' };
          lines.push(line);
        }
        line.text += t;
        line.chunk += t;
        line.segs.push({ t, style });
      } else if (c.nodeType === 1 && c.tagName.toLowerCase().replace(/^svg:/, '') === 'tspan') {
        const st = computed(c, style);
        const x = c.hasAttribute('x') ? parseFloat(c.getAttribute('x')) : inheritedX;
        const y = c.hasAttribute('y') ? parseFloat(c.getAttribute('y')) : inheritedY;
        const dy = parseFloat(c.getAttribute('dy')) || 0;
        const yy = (y ?? curY ?? 0) + dy;
        if (curY == null || Math.abs(yy - curY) > 1e-6) {
          line = { text: '', style: st, segs: [], x: x ?? x0, y: yy, anchor: st['text-anchor'], cx: x ?? x0, chunk: '' };
          lines.push(line);
          curY = yy;
        } else if (line && !line.text.trim() && c.hasAttribute('x')) line.x = line.cx = x;
        else if (line && c.hasAttribute('x')) jump(x, st);
        visit(c, st, x, yy);
      }
    }
  };
  curY = el.hasAttribute('y') ? y0 : null;
  visit(el, cs, x0, el.hasAttribute('y') ? y0 : null);
  const keep = lines.filter((l) => l.text.trim());
  if (!keep.length) return [];
  const st0 = keep[0].segs[0]?.style || keep[0].style || cs;
  const fsU = parseFloat(st0['font-size'] ?? cs['font-size'] ?? 16) || 16;
  const fam = famList(st0['font-family'] ?? cs['font-family']);
  const family = familyOf(fam);
  const isBold = (st) => {
    const w = String(st['font-weight'] ?? cs['font-weight'] ?? '400');
    return w === 'bold' || Number(w) >= 600 || /bold|black|heavy/i.test(String(st['font-family'] ?? ''));
  };
  const isItalic = (st) => /italic|oblique/i.test(String(st['font-style'] ?? cs['font-style'] ?? '')) || /italic|oblique/i.test(String(st['font-family'] ?? ''));
  const anchorOf = (l) => ({ start: 'start', middle: 'middle', end: 'end' })[l.anchor ?? st0['text-anchor'] ?? cs['text-anchor']] || 'start';

  // ---- alineación común de los renglones
  let align = anchorOf(keep[0]);
  let anchorX = keep[0].x;
  let groups = [keep];
  if (keep.length > 1) {
    const sameAnchor = keep.every((l) => anchorOf(l) === align);
    const xs = keep.map((l) => l.x);
    if (!(sameAnchor && Math.max(...xs) - Math.min(...xs) <= 0.05 * fsU)) {
      // bordes de cada renglón con su ancho medido
      const edges = keep.map((l) => {
        const st = l.segs[0]?.style || l.style;
        const fs = parseFloat(st['font-size'] ?? fsU) || fsU;
        const w = measureLine(l.text.trim(), fs, family, isBold(st), isItalic(st));
        const a = anchorOf(l);
        const start = l.x - (a === 'middle' ? w / 2 : a === 'end' ? w : 0);
        return [start, start + w / 2, start + w];
      });
      const spread = (i) => Math.max(...edges.map((e) => e[i])) - Math.min(...edges.map((e) => e[i]));
      const sp = [spread(0), spread(1), spread(2)];
      const best = sp.indexOf(Math.min(...sp));
      if (sp[best] <= 0.6 * fsU) {
        align = ['start', 'middle', 'end'][best];
        anchorX = edges.reduce((acc, e) => acc + e[best], 0) / edges.length;
      } else groups = keep.map((l) => [l]);
    }
  }
  if (groups.length > 1) return groups.map((g) => buildText(g, anchorOf(g[0]), g[0].x));
  return [buildText(keep, align, anchorX)];

  function buildText(ls, anchor, ax) {
    const base = { color: colorOf(st0), bold: isBold(st0), italic: isItalic(st0) };
    let text = '';
    const runs = [];
    ls.forEach((l, i) => {
      if (i) text += '\n';
      const lead = l.text.match(/^\s*/)[0].length;
      const lineLen = l.text.replace(/\s+$/, '').length;
      let pos = 0;
      for (const sg of l.segs) {
        const from = Math.max(0, lead - pos);
        const t = sg.t.slice(from, Math.max(from, lineLen - pos));
        pos += sg.t.length;
        if (!t) continue;
        const r = { s: text.length, e: text.length + t.length };
        const sc = (parseFloat(sg.style['font-size'] ?? fsU) || fsU) / fsU;
        if (Math.abs(sc - 1) > 0.02) r.scale = +sc.toFixed(3);
        if (t.trim()) {
          const c = colorOf(sg.style);
          if (c !== base.color) r.color = c;
          if (isBold(sg.style) !== base.bold) r.bold = isBold(sg.style);
          if (isItalic(sg.style) !== base.italic) r.italic = isItalic(sg.style);
        }
        if (r.scale || r.color || r.bold !== undefined || r.italic !== undefined) runs.push(r);
        text += t;
      }
    });
    const p = apply(M, ax, ls[0].y);
    const fsPt = +((fsU * scaleOf(M) * kMm) / PT_MM).toFixed(2);
    const f = parseColor(st0.fill ?? cs.fill ?? '#000000');
    const fill = f && f !== 'none' ? f.color : '#000000';
    const t = makeText(p[0], p[1], text, { ...defaultStyle(), fill, fillOpacity: f && f !== 'none' ? f.alpha * clamp01(parseFloat(st0['fill-opacity'] ?? 1)) : 1, fillType: 'solid', stroke: 'none', opacity: +opacity.toFixed(3) }, fsPt);
    t.fontFamily = family;
    t.fontWeight = isBold(st0) || /bold|black|heavy/i.test(fam.join(' ')) ? 700 : 400;
    t.italic = isItalic(st0) || /italic|oblique/i.test(fam.join(' '));
    t.anchor = anchor;
    t.align = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
    // interlineado real (la mediana de los saltos de línea base)
    if (ls.length > 1) {
      const gaps = ls.slice(1).map((l, i) => l.y - ls[i].y).sort((u, v) => u - v);
      const lh = gaps[gaps.length >> 1] / fsU;
      if (lh > 0.3 && lh < 5) t.lineHeight = +lh.toFixed(3);
    }
    const ls1 = parseFloat(st0['letter-spacing'] ?? cs['letter-spacing']);
    if (Number.isFinite(ls1) && ls1) t.letterSpacing = Math.round((ls1 / fsU) * 1000);
    const ws = parseFloat(st0['word-spacing'] ?? cs['word-spacing']);
    if (Number.isFinite(ws) && ws) t.wordSpacing = Math.round((ws / fsU) * 1000);
    t.rotation = +((Math.atan2(M[1], M[0]) * 180) / Math.PI).toFixed(2);
    const sw = parseColor(st0.stroke ?? cs.stroke);
    if (sw && sw !== 'none') {
      t.halo = true;
      t.haloColor = sw.color;
      t.haloWidth = +(((parseFloat(st0['stroke-width'] ?? cs['stroke-width'] ?? 1) || 1) * scaleOf(M) * kMm) / 2).toFixed(3);
    } else t.halo = false;
    if (runs.length) t.runs = normalizeRuns(runs, text.length);
    t.name = text.split('\n')[0].slice(0, 40);
    return t;
  }

  function colorOf(st) {
    const c = parseColor(st.fill ?? cs.fill ?? '#000000');
    return c && c !== 'none' ? c.color : '#000000';
  }
}

/* ================================================================ util */

/** Como `mapShapePoints`, pero sobre la propia forma (sin copiarla); los grupos no se recorren aquí. */
function mapPointsInPlace(s, f) {
  const n = (q) => {
    if (!q) return;
    const [x, y] = f(q.x, q.y);
    q.x = x;
    q.y = y;
  };
  if (s.type === 'path') {
    for (const q of s.nodes) {
      n(q);
      n(q.hIn);
      n(q.hOut);
    }
    for (const h of s.holes || []) {
      for (const q of h) {
        n(q);
        n(q.hIn);
        n(q.hOut);
      }
    }
  } else if (s.type === 'text' || s.type === 'point') n(s);
}

/** Aplica `f(x, y) → [x, y]` a todos los puntos de una forma (copia). */
export function mapShapePoints(s, f) {
  const n = (q) => {
    if (!q) return q;
    const [x, y] = f(q.x, q.y);
    return { ...q, x, y };
  };
  const node = (q) => ({ ...n(q), hIn: q.hIn ? n(q.hIn) : null, hOut: q.hOut ? n(q.hOut) : null });
  if (s.type === 'group') return { ...s, children: s.children.map((c) => mapShapePoints(c, f)) };
  if (s.type === 'path') return { ...s, nodes: s.nodes.map(node), holes: s.holes ? s.holes.map((h) => h.map(node)) : null };
  if (s.type === 'text' || s.type === 'point') {
    const [x, y] = f(s.x, s.y);
    return { ...s, x, y };
  }
  return s;
}

function bboxMm(shapes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (q) => {
    if (!q) return;
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
  };
  const visit = (s) => {
    if (s.type === 'group') s.children.forEach(visit);
    else if (s.type === 'path') {
      for (const n of s.nodes) add(n);
      for (const h of s.holes || []) for (const n of h) add(n);
    } else add(s);
  };
  shapes.forEach(visit);
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}
