/**
 * Modelo vectorial: formas, nodos Bézier y geometría.
 *
 * Heredado del editor de GeoPhoto Studio (`lib/vector.js`), con un cambio de
 * fondo: las coordenadas ya no son píxeles de una foto sino METROS UTM 19S
 * (x = Este, y = Norte). Eso es lo que convierte el dibujo en un dato: una
 * forma mide lo que mide, se exporta sin reproyectar y el snapping trabaja en
 * metros.
 *
 * Las formas son inmutables: toda edición devuelve un objeto nuevo. Gracias a
 * eso el historial guarda referencias y no copias, y las cachés de geometría
 * aplanada pueden colgar de un WeakMap.
 *
 * Tipos:
 *  - path   nodos {x, y, hIn, hOut, smooth}, `closed`, y `holes` opcional
 *           (anillos interiores, cada uno una lista de nodos). Un nodo con
 *           `wave` empieza un tramo de discordancia (ver waveEdge.js).
 *  - text   rótulo libre, tamaño en pt a la escala de referencia.
 *  - point  símbolo puntual (círculo, cuadrado, triángulo…), tamaño en mm.
 *  - group  `children`; con `clip: true` el PRIMER hijo es la máscara de
 *           recorte, igual que en Illustrator.
 */

import { defaultStyle, defaultTextStyle } from './style.js';
import { approxMeasure, layoutText } from './textLayout.js';
import { carryWaves, expandWaves, hasWave, scaleNodeWaves, waveReach } from './waveEdge.js';

let counter = 0;
export function newId(prefix = 's') {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/* ------------------------------------------------------------ constructores */

export function makeNode(x, y, hIn = null, hOut = null, smooth = false) {
  return { x, y, hIn, hOut, smooth };
}

export function makePath(nodes, { closed = false, style, name, attrs, holes } = {}) {
  return {
    id: newId('p'),
    type: 'path',
    nodes,
    closed,
    holes: holes || null,
    style: style || defaultStyle(),
    name: name || (closed ? 'Polígono' : 'Línea'),
    attrs: attrs || {},
    visible: true,
    locked: false,
  };
}

export function makeRectPath(x0, y0, x1, y1, style) {
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  const p = makePath(
    [makeNode(ax, ay), makeNode(bx, ay), makeNode(bx, by), makeNode(ax, by)],
    { closed: true, style },
  );
  p.name = 'Rectángulo';
  return p;
}

export function makeEllipsePath(cx, cy, rx, ry, style) {
  const k = 0.5522847498;
  const nodes = [
    makeNode(cx, cy + ry, { x: cx - rx * k, y: cy + ry }, { x: cx + rx * k, y: cy + ry }, true),
    makeNode(cx + rx, cy, { x: cx + rx, y: cy + ry * k }, { x: cx + rx, y: cy - ry * k }, true),
    makeNode(cx, cy - ry, { x: cx + rx * k, y: cy - ry }, { x: cx - rx * k, y: cy - ry }, true),
    makeNode(cx - rx, cy, { x: cx - rx, y: cy - ry * k }, { x: cx - rx, y: cy + ry * k }, true),
  ];
  const p = makePath(nodes, { closed: true, style });
  p.name = 'Elipse';
  return p;
}

export function makeText(x, y, text, style, fontSize = 10) {
  return {
    id: newId('t'),
    type: 'text',
    x,
    y,
    text: text || 'Texto',
    fontSize, // pt
    fontFamily: 'Helvetica, Arial, sans-serif',
    fontWeight: 400,
    italic: false,
    anchor: 'start',
    align: 'left', // left | center | right | justify (justificar necesita boxWidth)
    boxWidth: null, // mm de papel; >0 = cuadro de texto con ajuste de línea
    lineHeight: 1.2, // múltiplo del tamaño
    letterSpacing: 0, // milésimas de em
    wordSpacing: 0, // milésimas de em
    rotation: 0, // grados, horario en pantalla
    halo: true,
    haloColor: '#ffffff',
    haloWidth: 0.6, // mm
    style: style || defaultTextStyle(),
    name: 'Texto',
    attrs: {},
    visible: true,
    locked: false,
  };
}

export function makePoint(x, y, style, attrs) {
  return {
    id: newId('o'),
    type: 'point',
    x,
    y,
    style: style || { ...defaultStyle(), fill: '#e11d48', fillOpacity: 1, stroke: '#ffffff', strokeWidth: 0.3, pointShape: 'circle', pointSize: 2.5 },
    name: 'Punto',
    attrs: attrs || {},
    visible: true,
    locked: false,
  };
}

/**
 * Imagen incrustada en una capa vectorial (un recorte pegado). Su geometría es
 * un paralelogramo dado por tres esquinas —arriba-izquierda, arriba-derecha y
 * abajo-izquierda— en coordenadas de mundo, así mover, escalar, rotar y
 * reflejar son la misma transformación de puntos que para cualquier forma.
 * `fileId`: el archivo (PNG/JPG) guardado aparte, como el de las capas raster.
 */
export function makeImage(fileId, [x0, y0, x1, y1], { name = 'Imagen' } = {}) {
  return { id: newId('i'), type: 'image', name, fileId, tl: { x: x0, y: y1 }, tr: { x: x1, y: y1 }, bl: { x: x0, y: y0 }, style: { opacity: 1 } };
}

/** Las cuatro esquinas de una imagen ([x, y], en orden: tl, tr, br, bl). */
export function imageCorners(shape) {
  const { tl, tr, bl } = shape;
  return [[tl.x, tl.y], [tr.x, tr.y], [tr.x + bl.x - tl.x, tr.y + bl.y - tl.y], [bl.x, bl.y]];
}

/** Recorte de una imagen, en fracciones del archivo completo: { l, t, r, b } (izq., arriba, der., abajo). */
export function imageCrop(shape) {
  const c = shape.crop || {};
  return { l: c.l || 0, t: c.t || 0, r: c.r || 0, b: c.b || 0 };
}

const MIN_VISIBLE = 0.02; // lo que queda visible de la imagen, como mínimo, en cada eje

/** Normaliza un recorte: valores en [0, 1) y al menos un 2 % visible por eje. */
export function clampCrop(c) {
  const f = (v) => Math.min(1 - MIN_VISIBLE, Math.max(0, +v || 0));
  let { l, t, r, b } = { l: f(c.l), t: f(c.t), r: f(c.r), b: f(c.b) };
  if (l + r > 1 - MIN_VISIBLE) r = 1 - MIN_VISIBLE - l;
  if (t + b > 1 - MIN_VISIBLE) b = 1 - MIN_VISIBLE - t;
  return { l, t, r: Math.max(0, r), b: Math.max(0, b) };
}

/**
 * Cambia el recorte de una imagen sin moverla: el archivo completo queda en su
 * lugar y solo se corre el marco visible (las tres esquinas). Funciona igual
 * rotada, escalada o reflejada: se recupera el paralelogramo de la imagen
 * entera a partir del marco y el recorte actuales.
 */
export function cropImage(shape, crop) {
  const c0 = imageCrop(shape);
  const c1 = clampCrop({ ...c0, ...crop });
  const w0 = 1 - c0.l - c0.r;
  const h0 = 1 - c0.t - c0.b;
  const { tl, tr, bl } = shape;
  const ux = { x: (tr.x - tl.x) / w0, y: (tr.y - tl.y) / w0 }; // eje u de la imagen entera
  const vy = { x: (bl.x - tl.x) / h0, y: (bl.y - tl.y) / h0 }; // eje v
  const F = (u, v) => ({ x: tl.x + (u - c0.l) * ux.x + (v - c0.t) * vy.x, y: tl.y + (u - c0.l) * ux.y + (v - c0.t) * vy.y });
  const none = !c1.l && !c1.t && !c1.r && !c1.b;
  const out = { ...shape, tl: F(c1.l, c1.t), tr: F(1 - c1.r, c1.t), bl: F(c1.l, 1 - c1.b) };
  if (none) delete out.crop;
  else out.crop = c1;
  return out;
}

/**
 * Cambia el archivo de una imagen (versión nueva o reemplazo) conservando su
 * lugar, giro y ancho: si la proporción del archivo nuevo es distinta, el
 * marco se alarga o acorta hacia abajo. El recorte se mantiene (en fracciones).
 * `w`, `h`: tamaño en píxeles del archivo nuevo.
 */
export function relinkImage(shape, fileId, w, h, extra = {}) {
  const c = imageCrop(shape);
  const { tl, tr, bl } = shape;
  const W = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const H = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const out = { ...shape, ...extra, fileId };
  if (W > 0 && H > 0 && w > 0 && h > 0) {
    const want = (W * h * (1 - c.t - c.b)) / (w * (1 - c.l - c.r)); // alto que respeta la proporción
    const k = want / H;
    out.bl = { x: tl.x + (bl.x - tl.x) * k, y: tl.y + (bl.y - tl.y) * k };
  }
  return out;
}

/**
 * Recorte de una capa de imagen (raster alineado a UTM). `bounds` son los
 * límites VISIBLES [x0, y0, x1, y1]; al cambiar el recorte lo visible queda en
 * su lugar y el archivo entero no se mueve. `t` es el lado norte (arriba).
 */
export function cropBounds([x0, y0, x1, y1], crop0, crop1) {
  const c0 = clampCrop(crop0 || {});
  const c1 = clampCrop({ ...c0, ...crop1 });
  const W = (x1 - x0) / (1 - c0.l - c0.r);
  const H = (y1 - y0) / (1 - c0.t - c0.b);
  const fx0 = x0 - c0.l * W;
  const fy1 = y1 + c0.t * H;
  return { bounds: [fx0 + c1.l * W, fy1 - (1 - c1.b) * H, fx0 + (1 - c1.r) * W, fy1 - c1.t * H], crop: c1.l || c1.t || c1.r || c1.b ? c1 : null };
}

/** Límites del archivo entero de una capa recortada (los visibles más lo oculto). */
export function fullBounds(bounds, crop) {
  return cropBounds(bounds, crop, { l: 0, t: 0, r: 0, b: 0 }).bounds;
}

/** Archivo nuevo en una capa de imagen: misma esquina superior izquierda y ancho; el alto sigue la proporción. */
export function relinkBounds([x0, y0, x1, y1], crop, w, h) {
  const c = clampCrop(crop || {});
  const W = x1 - x0;
  const H = (W * h * (1 - c.t - c.b)) / (w * (1 - c.l - c.r));
  return w > 0 && h > 0 ? [x0, y1 - H, x1, y1] : [x0, y0, x1, y1];
}

export function makeGroup(children, { clip = false, name } = {}) {
  return {
    id: newId('g'),
    type: 'group',
    children,
    clip,
    name: name || (clip ? 'Grupo de recorte' : 'Grupo'),
    attrs: {},
    visible: true,
    locked: false,
  };
}

/* --------------------------------------------------------------- clonado */

export function cloneNode(n) {
  return {
    x: n.x,
    y: n.y,
    hIn: n.hIn ? { ...n.hIn } : null,
    hOut: n.hOut ? { ...n.hOut } : null,
    smooth: !!n.smooth,
    ...(n.frozen ? { frozen: true } : {}),
    ...(n.wave ? { wave: n.wave } : {}),
  };
}

/** Copia profunda con ids nuevos (pegar, duplicar). La copia no hereda los nodos congelados. */
export function cloneShape(shape) {
  const base = JSON.parse(JSON.stringify(shape));
  const thaw = (nodes) => nodes?.forEach((n) => delete n.frozen);
  const reid = (s) => {
    s.id = newId(s.type === 'group' ? 'g' : s.id?.[0] || 's');
    if (s.type === 'group') s.children.forEach(reid);
    thaw(s.nodes);
    s.holes?.forEach(thaw);
    return s;
  };
  return reid(base);
}

/* ------------------------------------------------------- transformaciones */

/**
 * Aplica `f({x,y}) -> {x,y}` a todos los puntos de la forma (nodos, manejadores, anclas).
 * Los nodos congelados (Freeze node) no se transforman: quedan donde están, con sus manijas.
 */
export function mapPoints(shape, f) {
  switch (shape.type) {
    case 'text':
    case 'point': {
      const p = f({ x: shape.x, y: shape.y });
      return { ...shape, x: p.x, y: p.y };
    }
    case 'group':
      return { ...shape, children: shape.children.map((c) => mapPoints(c, f)) };
    case 'image': {
      const g = (q) => {
        const r = f({ x: q.x, y: q.y });
        return { x: r.x, y: r.y };
      };
      return { ...shape, tl: g(shape.tl), tr: g(shape.tr), bl: g(shape.bl) };
    }
    default: {
      const mapNodes = (nodes, closed) => {
        const out = nodes.map((n) => {
          if (n.frozen) return n;
          const p = f(n);
          return {
            x: p.x,
            y: p.y,
            hIn: n.hIn ? f(n.hIn) : null,
            hOut: n.hOut ? f(n.hOut) : null,
            smooth: !!n.smooth,
          };
        });
        return hasWave(nodes) ? carryWaves(nodes, out, closed, f) : out;
      };
      return {
        ...shape,
        nodes: mapNodes(shape.nodes, shape.closed),
        holes: shape.holes ? shape.holes.map((r) => mapNodes(r, true)) : shape.holes,
      };
    }
  }
}

export const translateShape = (shape, dx, dy) => mapPoints(shape, (p) => ({ x: p.x + dx, y: p.y + dy }));

export function scaleShape(shape, origin, sx, sy) {
  if (shape.type === 'group') return { ...shape, children: shape.children.map((c) => scaleShape(c, origin, sx, sy)) };
  const out = mapPoints(shape, (p) => ({
    x: origin.x + (p.x - origin.x) * sx,
    y: origin.y + (p.y - origin.y) * sy,
  }));
  if (shape.type === 'text') {
    const k = Math.sqrt(Math.abs(sx * sy));
    out.fontSize = Math.max(1, Math.round(shape.fontSize * k * 100) / 100);
    // un cuadro de texto crece con el estirado: el ajuste de línea se mantiene
    if (shape.boxWidth > 0) out.boxWidth = Math.round(shape.boxWidth * k * 10) / 10;
  }
  return out;
}

/**
 * Factores al estirar una caja {x, y, w, h} (y hacia arriba) desde uno de sus
 * tiradores hasta el punto `p`. Las esquinas ('nw', 'ne', 'se', 'sw') siempre
 * conservan la proporción: manda el avance del puntero sobre la diagonal. Los
 * lados ('n', 'e', 's', 'w') cambian solo ese eje, salvo con `uniform`. Queda
 * fijo el lado o la esquina opuesta, o el centro con `center`.
 */
export function stretchFactors(box, handle, p, { center = false, uniform = false } = {}) {
  const mx = box.x + box.w / 2;
  const my = box.y + box.h / 2;
  const has = (k) => handle.includes(k);
  // tirador arrastrado y ancla ('n' es arriba = máximo y)
  const fx = has('w') ? box.x : has('e') ? box.x + box.w : mx;
  const fy = has('n') ? box.y + box.h : has('s') ? box.y : my;
  const anchor = center ? { x: mx, y: my } : { x: 2 * mx - fx, y: 2 * my - fy };
  const vx = fx - anchor.x;
  const vy = fy - anchor.y;
  const flat = 1e-6 * Math.max(box.w, box.h); // una línea horizontal o vertical no tiene ese eje
  const min = 0.01;
  if (handle.length === 2) {
    const d2 = vx * vx + vy * vy;
    const k = d2 > 0 ? Math.max(min, ((p[0] - anchor.x) * vx + (p[1] - anchor.y) * vy) / d2) : 1;
    return { anchor, sx: k, sy: k };
  }
  const horizontal = has('e') || has('w');
  let k = 1;
  if (horizontal && box.w > flat) k = (p[0] - anchor.x) / vx;
  else if (!horizontal && box.h > flat) k = (p[1] - anchor.y) / vy;
  if (Math.abs(k) < min) k = k < 0 ? -min : min;
  const other = uniform ? Math.abs(k) : 1;
  return horizontal ? { anchor, sx: k, sy: other } : { anchor, sx: other, sy: k };
}

/** Medidas de papel (mm) del estilo que crecen con la escala de la forma. */
const SIZE_KEYS = ['strokeWidth', 'casingWidth', 'waveAmp', 'waveLen', 'ornamentSpacing', 'ornamentGap', 'ornamentSize', 'patternSize', 'markerSize', 'pointSize', 'profileSize', 'profileGap', 'profileHaloWidth'];

/** Escala por `k` las ondas de discordancia de una forma (van en metros, no en mm de papel). Recursivo en grupos. */
export function scaleWaves(shape, k) {
  if (shape.type === 'group') return { ...shape, children: shape.children.map((c) => scaleWaves(c, k)) };
  if (shape.type !== 'path' || ![shape.nodes, ...(shape.holes || [])].some(hasWave)) return shape;
  return { ...shape, nodes: scaleNodeWaves(shape.nodes, k), holes: shape.holes ? shape.holes.map((r) => scaleNodeWaves(r, k)) : shape.holes };
}

/**
 * Escala por `k` lo que no son coordenadas y no sigue a la geometría: grosores
 * de trazo y de halo, ondas, ornamentos, tramas, flechas, puntos y el halo del
 * texto (el tamaño de letra lo escala `scaleShape`). Recursivo en grupos.
 * Con la geometría ya escalada, la forma se ve como una versión reducida o
 * ampliada del original, no con el mismo trazo sobre otro tamaño.
 */
export function scaleSizes(shape, k) {
  if (!(k > 0) || k === 1) return shape;
  if (shape.type === 'group') {
    const out = { ...shape, children: shape.children.map((c) => scaleSizes(c, k)) };
    if (shape.compound && shape.haloWidth > 0) out.haloWidth = Math.round(shape.haloWidth * k * 1000) / 1000;
    return out;
  }
  const r = (v) => Math.round(v * k * 1000) / 1000;
  const st = shape.style;
  let style = st;
  if (st) {
    style = { ...st };
    for (const key of SIZE_KEYS) if (st[key] > 0) style[key] = r(st[key]);
  }
  const out = { ...scaleWaves(shape, k), style };
  if (shape.type === 'text' && shape.haloWidth > 0) out.haloWidth = r(shape.haloWidth);
  return out;
}

export function rotateShape(shape, origin, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const out = mapPoints(shape, (p) => {
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c };
  });
  // En pantalla y crece hacia abajo: una rotación antihoraria del mundo es
  // horaria negativa del rótulo.
  if (shape.type === 'text') out.rotation = ((shape.rotation || 0) - deg) % 360;
  return out;
}

/**
 * Refleja respecto de un eje que pasa por `origin` con ángulo `deg` (en el
 * mundo, antihorario desde el este): 90 = eje vertical (izquierda ↔ derecha),
 * 0 = eje horizontal (arriba ↔ abajo), 45 / -45 = diagonales. Los textos
 * cambian de lugar pero siguen legibles (no se escriben en espejo); los
 * ornamentos con lado (dientes de cabalgamiento, tics) se cambian de lado
 * para que el dibujo quede de verdad espejado.
 */
export function reflectShape(shape, origin, deg) {
  if (shape.type === 'group') return { ...shape, children: shape.children.map((c) => reflectShape(c, origin, deg)) };
  const a = (2 * deg * Math.PI) / 180;
  // exactos en los ejes de 0°, 45° y 90° (sin el 1e-16 de sin(π))
  const c = Math.round(Math.cos(a) * 1e12) / 1e12;
  const s = Math.round(Math.sin(a) * 1e12) / 1e12;
  const out = mapPoints(shape, (p) => {
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    return { x: origin.x + dx * c + dy * s, y: origin.y + dx * s - dy * c };
  });
  if (shape.type === 'text') {
    // la línea base (rotación de pantalla = −ángulo del mundo) se refleja; si queda cabeza abajo, se da vuelta
    let dir = 2 * deg + (shape.rotation || 0);
    dir = ((((dir + 180) % 360) + 360) % 360) - 180;
    if (Math.abs(dir) > 90.0001) dir += dir > 0 ? -180 : 180;
    out.rotation = Math.round(-dir * 1e6) / 1e6 || 0;
  }
  const st = shape.style;
  if (st?.ornament && st.ornament !== 'none') out.style = { ...st, ornamentSide: (st.ornamentSide || 'left') === 'left' ? 'right' : 'left' };
  return out;
}

/* --------------------------------------------------------- Bézier y aplanado */

export function cubicAt(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return [a * p0.x + b * p1.x + c * p2.x + d * p3.x, a * p0.y + b * p1.y + c * p2.y + d * p3.y];
}

export function segmentControls(a, b) {
  return [a, a.hOut || a, b.hIn || b, b];
}

/**
 * Nodos -> polilínea [[x,y],...]. Los tramos rectos dan sus extremos; los
 * curvos se subdividen según su longitud de control, con `tol` en las mismas
 * unidades que las coordenadas.
 */
export function flattenNodes(nodes, closed, tol = 0.5) {
  const out = [];
  if (!nodes || !nodes.length) return out;
  nodes = expandWaves(nodes, closed);
  out.push([nodes[0].x, nodes[0].y]);
  const n = nodes.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    if (!a.hOut && !b.hIn) {
      out.push([b.x, b.y]);
      continue;
    }
    const [p0, p1, p2, p3] = segmentControls(a, b);
    const len =
      Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(p3.x - p2.x, p3.y - p2.y);
    const steps = Math.max(2, Math.min(64, Math.ceil(Math.sqrt(len / Math.max(tol, 1e-9)) * 1.5)));
    for (let s = 1; s <= steps; s++) out.push(cubicAt(p0, p1, p2, p3, s / steps));
  }
  if (closed && out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (f[0] !== l[0] || f[1] !== l[1]) out.push([f[0], f[1]]);
  }
  return out;
}

/** Anillos aplanados de un path: [{pts, closed, hole}] */
export function flattenShape(shape, tol = 0.5) {
  if (shape.type !== 'path') return [];
  const rings = [{ pts: flattenNodes(shape.nodes, shape.closed, tol), closed: shape.closed, hole: false }];
  for (const h of shape.holes || []) rings.push({ pts: flattenNodes(h, true, tol), closed: true, hole: true });
  return rings;
}

export function segmentCount(nodes, closed) {
  const n = nodes?.length || 0;
  if (n < 2) return 0;
  return closed ? n : n - 1;
}

/**
 * Punto más cercano sobre el trazo (por muestreo). {segIndex, t, dist, point}
 * Con `maxDist`, los tramos que quedan más lejos que eso se saltan (null si todos).
 * En un tramo de discordancia se mide al camino de la arista, descontando la
 * altura de la onda: tocar la curva es tocar la arista.
 */
export function nearestOnPath(nodes, closed, pt, samples = 24, maxDist = Infinity) {
  const count = segmentCount(nodes, closed);
  let best = null;
  for (let i = 0; i < count; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    const [p0, p1, p2, p3] = segmentControls(a, b);
    const slack = a.wave ? waveReach(a.wave) : 0;
    if (
      maxDist < Infinity &&
      !slack &&
      (Math.min(p0.x, p1.x, p2.x, p3.x) > pt.x + maxDist || Math.max(p0.x, p1.x, p2.x, p3.x) < pt.x - maxDist || Math.min(p0.y, p1.y, p2.y, p3.y) > pt.y + maxDist || Math.max(p0.y, p1.y, p2.y, p3.y) < pt.y - maxDist)
    )
      continue;
    const straight = !a.hOut && !b.hIn;
    const steps = straight ? 1 : samples;
    for (let s = 0; s < steps; s++) {
      const q0 = cubicAt(p0, p1, p2, p3, s / steps);
      const q1 = cubicAt(p0, p1, p2, p3, (s + 1) / steps);
      const dx = q1[0] - q0[0];
      const dy = q1[1] - q0[1];
      const L = dx * dx + dy * dy;
      let u = L ? ((pt.x - q0[0]) * dx + (pt.y - q0[1]) * dy) / L : 0;
      u = Math.max(0, Math.min(1, u));
      const x = q0[0] + u * dx;
      const y = q0[1] + u * dy;
      const d = Math.max(0, Math.hypot(pt.x - x, pt.y - y) - slack);
      if (!best || d < best.dist) best = { segIndex: i, t: (s + u) / steps, dist: d, point: { x, y } };
    }
  }
  return best;
}

/** Inserta un nodo en el segmento `index` en t (de Casteljau). */
export function splitNodes(nodes, closed, index, t = 0.5) {
  const out = nodes.map(cloneNode);
  const n = out.length;
  const a = out[index];
  const b = out[(index + 1) % n];
  const p1 = a.hOut || { x: a.x, y: a.y };
  const p2 = b.hIn || { x: b.x, y: b.y };
  const lerp = (p, q, k) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
  const q0 = lerp(a, p1, t);
  const q1 = lerp(p1, p2, t);
  const q2 = lerp(p2, b, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const isLine = !a.hOut && !b.hIn;
  // en un tramo recto t es lineal (así lo entrega nearestOnPath); la cúbica
  // con los controles en los extremos NO lo es y correría el nodo
  const [mx, my] = isLine ? [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t] : cubicAt(a, p1, p2, b, t);
  const node = makeNode(mx, my, isLine ? null : r0, isLine ? null : r1, !isLine);
  if (a.wave) node.wave = a.wave; // la discordancia sigue por el nodo nuevo
  if (!isLine) {
    a.hOut = q0;
    b.hIn = q2;
  }
  out.splice(index + 1, 0, node);
  return out;
}

/* --------------------------------------------------------------- trazo libre */

/** Ramer–Douglas–Peucker sobre [{x,y}]. */
export function simplify(points, tolerance) {
  if (points.length < 3) return points.slice();
  const sqTol = tolerance * tolerance;
  const sqSegDist = (p, a, b) => {
    let x = a.x;
    let y = a.y;
    let dx = b.x - x;
    let dy = b.y - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) {
        x = b.x;
        y = b.y;
      } else if (t > 0) {
        x += dx * t;
        y += dy * t;
      }
    }
    dx = p.x - x;
    dy = p.y - y;
    return dx * dx + dy * dy;
  };
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxSq = sqTol;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const sq = sqSegDist(points[i], points[first], points[last]);
      if (sq > maxSq) {
        index = i;
        maxSq = sq;
      }
    }
    if (index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Polilínea -> nodos suaves (Catmull-Rom -> Bézier). */
export function polylineToNodes(points, smoothing = 0.28, closed = false) {
  const n = points.length;
  if (n < 3 || smoothing <= 0) return points.map((p) => makeNode(p.x, p.y));
  return points.map((p, i) => {
    const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dx = (next.x - prev.x) * smoothing;
    const dy = (next.y - prev.y) * smoothing;
    const first = !closed && i === 0;
    const last = !closed && i === n - 1;
    return makeNode(p.x, p.y, first ? null : { x: p.x - dx, y: p.y - dy }, last ? null : { x: p.x + dx, y: p.y + dy }, true);
  });
}

/* ----------------------------------------------------------- trazo libre */

export const DEFAULT_SMOOTH = 50; // % de suavizado del lápiz por defecto

/**
 * Qué hace un nivel de suavizado (0–100 %): 0 deja el trazo casi como se
 * dibujó (poligonal); 100 lo redondea mucho. `window` = pasadas de promedio
 * contra el temblor de la mano, `tolerance` = px de simplificación y
 * `tension` = curvatura de las manijas.
 */
export function freehandParams(level) {
  const t = Math.max(0, Math.min(100, Number(level) || 0)) / 100;
  return { passes: Math.round(t * 6), tolerance: 0.25 * Math.exp(t * Math.log(40)), tension: t * 0.5 };
}

/** Puntos a intervalos regulares `step` a lo largo de la polilínea (el último punto original se conserva en un trazo abierto). */
export function resamplePolyline(pts, step, closed) {
  const ring = closed ? [...pts, pts[0]] : pts;
  const out = [{ x: ring[0].x, y: ring[0].y }];
  let carry = 0; // lo recorrido desde el último punto puesto
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let at = step - carry;
    while (at <= len) {
      out.push({ x: a.x + ((b.x - a.x) * at) / len, y: a.y + ((b.y - a.y) * at) / len });
      at += step;
    }
    carry = len - (at - step);
  }
  const last = ring[ring.length - 1];
  if (closed) {
    if (out.length > 1 && Math.hypot(out[out.length - 1].x - out[0].x, out[out.length - 1].y - out[0].y) < step * 0.5) out.pop();
  } else out.push({ x: last.x, y: last.y });
  return out;
}

/**
 * Densifica una línea poco detallada (pocos vértices muy separados) a unos 3 px
 * entre puntos, como si se hubiera dibujado a mano a esa vista. Así el
 * promedio del suavizado actúa sobre una distancia y no sobre una cantidad de
 * puntos: sin esto, el promedio de un polígono de pluma de cuatro esquinas lo
 * encogería hacia su centro.
 */
export function densifyForSmoothing(pts, mpp, closed) {
  let len = 0;
  for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  if (closed && pts.length > 1) len += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
  const step = Math.max(mpp * 3, len / 4000);
  return pts.length >= 2 && len > 0 ? resamplePolyline(pts, step, closed) : pts;
}

/** Promedio móvil 1-2-1 (los extremos de un trazo abierto no se mueven). */
export function relaxPoints(pts, passes, closed) {
  let cur = pts;
  for (let k = 0; k < passes && cur.length > 2; k++) {
    const n = cur.length;
    cur = cur.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = cur[(i - 1 + n) % n];
      const b = cur[(i + 1) % n];
      return { x: 0.25 * a.x + 0.5 * p.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * p.y + 0.25 * b.y };
    });
  }
  return cur;
}

/**
 * Puntos del lápiz → nodos de un trazo. `raw` son los puntos dibujados
 * (con el final ya descartado si el trazo se cierra) y `mpp` los metros por
 * píxel en que se dibujó, que fija la tolerancia.
 */
export function freehandToNodes(raw, level, mpp, closed = false) {
  const { passes, tolerance, tension } = freehandParams(level);
  const pts = simplify(relaxPoints(raw, passes, closed), tolerance * mpp);
  return curveThrough(pts, tension, closed);
}

/**
 * Nodos con manijas a lo largo de la tangente de cada punto (la dirección de
 * vecino a vecino), de largo proporcional al segmento vecino. Así el trazo se
 * redondea sin los lazos y sobrepasos de un Catmull-Rom con muy pocos puntos.
 * `tension` 0–0,5; satura en 0,45 del segmento (0 = poligonal).
 */
export function curveThrough(points, tension, closed) {
  const n = points.length;
  if (n < 3 || tension <= 0) return points.map((p) => makeNode(p.x, p.y));
  const t = tension * 2; // 0–1
  const k = 0.45 * (2 * t - t * t);
  return points.map((p, i) => {
    const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const lin = Math.hypot(p.x - prev.x, p.y - prev.y) * k;
    const lout = Math.hypot(next.x - p.x, next.y - p.y) * k;
    const first = !closed && i === 0;
    const last = !closed && i === n - 1;
    return makeNode(p.x, p.y, first ? null : { x: p.x - dx * lin, y: p.y - dy * lin }, last ? null : { x: p.x + dx * lout, y: p.y + dy * lout }, true);
  });
}

/** Huella de los nodos: cambia si el trazo se edita o se mueve (entonces ya no se puede re-suavizar). */
export function nodesSignature(nodes) {
  let a = 0;
  for (const p of nodes) a += p.x + 1.7 * p.y + (p.hIn ? 0.3 * p.hIn.x : 0) + (p.hOut ? 0.7 * p.hOut.y : 0);
  return `${nodes.length}:${a.toFixed(3)}`;
}

/** ¿Se puede re-suavizar? Trazo libre recién dibujado y sin tocar. */
export function canResmooth(shape) {
  return !!(shape && shape.type === 'path' && shape.freehand && !shape.holes && shape.freehand.sig === nodesSignature(shape.nodes));
}

/** ¿Se puede suavizar con el control de Suavizado? Cualquier línea o polígono sin huecos (no solo el trazo libre recién dibujado). */
export function canSmooth(shape) {
  return !!(shape && shape.type === 'path' && !shape.holes?.length && !shape.locked && shape.nodes?.length >= 3) || canResmooth(shape);
}

/**
 * Toma la geometría actual como «original» del suavizado: una línea de pluma,
 * importada o ya editada se re-suaviza igual que un trazo libre, siempre desde
 * su forma de antes (nivel 0 = tal cual está). `mpp`: metros por píxel de la vista.
 */
export function adoptFreehand(shape, mpp) {
  if (canResmooth(shape)) return shape;
  const pts = simplify(flattenNodes(shape.nodes, shape.closed, mpp * 0.25).map(([x, y]) => ({ x, y })), mpp * 0.1);
  const open = shape.closed && pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < mpp * 1e-3 ? pts.slice(0, -1) : pts;
  const raw = densifyForSmoothing(open, mpp, !!shape.closed);
  return { ...shape, freehand: { pts: raw, mpp, closed: !!shape.closed, level: 0, sig: nodesSignature(shape.nodes) } };
}

/** Trazo libre con otro nivel de suavizado, a partir de los puntos originales. */
export function resmooth(shape, level) {
  const f = shape.freehand;
  const nodes = freehandToNodes(f.pts, level, f.mpp, f.closed);
  return { ...shape, nodes, freehand: { ...f, level, sig: nodesSignature(nodes) } };
}

/* ------------------------------------------------------------------- bbox */

/** Caja en coordenadas de mundo. Para textos se estima con `mpp` (m/px) y `ptToPx`. */
const pathBoxes = new WeakMap();

export function shapeBBox(shape, est = null) {
  switch (shape.type) {
    case 'point': {
      const r = est ? (est.mmToM * (shape.style.pointSize || 2.5)) / 2 : 0;
      return { x: shape.x - r, y: shape.y - r, w: 2 * r, h: 2 * r };
    }
    case 'text': {
      // caja girada del texto (estimada sin lienzo) y su caja envolvente en el mundo
      const sizeM = est ? est.ptToM * shape.fontSize : 0;
      const m = layoutText(shape, sizeM, est ? est.mmToM : 0, approxMeasure);
      // en el mundo y crece hacia el norte: el eje y local (hacia abajo) se invierte
      const a = ((shape.rotation || 0) * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const pts = [[m.x0, m.top], [m.x0 + m.width, m.top], [m.x0 + m.width, m.top + m.height], [m.x0, m.top + m.height]].map(([lx, ly]) => [shape.x + lx * c - ly * s, shape.y - (lx * s + ly * c)]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    case 'image': {
      const q = imageCorners(shape);
      const xs = q.map((p) => p[0]);
      const ys = q.map((p) => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    case 'group': {
      const kids = shape.clip ? [shape.children[0]] : shape.children;
      return unionBBox(kids.filter(Boolean).map((c) => shapeBBox(c, est))) || { x: 0, y: 0, w: 0, h: 0 };
    }
    default: {
      // las formas son inmutables: la caja se calcula una vez
      const known = pathBoxes.get(shape);
      if (known) return { ...known };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const ring of flattenShape(shape, 1)) {
        for (const [x, y] of ring.pts) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
      const box = minX === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      pathBoxes.set(shape, box);
      return { ...box };
    }
  }
}

const hulls = new WeakMap();

/**
 * Caja [minX, minY, maxX, maxY] de los nodos y manijas de una forma: contiene
 * todo su trazo (una Bézier no sale de sus controles) y se calcula una sola
 * vez. null si el tamaño depende del papel (textos, puntos) o no aplica.
 */
export function hullBox(shape) {
  if (shape.type !== 'path') return null;
  let b = hulls.get(shape);
  if (b === undefined) {
    b = hullOf([expandWaves(shape.nodes || [], shape.closed), ...(shape.holes || []).map((r) => expandWaves(r, true))]);
    hulls.set(shape, b);
  }
  return b;
}

function hullOf(rings) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (p) => {
    if (!p) return;
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  };
  for (const nodes of rings)
    for (const n of nodes) {
      add(n);
      add(n.hIn);
      add(n.hOut);
    }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function unionBBox(boxes) {
  const valid = boxes.filter(Boolean);
  if (!valid.length) return null;
  const x = Math.min(...valid.map((b) => b.x));
  const y = Math.min(...valid.map((b) => b.y));
  const x2 = Math.max(...valid.map((b) => b.x + b.w));
  const y2 = Math.max(...valid.map((b) => b.y + b.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Recorre formas (incluidos hijos de grupos) llamando f(shape, parentGroup). */
export function walkShapes(shapes, f, parent = null) {
  for (const s of shapes) {
    f(s, parent);
    if (s.type === 'group') walkShapes(s.children, f, s);
  }
}

/* --------------------------------------------------------------- medición */

export function ringArea(pts) {
  let a = 0;
  // positiva si el anillo va en sentido antihorario (y hacia el norte)
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}

export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** Longitud (m) y área (m²) de una forma. */
export function measure(shape) {
  if (shape.type !== 'path') return { length: 0, area: 0 };
  const rings = flattenShape(shape, 0.1);
  const length = polylineLength(rings[0].pts);
  if (!shape.closed) return { length, area: 0 };
  let area = Math.abs(ringArea(rings[0].pts));
  for (const r of rings.slice(1)) area -= Math.abs(ringArea(r.pts));
  return { length, area };
}
