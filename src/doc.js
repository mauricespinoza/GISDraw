/**
 * El documento: capas, formas, selección e historial.
 *
 * Inmutable por convención: cada edición reemplaza los objetos que cambian y
 * comparte el resto. El historial guarda entonces referencias a documentos
 * enteros sin copiar nada, y deshacer es volver a una referencia anterior.
 *
 * Una capa es de uno de estos tipos:
 *  - vector     formas dibujadas o importadas, con atributos y etiquetas.
 *  - basemap    teselas web (OSM, imágenes satelitales, topográfico).
 *  - hillshade  relieve sombreado calculado de un modelo de elevación.
 *  - image      imagen georreferenciada (GeoTIFF o georreferenciada aquí).
 *
 * Todas comparten visible / bloqueo / opacidad / modo de fusión; el orden de
 * `layers` es de abajo hacia arriba, como se pintan.
 */

import { cloneShape, newId, walkShapes } from './vector.js';
import { normalizeRuns } from './richText.js';
import { defaultCanvas, normalizeCanvas } from './mode.js';

export const BLEND_MODES = {
  normal: 'Normal',
  multiply: 'Multiplicar',
  screen: 'Trama',
  overlay: 'Superponer',
  'soft-light': 'Luz suave',
  'hard-light': 'Luz fuerte',
  darken: 'Oscurecer',
  lighten: 'Aclarar',
  'color-burn': 'Subexponer color',
  difference: 'Diferencia',
  luminosity: 'Luminosidad',
};

export function defaultLabels() {
  return {
    enabled: false,
    field: '',
    fields: [], // varios campos unidos con `sep` (los vacíos se omiten); manda sobre `field`
    sep: 'space',
    template: '', // si no está vacío manda sobre todo lo anterior: "{codigo} ({edad:1} Ma)"
    fontFamily: 'Helvetica, Arial, sans-serif',
    fontSize: 8, // pt
    fontWeight: 400,
    italic: false,
    color: '#111827',
    halo: true,
    haloColor: '#ffffff',
    haloWidth: 0.5, // mm
    placement: 'auto', // auto | horizontal | curved | centroid
    offset: 1.2, // mm, para puntos y paralelo a líneas
    repeat: 0, // mm entre repeticiones en líneas; 0 = una vez
    avoidOverlap: true,
    minScale: 0, // no etiquetar con escala de vista mayor a este denominador (0 = siempre)
    upper: false,
    background: false,
    backgroundColor: '#ffffff',
    // tipo de etiqueta: 'standard' (campos o plantilla) | 'geochron' (edad ± error en caja)
    style: 'standard',
    ageField: '',
    errField: '',
    ageDec: '', // '' = como viene en el dato
    errDec: '',
    ageUnit: '', // p. ej. "Ma"
    colorFromSymbol: false, // texto del color del punto
    box: true,
    boxColor: '#ffffff',
    boxOpacity: 1,
    boxBorder: false,
    boxBorderColor: '#111827',
    leader: true,
    leaderColor: '#111827',
    leaderFromText: false,
    leaderWidth: 0.25, // mm
    offsets: {}, // id del objeto -> [dx, dy] mm: centro de la caja movida a mano
  };
}

export function makeVectorLayer(name = 'Capa', extra = {}) {
  return {
    id: newId('L'),
    kind: 'vector',
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blend: 'normal',
    items: [],
    fields: [],
    labels: defaultLabels(),
    expanded: true,
    ...extra,
  };
}

export function makeRasterLayer(kind, name, settings = {}, extra = {}) {
  return {
    id: newId('R'),
    kind,
    name,
    visible: true,
    locked: true,
    opacity: 1,
    blend: kind === 'hillshade' ? 'multiply' : 'normal',
    settings,
    ...extra,
  };
}

export function newDocument() {
  const base = makeRasterLayer('basemap', 'Mapa base: OpenTopoMap', { source: 'opentopomap' });
  const dibujo = makeVectorLayer('Dibujo');
  return {
    version: 1,
    projectId: newId('P'), // identidad del proyecto (lista de recientes)
    crs: 'EPSG:32719',
    refScale: 25000,
    canvas: defaultCanvas(),
    title: 'Sin título',
    layers: [base, dibujo],
    activeLayerId: dibujo.id,
    layout: null,
  };
}

/**
 * Deja un proyecto leído de disco/IndexedDB en forma segura: textos con
 * `text` en cadena y tramos válidos (en los textos del mapa y en los cuadros
 * de texto del layout), y el layout con sus tablas de desplazamientos y escalas.
 */
export function normalizeDoc(doc) {
  const fixText = (t) => {
    const text = t.text == null ? '' : String(t.text);
    const out = { ...t, text };
    if (Array.isArray(t.runs)) {
      const runs = normalizeRuns(t.runs, text.length);
      if (runs.length) out.runs = runs;
      else delete out.runs;
    } else delete out.runs;
    return out;
  };
  const fixShape = (s) => {
    if (s.type === 'text') return fixText(s);
    if (s.type === 'group' && s.children) return { ...s, children: s.children.map(fixShape) };
    return s;
  };
  const layers = doc.layers.map((l) => (l.kind === 'vector' && l.items ? { ...l, items: l.items.map(fixShape) } : l));
  const layout = doc.layout ? { ...doc.layout, texts: (doc.layout.texts || []).map(fixText), offsets: doc.layout.offsets || {}, scales: doc.layout.scales || {} } : doc.layout;
  return { ...doc, projectId: doc.projectId || newId('P'), layers, layout, canvas: normalizeCanvas(doc.canvas) };
}

/* ------------------------------------------------------------- consultas */

export function findLayer(doc, id) {
  return doc.layers.find((l) => l.id === id) || null;
}

/** Capa vectorial dueña de una forma (de primer nivel o dentro de un grupo). */
export function layerOfShape(doc, shapeId) {
  for (const l of doc.layers) {
    if (l.kind !== 'vector') continue;
    let hit = false;
    walkShapes(l.items, (s) => {
      if (s.id === shapeId) hit = true;
    });
    if (hit) return l;
  }
  return null;
}

/** Forma de PRIMER NIVEL por id (lo que se selecciona y ordena). */
export function findTopShape(doc, id) {
  for (const l of doc.layers) {
    if (l.kind !== 'vector') continue;
    const s = l.items.find((x) => x.id === id);
    if (s) return { layer: l, shape: s };
  }
  return null;
}

export function allTopShapes(doc, { visibleOnly = true, unlockedOnly = false } = {}) {
  const out = [];
  for (const l of doc.layers) {
    if (l.kind !== 'vector') continue;
    if (visibleOnly && !l.visible) continue;
    if (unlockedOnly && l.locked) continue;
    for (const s of l.items) {
      if (visibleOnly && s.visible === false) continue;
      if (unlockedOnly && s.locked) continue;
      out.push({ layer: l, shape: s });
    }
  }
  return out;
}

/* ------------------------------------------------------------ mutaciones */

export function updateLayer(doc, layerId, f) {
  return { ...doc, layers: doc.layers.map((l) => (l.id === layerId ? f(l) : l)) };
}

export function addShapes(doc, layerId, shapes) {
  return updateLayer(doc, layerId, (l) => ({ ...l, items: [...l.items, ...shapes], fields: mergeFields(l.fields, shapes) }));
}

/**
 * ¿La forma está en una capa bloqueada? Una capa con candado no se modifica
 * en nada —ni geometría, ni estilo, ni atributos, ni se borra—: todas las
 * ediciones pasan por `replaceShapes`, que la salta.
 */
export function inLockedLayer(doc, id) {
  return !!layerOfShape(doc, id)?.locked;
}

export function replaceShapes(doc, map, { includeLocked = false } = {}) {
  // map: Map(id -> nueva forma | null para borrar)
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (l.kind !== 'vector' || !l.items.some((s) => map.has(s.id))) return l;
      if (l.locked && !includeLocked) return l;
      const items = [];
      for (const s of l.items) {
        if (!map.has(s.id)) items.push(s);
        else if (map.get(s.id)) items.push(map.get(s.id));
      }
      return { ...l, items };
    }),
  };
}

export function mapShapes(doc, ids, f) {
  const set = ids instanceof Set ? ids : new Set(ids);
  const map = new Map();
  for (const { shape } of allTopShapes(doc, { visibleOnly: false })) {
    if (set.has(shape.id)) map.set(shape.id, f(shape));
  }
  return replaceShapes(doc, map);
}

export function removeShapes(doc, ids) {
  const map = new Map([...ids].map((id) => [id, null]));
  return replaceShapes(doc, map);
}

export function mergeFields(fields, shapes) {
  const set = new Set(fields || []);
  for (const s of shapes) for (const k of Object.keys(s.attrs || {})) set.add(k);
  return [...set];
}

export function addLayer(doc, layer, aboveId = null) {
  const layers = doc.layers.slice();
  const idx = aboveId ? layers.findIndex((l) => l.id === aboveId) : layers.length - 1;
  layers.splice(idx + 1, 0, layer);
  return { ...doc, layers, activeLayerId: layer.kind === 'vector' ? layer.id : doc.activeLayerId };
}

export function removeLayer(doc, id) {
  const layers = doc.layers.filter((l) => l.id !== id);
  let active = doc.activeLayerId;
  if (active === id) active = [...layers].reverse().find((l) => l.kind === 'vector')?.id || null;
  return { ...doc, layers, activeLayerId: active };
}

/** Elimina varias capas de una vez (un solo paso de historial). */
export function removeLayers(doc, ids) {
  const set = new Set(ids);
  const layers = doc.layers.filter((l) => !set.has(l.id));
  let active = doc.activeLayerId;
  if (set.has(active)) active = [...layers].reverse().find((l) => l.kind === 'vector')?.id || null;
  return { ...doc, layers, activeLayerId: active };
}

export function moveLayer(doc, id, delta) {
  const layers = doc.layers.slice();
  const i = layers.findIndex((l) => l.id === id);
  const j = Math.max(0, Math.min(layers.length - 1, i + delta));
  if (i < 0 || i === j) return doc;
  const [l] = layers.splice(i, 1);
  layers.splice(j, 0, l);
  return { ...doc, layers };
}

/**
 * Pone la capa `id` justo encima (`above`, más adelante en el orden de
 * dibujo) o justo debajo de la capa `refId`. La lista de capas se muestra de
 * arriba hacia abajo, al revés del arreglo.
 */
export function moveLayerNextTo(doc, id, refId, above) {
  if (id === refId) return doc;
  const layers = doc.layers.slice();
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0 || !layers.some((l) => l.id === refId)) return doc;
  const [l] = layers.splice(i, 1);
  const j = layers.findIndex((x) => x.id === refId);
  layers.splice(above ? j + 1 : j, 0, l);
  if (layers.every((x, k) => x === doc.layers[k])) return doc;
  return { ...doc, layers };
}

export function duplicateLayer(doc, id) {
  const l = findLayer(doc, id);
  if (!l) return doc;
  const copy = { ...JSON.parse(JSON.stringify(l)), id: newId(l.id[0]), name: `${l.name} (copia)` };
  if (copy.items) copy.items = l.items.map(cloneShape);
  return addLayer(doc, copy, id);
}

/* ------------------------------------------------------------- historial */

export class History {
  constructor(doc, limit = 200) {
    this.past = [];
    this.future = [];
    this.doc = doc;
    this.limit = limit;
    this.listeners = new Set();
  }

  onChange(f) {
    this.listeners.add(f);
  }

  emit(meta) {
    for (const f of this.listeners) f(this.doc, meta);
  }

  /** Cambio definitivo: entra al historial. */
  commit(next, meta = {}) {
    if (next === this.doc) return;
    this.past.push(this.doc);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.doc = next;
    this.emit(meta);
  }

  /** Cambio en curso (arrastre): se ve pero no se apila. Cerrar con `commit`. */
  preview(next, meta = {}) {
    this.doc = next;
    this.emit({ ...meta, preview: true });
  }

  /** Marca el inicio de un arrastre: lo que venga con preview se deshace junto. */
  begin() {
    this.anchor = this.doc;
  }

  end(meta = {}) {
    if (this.anchor && this.anchor !== this.doc) {
      this.past.push(this.anchor);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }
    this.anchor = null;
    this.emit(meta);
  }

  /** Descarta lo previsualizado desde `begin` (p. ej. al cancelar un diálogo). */
  cancel(meta = {}) {
    if (this.anchor) this.doc = this.anchor;
    this.anchor = null;
    this.emit(meta);
  }

  /** Cambio que no debe deshacerse (visibilidad de capa, capa activa…). */
  silent(next, meta = {}) {
    this.doc = next;
    // los documentos anteriores conservan su propia visibilidad; es lo esperable
    this.emit(meta);
  }

  undo() {
    if (!this.past.length) return false;
    this.future.push(this.doc);
    this.doc = this.past.pop();
    this.emit({ undo: true });
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    this.past.push(this.doc);
    this.doc = this.future.pop();
    this.emit({ redo: true });
    return true;
  }

  reset(doc) {
    this.past = [];
    this.future = [];
    this.doc = doc;
    this.emit({ reset: true });
  }
}

/** Colores para distinguir capas (halo en el lienzo y marca en el panel). */
const LAYER_COLORS = ['#0ea5e9', '#f97316', '#22c55e', '#e11d48', '#a855f7', '#eab308', '#14b8a6', '#ec4899', '#6366f1', '#84cc16'];

/** Color estable de una capa según su posición en el documento. */
export function layerColor(doc, layerId) {
  const i = doc.layers.findIndex((l) => l.id === layerId);
  return LAYER_COLORS[(i < 0 ? 0 : i) % LAYER_COLORS.length];
}
