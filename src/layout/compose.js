/**
 * El layout de un mapa: la lámina completa en SVG, en MILÍMETROS.
 *
 * Todo sale de aquí como un único SVG con viewBox en mm, que es a la vez la
 * vista previa, el SVG exportado (se abre en Illustrator con medidas reales),
 * la fuente del PDF y la del PNG. Así no pueden discrepar.
 *
 * Partes:
 *  - marco del mapa a una escala exacta 1:S alrededor de un centro UTM;
 *  - grilla UTM (líneas, cruces o solo marcas) y/o graticulado geográfico en
 *    grados sexagesimales, con rótulos y borde de cebra;
 *  - norte verdadero, girado según la convergencia de meridianos del centro
 *    (en UTM el norte de la cuadrícula NO es el norte geográfico);
 *  - escala gráfica y numérica, leyenda automática, título y datos.
 *
 * Las capas raster llegan ya pintadas como imágenes (`rasters`), porque
 * calcularlas es asíncrono; esto es solo composición.
 */

import { t as tr } from '../i18n/index.js';
import { fromLonLat, toLonLat, formatDMSShort } from '../proj.js';
import { defaultStyle, esc, shapeToSvg, textToSvg } from '../style.js';
import { renderLabels, labelText, hasLabelSource } from '../labels.js';
import { classIndex, rendererLabel } from '../symbology.js';
import { lonLatBBox } from '../raster/dem.js';
import { paletteDef, paletteStops } from '../raster/hillshade.js';
import { makeNode, makePath, makePoint, shapeBBox, walkShapes } from '../vector.js';
import { xmlId } from '../io/illustrator.js';
import { MAX_ARTBOARD_PT, PT_PER_MM, deviceFont, scaleMarkup, svgSeal } from '../io/aiSvg.js';

/** mm de página que mide un píxel de pantalla (96 dpi): los mínimos de tamaño de style.js se miden en píxeles. */
const PX_MM = 25.4 / 96;

export const PAGES = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
  Carta: [216, 279],
  Oficio: [216, 330],
};

export function defaultLayout(doc, view) {
  return {
    page: 'A4',
    orientation: 'landscape',
    margin: 10,
    scale: doc.refScale,
    center: view ? [Math.round(view.cx), Math.round(view.cy)] : [350000, 6300000],
    title: doc.title && doc.title !== 'Sin título' ? doc.title : 'Mapa geológico',
    subtitle: '',
    author: '',
    date: new Date().toLocaleDateString('es-CL'),
    grid: 'both', // none | utm | geo | both
    gridInterval: 0, // m; 0 = automático
    geoInterval: 0, // minutos; 0 = automático
    gridStyle: 'crosses', // lines | crosses | ticks
    gridColor: '#1f2937',
    gridLabelSize: 6, // pt (rótulos geográficos, y UTM si utmLabelSize es null)
    utmLabelSize: null, // pt de los rótulos UTM; null = igual que gridLabelSize
    gridWidth: 0.18, // mm, grosor de líneas y cruces
    crossSize: 2, // mm, medio brazo de las cruces
    zebraWidth: 1.6, // mm, ancho del borde de cebra
    geoFormat: 'dms', // dms (70°30'W) | dec (70,5°W)
    gridLabelSides: 'all', // all | lb (izquierda y abajo) | tl (arriba e izquierda) | none
    geoLimits: null, // límites escritos a mano { west, east, south, north } (° con signo)
    zebra: true,
    north: true,
    northStyle: 'classic', // classic | arrow | line | triangle | compass | rose | circle
    northBg: false, // (antiguo) placa blanca bajo el norte; ahora elementBg.north
    elementBg: {}, // fondo de cada elemento: { north: { on, color, opacity, border }, … }; por defecto transparentes
    elevbar: false, // barra de colores de la paleta del relieve (leyenda de elevación)
    elevbarTitle: 'Elevación (m s.n.m.)',
    scalebar: true,
    scalebarHalo: false, // halo blanco en los rótulos de la escala gráfica (útil sin fondo)
    scaleParts: 2, // tramos de la escala gráfica (bloques negro/blanco); 0 = automático (4 o 5)
    scaleBarHeight: 1.6, // alto de la barra de la escala gráfica (mm)
    scalenum: true, // escala numérica (1:25.000)
    scalebarBg: null, // (antiguo) fondo de la escala gráfica; ahora elementBg.scalebar
    scalenumBg: null, // (antiguo) ídem, escala numérica
    scaleBgColor: '#ffffff',
    legend: true,
    legendWidth: 62,
    legendTitle: 'Leyenda',
    texts: [], // cuadros de texto del layout: { id, x, y, text, fontSize (pt), align, boxWidth (mm), … }
    frame: null, // { x, y, w, h } del marco del mapa en mm; null = automático según la página
    locks: {}, // elementos bloqueados (no se mueven ni escalan): { legend: true, … }
    lockAll: false,
    scales: {}, // escala de cada elemento (alrededor de su esquina sup. izq.): { legend: { s, a: [x, y] }, … }
    offsets: {}, // desplazamiento en mm de cada elemento respecto de su lugar por defecto: { legend: [dx, dy], … }
    showTitle: true,
    showInfo: true,
    previewDpi: 'auto', // 'auto' o dpi fijos de la vista previa
    symbolScale: 'auto', // auto | paper | map | custom
    symbolFactor: 1, // solo con 'custom'
    notes: '',
    fontFamily: 'Helvetica, Arial, sans-serif',
    dpi: 200,
  };
}

/* ---------------------------------------------------------- utilidades */

/** Intervalo "redondo" (1, 2, 2.5, 5 × 10^n) cercano a `raw`. */
export function niceInterval(raw) {
  const e = Math.floor(Math.log10(raw));
  const f = raw / 10 ** e;
  const n = f < 1.5 ? 1 : f < 2.25 ? 2 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10;
  return n * 10 ** e;
}

const GEO_STEPS = [0.25, 0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600]; // minutos

export function niceGeoInterval(spanDeg, target = 4) {
  const raw = (spanDeg * 60) / target;
  return GEO_STEPS.find((s) => s >= raw) || 600;
}

/** Ángulo (° horario desde arriba) del norte verdadero en un punto UTM. */
export function northRotation(x, y) {
  const [lon, lat] = toLonLat(x, y);
  const [x2, y2] = fromLonLat(lon, lat + 0.01);
  return (Math.atan2(x2 - x, y2 - y) * 180) / Math.PI;
}

/** Longitud y divisiones de la escala gráfica para un ancho máximo en mm. */
export function scaleBarSpec(scale, maxMm, fixedParts = 0) {
  const maxM = (maxMm * scale) / 1000;
  const total = niceInterval(maxM * 0.8);
  let parts = 4;
  const lead = total / 10 ** Math.floor(Math.log10(total));
  if (lead === 2.5 || lead === 5) parts = 5;
  if (lead === 2) parts = 4;
  if (lead === 1) parts = 5;
  // tramos elegidos por el usuario (p. ej. solo dos barras)
  if (fixedParts >= 1) parts = Math.round(fixedParts);
  const unitKm = total >= 1000;
  return { totalM: total, parts, mm: (total * 1000) / scale, unit: unitKm ? 'km' : 'm', fmt: (m) => (unitKm ? `${+(m / 1000).toFixed(2)}` : `${Math.round(m)}`) };
}

/**
 * Escala gráfica según el layout. Al agrandar o achicar el elemento (L.scales.scalebar.s)
 * el dibujo se escala, así que la barra se arma para la escala efectiva (escala × s):
 * una vez escalada mide lo que dice su rótulo, y la distancia representada se recalcula
 * con el nuevo tamaño en vez de quedar fija.
 */
export function scaleBarSpecFor(L, maxMm) {
  const s = +L.scales?.scalebar?.s || 1;
  return scaleBarSpec(L.scale * s, maxMm, L.scaleParts ?? 2);
}

/** Alto de la barra de la escala gráfica (mm). */
export function scaleBarHeight(L) {
  const v = Number(L.scaleBarHeight);
  return L.scaleBarHeight == null || !Number.isFinite(v) ? 1.6 : Math.min(20, Math.max(0.3, v));
}

const r2 = (v) => Math.round(v * 100) / 100;
const fmtThousands = (v) => Math.round(v).toLocaleString('es-CL').replace(/\./g, ' ');

/* --------------------------------------------------- tamaño de los símbolos */

export const SYMBOL_SCALES = {
  auto: 'Automático (armonizado)',
  map: 'Como en pantalla a esa escala',
  paper: 'Fijo en papel (mm y pt del estilo)',
  custom: 'Factor manual',
};

/**
 * Factor que multiplica grosores, ornamentos, tramas y textos en la lámina.
 *
 * Los tamaños del estilo están en mm y pt de papel A LA ESCALA DE REFERENCIA
 * del documento. Si la lámina va a otra escala hay dos extremos: dejarlos
 * fijos en papel (`paper`: la geometría se achica o agranda y los símbolos
 * no, lo que a una escala mucho menor amontona el dibujo) o escalarlos con el
 * mapa (`map`: se ve igual que en pantalla a esa escala, pero a una escala
 * mucho menor los textos se vuelven ilegibles). `auto` toma el punto medio
 * geométrico —la raíz de la razón de escalas— y lo acota a ×0,5…×2: a 1:50 000
 * un dibujo hecho a 1:25 000 sale con los símbolos al 71 % y no al 100 % ni
 * al 50 %.
 */
export function symbolFactor(refScale, L) {
  const ratio = refScale > 0 && L.scale > 0 ? refScale / L.scale : 1;
  switch (L.symbolScale) {
    case 'paper':
      return 1;
    case 'map':
      return ratio;
    case 'custom':
      return L.symbolFactor > 0 ? L.symbolFactor : 1;
    default:
      return Math.min(2, Math.max(0.5, Math.sqrt(ratio)));
  }
}

/**
 * Un cuadro de texto del layout como forma de texto en milímetros de PÁGINA
 * (x, y = ancla; tamaño en pt reales de papel, sin el factor de símbolos).
 */
export function layoutTextShape(t) {
  return {
    id: t.id,
    type: 'text',
    x: t.x,
    y: t.y,
    text: t.text ?? '',
    runs: t.runs,
    fontSize: t.fontSize || 10,
    fontFamily: t.fontFamily || 'Helvetica, Arial, sans-serif',
    fontWeight: t.fontWeight || 400,
    italic: !!t.italic,
    anchor: t.anchor || 'start',
    align: t.align,
    boxWidth: t.boxWidth,
    lineHeight: t.lineHeight,
    letterSpacing: t.letterSpacing,
    wordSpacing: t.wordSpacing,
    rotation: t.rotation || 0,
    halo: !!t.halo,
    haloColor: t.haloColor || '#ffffff',
    haloWidth: t.haloWidth ?? 0.5,
    haloOpacity: t.haloOpacity,
    style: { ...defaultStyle(), fill: t.color || '#111827', fillOpacity: 1, fillType: 'solid', stroke: 'none', opacity: 1 },
    visible: true,
  };
}

/** Transformación de un elemento del layout: desplazamiento + escala propia alrededor de su ancla. */
export function elementTransform(L, el, off = L.offsets?.[el] || [0, 0], sc = L.scales?.[el]) {
  let t = `translate(${r2(off[0])} ${r2(off[1])})`;
  if (sc && sc.s && sc.s !== 1) t += ` translate(${r2(sc.a[0])} ${r2(sc.a[1])}) scale(${+sc.s.toFixed(4)}) translate(${r2(-sc.a[0])} ${r2(-sc.a[1])})`;
  return t;
}

/* --------------------------------------------------------- geometría de página */

export function pageGeometry(L) {
  // `pageMm`: página a medida (exportar imagen); sin orientación, ya viene como ancho × alto
  let [W, H] = L.pageMm || PAGES[L.page] || PAGES.A4;
  if (!L.pageMm && L.orientation === 'landscape') [W, H] = [H, W];
  const m = L.margin;
  const titleH = L.title && L.showTitle !== false ? 13 + (L.subtitle ? 5 : 0) : 0;
  const side = L.legend ? L.legendWidth : 0;
  // espacio para rótulos fuera del marco: crece con el tamaño de los números de la grilla
  const fsOut = (L.grid === 'utm' ? utmLabelPt(L) : L.gridLabelSize || 6) * 0.352778;
  const pad = L.grid === 'none' ? 1 : Math.max(L.grid === 'both' ? 9 : 7, fsOut + 3.2);
  const zebra = L.zebra && L.grid !== 'none' ? zebraWidth(L) : 0;
  let fx = m + pad + zebra;
  let fy = m + titleH + pad + zebra;
  let fw = W - 2 * m - side - 2 * (pad + zebra) - (side ? 4 : 0);
  let fh = H - 2 * m - titleH - 2 * (pad + zebra);
  // marco puesto a mano (arrastrando sus vértices): manda sobre el automático
  const custom = !!(L.frame && L.frame.w > 0 && L.frame.h > 0);
  if (custom) ({ x: fx, y: fy, w: fw, h: fh } = L.frame);
  return { W, H, fx, fy, fw, fh, side, titleH, pad, zebra, custom };
}

/** Ancho del borde de cebra (mm). */
export function zebraWidth(L) {
  const v = Number(L.zebraWidth);
  return Number.isFinite(v) && v > 0 ? Math.min(8, v) : 1.6;
}

/** Tamaño (pt) de los rótulos UTM. */
export function utmLabelPt(L) {
  const v = Number(L.utmLabelSize);
  return L.utmLabelSize != null && Number.isFinite(v) && v > 0 ? v : L.gridLabelSize || 6;
}

/** Qué bordes llevan rótulos de coordenadas. */
export function labelSides(L) {
  switch (L.gridLabelSides) {
    case 'lb':
      return { top: false, bottom: true, left: true, right: false };
    case 'tl':
      return { top: true, bottom: false, left: true, right: false };
    case 'none':
      return { top: false, bottom: false, left: false, right: false };
    default:
      return { top: true, bottom: true, left: true, right: true };
  }
}

/** Rótulo de un meridiano o paralelo: sexagesimal (70°30'W) o grados decimales (70,5°W). */
export function formatGeoLabel(v, isLat, fmt = 'dms', stepDeg = 1) {
  if (fmt !== 'dec') return formatDMSShort(v, isLat);
  const hemi = isLat ? (v < 0 ? 'S' : 'N') : v < 0 ? 'W' : 'E';
  let d = 0;
  while (d < 6 && Math.abs(Math.round(stepDeg * 10 ** d) - stepDeg * 10 ** d) > 1e-6) d++;
  const a = Math.abs(v);
  return `${a.toFixed(d).replace('.', ',')}°${a < 1e-9 ? '' : hemi}`;
}

/**
 * Caja UTM que encierra un rectángulo geográfico {west, east, south, north}
 * (grados con signo): sus bordes curvos se muestrean, no solo las esquinas.
 */
export function geoLimitsBBox(lim, n = 24) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const lon = lim.west + t * (lim.east - lim.west);
    const lat = lim.south + t * (lim.north - lim.south);
    for (const [lo, la] of [[lon, lim.south], [lon, lim.north], [lim.west, lat], [lim.east, lat]]) {
      const [x, y] = fromLonLat(lo, la);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}

/** Valida y ordena límites geográficos; null si no sirven. */
export function normalizeGeoLimits(lim) {
  if (!lim) return null;
  const v = [lim.west, lim.east, lim.south, lim.north].map(Number);
  if (!v.every(Number.isFinite)) return null;
  let [w, e, s, n] = v;
  if (w > e) [w, e] = [e, w];
  if (s > n) [s, n] = [n, s];
  if (e - w < 1e-6 || n - s < 1e-6 || Math.abs(s) > 89 || Math.abs(n) > 89 || Math.abs(w) > 180 || Math.abs(e) > 180) return null;
  return { west: w, east: e, south: s, north: n };
}

/**
 * Encuadre para unos límites geográficos: centro y escala para que quepan en
 * el marco actual; con `adjustFrame`, además el marco se achica en el lado que
 * sobra para que sus bordes coincidan con los límites (centrado donde estaba).
 */
export function fitGeoLimits(L, g, lim, { round = true, adjustFrame = true } = {}) {
  const bb = geoLimitsBBox(lim);
  const fit = fitFrame(L, g, bb, { margin: 0, round });
  if (!adjustFrame) return fit;
  const k = 1000 / fit.scale;
  const w = +Math.min(g.fw, (bb.maxX - bb.minX) * k).toFixed(2);
  const h = +Math.min(g.fh, (bb.maxY - bb.minY) * k).toFixed(2);
  const frame = { x: +(g.fx + (g.fw - w) / 2).toFixed(2), y: +(g.fy + (g.fh - h) / 2).toFixed(2), w, h };
  return { ...fit, frame };
}

/** Coordenada UTM bajo un punto de la página (mm). */
export function pageToGround(L, g, px, py) {
  const k = 1000 / L.scale;
  return [L.center[0] + (px - (g.fx + g.fw / 2)) / k, L.center[1] - (py - (g.fy + g.fh / 2)) / k];
}

/** Escala «redonda» (1, 1,5, 2, 2,5, 3, 4, 5, 7,5 × 10ⁿ) igual o mayor que `raw`. */
export function niceScale(raw) {
  const e = 10 ** Math.floor(Math.log10(raw));
  const f = raw / e;
  const n = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find((x) => x >= f - 1e-9) || 10;
  return Math.round(n * e);
}

/**
 * Centro y escala para que la caja `bbox` (UTM) quepa en el marco, con un
 * margen relativo. `round`: sube la escala a un valor redondo.
 */
export function fitFrame(L, g, bbox, { margin = 0.06, round = true } = {}) {
  const w = Math.max(bbox.maxX - bbox.minX, 1);
  const h = Math.max(bbox.maxY - bbox.minY, 1);
  const raw = Math.max((w * 1000) / g.fw, (h * 1000) / g.fh) * (1 + 2 * margin);
  return { center: [Math.round((bbox.minX + bbox.maxX) / 2), Math.round((bbox.minY + bbox.maxY) / 2)], scale: round ? niceScale(raw) : Math.ceil(raw) };
}

/** Extensión UTM del marco. */
export function frameExtent(L, g = pageGeometry(L)) {
  const wM = (g.fw * L.scale) / 1000;
  const hM = (g.fh * L.scale) / 1000;
  return { minX: L.center[0] - wM / 2, maxX: L.center[0] + wM / 2, minY: L.center[1] - hM / 2, maxY: L.center[1] + hM / 2 };
}

/** Lo que la simbología de una forma sobresale de su geometría, a lo más (mm de papel). */
export function symbolReach(s) {
  if (s.type === 'group') return Math.max(0, s.compound && s.halo ? s.haloWidth || 0 : 0, ...s.children.map(symbolReach));
  const st = s.style || {};
  const w = st.stroke && st.stroke !== 'none' ? st.strokeWidth || 0 : 0;
  const on = (v) => v && v !== 'none';
  let mm = w + (st.casing ? st.casingWidth || 0 : 0);
  if (s.type === 'text') mm += s.halo ? s.haloWidth ?? 0.5 : 0;
  if (on(st.markerStart) || on(st.markerEnd)) mm = Math.max(mm, 3.2 * w * (st.markerSize || 1));
  if (st.wavy) mm += st.waveAmp ?? 0.7;
  if (on(st.ornament)) mm = Math.max(mm, 4 * (st.ornamentSize || 1) + (st.ornamentGap ?? 0.8));
  if (on(st.profileDip) || on(st.profileStrike)) mm = Math.max(mm, 8 * (st.profileSize || 1) + (st.profileGap ?? 0.6));
  return mm;
}

/**
 * Los objetos que caen (aunque sea en parte) en el marco, y si alguno queda
 * cortado por su borde. Los grupos corrientes se podan por dentro. A la caja
 * de cada forma se le suma lo que sobresale su simbología (mm de papel).
 */
function framedItems(items, ext, f, scale) {
  const mmToM = (f * scale) / 1000;
  const est = { mmToM, ptToM: 0.352778 * mmToM, mpp: ((25.4 / 96) * scale) / 1000 };
  let crosses = false;
  const keep = (list) => {
    const out = [];
    for (const s of list) {
      const b = shapeBBox(s, est);
      const m = symbolReach(s) * mmToM + (s.type === 'text' ? 0.35 * Math.max(b.w, b.h) : 0); // la caja del texto es estimada
      const [x0, y0, x1, y1] = [b.x - m, b.y - m, b.x + b.w + m, b.y + b.h + m];
      if (x1 <= ext.minX || x0 >= ext.maxX || y1 <= ext.minY || y0 >= ext.maxY) continue;
      const inside = x0 >= ext.minX && x1 <= ext.maxX && y0 >= ext.minY && y1 <= ext.maxY;
      // el halo de una forma compuesta sale de todas sus partes: esa se deja entera
      if (!inside && s.type === 'group' && !s.clip && !s.compound) {
        const children = keep(s.children);
        if (children.length) out.push({ ...s, children });
        continue;
      }
      if (!inside && s.visible !== false) crosses = true;
      out.push(s);
    }
    return out;
  };
  return { items: keep(items), crosses };
}

/* --------------------------------------------------------------- lámina */

/**
 * @param doc documento
 * @param L   configuración del layout
 * @param rasters [{ index, href, opacity, blend }] imágenes que cubren el marco
 *   exacto, con el índice de su capa (o de la primera del grupo compuesto)
 * @param attribution texto de fuentes
 * @param opts `transparent`: sin fondo blanco; `bare`: sin el borde negro del marco;
 *   `illustrator`: SVG en PUNTOS para Illustrator (1 unidad = 1 pt, sin escalas de
 *   por medio), solo con los objetos que caen en el marco y con máscara de recorte
 *   únicamente en las capas que tienen algo cortado por el borde
 */
export function composeLayout(doc, L, rasters = [], attribution = '', { transparent = false, bare = false, illustrator = false } = {}) {
  const g = pageGeometry(L);
  const ext = frameExtent(L, g);
  const k = 1000 / L.scale; // mm por metro
  const P = (x, y) => [g.fx + (x - ext.minX) * k, g.fy + (ext.maxY - y) * k];
  const font = esc(L.fontFamily);
  const defs = [`<clipPath id="frame"><rect x="${r2(g.fx)}" y="${r2(g.fy)}" width="${r2(g.fw)}" height="${r2(g.fh)}"/></clipPath>`];

  const f = symbolFactor(doc.refScale, L);
  // Cada parte es una capa de la lámina (y una capa de Illustrator al exportar).
  const parts = [];
  // el contenido del mapa va recortado al marco, con un grupo `lv` que la vista previa desplaza al mover el mapa
  const mapContent = (inner, clip = true) => (!illustrator ? `<g clip-path="url(#frame)"><g class="lv">${inner}</g></g>` : !inner ? '' : clip ? `<g clip-path="url(#frame)">${inner}</g>` : inner);
  const off = (name) => L.offsets?.[name] || [0, 0];
  // un elemento del layout (movible y eliminable): lleva su desplazamiento propio
  // `box`: caja aproximada del elemento (mm de página) para su fondo opcional, que se mueve y escala con él
  const element = (el, name, svg, box) =>
    svg &&
    parts.push({ name, el, svg: `<g class="eo" transform="${elementTransform(L, el)}">${box ? bgRect(L, el, box) : ''}${svg}</g>` });
  const part = (name, svg, extra = {}) => svg && parts.push({ name, svg, ...extra });
  const frameRect = `<rect x="${r2(g.fx)}" y="${r2(g.fy)}" width="${r2(g.fw)}" height="${r2(g.fh)}" fill="#ffffff"/>`;
  if (!transparent) part('Fondo', `<rect width="${g.W}" height="${g.H}" fill="#fff"/>${bare ? '' : frameRect}`, { locked: true });

  // ---- contenido del mapa, capa por capa
  const vectors = [];
  const saved = []; // capas originales de lo exportado, para volver a abrirlo exacto en GISDrawer
  doc.layers.forEach((l, i) => {
    if (!l.visible) return;
    if (l.kind === 'vector') {
      const ctx = { P, mmToPx: f, ptToPx: 0.352778 * f, pxUnit: PX_MM, viewW: g.W, viewH: g.H, defs, uid: `L${i}_`, flatTol: 0.05, embedImages: true, ai: illustrator };
      const { items, crosses } = illustrator ? framedItems(l.items, ext, f, L.scale) : { items: l.items, crosses: true };
      if (items.length) saved.push({ ...l, items });
      part(l.name, mapContent(items.map((sh) => shapeToSvg(sh, ctx)).join(''), crosses), { opacity: l.opacity, blend: l.blend, locked: l.locked, map: true });
      vectors.push(l);
    } else {
      const r = rasters.find((x) => x.index === i);
      if (r) {
        saved.push({ raster: parts.length, name: r.name || l.name, opacity: r.opacity ?? 1, blend: r.blend || 'normal' });
        part(r.name || l.name, mapContent(`<image x="${r2(g.fx)}" y="${r2(g.fy)}" width="${r2(g.fw)}" height="${r2(g.fh)}" preserveAspectRatio="none" href="${r.href}"/>`, false), { opacity: r.opacity ?? 1, blend: r.blend, locked: l.locked, map: true });
      }
    }
  });
  const lctx = { P, mmToPx: f, ptToPx: 0.352778 * f, pxUnit: PX_MM, viewW: g.W, viewH: g.H, mpp: 1 / k, scale: L.scale, defs: [], uid: 'lbl_', minFont: 0.8, ai: illustrator };
  const labels = renderLabels(vectors, lctx);
  if (labels.includes('<text')) part('Etiquetas', mapContent(labels, !bare || lctx.crosses), { map: true });

  // ---- grillas
  part('Grilla y coordenadas', gridSvg(L, g, ext, P, defs, font));

  // ---- marco
  if (!bare) part('Marco', `<rect x="${r2(g.fx)}" y="${r2(g.fy)}" width="${r2(g.fw)}" height="${r2(g.fh)}" fill="none" stroke="#000" stroke-width="0.35"/>`);

  // ---- título
  if (L.title && L.showTitle !== false) {
    const tw = Math.max(String(L.title).length * 16 * 0.352778 * 1.6 * 0.56, L.subtitle ? String(L.subtitle).length * 3.6 * 0.52 : 0);
    element(
      'title',
      'Título',
      `<text x="${r2(L.margin)}" y="${r2(L.margin + 8)}" font-family="${font}" font-size="${r2(16 * 0.352778 * 1.6)}" font-weight="700">${esc(L.title)}</text>` +
        (L.subtitle ? `<text x="${r2(L.margin)}" y="${r2(L.margin + 13.5)}" font-family="${font}" font-size="3.6" fill="#374151">${esc(L.subtitle)}</text>` : ''),
      { x: L.margin, y: L.margin + 1.4, w: tw, h: L.subtitle ? 13.2 : 8.2 },
    );
  }

  // ---- leyenda, norte, escala y datos: columna lateral, o dentro del marco si no hay leyenda
  const sideX = g.W - L.margin - g.side;
  const centerRot = northRotation(L.center[0], L.center[1]);
  const elev = L.elevbar ? elevationLegend(doc, rasters) : null;
  if (elev) defs.push(elev.gradient);
  const info = (x, y, w) => (L.showInfo !== false ? infoSvg(L, x, y, w, centerRot, attribution, font) : null);
  const north = (cx, cy, sc) => {
    const n = northArrow(L.northStyle, cx, cy, centerRot, font, sc);
    element('north', 'Norte', n.svg, n.box);
  };
  const scaleBox = (maxW, x, y) => ({ x: x - 2.5, y: y - 1.2, w: scaleBarSpecFor(L, maxW).mm + 10, h: scaleBarHeight(L) + 5.6 });
  const numBox = (cx, y) => ({ x: cx - 16, y: y - 3.1, w: 32, h: 4.2 });
  if (g.side) {
    if (L.legend) {
      const lg = legendSvg(doc, vectors, L, sideX, g.fy, g.side, g.fy + g.fh - 52, font, f, illustrator);
      element('legend', 'Leyenda', lg.svg, { x: sideX, y: g.fy, w: g.side, h: lg.bottom - g.fy - 1.5 });
    }
    const blockY = g.fy + g.fh - 48;
    if (L.north) north(sideX + 10, blockY + 12, 1);
    const bx0 = sideX + 22;
    const sp0 = scaleBarSpec(L.scale, g.side - 24);
    if (L.scalebar) element('scalebar', 'Escala gráfica', scaleBarSvg(L, bx0, blockY + 6, g.side - 24, font), scaleBox(g.side - 24, bx0, blockY + 6));
    if (L.scalenum !== false && (L.scalenum != null || L.scalebar)) element('scalenum', 'Escala numérica', scaleNumSvg(L, bx0 + sp0.mm / 2, blockY + 4.6, font), numBox(bx0 + sp0.mm / 2, blockY + 4.6));
    const inf = info(sideX, blockY + 26, g.side);
    if (inf) element('info', 'Datos', inf.svg, { x: sideX, y: blockY + 26, w: g.side, h: inf.h + 1 });
    if (elev) element('elevbar', 'Barra de elevación', elevBarSvg(L, elev, sideX + 2, blockY - 46, font), elevBarBox(L, sideX + 2, blockY - 46));
  } else {
    const bx = g.fx + 4;
    const by = g.fy + g.fh - 22;
    if (L.north) north(bx + 7, by + 8, 0.8);
    const sw = Math.min(80, g.fw - 30);
    const sp1 = scaleBarSpec(L.scale, sw);
    if (L.scalebar) element('scalebar', 'Escala gráfica', scaleBarSvg(L, bx + 20, by + 8, sw, font), scaleBox(sw, bx + 20, by + 8));
    if (L.scalenum !== false && (L.scalenum != null || L.scalebar)) element('scalenum', 'Escala numérica', scaleNumSvg(L, bx + 20 + sp1.mm / 2, by + 3.5, font), numBox(bx + 20 + sp1.mm / 2, by + 3.5));
    if (elev) element('elevbar', 'Barra de elevación', elevBarSvg(L, elev, bx - 2, by - 46, font), elevBarBox(L, bx - 2, by - 46));
    if (L.showInfo !== false) {
      const t = `${crsNote(centerRot)}${attribution ? ` · ${attribution}` : ''}`;
      element('info', 'Datos', `<text x="${r2(g.fx)}" y="${r2(g.H - L.margin + 4)}" font-family="${font}" font-size="2.2" fill="#374151">${esc(t)}</text>`, { x: g.fx, y: g.H - L.margin + 2.2, w: t.length * 2.2 * 0.5, h: 2.6 });
    }
  }

  // ---- cuadros de texto del layout
  const tctx = { P: (x, y) => [x, y], mmToPx: 1, ptToPx: 0.352778, pxUnit: PX_MM, viewW: g.W, viewH: g.H, defs, uid: 'lt_', flatTol: 0.05, ai: illustrator };
  for (const t of L.texts || []) {
    element(`text:${t.id}`, `Texto: ${String(t.text || '').split('\n')[0].slice(0, 28) || '(vacío)'}`, textToSvg(layoutTextShape(t), { ...tctx, uid: `lt${t.id}_` }));
  }

  // Un grupo de primer nivel por parte, con id y data-name como los escribe
  // Illustrator: así el SVG se abre con la estructura de capas reconocible.
  const used = new Set(['frame']);
  for (const p of parts) p.id = xmlId(p.name, used);
  const group = (p) =>
    `<g id="${p.id}" data-name="${esc(p.name)}"${p.el ? ` data-el="${p.el}"` : ''}${p.opacity != null && p.opacity < 1 ? ` opacity="${p.opacity}"` : ''}${p.blend && p.blend !== 'normal' ? ` style="mix-blend-mode:${p.blend}"` : ''}>${p.svg}</g>`;
  if (illustrator) {
    // una mesa de trabajo no pasa de 16383 pt: más grande, todo se achica en la misma proporción
    const reduced = Math.min(1, MAX_ARTBOARD_PT / (Math.max(g.W, g.H) * PT_PER_MM));
    const s = PT_PER_MM * reduced;
    const W = +(g.W * s).toFixed(3);
    const H = +(g.H * s).toFixed(3);
    for (const p of parts) p.svg = scaleMarkup(p.svg, s, deviceFont);
    const ptDefs = scaleMarkup(defs.join(''), s, deviceFont);
    // sin unidad, como los escribe Illustrator (1 unidad = 1 pt): con «pt» un lector que pase por px de 96 por
    // pulgada lo agrandaría 1,33 veces
    let svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${ptDefs}</defs>${parts.map(group).join('')}</svg>`;
    if (bare) {
      const layers = saved.map((l) => (l.raster != null ? { ...l, raster: parts[l.raster].id } : l));
      const meta = { app: 'GISDrawer', kind: 'region', v: 1, seal: svgSeal(svg), refScale: doc.refScale, canvas: doc.canvas || null, rect: { x: ext.minX, y: ext.minY, w: ext.maxX - ext.minX, h: ext.maxY - ext.minY }, layers };
      svg = svg.replace('<defs>', () => `<metadata id="gisdrawer">${esc(JSON.stringify(meta))}</metadata><defs>`);
    }
    return {
      svg,
      parts,
      defs: ptDefs,
      geometry: g,
      pt: { W, H, reduced },
      extent: ext,
      symbolFactor: f,
    };
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${g.W}mm" height="${g.H}mm" viewBox="0 0 ${g.W} ${g.H}"><defs>${defs.join('')}</defs>${parts.map(group).join('')}</svg>`,
    parts,
    defs: defs.join(''),
    geometry: g,
    extent: ext,
    symbolFactor: f,
  };
}

function crsNote(rot) {
  return `Datum WGS84 · UTM Huso 19 Sur (EPSG:32719) · Convergencia de cuadrícula ${rot >= 0 ? '+' : ''}${rot.toFixed(2)}°`;
}

/* ---------------------------------------------------------------- grillas */

function gridSvg(L, g, ext, P, defs, font) {
  if (L.grid === 'none') return '';
  const out = [];
  const col = esc(L.gridColor);
  const fs = (L.gridLabelSize || 6) * 0.352778;
  const fsU = utmLabelPt(L) * 0.352778;
  const lw = Number(L.gridWidth) > 0 ? Number(L.gridWidth) : 0.18;
  const sides = labelSides(L);
  const x0 = g.fx;
  const y0 = g.fy;
  const x1 = g.fx + g.fw;
  const y1 = g.fy + g.fh;
  const both = L.grid === 'both';
  const zebraW = g.zebra;

  // --- UTM
  if (L.grid === 'utm' || both) {
    const wM = ext.maxX - ext.minX;
    // intervalo manual, sin pasar de ~200 líneas por eje (un intervalo muy chico colgaría la vista)
    const hM = ext.maxY - ext.minY;
    const step = L.gridInterval > 0 ? Math.max(L.gridInterval, Math.max(wM, hM) / 200) : niceInterval(wM / 6);
    const xs = [];
    const ys = [];
    for (let x = Math.ceil(ext.minX / step) * step; x <= ext.maxX; x += step) xs.push(x);
    for (let y = Math.ceil(ext.minY / step) * step; y <= ext.maxY; y += step) ys.push(y);
    const lines = [];
    if (L.gridStyle === 'lines') {
      for (const x of xs) lines.push(`M${r2(P(x, 0)[0])} ${r2(y0)}V${r2(y1)}`);
      for (const y of ys) lines.push(`M${r2(x0)} ${r2(P(0, y)[1])}H${r2(x1)}`);
    } else if (L.gridStyle === 'crosses') {
      const c = Number(L.crossSize) > 0 ? Number(L.crossSize) : 2;
      for (const x of xs) for (const y of ys) {
        const [px, py] = P(x, y);
        lines.push(`M${r2(px - c)} ${r2(py)}H${r2(px + c)}M${r2(px)} ${r2(py - c)}V${r2(py + c)}`);
      }
    }
    // marcas en el borde (siempre)
    const t = 2;
    for (const x of xs) {
      const px = P(x, 0)[0];
      lines.push(`M${r2(px)} ${r2(y0)}v${t}M${r2(px)} ${r2(y1)}v${-t}`);
    }
    for (const y of ys) {
      const py = P(0, y)[1];
      lines.push(`M${r2(x0)} ${r2(py)}h${t}M${r2(x1)} ${r2(py)}h${-t}`);
    }
    out.push(`<path d="${lines.join('')}" fill="none" stroke="${col}" stroke-width="${r2(lw)}" clip-path="url(#frame)"/>`);
    // rótulos: afuera si es la única grilla; adentro (con halo) si hay graticulado
    const halo = both ? ' stroke="#fff" stroke-width="0.6" paint-order="stroke fill"' : '';
    const lab = (x, y, text, anchor, rot = 0) =>
      `<text x="${r2(x)}" y="${r2(y)}" font-family="${font}" font-size="${r2(fsU)}" fill="${col}" text-anchor="${anchor}"${rot ? ` transform="rotate(${rot} ${r2(x)} ${r2(y)})"` : ''}${halo}>${text}</text>`;
    const off = both ? -(t + 0.8) : zebraW + 1;
    for (const x of xs) {
      const px = P(x, 0)[0];
      const txt = fmtThousands(x);
      if (sides.top) out.push(lab(px, both ? y0 + t + fsU + 0.4 : y0 - off - 0.4, txt, 'middle'));
      if (sides.bottom) out.push(lab(px, both ? y1 - t - 0.8 : y1 + off + fsU, txt, 'middle'));
    }
    for (const y of ys) {
      const py = P(0, y)[1];
      const txt = fmtThousands(y);
      if (sides.left) out.push(lab(both ? x0 + t + fsU + 0.3 : x0 - off - 0.4, py, txt, 'middle', -90));
      if (sides.right) out.push(lab(both ? x1 - t - 0.6 : x1 + off + fsU, py, txt, 'middle', -90));
    }
  }

  // --- geográfico
  if (L.grid === 'geo' || both) {
    const bb = lonLatBBox(ext);
    const span = Math.max(bb.east - bb.west, bb.north - bb.south);
    const stepMin = L.geoInterval > 0 ? Math.max(L.geoInterval, (span * 60) / 200) : niceGeoInterval(bb.east - bb.west);
    const step = stepMin / 60;
    const lons = [];
    const lats = [];
    for (let v = Math.ceil(bb.west / step - 1e-9) * step; v <= bb.east + 1e-9; v += step) lons.push(v);
    for (let v = Math.ceil(bb.south / step - 1e-9) * step; v <= bb.north + 1e-9; v += step) lats.push(v);
    const N = 40;
    const lines = [];
    if (L.gridStyle === 'lines') {
      for (const lon of lons) {
        const pts = [];
        for (let i = 0; i <= N; i++) pts.push(P(...fromLonLat(lon, bb.south + ((bb.north - bb.south) * i) / N)));
        lines.push(`M${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}`);
      }
      for (const lat of lats) {
        const pts = [];
        for (let i = 0; i <= N; i++) pts.push(P(...fromLonLat(bb.west + ((bb.east - bb.west) * i) / N, lat)));
        lines.push(`M${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}`);
      }
      out.push(`<path d="${lines.join('')}" fill="none" stroke="${col}" stroke-width="${r2(lw * 0.83)}" stroke-dasharray="1.2 0.8" clip-path="url(#frame)"/>`);
    }
    // cruces de meridianos/paralelos con los bordes del marco (bisección)
    const edgeX = (lat, targetX) => bisect((lon) => P(...fromLonLat(lon, lat))[0] - targetX, bb.west - 1, bb.east + 1);
    const edgeYlon = (lon, targetY) => bisect((lat) => P(...fromLonLat(lon, lat))[1] - targetY, bb.south - 1, bb.north + 1);
    const lab = (x, y, text, anchor, rot = 0) =>
      `<text x="${r2(x)}" y="${r2(y)}" font-family="${font}" font-size="${r2(fs)}" fill="#000" text-anchor="${anchor}"${rot ? ` transform="rotate(${rot} ${r2(x)} ${r2(y)})"` : ''}>${text}</text>`;
    const off = zebraW + 1;
    const ticks = [];
    for (const lon of lons) {
      for (const [ey, top] of [[y0, true], [y1, false]]) {
        const lat = edgeYlon(lon, ey);
        if (lat == null) continue;
        const px = P(...fromLonLat(lon, lat))[0];
        if (px < x0 - 0.01 || px > x1 + 0.01) continue;
        ticks.push(`M${r2(px)} ${r2(ey)}v${top ? -zebraW - 0.6 : zebraW + 0.6}`);
        if (top ? sides.top : sides.bottom) out.push(lab(px, top ? ey - off - 0.4 : ey + off + fs, esc(formatGeoLabel(lon, false, L.geoFormat, step)), 'middle'));
      }
    }
    for (const lat of lats) {
      for (const [ex, left] of [[x0, true], [x1, false]]) {
        const lon = edgeX(lat, ex);
        if (lon == null) continue;
        const py = P(...fromLonLat(lon, lat))[1];
        if (py < y0 - 0.01 || py > y1 + 0.01) continue;
        ticks.push(`M${r2(ex)} ${r2(py)}h${left ? -zebraW - 0.6 : zebraW + 0.6}`);
        if (left ? sides.left : sides.right) out.push(lab(left ? ex - off - 0.4 : ex + off + fs, py, esc(formatGeoLabel(lat, true, L.geoFormat, step)), 'middle', -90));
      }
    }
    // borde de cebra: tramos alternos entre subdivisiones del graticulado
    if (L.zebra) {
      const sub = step / 2;
      const zs = [];
      const band = (a, b, side, i) => {
        const fill = i % 2 ? '#fff' : '#000';
        if (side === 'top') zs.push(`<rect x="${r2(Math.min(a, b))}" y="${r2(y0 - zebraW)}" width="${r2(Math.abs(b - a))}" height="${r2(zebraW)}" fill="${fill}"/>`);
        if (side === 'bottom') zs.push(`<rect x="${r2(Math.min(a, b))}" y="${r2(y1)}" width="${r2(Math.abs(b - a))}" height="${r2(zebraW)}" fill="${fill}"/>`);
        if (side === 'left') zs.push(`<rect x="${r2(x0 - zebraW)}" y="${r2(Math.min(a, b))}" width="${r2(zebraW)}" height="${r2(Math.abs(b - a))}" fill="${fill}"/>`);
        if (side === 'right') zs.push(`<rect x="${r2(x1)}" y="${r2(Math.min(a, b))}" width="${r2(zebraW)}" height="${r2(Math.abs(b - a))}" fill="${fill}"/>`);
      };
      for (const [side, ey] of [['top', y0], ['bottom', y1]]) {
        const cuts = [x0];
        for (let lon = Math.ceil(bb.west / sub) * sub - sub; lon <= bb.east + sub; lon += sub) {
          const lat = edgeYlon(lon, ey);
          if (lat == null) continue;
          const px = P(...fromLonLat(lon, lat))[0];
          if (px > x0 && px < x1) cuts.push(px);
        }
        cuts.push(x1);
        const first = Math.round((bb.west - (bb.west % sub)) / sub);
        for (let i = 0; i < cuts.length - 1; i++) band(cuts[i], cuts[i + 1], side, i + first);
      }
      for (const [side, ex] of [['left', x0], ['right', x1]]) {
        const cuts = [y1];
        for (let lat = Math.ceil(bb.south / sub) * sub - sub; lat <= bb.north + sub; lat += sub) {
          const lon = edgeX(lat, ex);
          if (lon == null) continue;
          const py = P(...fromLonLat(lon, lat))[1];
          if (py > y0 && py < y1) cuts.push(py);
        }
        cuts.push(y0);
        const first = Math.round((bb.south - (bb.south % sub)) / sub);
        for (let i = 0; i < cuts.length - 1; i++) band(cuts[i], cuts[i + 1], side, i + first);
      }
      out.push(`<g>${zs.join('')}</g><rect x="${r2(x0 - zebraW)}" y="${r2(y0 - zebraW)}" width="${r2(g.fw + 2 * zebraW)}" height="${r2(g.fh + 2 * zebraW)}" fill="none" stroke="#000" stroke-width="0.2"/>`);
    }
    out.push(`<path d="${ticks.join('')}" stroke="#000" stroke-width="0.25"/>`);
  }
  return out.join('');
}

function bisect(f, a, b) {
  let fa = f(a);
  const fb = f(b);
  if (Number.isNaN(fa) || Number.isNaN(fb) || fa * fb > 0) return null;
  for (let i = 0; i < 60; i++) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fa * fm <= 0) b = m;
    else {
      a = m;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

/* ------------------------------------------------------------ elementos */

/** Tipos de flecha de norte. */
export const NORTH_STYLES = {
  classic: 'Clásica (mitad negra)',
  arrow: 'Flecha sólida',
  line: 'Línea con punta abierta',
  triangle: 'Triángulo',
  compass: 'Rosa de 4 puntas',
  rose: 'Rosa de 8 puntas',
  circle: 'Flecha en círculo',
};

/**
 * Dibujo de cada flecha en su sistema local (mm, la punta hacia arriba, el
 * pie del norte en el origen aprox.) y su caja local [x, y, w, h].
 */
function northShape(style, font) {
  const N = (y, size = 4) => `<text x="0" y="${y}" font-family="${font}" font-size="${size}" font-weight="700" text-anchor="middle">N</text>`;
  const k = 'stroke="#000" stroke-width="0.3" stroke-linejoin="round"';
  switch (style) {
    case 'arrow':
      return { svg: `<path d="M0 -9L4 -2.4L1.2 -2.4L1.2 5L-1.2 5L-1.2 -2.4L-4 -2.4Z" fill="#000"/>${N(-10.5)}`, box: [-4, -14, 8, 19] };
    case 'line':
      return { svg: `<path d="M0 5V-9M-3 -5.2L0 -9L3 -5.2" fill="none" stroke="#000" stroke-width="0.5" stroke-linecap="round" stroke-linejoin="round"/>${N(-10.5)}`, box: [-3.2, -14, 6.4, 19.2] };
    case 'triangle':
      return { svg: `<path d="M0 -9L4.5 5L-4.5 5Z" fill="#000"/>${N(-10.5)}`, box: [-4.5, -14, 9, 19] };
    case 'compass': {
      const pt = (a, len, w, fillL, fillR) => {
        const r = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)].map(r2).join(' ');
        return `<path d="M0 0L${r(0, -len)}L${r(w, -w)}Z" fill="${fillR}" ${k}/><path d="M0 0L${r(0, -len)}L${r(-w, -w)}Z" fill="${fillL}" ${k}/>`;
      };
      let p = '';
      for (let i = 0; i < 4; i++) p += pt((i * Math.PI) / 2, i === 0 ? 9 : 6.5, 1.8, '#fff', '#000');
      return { svg: `<circle r="4.2" fill="none" stroke="#000" stroke-width="0.25"/>${p}${N(-10.5)}`, box: [-6.6, -14, 13.2, 20.6] };
    }
    case 'rose': {
      const pt = (a, len, w) => {
        const r = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)].map(r2).join(' ');
        return `<path d="M0 0L${r(0, -len)}L${r(w, -w)}Z" fill="#000" ${k}/><path d="M0 0L${r(0, -len)}L${r(-w, -w)}Z" fill="#fff" ${k}/>`;
      };
      let p = '';
      for (let i = 0; i < 4; i++) p += pt(Math.PI / 4 + (i * Math.PI) / 2, 5, 1.1);
      for (let i = 0; i < 4; i++) p += pt((i * Math.PI) / 2, i === 0 ? 9 : 7.5, 1.6);
      return { svg: `<circle r="5.6" fill="none" stroke="#000" stroke-width="0.25"/><circle r="6.2" fill="none" stroke="#000" stroke-width="0.15"/>${p}${N(-10.5)}`, box: [-7.6, -14, 15.2, 21.6] };
    }
    case 'circle':
      return { svg: `<circle r="6.5" fill="#fff" stroke="#000" stroke-width="0.35"/><path d="M0 -5.2L3 3.8L0 2L-3 3.8Z" fill="#000"/>${N(-8, 3.6)}`, box: [-6.7, -11, 13.4, 17.7] };
    default:
      return { svg: `<path d="M0 -9 L3.2 4 L0 2.2 Z" fill="#000"/><path d="M0 -9 L-3.2 4 L0 2.2 Z" fill="#fff" stroke="#000" stroke-width="0.3"/>${N(-10.5)}`, box: [-3.4, -14, 6.8, 18.4] };
  }
}

/** Flecha de norte girada `rot`° en (cx, cy) con escala `s`: { svg, box } (caja en mm de página). */
export function northArrow(style, cx, cy, rot, font, s = 1) {
  const { svg, box } = northShape(style, font);
  const a = (rot * Math.PI) / 180;
  const [bx, by, bw, bh] = box;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]]) {
    const X = cx + s * (x * Math.cos(a) - y * Math.sin(a));
    const Y = cy + s * (x * Math.sin(a) + y * Math.cos(a));
    x0 = Math.min(x0, X);
    x1 = Math.max(x1, X);
    y0 = Math.min(y0, Y);
    y1 = Math.max(y1, Y);
  }
  return { svg: `<g transform="translate(${r2(cx)} ${r2(cy)}) rotate(${r2(rot)}) scale(${s})">${svg}</g>`, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

export function northArrowSvg(cx, cy, rot, font, s = 1, style = 'classic') {
  return northArrow(style, cx, cy, rot, font, s).svg;
}

/** Elementos del layout que pueden llevar fondo. */
export const BG_ELEMENTS = {
  north: 'Norte',
  scalebar: 'Escala gráfica',
  scalenum: 'Escala numérica',
  elevbar: 'Barra de elevación',
  legend: 'Leyenda',
  title: 'Título',
  info: 'Datos',
};

/**
 * Fondo de un elemento: { on, color, opacity, border }. Por defecto todos van
 * transparentes; los ajustes antiguos (northBg, scalebarBg, scalenumBg con
 * scaleBgColor) se respetan si estaban activados a propósito.
 */
export function elementBg(L, el) {
  const b = L.elementBg?.[el] || {};
  const legacyOn = el === 'north' ? L.northBg === true : el === 'scalebar' ? L.scalebarBg === true : el === 'scalenum' ? L.scalenumBg === true : false;
  const legacyColor = el === 'scalebar' || el === 'scalenum' ? L.scaleBgColor : null;
  const op = Number(b.opacity);
  return {
    on: b.on ?? legacyOn,
    color: /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : legacyColor || '#ffffff',
    opacity: b.opacity != null && Number.isFinite(op) ? Math.min(1, Math.max(0, op)) : el === 'north' && b.on == null && legacyOn ? 0.85 : 1,
    border: b.border ?? (el === 'north' && b.on == null && legacyOn),
  };
}

/** Rectángulo de fondo de un elemento (o '' si va transparente), con 1,5 mm de margen. */
function bgRect(L, el, box) {
  const b = elementBg(L, el);
  if (!b.on || !(box.w > 0) || !(box.h > 0)) return '';
  const pad = 1.5;
  return `<rect data-bg="1" x="${r2(box.x - pad)}" y="${r2(box.y - pad)}" width="${r2(box.w + 2 * pad)}" height="${r2(box.h + 2 * pad)}" fill="${esc(b.color)}"${b.opacity < 1 ? ` fill-opacity="${r2(b.opacity)}"` : ''}${b.border ? ' stroke="#000" stroke-width="0.2"' : ''}/>`;
}

/**
 * La paleta y el rango de la capa de relieve visible de más arriba (con
 * paleta), para la barra de elevación. El rango es el que se usó al pintar la
 * lámina (`rasters.ranges`, si llegó) o el manual de la capa.
 */
export function elevationLegend(doc, rasters = []) {
  const l = [...doc.layers].reverse().find((x) => x.kind === 'hillshade' && x.visible && x.settings?.palette && x.settings.palette !== 'none' && paletteDef(x.settings.palette, x.settings.customPalette).stops.length > 0);
  if (!l) return null;
  const s = l.settings;
  const range = rasters.ranges?.[l.id] || { min: s.min ?? 0, max: s.max ?? 4000 };
  const stops = paletteStops(s.palette, range.min, range.max, s.paletteReverse, s.customPalette);
  const gradient = `<linearGradient id="elevbar_grad" x1="0" y1="1" x2="0" y2="0">${stops.map(([f, c]) => `<stop offset="${r2(f)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
  return { gradient, min: range.min, max: range.max, layer: l };
}

/** Caja de la barra de elevación (para su fondo). */
function elevBarBox(L, x, y) {
  const title = tr(String(L.elevbarTitle ?? 'Elevación (m s.n.m.)'));
  return { x: x + 0.5, y: y + 0.5, w: Math.max(22, title.length * 1.45 + 2), h: 36 };
}

/** Barra de elevación: título, rampa vertical (máx. arriba) y cotas. */
export function elevBarSvg(L, elev, x, y, font) {
  const bw = 5;
  const bh = 28;
  const title = esc(tr(L.elevbarTitle ?? 'Elevación (m s.n.m.)'));
  const fmt = (v) => fmtThousands(Math.round(v));
  const tx = x + 2;
  const by = y + 6;
  const mid = (elev.min + elev.max) / 2;
  const tick = (v, yy) => `<path d="M${r2(tx + bw)} ${r2(yy)}h1" stroke="#000" stroke-width="0.2"/><text x="${r2(tx + bw + 1.8)}" y="${r2(yy + 0.9)}" font-family="${font}" font-size="2.6">${fmt(v)}</text>`;
  return (
    `<g>` +
    `<text x="${r2(tx)}" y="${r2(y + 3.8)}" font-family="${font}" font-size="2.6" font-weight="700">${title}</text>` +
    `<rect x="${r2(tx)}" y="${r2(by)}" width="${bw}" height="${bh}" fill="url(#elevbar_grad)" stroke="#000" stroke-width="0.2"/>` +
    tick(elev.max, by) + tick(mid, by + bh / 2) + tick(elev.min, by + bh) +
    `</g>`
  );
}

/** Escala gráfica: barra alternada con sus cotas. */
export function scaleBarSvg(L, x, y, maxW, font) {
  const sp = scaleBarSpecFor(L, maxW);
  const bh = scaleBarHeight(L);
  const seg = sp.mm / sp.parts;
  const parts = [];
  for (let i = 0; i < sp.parts; i++) {
    parts.push(`<rect x="${r2(x + i * seg)}" y="${r2(y)}" width="${r2(seg)}" height="${r2(bh)}" fill="${i % 2 ? '#fff' : '#000'}" stroke="#000" stroke-width="0.2"/>`);
  }
  const labels = [];
  // rótulos intermedios solo si caben; si no, 0, la mitad (si existe) y el final
  const every = seg >= 7 ? 1 : sp.parts % 2 === 0 ? sp.parts / 2 : sp.parts;
  for (let i = 0; i <= sp.parts; i++) {
    if (i % every && i !== sp.parts) continue;
    const t = `x="${r2(x + i * seg)}" y="${r2(y + bh + 3)}" font-family="${font}" font-size="2.4" text-anchor="middle">${sp.fmt((sp.totalM * i) / sp.parts)}${i === sp.parts ? ` ${sp.unit}` : ''}</text>`;
    // halo blanco (copia con trazo debajo; no depende de paint-order, que el PDF ignora) para leerse sobre el mapa sin fondo
    if (L.scalebarHalo) labels.push(`<text stroke="#fff" stroke-width="0.7" stroke-linejoin="round" fill="#fff" ${t}`);
    labels.push(`<text ${t}`);
  }
  return `<g>${parts.join('')}${labels.join('')}</g>`;
}

/** Escala numérica («Escala 1:25.000»), centrada en `cx`. */
export function scaleNumSvg(L, cx, y, font) {
  return `<g><text x="${r2(cx)}" y="${r2(y)}" font-family="${font}" font-size="2.8" text-anchor="middle">${tr('Escala')} 1:${fmtThousands(L.scale).replace(/ /g, '.')}</text></g>`;
}

function infoSvg(L, x, y, w, rot, attribution, font) {
  const lines = [];
  if (L.author) lines.push([L.author, 2.6, 700]);
  if (L.date) lines.push([L.date, 2.4, 400]);
  for (const t of wrap(crsNote(rot), 52)) lines.push([t, 2.2, 400]);
  if (L.notes) for (const t of wrap(L.notes, 52)) lines.push([t, 2.2, 400]);
  if (attribution) for (const t of wrap(`Fuentes: ${attribution}`, 56)) lines.push([t, 1.9, 400]);
  let yy = y;
  const svg = lines
    .map(([t, fs, fw]) => {
      yy += fs * 1.35;
      return `<text x="${r2(x)}" y="${r2(yy)}" font-family="${font}" font-size="${fs}" font-weight="${fw}" fill="#111827">${esc(t)}</text>`;
    })
    .join('');
  return { svg, h: yy - y };
}

function wrap(text, n) {
  const out = [];
  let cur = '';
  for (const w of String(text).split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > n) {
      if (cur) out.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur);
  return out;
}

/* ---------------------------------------------------------------- leyenda */

/** Entradas de leyenda: un símbolo por estilo distinto en cada capa visible. */
export function legendEntries(vectors) {
  const groups = [];
  for (let i = vectors.length - 1; i >= 0; i--) {
    const l = vectors[i];
    if (l.legend === false) continue;
    const seen = new Map();
    walkShapes(l.items, (s, parent) => {
      if (s.type === 'group' || s.type === 'text' || s.visible === false) return;
      if (parent?.clip && parent.children[0] === s) return;
      const kind = s.type === 'point' ? 'point' : s.closed ? 'polygon' : 'line';
      const key = `${kind}|${JSON.stringify(s.style)}`;
      const cfg = l.labels || {};
      // con simbología por campo, la leyenda lleva el rótulo de la clase
      const cls = l.renderer ? rendererLabel(l.renderer, parent || s) : null;
      const label = cls || (l.legendField && s.attrs?.[l.legendField]) || (cfg.style !== 'geochron' && hasLabelSource(cfg) ? labelText(s, { ...cfg, upper: false }) : '') || s.name || l.name;
      const order = l.renderer ? classIndex(l.renderer, parent || s) : 0;
      if (!seen.has(key)) seen.set(key, { kind, style: s.style, labels: new Set([label]), order: order < 0 ? 1e6 : order });
      else seen.get(key).labels.add(label);
    });
    const entries = [...seen.values()].sort((a, b) => a.order - b.order).map((e) => ({ ...e, label: e.labels.size === 1 ? [...e.labels][0] : [...e.labels].slice(0, 3).join(', ') + (e.labels.size > 3 ? '…' : '') }));
    if (entries.length) groups.push({ layer: l.name, entries });
  }
  return groups;
}

function legendSvg(doc, vectors, L, x, y, w, maxY, font, f = 1, ai = false) {
  const out = [`<text x="${r2(x)}" y="${r2(y + 4)}" font-family="${font}" font-size="3.6" font-weight="700">${esc(tr(L.legendTitle || 'Leyenda'))}</text>`];
  let yy = y + 9;
  // las muestras llevan el mismo factor que el mapa, para que se lean igual
  const ctx = { P: (a, b) => [a, b], mmToPx: f, ptToPx: 0.352778 * f, pxUnit: PX_MM, viewW: 1000, viewH: 1000, defs: [], uid: 'leg_', flatTol: 0.05, ai };
  for (const grp of legendEntries(vectors)) {
    if (yy > maxY) break;
    out.push(`<text x="${r2(x)}" y="${r2(yy)}" font-family="${font}" font-size="2.6" font-weight="700" fill="#374151">${esc(grp.layer)}</text>`);
    yy += 2.5;
    for (const e of grp.entries) {
      if (yy > maxY) {
        out.push(`<text x="${r2(x)}" y="${r2(yy + 3)}" font-family="${font}" font-size="2.2" fill="#6b7280">…</text>`);
        break;
      }
      const sx = x + 1;
      const sy = yy + 0.8;
      let sym;
      if (e.kind === 'polygon') sym = makePath([makeNode(sx, sy), makeNode(sx + 8, sy), makeNode(sx + 8, sy + 4.5), makeNode(sx, sy + 4.5)], { closed: true, style: e.style });
      else if (e.kind === 'line') {
        // con ornamento u onda la muestra va RECTA y un poco más larga, para que se lea el símbolo
        const plain = (!e.style.ornament || e.style.ornament === 'none') && !e.style.wavy;
        const prof = (e.style.profileDip && e.style.profileDip !== 'none') || (e.style.profileStrike && e.style.profileStrike !== 'none');
        // símbolos de perfil: una falla inclinada, como en el corte
        sym = prof
          ? makePath([makeNode(sx + 2.5, sy + 4.8), makeNode(sx + 6, sy - 0.2)], { style: e.style })
          : plain
          ? makePath([makeNode(sx, sy + 3.5), makeNode(sx + 3, sy + 1.2), makeNode(sx + 5.5, sy + 3.2), makeNode(sx + 8, sy + 1)], { style: e.style })
          : makePath([makeNode(sx, sy + 3.2), makeNode(sx + 9, sy + 3.2)], { style: e.style });
      }
      else sym = makePoint(sx + 4, sy + 2.25, e.style);
      const svgSym = shapeToSvg(sym, { ...ctx, defs: ctx.defs, viewW: 2000, viewH: 2000 });
      out.push(svgSym);
      for (const [i, t] of wrap(e.label, Math.max(14, Math.floor((w - 12) / 1.45))).slice(0, 2).entries()) {
        out.push(`<text x="${r2(x + 12)}" y="${r2(yy + 3.6 + i * 2.8)}" font-family="${font}" font-size="2.5">${esc(t)}</text>`);
      }
      yy += 6.6;
    }
    yy += 2.4;
  }
  out.unshift(`<defs>${ctx.defs.join('')}</defs>`);
  return { svg: `<g>${out.join('')}</g>`, bottom: yy };
}
