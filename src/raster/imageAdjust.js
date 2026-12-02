/**
 * Ajustes de imagen de las capas raster (exposición, brillo, contraste, luces,
 * sombras, saturación, claridad, nitidez…). Portado del panel «Imagen» de
 * GeoPhoto: el mismo procesado por píxel sobre un ImageData, así que el
 * resultado es idéntico en pantalla, en el layout y en las exportaciones.
 *
 * Los ajustes NO destruyen el original: viven en `layer.settings.adjust` y el
 * archivo guardado en el proyecto sigue siendo la imagen tal cual se importó.
 */

export const ADJUSTMENTS = [
  { id: 'exposure', label: 'Exposición', group: 'Luz' },
  { id: 'brightness', label: 'Brillo', group: 'Luz' },
  { id: 'contrast', label: 'Contraste', group: 'Luz' },
  { id: 'highlights', label: 'Luces', group: 'Luz' },
  { id: 'shadows', label: 'Sombras', group: 'Luz' },
  { id: 'whites', label: 'Blancos', group: 'Luz' },
  { id: 'blacks', label: 'Negros', group: 'Luz' },
  { id: 'saturation', label: 'Saturación', group: 'Color' },
  { id: 'vibrance', label: 'Vivacidad', group: 'Color' },
  { id: 'temperature', label: 'Temperatura', group: 'Color' },
  { id: 'tint', label: 'Matiz', group: 'Color' },
  { id: 'clarity', label: 'Claridad', group: 'Detalle' },
  { id: 'sharpness', label: 'Nitidez', group: 'Detalle', min: 0 },
  { id: 'vignette', label: 'Viñeta', group: 'Detalle' },
];

export const DEFAULT_ADJUST = Object.freeze(Object.fromEntries(ADJUSTMENTS.map((a) => [a.id, 0])));

export function normalizeAdjust(adj) {
  const out = { ...DEFAULT_ADJUST };
  if (adj && typeof adj === 'object') {
    for (const a of ADJUSTMENTS) {
      const v = Number(adj[a.id]);
      if (Number.isFinite(v)) out[a.id] = Math.max(a.min ?? -100, Math.min(100, Math.round(v)));
    }
  }
  return out;
}

export function isIdentity(adj) {
  if (!adj) return true;
  return ADJUSTMENTS.every((a) => !adj[a.id]);
}

export function adjustKey(adj) {
  return ADJUSTMENTS.map((a) => adj?.[a.id] || 0).join(',');
}

/** Preajustes rápidos pensados para imágenes satelitales, ortofotos y mapas escaneados. */
export const PRESETS = [
  { id: 'satellite', label: 'Satelital nítida', adjust: { contrast: 18, clarity: 30, vibrance: 20, shadows: 20, highlights: -15, sharpness: 20 } },
  { id: 'haze', label: 'Quitar bruma', adjust: { contrast: 30, blacks: -25, clarity: 40, saturation: 10, temperature: 6 } },
  { id: 'shade', label: 'Rescatar sombras', adjust: { shadows: 55, highlights: -35, blacks: 10, vibrance: 15 } },
  { id: 'scan', label: 'Mapa escaneado', adjust: { whites: 45, blacks: -20, contrast: 15, saturation: 15, sharpness: 15 } },
  { id: 'faded', label: 'Fondo tenue', adjust: { brightness: 45, contrast: -45, saturation: -60 } },
  { id: 'bw', label: 'Blanco y negro', adjust: { saturation: -100, contrast: 25, clarity: 20 } },
];

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Aplica los ajustes in situ sobre `data` (Uint8ClampedArray RGBA).
 * `scale` es la relación entre el tamaño procesado y el original: sirve para que
 * los filtros de vecindad (claridad, nitidez) se vean igual en la vista previa
 * reducida y en la resolución completa.
 */
export function applyAdjustments(data, width, height, adj, scale = 1) {
  const a = normalizeAdjust(adj);
  if (isIdentity(a)) return data;

  const expo = Math.pow(2, a.exposure / 50); // ±2 EV
  const bright = a.brightness / 100;
  const cf = a.contrast >= 0 ? 1 + (a.contrast / 100) * 1.5 : 1 + a.contrast / 100 / 1.25;
  const hl = a.highlights / 100;
  const sh = a.shadows / 100;
  const wh = a.whites / 100;
  const bl = a.blacks / 100;
  const sat = 1 + a.saturation / 100;
  const vib = a.vibrance / 100;
  const temp = a.temperature / 100;
  const tint = a.tint / 100;

  // Puntos de blanco/negro: niveles de entrada.
  const lo = -bl * 0.15;
  const hi = 1 - wh * 0.15;
  const range = Math.max(0.05, hi - lo);

  const n = width * height;

  // Claridad: contraste local con un desenfoque amplio sobre la luminancia.
  let blurL = null;
  if (a.clarity) {
    const lum = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      lum[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
    }
    const radius = Math.max(2, Math.round(Math.min(width, height) * 0.012));
    blurL = boxBlur(lum, width, height, radius);
    blurL = boxBlur(blurL, width, height, radius);
  }

  const cx = width / 2;
  const cy = height / 2;
  const maxD2 = cx * cx + cy * cy;
  const vig = a.vignette / 100;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let r = data[p] / 255;
    let g = data[p + 1] / 255;
    let b = data[p + 2] / 255;

    // Balance de blancos.
    if (temp) {
      r *= 1 + temp * 0.18;
      b *= 1 - temp * 0.18;
    }
    if (tint) {
      g *= 1 - tint * 0.15;
      r *= 1 + tint * 0.05;
      b *= 1 + tint * 0.05;
    }

    // Exposición (multiplicativa, en espacio aproximadamente lineal).
    if (expo !== 1) {
      r *= expo;
      g *= expo;
      b *= expo;
    }

    // Niveles (blancos / negros).
    if (lo !== 0 || hi !== 1) {
      r = (r - lo) / range;
      g = (g - lo) / range;
      b = (b - lo) / range;
    }

    let L = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    // Luces y sombras: desplazamiento de luminancia ponderado por zona.
    if (hl || sh) {
      const Lc = clamp01(L);
      const ws = (1 - Lc) * (1 - Lc) * (1 - Lc);
      const wHi = Lc * Lc * Lc;
      const d = sh * 0.45 * ws + hl * 0.45 * wHi;
      r += d;
      g += d;
      b += d;
      L += d;
    }

    // Claridad.
    if (blurL) {
      const d = (L - blurL[i]) * (a.clarity / 100) * 1.4 * (1 - Math.abs(2 * clamp01(L) - 1) * 0.5);
      r += d;
      g += d;
      b += d;
      L += d;
    }

    // Brillo: curva que levanta los medios sin quemar los extremos.
    if (bright) {
      const f = (x) => {
        const c = clamp01(x);
        return x + bright * 0.5 * c * (1 - c) * 2 + bright * 0.04;
      };
      r = f(r);
      g = f(g);
      b = f(b);
    }

    // Contraste alrededor del gris medio.
    if (cf !== 1) {
      r = (r - 0.5) * cf + 0.5;
      g = (g - 0.5) * cf + 0.5;
      b = (b - 0.5) * cf + 0.5;
    }

    // Saturación y vivacidad (esta última protege los colores ya saturados).
    if (sat !== 1 || vib) {
      L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let s = sat;
      if (vib) {
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const curSat = mx > 0 ? (mx - mn) / Math.max(mx, 1e-6) : 0;
        s *= 1 + vib * (1 - clamp01(curSat)) * 1.2;
      }
      r = L + (r - L) * s;
      g = L + (g - L) * s;
      b = L + (b - L) * s;
    }

    // Viñeta (negativa oscurece bordes, positiva los aclara).
    if (vig) {
      const x = (i % width) - cx;
      const y = ((i / width) | 0) - cy;
      const t = (x * x + y * y) / maxD2;
      const f = 1 + vig * t * t * 0.9;
      r *= f;
      g *= f;
      b *= f;
    }

    data[p] = r * 255;
    data[p + 1] = g * 255;
    data[p + 2] = b * 255;
  }

  if (a.sharpness > 0) unsharp(data, width, height, a.sharpness / 100, Math.max(1, Math.round(scale * 1.2)));
  return data;
}

/** Desenfoque de caja separable (Float32, un canal). */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / span;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / span;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Máscara de enfoque sobre la luminancia (no altera el color). */
function unsharp(data, w, h, amount, radius) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    lum[i] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
  }
  const blur = boxBlur(lum, w, h, radius);
  const k = amount * 1.6;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const d = (lum[i] - blur[i]) * k;
    data[p] += d;
    data[p + 1] += d;
    data[p + 2] += d;
  }
}

/** Histograma de luminancia (256 clases) para el panel. */
export function histogram(data) {
  const bins = new Uint32Array(256);
  for (let p = 0; p < data.length; p += 16) {
    if (data[p + 3] < 8) continue; // lo transparente (bordes de una imagen georreferenciada) no cuenta
    bins[(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) | 0]++;
  }
  return bins;
}

/**
 * Ajuste automático: estira los niveles entre los percentiles 0.5 y 99.5,
 * centra los medios y corrige dominantes de color evidentes.
 */
export function autoAdjust(data) {
  const bins = histogram(data);
  let total = 0;
  for (const v of bins) total += v;
  if (!total) return { ...DEFAULT_ADJUST };
  const pct = (q) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += bins[i];
      if (acc >= total * q) return i / 255;
    }
    return 1;
  };
  const p005 = pct(0.005);
  const p50 = pct(0.5);
  const p995 = pct(0.995);

  let rs = 0;
  let bs = 0;
  let gs = 0;
  let cnt = 0;
  for (let p = 0; p < data.length; p += 64) {
    if (data[p + 3] < 8) continue;
    rs += data[p];
    gs += data[p + 1];
    bs += data[p + 2];
    cnt++;
  }
  if (!cnt) return { ...DEFAULT_ADJUST };
  const rm = rs / cnt;
  const gm = gs / cnt;
  const bm = bs / cnt;

  const round = (x, lim = 100) => Math.round(Math.max(-lim, Math.min(lim, x)));
  return normalizeAdjust({
    blacks: round(-(p005 / 0.15) * 100 * 0.8, 60),
    whites: round(((1 - p995) / 0.15) * 100 * 0.8, 60),
    exposure: round((0.46 - p50) * 90, 50),
    contrast: 8,
    vibrance: 15,
    temperature: round(((bm - rm) / 255) * 160, 30),
    tint: round(((gm - (rm + bm) / 2) / 255) * 160, 25),
  });
}

/* ------------------------------------------------------------------------
 * Ejecución: imagen ajustada por capa, con caché.
 *
 * Dos niveles para que los deslizadores respondan en imágenes grandes:
 *  - vista previa: la imagen reducida a PREVIEW_SIDE px, se calcula al tiro
 *    (y de ella sale el histograma);
 *  - resolución completa: cuando el ajuste se queda quieto un momento.
 * Mientras se calcula se sigue mostrando lo último que hubo. El cálculo va en
 * un Web Worker (con respaldo en el hilo principal si no se puede crear).
 * --------------------------------------------------------------------- */

const PREVIEW_SIDE = 1600;
const FULL_DELAY = 350;

const cache = new Map(); // layerId -> estado
let compareId = null; // capa que se muestra sin ajustes (botón «Original»)
let listener = () => {};

/** Se llama cada vez que hay una imagen ajustada (o un histograma) nuevo. */
export function onAdjustReady(fn) {
  listener = fn || (() => {});
}

/** Muestra (id) o deja de mostrar (null) el original de una capa, para comparar. */
export function setCompare(layerId) {
  if (compareId === layerId) return;
  compareId = layerId;
  listener(layerId);
}
export const comparing = (layerId) => compareId === layerId;

/** Olvida lo calculado para una capa (capa borrada o archivo recargado). */
export function forgetAdjusted(layerId) {
  cache.delete(layerId);
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function stateOf(layerId, src) {
  let st = cache.get(layerId);
  if (!st || st.src !== src) {
    st = { src, want: '', adj: null, preview: null, previewKey: null, full: null, fullKey: null, hist: null, histKey: null, pBusy: false, fBusy: false, timer: 0, small: Math.max(src.width, src.height) <= PREVIEW_SIDE };
    cache.set(layerId, st);
  }
  return st;
}

let worker = null;
let workerFailed = false;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./imageAdjust.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, buffer, error } = e.data;
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (error) job.fallback();
      else job.resolve(new Uint8ClampedArray(buffer));
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      workerFailed = true;
      worker = null;
      pending.forEach((job) => job.fallback());
      pending.clear();
    };
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

function runJob(img, adj, scale) {
  const { width, height } = img;
  const local = () => applyAdjustments(img.data, width, height, adj, scale);
  const w = getWorker();
  if (!w) return Promise.resolve(local());
  return new Promise((resolve) => {
    const id = ++seq;
    const copy = img.data.slice();
    pending.set(id, { resolve, fallback: () => resolve(local()) });
    w.postMessage({ id, buffer: copy.buffer, width, height, adj, scale }, [copy.buffer]);
  });
}

/** Lienzo con `src` reducido a `maxSide` (0 = tamaño original) y los ajustes aplicados. Devuelve { canvas, data }. */
async function render(src, adj, maxSide) {
  const k = maxSide ? Math.min(1, maxSide / Math.max(src.width, src.height)) : 1;
  const w = Math.max(1, Math.round(src.width * k));
  const h = Math.max(1, Math.round(src.height * k));
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  if (!isIdentity(adj)) {
    img.data.set(await runJob(img, adj, k));
    ctx.putImageData(img, 0, 0);
  }
  return { canvas, data: img.data };
}

async function runPreview(layerId, st) {
  if (st.pBusy) return;
  st.pBusy = true;
  try {
    while (st.previewKey !== st.want && cache.get(layerId) === st) {
      const key = st.want;
      const adj = st.adj;
      const { canvas, data } = await render(st.src, adj, PREVIEW_SIDE);
      st.preview = canvas;
      st.previewKey = key;
      st.hist = histogram(data);
      st.histKey = key;
      if (st.small) {
        st.full = canvas;
        st.fullKey = key;
      }
      listener(layerId);
    }
  } finally {
    st.pBusy = false;
  }
}

async function runFull(layerId, st) {
  if (st.fBusy || st.small) return;
  st.fBusy = true;
  try {
    while (st.fullKey !== st.want && cache.get(layerId) === st) {
      const key = st.want;
      const { canvas } = await render(st.src, st.adj, 0);
      st.full = canvas;
      st.fullKey = key;
      for (const r of st.waiters?.splice(0) || []) r();
      listener(layerId);
    }
  } finally {
    st.fBusy = false;
  }
}

function request(layerId, st, adj) {
  const key = adjustKey(adj);
  if (st.want === key) return;
  st.want = key;
  st.adj = normalizeAdjust(adj);
  runPreview(layerId, st);
  clearTimeout(st.timer);
  if (!st.small) st.timer = setTimeout(() => runFull(layerId, st), FULL_DELAY);
}

/**
 * Lo que hay que dibujar para una capa con ajustes, sin esperar: la imagen
 * ajustada a resolución completa si ya está, si no la vista previa, si no lo
 * último calculado (o el original). Lanza el cálculo que falte.
 */
export function adjustedSource(layerId, src, adj) {
  if (!src || compareId === layerId || isIdentity(adj)) return src;
  const st = stateOf(layerId, src);
  request(layerId, st, adj);
  const key = st.want;
  if (st.fullKey === key) return st.full;
  if (st.previewKey === key) return st.preview;
  return st.full || st.preview || src;
}

/** La imagen ajustada a resolución completa (para el layout y las exportaciones). */
export async function adjustedFull(layerId, src, adj) {
  if (!src || isIdentity(adj)) return src;
  const st = stateOf(layerId, src);
  request(layerId, st, adj);
  if (st.small) {
    while (st.previewKey !== st.want) await new Promise((r) => setTimeout(r, 30));
    return st.preview;
  }
  if (st.fullKey === st.want) return st.full;
  clearTimeout(st.timer);
  const done = new Promise((r) => (st.waiters = [...(st.waiters || []), r]));
  runFull(layerId, st);
  await done;
  return st.full;
}

/** Histograma de luminancia de la imagen con sus ajustes (null mientras se calcula). */
export function adjustedHistogram(layerId, src, adj) {
  if (!src) return null;
  const st = stateOf(layerId, src);
  if (isIdentity(adj)) {
    // sin ajustes no hace falta imagen nueva, pero sí el histograma del original
    const key = adjustKey(null);
    if (st.histKey !== key && !st.pBusy && st.want !== key) {
      st.want = key;
      st.adj = normalizeAdjust(null);
      runPreview(layerId, st);
    }
    return st.hist;
  }
  request(layerId, st, adj);
  return st.hist;
}

/** Ajuste automático (niveles, exposición y balance de blancos) a partir del original. */
export function autoAdjustFor(src) {
  const k = Math.min(1, 800 / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * k));
  const h = Math.max(1, Math.round(src.height * k));
  const ctx = makeCanvas(w, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  return autoAdjust(ctx.getImageData(0, 0, w, h).data);
}
