/**
 * Estilo de las formas y su traducción a SVG.
 *
 * UNIDADES. Los grosores van en milímetros y los tamaños de letra en puntos,
 * los dos medidos SOBRE EL PAPEL a la escala de referencia del documento
 * (`doc.refScale`). Es el comportamiento de un programa de dibujo: al hacer
 * zoom todo crece junto, y lo que se ve a 1:refScale es lo que sale impreso.
 *
 * EL BORDE HACIA AFUERA. Un trazo SVG o PDF está centrado en la geometría:
 * engrosarlo tapa la mitad interior del relleno. Aquí el borde de un polígono
 * se dibuja con el doble del ancho pedido y se recorta con una máscara que
 * deja pasar solo lo que queda FUERA de la forma (regla par-impar sobre un
 * rectángulo enorme más el propio contorno). Resultado: el borde mide lo que
 * se pidió, crece solo hacia afuera y el interior no pierde ni un píxel,
 * incluso con relleno transparente, que es justo donde falla el truco de
 * "trazo detrás del relleno". Los huecos funcionan solos: con par-impar, un
 * hueco vuelve a quedar dentro de la máscara y su borde crece hacia el hueco.
 *
 * En las líneas abiertas no hay "afuera": el equivalente es el BORDE DE LÍNEA
 * (casing), un trazo más ancho por debajo del núcleo. El núcleo conserva su
 * ancho completo y el borde solo añade a cada lado.
 */

import { ornamentsSvg } from './ornaments.js';
import { hasProfileSymbols, profileParts } from './profileSymbols.js';
import { patternDef } from './patterns.js';
import { flattenNodes, imageCorners, imageCrop } from './vector.js';
import { expandWaves, goesRight } from './waveEdge.js';
import { compoundHaloSvg } from './compound.js';
import { dataUriSize } from './io/aiSvg.js';
import { anchorOf, hardSpaces, layoutText, measureText } from './textLayout.js';

export const DASHES = {
  solid: { label: 'Continua', pattern: null },
  dash: { label: 'Segmentada', pattern: [4, 2] },
  longdash: { label: 'Segmentada larga', pattern: [8, 3] },
  dot: { label: 'Punteada', pattern: [0, 2], round: true },
  dashdot: { label: 'Punto y raya', pattern: [5, 2, 0, 2], round: true },
  dashdotdot: { label: 'Raya y dos puntos', pattern: [5, 2, 0, 2, 0, 2], round: true },
  sparse: { label: 'Segmentada espaciada', pattern: [3, 4] },
  inferred: { label: 'Inferida (geología)', pattern: [2.6, 1.7] },
  covered: { label: 'Cubierta (geología)', pattern: [0.1, 1.9], round: true },
};

export const MARKERS = {
  none: 'Ninguna',
  arrow: 'Flecha',
  open: 'Flecha abierta',
  stealth: 'Flecha aguda',
  circle: 'Círculo',
  square: 'Cuadrado',
  bar: 'Barra',
};

export const POINT_SHAPES = {
  circle: 'Círculo',
  square: 'Cuadrado',
  triangle: 'Triángulo',
  diamond: 'Rombo',
  star: 'Estrella',
  cross: 'Cruz',
  x: 'Aspa',
};

export function defaultStyle() {
  return {
    fill: 'none',
    fillOpacity: 0.35,
    fillType: 'solid', // solid | linear | radial
    gradient: { angle: 90, stops: [[0, '#ffffff', 1], [1, '#1d4ed8', 1]] },
    stroke: '#c2410c',
    strokeWidth: 0.5, // mm
    strokeOpacity: 1,
    dash: 'solid',
    dashScale: 1,
    cap: 'round',
    join: 'round',
    align: 'outside', // outside | center | inside (formas cerradas)
    casing: false, // halo de línea: se agrega a cada lado, el centro conserva el color
    casingColor: '#ffffff',
    casingWidth: 0.4, // mm, a cada lado
    casingOpacity: 1,
    wavy: false, // línea ondulada (discordancia)
    waveAmp: 0.7, // mm
    waveLen: 3.6, // mm por ciclo
    wavePhase: 0, // crestas corridas a la derecha de la hoja, en fracción de onda (-0,5 a 0,5)
    ornament: 'none', // ver ornaments.js
    ornamentSize: 1,
    ornamentSpacing: 6.9, // mm
    ornamentSide: 'left',
    ornamentGap: 0.8, // mm (medias flechas)
    ornamentColor: '',
    ornamentHalo: true,
    pattern: 'none', // trama de litología (patterns.js), encima del relleno
    patternColor: '#1f2937',
    patternSize: 5, // mm por mosaico
    patternOpacity: 1,
    markerStart: 'none',
    markerEnd: 'none',
    markerSize: 1,
    profileDip: 'none', // símbolos de perfil (profileSymbols.js)
    profileStrike: 'none',
    profileHalo: false, // halo de los símbolos de perfil
    profileHaloColor: '#ffffff',
    profileHaloWidth: 0.4, // mm, a cada lado
    profileHaloOpacity: 1,
    opacity: 1,
    blend: 'normal',
    pointShape: 'circle',
    pointSize: 2.5, // mm
  };
}

export function defaultTextStyle() {
  return { ...defaultStyle(), fill: '#111827', fillOpacity: 1, stroke: 'none', strokeWidth: 0 };
}

/* ------------------------------------------------------------------ util */

export const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * `d` de un anillo de nodos ya proyectados a pantalla. `lod` (px, solo para la
 * pantalla): los vértices rectos a menos de eso del último dibujado se saltan.
 */
export function nodesD(nodes, closed, P, lod = 0) {
  if (!nodes?.length) return '';
  nodes = expandWaves(nodes, closed);
  if (lod > 0 && nodes.length > 8) return nodesDLod(nodes, closed, P, lod);
  const pt = (p) => {
    const q = P(p.x, p.y);
    return `${r2(q[0])} ${r2(q[1])}`;
  };
  let d = `M${pt(nodes[0])}`;
  const seg = (a, b) => (!a.hOut && !b.hIn ? `L${pt(b)}` : `C${pt(a.hOut || a)} ${pt(b.hIn || b)} ${pt(b)}`);
  for (let i = 1; i < nodes.length; i++) d += seg(nodes[i - 1], nodes[i]);
  if (closed && nodes.length > 2) d += `${seg(nodes[nodes.length - 1], nodes[0])}Z`;
  return d;
}

function nodesDLod(nodes, closed, P, lod) {
  const n = nodes.length;
  const lod2 = lod * lod;
  let [lx, ly] = P(nodes[0].x, nodes[0].y);
  let d = `M${r2(lx)} ${r2(ly)}`;
  for (let i = 1; i < n; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    const [x, y] = P(b.x, b.y);
    if (!a.hOut && !b.hIn) {
      // solo entre tramos rectos: el último nodo y los que tienen manijas se dibujan siempre
      if (i < n - 1 && !b.hOut && !nodes[i + 1].hIn && (x - lx) * (x - lx) + (y - ly) * (y - ly) < lod2) continue;
      d += `L${r2(x)} ${r2(y)}`;
    } else {
      const c1 = a.hOut ? P(a.hOut.x, a.hOut.y) : P(a.x, a.y);
      const c2 = b.hIn ? P(b.hIn.x, b.hIn.y) : [x, y];
      d += `C${r2(c1[0])} ${r2(c1[1])} ${r2(c2[0])} ${r2(c2[1])} ${r2(x)} ${r2(y)}`;
    }
    lx = x;
    ly = y;
  }
  if (closed) {
    const a = nodes[n - 1];
    const b = nodes[0];
    const [x, y] = P(b.x, b.y);
    if (!a.hOut && !b.hIn) d += `L${r2(x)} ${r2(y)}Z`;
    else {
      const c1 = a.hOut ? P(a.hOut.x, a.hOut.y) : P(a.x, a.y);
      const c2 = b.hIn ? P(b.hIn.x, b.hIn.y) : [x, y];
      d += `C${r2(c1[0])} ${r2(c1[1])} ${r2(c2[0])} ${r2(c2[1])} ${r2(x)} ${r2(y)}Z`;
    }
  }
  return d;
}

export function shapeD(shape, P, lod = 0) {
  let d = nodesD(shape.nodes, shape.closed, P, lod);
  if (shape.closed) for (const h of shape.holes || []) d += nodesD(h, true, P, lod);
  return d;
}

export function dashArray(style, wPx) {
  const preset = DASHES[style.dash];
  if (style.dash && !preset && /[\d.]/.test(style.dash)) {
    // patrón libre en múltiplos del grosor: "6 2 1 2"
    return style.dash
      .split(/[ ,]+/)
      .map(Number)
      .filter(Number.isFinite)
      .map((v) => r2(v * wPx * (style.dashScale || 1)))
      .join(' ');
  }
  if (!preset || !preset.pattern) return null;
  const k = Math.max(wPx, 0.5) * (style.dashScale || 1);
  return preset.pattern.map((v) => r2(v * k)).join(' ');
}

const capFor = (style) => (DASHES[style.dash]?.round ? 'round' : style.cap || 'round');

/* -------------------------------------------------------------- definiciones */

/** `box` ({x, y, w, h} en unidades de salida): el mismo degradado con coordenadas propias en vez de fracciones de la caja. */
function gradientDef(id, style, box = null) {
  const g = style.gradient || { angle: 90, stops: [] };
  const n = (v) => +v.toFixed(3);
  const stops = (g.stops || [])
    .map(([o, c, a]) => `<stop offset="${o}" stop-color="${esc(c)}" stop-opacity="${a ?? 1}"/>`)
    .join('');
  if (box && style.fillType === 'radial') {
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${n(box.w / 2)}" gradientTransform="matrix(1 0 0 ${+(box.h / box.w).toFixed(6)} ${n(box.x + box.w / 2)} ${n(box.y + box.h / 2)})">${stops}</radialGradient>`;
  }
  if (box) {
    // En fracciones de la caja, t = 0,5 + (u−0,5)·cos a − (v−0,5)·sen a: en unidades de salida sigue siendo
    // lineal, así que basta su gradiente (gx, gy) para ubicar t = 0 y t = 1 sin deformar el espacio.
    const a = ((g.angle ?? 0) * Math.PI) / 180;
    const gx = Math.cos(a) / box.w;
    const gy = -Math.sin(a) / box.h;
    const q = 0.5 / (gx * gx + gy * gy);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(cx - gx * q)}" y1="${n(cy - gy * q)}" x2="${n(cx + gx * q)}" y2="${n(cy + gy * q)}">${stops}</linearGradient>`;
  }
  if (style.fillType === 'radial') {
    return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`;
  }
  // El ángulo se mide como en Illustrator: 0° = izquierda→derecha, antihorario.
  return `<linearGradient id="${id}" gradientTransform="rotate(${-(g.angle ?? 0)} 0.5 0.5)">${stops}</linearGradient>`;
}

function markerPath(kind) {
  switch (kind) {
    case 'arrow':
      return { d: 'M0 0 L10 5 L0 10 Z', fill: true, ref: 7 };
    case 'stealth':
      return { d: 'M0 0 L10 5 L0 10 L3 5 Z', fill: true, ref: 7 };
    case 'open':
      return { d: 'M1 1 L9 5 L1 9', fill: false, ref: 8 };
    case 'circle':
      return { d: 'M5 1.5 A3.5 3.5 0 1 1 4.99 1.5 Z', fill: true, ref: 5 };
    case 'square':
      return { d: 'M1.5 1.5 H8.5 V8.5 H1.5 Z', fill: true, ref: 5 };
    case 'bar':
      return { d: 'M5 0 V10', fill: false, ref: 5 };
    default:
      return null;
  }
}

function markerDef(id, kind, style, orient) {
  const m = markerPath(kind);
  if (!m) return '';
  const size = 3.2 * (style.markerSize || 1);
  const paint = m.fill
    ? `fill="${esc(style.stroke)}" fill-opacity="${style.strokeOpacity ?? 1}"`
    : `fill="none" stroke="${esc(style.stroke)}" stroke-opacity="${style.strokeOpacity ?? 1}" stroke-width="1.6" stroke-linejoin="round"`;
  return `<marker id="${id}" viewBox="0 0 10 10" refX="${m.ref}" refY="5" markerWidth="${size}" markerHeight="${size}" orient="${orient}" markerUnits="strokeWidth" overflow="visible"><path d="${m.d}" ${paint}/></marker>`;
}

/**
 * La punta de flecha dibujada como trazado propio, igual que la pintaría su
 * <marker>: Illustrator no respeta `markerUnits` ni `auto-start-reverse` y las
 * deja de otro tamaño o al revés. `end`: { x, y, ang } hacia donde apunta.
 */
function markerSvg(kind, style, end, wPx) {
  const m = markerPath(kind);
  if (!m || !end) return '';
  const k = (3.2 * (style.markerSize || 1) * wPx) / 10;
  const c = k * Math.cos(end.ang);
  const s = k * Math.sin(end.ang);
  const mat = [c, s, -s, c].map((v) => +v.toFixed(6)).concat([end.x - c * m.ref + s * 5, end.y - s * m.ref - c * 5].map((v) => +v.toFixed(3)));
  const paint = m.fill
    ? `fill="${esc(style.stroke)}" fill-opacity="${style.strokeOpacity ?? 1}" stroke="none"`
    : `fill="none" stroke="${esc(style.stroke)}" stroke-opacity="${style.strokeOpacity ?? 1}" stroke-width="1.6" stroke-linejoin="round"`;
  return `<path d="${m.d}" transform="matrix(${mat.join(' ')})" ${paint}/>`;
}

/** Extremo de una línea y hacia dónde sale ({ x, y, ang }), de sus nodos o de la polilínea `pts` ya dibujada. */
function lineEnd(shape, P, pts, start) {
  const q = pts || shape.nodes.flatMap((n, i, all) => [...(i && n.hIn ? [n.hIn] : []), n, ...(i < all.length - 1 && n.hOut ? [n.hOut] : [])]).map((p) => P(p.x, p.y));
  const seq = start ? q : [...q].reverse();
  const from = seq.find((p) => Math.hypot(p[0] - seq[0][0], p[1] - seq[0][1]) > 1e-6);
  return from ? { x: seq[0][0], y: seq[0][1], ang: Math.atan2(seq[0][1] - from[1], seq[0][0] - from[0]) } : null;
}

/* ------------------------------------------------------------- símbolos */

export function pointSymbolD(shape, cx, cy, r) {
  const k = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const poly = (pts) => `M${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}Z`;
  switch (shape) {
    case 'square':
      return poly([[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]]);
    case 'triangle':
      return poly([k(-Math.PI / 2), k(Math.PI / 6), k((5 * Math.PI) / 6)].map(([x, y]) => [x, y + r * 0.15]));
    case 'diamond':
      return poly([[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]]);
    case 'star': {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 ? r * 0.45 : r;
        pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
      }
      return poly(pts);
    }
    case 'cross':
      return `M${r2(cx - r)} ${r2(cy)}H${r2(cx + r)}M${r2(cx)} ${r2(cy - r)}V${r2(cy + r)}`;
    case 'x': {
      const q = r * 0.75;
      return `M${r2(cx - q)} ${r2(cy - q)}L${r2(cx + q)} ${r2(cy + q)}M${r2(cx - q)} ${r2(cy + q)}L${r2(cx + q)} ${r2(cy - q)}`;
    }
    default:
      return `M${r2(cx - r)} ${r2(cy)}a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0Z`;
  }
}

/* ------------------------------------------------------------- render SVG */

/**
 * Marcado SVG de una forma.
 *
 * @param ctx { P(x,y)->[sx,sy], mmToPx, ptToPx, viewW, viewH, defs: string[], uid }
 *   `defs` acumula gradientes, marcadores y máscaras; `uid` evita colisiones
 *   de ids entre capas. `ai`: salida para Illustrator (puntas de flecha como
 *   trazados, imágenes en píxeles, degradados y recortes con coordenadas propias).
 */
export function shapeToSvg(shape, ctx, extraAttrs = '') {
  if (shape.visible === false) return '';
  switch (shape.type) {
    case 'group':
      return groupToSvg(shape, ctx, extraAttrs);
    case 'text':
      return textToSvg(shape, ctx, extraAttrs);
    case 'point':
      return pointToSvg(shape, ctx, extraAttrs);
    case 'image':
      return imageToSvg(shape, ctx, extraAttrs);
    default:
      return pathToSvg(shape, ctx, extraAttrs);
  }
}

/**
 * Direcciones de las imágenes incrustadas: fileId -> { url, data }. `url` (blob:)
 * para la pantalla, liviana; `data` (data:) para lo que sale del programa (SVG,
 * PDF, PNG del layout), que no puede apuntar a un blob de esta pestaña.
 * `ctx.embedImages` elige la segunda.
 */
export const imageHrefs = new Map();

/** Cambia en un SVG ya armado las direcciones blob: de las imágenes por sus data:. */
export function embedImageHrefs(svg) {
  let out = svg;
  for (const e of imageHrefs.values()) if (e.url && e.data) out = out.split(e.url).join(e.data);
  return out;
}

export function imageToSvg(shape, ctx, extraAttrs = '') {
  const e = imageHrefs.get(shape.fileId);
  const href = e ? (ctx.embedImages ? e.data || e.url : e.url) : '';
  const [tl, tr, , bl] = imageCorners(shape).map(([x, y]) => ctx.P(x, y));
  const m = [tr[0] - tl[0], tr[1] - tl[1], bl[0] - tl[0], bl[1] - tl[1], tl[0], tl[1]].map((v) => +v.toFixed(4));
  const op = shape.style?.opacity ?? 1;
  if (ctx.ai && href) return imageForAi(shape, href, e, m, ctx, extraAttrs);
  const opAttr = op < 1 ? ` opacity="${op}"` : '';
  const transform = `matrix(${m.join(' ')})`;
  // sin archivo (aún cargando o perdido): un marco gris en su lugar
  if (!href) return `<rect data-id="${shape.id}" x="0" y="0" width="1" height="1" transform="${transform}" fill="#e5e7eb" stroke="#9ca3af" stroke-width="1" vector-effect="non-scaling-stroke"${extraAttrs}/>`;
  const c = imageCrop(shape);
  if (c.l || c.t || c.r || c.b) {
    // recortada: el marco (0..1) es lo visible; la imagen entera se dibuja más grande y se recorta al marco
    const w = 1 - c.l - c.r;
    const h = 1 - c.t - c.b;
    const n = (v) => +v.toFixed(6);
    const cid = `${ctx.uid ?? ''}ic${shape.id}`;
    const clip = `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><rect x="0" y="0" width="1" height="1"/></clipPath>`;
    if (ctx.defs) ctx.defs.push(clip);
    return `<g data-id="${shape.id}" transform="${transform}"${opAttr}${extraAttrs}>${ctx.defs ? '' : clip}<image x="${n(-c.l / w)}" y="${n(-c.t / h)}" width="${n(1 / w)}" height="${n(1 / h)}" preserveAspectRatio="none" href="${esc(href)}" clip-path="url(#${cid})"/></g>`;
  }
  return `<image data-id="${shape.id}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" href="${esc(href)}" transform="${transform}"${opAttr}${extraAttrs}/>`;
}

/**
 * Imagen para Illustrator: con su tamaño real en píxeles (no un cuadro de
 * 1 × 1 estirado por la matriz, que deja las imágenes deformadas o sin
 * dibujar en los programas que no siguen `preserveAspectRatio="none"`).
 */
function imageForAi(shape, href, entry, m, ctx, extraAttrs) {
  const c = imageCrop(shape);
  const fw = 1 - c.l - c.r; // fracción visible
  const fh = 1 - c.t - c.b;
  if (entry.size === undefined) entry.size = dataUriSize(href);
  const size = entry.size || { w: Math.hypot(m[0], m[1]) / fw, h: Math.hypot(m[2], m[3]) / fh };
  // de píxeles de la imagen entera a la salida
  const a = [m[0], m[1]].map((v) => v / (fw * size.w));
  const b = [m[2], m[3]].map((v) => v / (fh * size.h));
  const x = c.l * size.w;
  const y = c.t * size.h;
  const mat = [...a, ...b].map((v) => +v.toFixed(8)).concat([m[4] - a[0] * x - b[0] * y, m[5] - a[1] * x - b[1] * y].map((v) => +v.toFixed(4)));
  const op = shape.style?.opacity ?? 1;
  const img = `<image width="${size.w}" height="${size.h}" preserveAspectRatio="none" href="${esc(href)}"/>`;
  let inner = img;
  if (fw < 1 || fh < 1) {
    const cid = `${ctx.uid ?? ''}ic${shape.id}`;
    ctx.defs.push(`<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><rect x="${x}" y="${y}" width="${fw * size.w}" height="${fh * size.h}"/></clipPath>`);
    inner = `<g clip-path="url(#${cid})">${img}</g>`;
  }
  return `<g data-id="${shape.id}" transform="matrix(${mat.join(' ')})"${op < 1 ? ` opacity="${op}"` : ''}${extraAttrs}>${inner}</g>`;
}

function groupToSvg(g, ctx, extraAttrs) {
  if (!g.clip) {
    // forma compuesta: un solo halo por fuera del contorno del conjunto, debajo de todo
    const halo = g.compound ? compoundHaloSvg(g, ctx, esc) : '';
    return `<g data-id="${g.id}"${extraAttrs}>${halo}${g.children.map((c) => shapeToSvg(c, ctx)).join('')}</g>`;
  }
  const [mask, ...rest] = g.children;
  if (!mask) return '';
  const cid = `${ctx.uid}k${g.id}`;
  const geom = mask.type === 'path' ? `<path d="${shapeD(mask, ctx.P)}" clip-rule="evenodd"/>` : '';
  ctx.defs.push(`<clipPath id="${cid}" clipPathUnits="userSpaceOnUse">${geom}</clipPath>`);
  // La máscara se dibuja encima solo si tiene trazo visible (como en Illustrator,
  // donde por defecto pierde el estilo; aquí se respeta si el usuario lo dio).
  const maskVisible =
    mask.type === 'path' && mask.style && mask.style.stroke !== 'none' && mask.style.strokeWidth > 0 && mask.style.keepMaskStroke
      ? pathToSvg({ ...mask, style: { ...mask.style, fill: 'none' } }, ctx)
      : '';
  return `<g data-id="${g.id}"${extraAttrs}><g clip-path="url(#${cid})">${rest
    .map((c) => shapeToSvg(c, ctx))
    .join('')}</g>${maskVisible}</g>`;
}

/** Caja de una forma en unidades de salida ({x, y, w, h}), o null si es degenerada. */
function outBox(shape, ctx) {
  let pts;
  if (shape.type === 'text') return null;
  if (shape.type === 'point') {
    const [x, y] = ctx.P(shape.x, shape.y);
    const r = Math.max(ctx.pxUnit ?? 1, ((shape.style.pointSize || 2.5) * ctx.mmToPx) / 2);
    // triángulo y estrella no llenan su cuadro: se quedan con el degradado por fracciones
    if (shape.style.pointShape === 'triangle' || shape.style.pointShape === 'star') return null;
    pts = [[x - r, y - r], [x + r, y + r]];
  } else pts = screenLine(shape, ctx.P, ctx.flatTol ?? 0.3);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return x1 - x0 > 1e-6 && y1 - y0 > 1e-6 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function fillPaint(shape, ctx) {
  const s = shape.style;
  if (!s.fill || s.fill === 'none') return 'fill="none"';
  if (s.fillType === 'linear' || s.fillType === 'radial') {
    const gid = `${ctx.uid}f${shape.id}`;
    ctx.defs.push(gradientDef(gid, s, ctx.ai ? outBox(shape, ctx) : null));
    return `fill="url(#${gid})" fill-opacity="${s.fillOpacity ?? 1}"`;
  }
  return `fill="${esc(s.fill)}" fill-opacity="${s.fillOpacity ?? 1}"`;
}

function strokeAttrs(s, wPx, extraDash = true) {
  const dash = extraDash ? dashArray(s, wPx) : null;
  return `stroke="${esc(s.stroke)}" stroke-opacity="${s.strokeOpacity ?? 1}" stroke-width="${r2(wPx)}" stroke-linecap="${capFor(
    s,
  )}" stroke-linejoin="${s.join || 'round'}"${dash ? ` stroke-dasharray="${dash}"` : ''}`;
}


/* ----------------------------------------------------- línea en pantalla / ondulada */

/** Polilínea [[x,y]…] en coordenadas de salida, con las curvas aplanadas a `tol`. */
export function screenLine(shape, P, tol = 0.3) {
  const map = (n) => {
    const q = P(n.x, n.y);
    const hi = n.hIn ? P(n.hIn.x, n.hIn.y) : null;
    const ho = n.hOut ? P(n.hOut.x, n.hOut.y) : null;
    return { x: q[0], y: q[1], hIn: hi && { x: hi[0], y: hi[1] }, hOut: ho && { x: ho[0], y: ho[1] }, smooth: n.smooth };
  };
  return flattenNodes(expandWaves(shape.nodes, shape.closed).map(map), shape.closed, tol);
}

/**
 * Línea ondulada (discordancia): la trayectoria desplazada perpendicularmente
 * por una sinusoide de amplitud `amp` y longitud de onda `len`. Se muestrea a
 * len/20 para que la curva salga suave sin necesitar Béziers. La fase arranca
 * en cero en el primer vértice, así dos tramos digitalizados seguidos no
 * quedan en contrafase al unirse en el vértice compartido. `phase`: fracción
 * de onda que se corren las crestas en el sentido de avance.
 */
export function wavyPoints(pts, amp, len, phase = 0) {
  if (pts.length < 2 || amp <= 0 || len <= 0) return pts;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  if (total <= 0) return pts;
  const step = len / 20;
  const n = Math.max(2, Math.ceil(total / step));
  const out = [];
  let seg = 1;
  for (let k = 0; k <= n; k++) {
    const d = (k / n) * total;
    while (seg < cum.length - 1 && cum[seg] < d) seg++;
    const a = pts[seg - 1];
    const b = pts[seg];
    const L = Math.max(1e-9, cum[seg] - cum[seg - 1]);
    const t = (d - cum[seg - 1]) / L;
    const x = a[0] + t * (b[0] - a[0]);
    const y = a[1] + t * (b[1] - a[1]);
    // normal del tramo (a la izquierda del sentido de avance en pantalla)
    const nx = (a[1] - b[1]) / L;
    const ny = (b[0] - a[0]) / L;
    const off = amp * Math.sin(2 * Math.PI * (d / len - phase));
    out.push([x + nx * off, y + ny * off]);
  }
  return out;
}

/** Corrimiento de las crestas de una línea en su sentido de avance: en el estilo es hacia la derecha de la hoja, se haya dibujado como sea. */
function lineWavePhase(shape) {
  const ph = shape.style.wavePhase || 0;
  return ph && !goesRight(shape.nodes[0], shape.nodes[shape.nodes.length - 1]) ? -ph : ph;
}

const ptsD = (pts) => `M${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}`;

/** Los ornamentos de menos de 1,5 px no se dibujan. */
export const ornamentFits = (s, mmToPx, pxUnit = 1) => 9 * (25.4 / 96) * mmToPx * (s.ornamentSize || 1) >= 1.5 * pxUnit;

export function pathToSvg(shape, ctx, extraAttrs = '') {
  const s = shape.style;
  let d = shapeD(shape, ctx.P, ctx.lod);
  if (!d) return '';
  const wPx = Math.max(0, (s.strokeWidth || 0) * ctx.mmToPx);
  const hasStroke = s.stroke && s.stroke !== 'none' && wPx > 0;
  const group = [];
  const opacity = s.opacity != null && s.opacity < 1 ? ` opacity="${s.opacity}"` : '';
  const blend = s.blend && s.blend !== 'normal' ? ` style="mix-blend-mode:${s.blend}"` : '';
  const tol = ctx.flatTol ?? 0.3;

  if (shape.closed) {
    group.push(`<path d="${d}" ${fillPaint(shape, ctx)} fill-rule="evenodd" stroke="none"/>`);
    // trama de litología: encima del color de la unidad, debajo del contorno
    if (s.pattern && s.pattern !== 'none') {
      const tile = Math.max(2 * (ctx.pxUnit ?? 1), (s.patternSize || 5) * ctx.mmToPx);
      const key = `pat|${s.pattern}|${s.patternColor}|${r2(tile)}|${s.patternOpacity ?? 1}`;
      ctx.defSet = ctx.defSet || new Set();
      const pid = `${ctx.uid}p${hashKey(key)}`;
      if (!ctx.defSet.has(pid)) {
        ctx.defSet.add(pid);
        ctx.defs.push(patternDef(pid, s.pattern, s.patternColor || '#1f2937', r2(tile), s.patternOpacity ?? 1));
      }
      group.push(`<path d="${d}" fill="url(#${pid})" fill-rule="evenodd" stroke="none"/>`);
    }
    if (!hasStroke && s.casing && (s.casingWidth || 0) > 0) {
      // sin trazo, el halo sigue el contorno del relleno: una banda solo por fuera
      group.unshift(`<path d="${d}" fill="none" stroke="${esc(s.casingColor || '#ffffff')}" stroke-opacity="${s.casingOpacity ?? 1}" stroke-width="${r2(2 * s.casingWidth * ctx.mmToPx)}" stroke-linejoin="${s.join || 'round'}" clip-path="url(#${outsideClip(shape, d, ctx, 'o', s.casingWidth * ctx.mmToPx)})"/>`);
    }
    if (hasStroke) {
      const align = s.align || 'outside';
      // halo del trazo (como el de una línea): una banda a cada lado, por debajo, que deja el centro con el color del trazo
      const cw = s.casing ? (s.casingWidth || 0) * ctx.mmToPx : 0;
      const casing = (wide) => {
        const dash = dashArray(s, wPx);
        return `<path d="${d}" fill="none" stroke="${esc(s.casingColor || '#ffffff')}" stroke-opacity="${(s.casingOpacity ?? 1) * (s.strokeOpacity ?? 1)}" stroke-width="${r2(wide)}" stroke-linecap="${capFor(s)}" stroke-linejoin="${s.join || 'round'}"${dash ? ` stroke-dasharray="${dash}"` : ''}`;
      };
      if (align === 'center') {
        if (cw > 0) group.push(`${casing(wPx + 2 * cw)}/>`);
        group.push(`<path d="${d}" fill="none" ${strokeAttrs(s, wPx)}/>`);
      } else {
        const cid = `${ctx.uid}c${shape.id}`;
        ctx.defs.push(
          `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><path d="${sideClipD(shape, d, ctx, align === 'outside', wPx + cw)}" clip-rule="evenodd"/></clipPath>`,
        );
        if (cw > 0) group.push(`${casing(2 * (wPx + cw))} clip-path="url(#${cid})"/>`);
        group.push(`<path d="${d}" fill="none" ${strokeAttrs(s, 2 * wPx)} clip-path="url(#${cid})"/>`);
      }
    }
  } else {
    if (s.fill && s.fill !== 'none' && s.fillOpen) group.push(`<path d="${d}" ${fillPaint(shape, ctx)} stroke="none"/>`);
    const prof = hasProfileSymbols(s);
    const base = (s.ornament && s.ornament !== 'none') || s.wavy || prof ? screenLine(shape, ctx.P, tol) : null;
    // discordancia: la misma línea, ondulada; halo, trazo y puntas la siguen
    const wave = s.wavy && base ? wavyPoints(base, (s.waveAmp ?? 0.7) * ctx.mmToPx, (s.waveLen ?? 3.6) * ctx.mmToPx, lineWavePhase(shape)) : null;
    if (wave) d = ptsD(wave);
    // ornamentos (dientes, tics, flechas): el halo va POR DEBAJO de la traza
    let orn = { halo: '', symbols: '' };
    if (base && s.ornament && s.ornament !== 'none' && hasStroke && ornamentFits(s, ctx.mmToPx * (ctx.zoom ?? 1), ctx.pxUnit)) {
      orn = ornamentsSvg(base, s, ctx.mmToPx, s.stroke);
    }
    group.push(orn.halo);
    // símbolos cinemáticos de perfil (medias flechas, ⊙ ⊗): su halo también va por debajo de la traza
    const profP = prof && base ? profileParts(base, s, ctx.mmToPx, hasStroke ? s.stroke : s.profileColor) : null;
    if (profP) group.push(profP.halo);
    // halo de línea (casing): cubre a ambos lados y deja el centro con el color del trazo
    // (sin trazo, el halo sigue la traza igual, liso y con su propia opacidad)
    if (s.casing && (hasStroke || (s.casingWidth || 0) > 0)) {
      const cw = (hasStroke ? wPx : 0) + 2 * (s.casingWidth || 0) * ctx.mmToPx;
      const dash = hasStroke ? dashArray(s, wPx) : null;
      const co = (s.casingOpacity ?? 1) * (hasStroke ? s.strokeOpacity ?? 1 : 1);
      group.push(
        `<path d="${d}" fill="none" stroke="${esc(s.casingColor)}" stroke-opacity="${co}" stroke-width="${r2(
          cw,
        )}" stroke-linecap="${capFor(s)}" stroke-linejoin="${s.join || 'round'}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`,
      );
    }
    if (hasStroke) {
      let markers = '';
      let tips = '';
      if (ctx.ai) {
        for (const [kind, start] of [[s.markerEnd, false], [s.markerStart, true]]) {
          if (kind && kind !== 'none') tips += markerSvg(kind, s, lineEnd(shape, ctx.P, wave, start), wPx);
        }
      }
      if (!ctx.ai && s.markerEnd && s.markerEnd !== 'none') {
        const mid = `${ctx.uid}me${shape.id}`;
        ctx.defs.push(markerDef(mid, s.markerEnd, s, 'auto'));
        markers += ` marker-end="url(#${mid})"`;
      }
      if (!ctx.ai && s.markerStart && s.markerStart !== 'none') {
        const mid = `${ctx.uid}ms${shape.id}`;
        ctx.defs.push(markerDef(mid, s.markerStart, s, 'auto-start-reverse'));
        markers += ` marker-start="url(#${mid})"`;
      }
      group.push(`<path d="${d}" fill="none" ${strokeAttrs(s, wPx)}${markers}/>${tips}`);
    }
    group.push(orn.symbols);
    if (profP) group.push(profP.symbols);
  }
  return `<g data-id="${shape.id}"${opacity}${blend}${extraAttrs}>${group.join('')}</g>`;
}

/** Recorte «todo menos el interior de `d`» (para bandas que solo se ven por fuera); devuelve su id. */
function outsideClip(shape, d, ctx, suffix = 'o', band = 0) {
  const cid = `${ctx.uid}${suffix}${shape.id}`;
  ctx.defs.push(`<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><path d="${sideClipD(shape, d, ctx, true, band)}" clip-rule="evenodd"/></clipPath>`);
  return cid;
}

/**
 * Trazado de recorte de un borde: lo de adentro de la forma, o (`outside`) todo
 * menos eso. Para Illustrator el rectángulo exterior es ceñido (`band`: ancho
 * del borde) y los contornos alternan su sentido, así el recorte vale igual con
 * la regla par-impar que con la de sentido; si se lee con la otra regla, el
 * borde saldría con el doble del grosor.
 */
function sideClipD(shape, d, ctx, outside, band = 0) {
  if (!ctx.ai || (shape.type !== 'path' && shape.type !== 'point')) {
    const W = ctx.viewW;
    const H = ctx.viewH;
    return `${outside ? `M${-W * 4} ${-H * 4}H${W * 5}V${H * 5}H${-W * 4}Z` : ''}${d}`;
  }
  const b = outBox(shape, ctx) || { x: 0, y: 0, w: ctx.viewW, h: ctx.viewH };
  // las esquinas en punta sobresalen hasta 4 veces el grosor
  const pad = 5 * band + 2 * (ctx.pxUnit ?? 1) + (shape.type === 'point' ? b.w : 0);
  const [x0, y0, x1, y1] = [b.x - pad, b.y - pad, b.x + b.w + pad, b.y + b.h + pad].map(r2);
  if (shape.type === 'point') {
    // el círculo se traza antihorario y los demás símbolos, horarios
    const cw = shape.style.pointShape && shape.style.pointShape !== 'circle';
    return `${cw ? `M${x0} ${y0}V${y1}H${x1}V${y0}Z` : `M${x0} ${y0}H${x1}V${y1}H${x0}Z`}${d}`;
  }
  const ring = (raw, cw) => {
    const nodes = expandWaves(raw, true);
    const area = nodes.reduce((sum, n, i) => {
      const m = nodes[(i + 1) % nodes.length];
      const pts = [n, n.hOut || n, m.hIn || m, m].map((p) => ctx.P(p.x, p.y));
      for (let k = 0; k < 3; k++) sum += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1];
      return sum;
    }, 0);
    const list = area > 0 === cw ? nodes : [...nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn }));
    return nodesD(list, true, ctx.P);
  };
  return `${outside ? `M${x0} ${y0}H${x1}V${y1}H${x0}Z` : ''}${ring(shape.nodes, false)}${(shape.holes || []).map((h) => ring(h, true)).join('')}`;
}

/** Hash corto y estable de un texto, para ids de definiciones compartidas. */
export function hashKey(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function pointToSvg(shape, ctx, extraAttrs = '') {
  const s = shape.style;
  const [cx, cy] = ctx.P(shape.x, shape.y);
  const r = Math.max(ctx.pxUnit ?? 1, ((s.pointSize || 2.5) * ctx.mmToPx) / 2);
  const d = pointSymbolD(s.pointShape, cx, cy, r);
  const linear = s.pointShape === 'cross' || s.pointShape === 'x';
  const wPx = Math.max(0, (s.strokeWidth || 0) * ctx.mmToPx);
  const fill = linear ? 'fill="none"' : fillPaint(shape, ctx);
  const stroke =
    linear || (s.stroke && s.stroke !== 'none' && wPx > 0)
      ? `stroke="${esc(linear ? s.fill !== 'none' ? s.fill : s.stroke : s.stroke)}" stroke-width="${r2(linear ? Math.max(wPx, r * 0.3) : wPx)}" stroke-linejoin="round"`
      : 'stroke="none"';
  const opacity = s.opacity != null && s.opacity < 1 ? ` opacity="${s.opacity}"` : '';
  // halo del punto: una banda del color del halo que rodea el símbolo (con su borde, si lo tiene), por debajo
  let halo = '';
  if (s.casing && (s.casingWidth || 0) > 0) {
    const cw = s.casingWidth * ctx.mmToPx;
    const paint = `fill="none" stroke="${esc(s.casingColor || '#ffffff')}" stroke-opacity="${s.casingOpacity ?? 1}" stroke-linejoin="round"`;
    if (linear) halo = `<path d="${d}" ${paint} stroke-width="${r2(Math.max(wPx, r * 0.3) + 2 * cw)}" stroke-linecap="round"/>`;
    else {
      const edge = s.stroke && s.stroke !== 'none' && wPx > 0 ? wPx : 0;
      halo = `<path d="${d}" ${paint} stroke-width="${r2(edge + 2 * cw)}" clip-path="url(#${outsideClip(shape, d, ctx, 'h', edge + cw)})"/>`;
    }
  }
  return `<g data-id="${shape.id}"${opacity}${extraAttrs}>${halo}<path d="${d}" ${fill} ${stroke}/></g>`;
}

/** Medidor de un texto con su fuente real; `st` (un tramo) puede cambiar negrita y cursiva. */
export function textMeasurer(shape) {
  return (t, size, st) => measureText(t, size, shape.fontFamily, (st && st.bold !== undefined ? (st.bold ? 700 : 400) : shape.fontWeight) || 400, st && st.italic !== undefined ? st.italic : !!shape.italic);
}

export function textToSvg(shape, ctx, extraAttrs = '') {
  const s = shape.style;
  const [x, y] = ctx.P(shape.x, shape.y);
  const fs = shape.fontSize * ctx.ptToPx;
  if (fs < 0.8 * (ctx.pxUnit ?? 1)) return '';
  // en mm, dos decimales no bastan para que 9 pt sean 9 pt exactos en Illustrator
  const rs = ctx.ai ? (v) => +v.toFixed(6) : r2;
  const m = layoutText(shape, fs, ctx.mmToPx, textMeasurer(shape));
  const boxed = m.boxed;
  const anchor = anchorOf(shape);
  const baseFill = s.fill && s.fill !== 'none' ? s.fill : null;
  // x de cada renglón: en un cuadro, el borde izquierdo / centro / borde derecho; sin cuadro, el ancla
  const lineX = boxed ? (m.align === 'center' ? m.boxW / 2 : m.align === 'right' ? m.boxW : 0) : 0;
  /** Trozos de un renglón como <tspan>: el primero lleva la posición, los demás siguen a continuación. */
  const spans = (pieces, first, withFill) =>
    pieces
      .map((pc, k) => {
        const st = pc.st;
        const attrs = [];
        if (k === 0) attrs.push(...first);
        if (st.scale && st.scale !== 1) {
          attrs.push(`font-size="${rs(fs * st.scale)}"`);
          if (m.track) attrs.push(`letter-spacing="${rs(m.track * st.scale)}"`);
          if (m.wordGap) attrs.push(`word-spacing="${rs(m.wordGap * st.scale)}"`);
        }
        if (st.bold !== undefined) attrs.push(`font-weight="${st.bold ? 700 : 400}"`);
        if (st.italic !== undefined) attrs.push(`font-style="${st.italic ? 'italic' : 'normal'}"`);
        if (withFill && st.color) attrs.push(`fill="${esc(st.color)}"`);
        return `<tspan${attrs.length ? ` ${attrs.join(' ')}` : ''}>${esc(hardSpaces(pc.t)) || (k === 0 ? ' ' : '')}</tspan>`;
      })
      .join('');
  // altura de cada renglón: relativa al anterior (dy) o, para Illustrator, absoluta (y)
  let base = y;
  const baseY = m.lines.map((l, i) => (base += i === 0 ? 0 : l.adv));
  const build = (withFill) =>
    m.lines
      .map((l, i) => {
        const dy = i === 0 ? 0 : r2(l.adv);
        const down = (d) => (ctx.ai ? `y="${r2(baseY[i])}"` : `dy="${d}"`);
        if (l.words) {
          return l.words
            .map((w, k) => spans(w.pieces, [`x="${r2(x + w.x)}"`, down(k === 0 ? dy : 0), 'text-anchor="start"'], withFill))
            .join('');
        }
        return spans(l.pieces.length ? l.pieces : [{ t: '', st: {} }], [`x="${r2(x + lineX)}"`, down(dy)], withFill);
      })
      .join('');
  const rot = shape.rotation ? ` transform="rotate(${shape.rotation} ${r2(x)} ${r2(y)})"` : '';
  const opacity = s.opacity != null && s.opacity < 1 ? ` opacity="${s.opacity}"` : '';
  const spacing =
    (m.track ? ` letter-spacing="${rs(m.track)}"` : '') + (m.wordGap ? ` word-spacing="${rs(m.wordGap)}"` : '');
  const common = `x="${r2(x + lineX)}" y="${r2(y)}"${rot} font-family="${esc(shape.fontFamily)}" font-size="${rs(fs)}" font-weight="${shape.fontWeight || 400}"${
    shape.italic ? ' font-style="italic"' : ''
  } text-anchor="${boxed && m.align === 'justify' ? 'start' : anchor}"${spacing} xml:space="preserve"`;
  // El halo es un texto APARTE por debajo, con el trazo del grosor del halo; el
  // texto de relleno va encima y lo tapa por dentro. Así el halo solo se ve por
  // fuera de las letras sin depender de `paint-order`, que el PDF no respeta.
  const halo = shape.halo
    ? `<text ${common} fill="${esc(shape.haloColor || '#fff')}" stroke="${esc(shape.haloColor || '#fff')}" stroke-width="${r2(
        2 * (shape.haloWidth ?? 0.5) * ctx.mmToPx,
      )}" stroke-linejoin="round" stroke-linecap="round"${shape.haloOpacity != null && shape.haloOpacity < 1 ? ` opacity="${shape.haloOpacity}"` : ''}>${build(false)}</text>`
    : '';
  void baseFill;
  return `<g data-id="${shape.id}"${opacity}${extraAttrs}>${halo}<text ${common} ${fillPaint(shape, ctx)}>${build(true)}</text></g>`;
}
