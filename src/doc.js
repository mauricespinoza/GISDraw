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
  return normalizeGroups({ ...doc, projectId: doc.projectId || newId('P'), layers, layout, canvas: normalizeCanvas(doc.canvas), layerGroups: Array.isArray(doc.layerGroups) ? doc.layerGroups : [] });
}

/* ------------------------------------------------------------- consultas */

export function findLayer(doc, id) {
  return doc.layers.find((l) => l.id === id) || null;
}

/**
 * Índices por id de las formas de una capa. `items` no se modifica nunca en el
 * lugar (cada edición crea otro arreglo), así que el índice vale mientras exista.
 */
const topIndex = new WeakMap(); // items -> Map(id -> forma de primer nivel)
const deepIndex = new WeakMap(); // items -> Set(ids, también dentro de grupos)

function topOf(items) {
  let m = topIndex.get(items);
  if (!m) {
    m = new Map();
    for (const s of items) if (!m.has(s.id)) m.set(s.id, s);
    topIndex.set(items, m);
  }
  return m;
}

function deepOf(items) {
  let set = deepIndex.get(items);
  if (!set) {
    set = new Set();
    walkShapes(items, (s) => set.add(s.id));
    deepIndex.set(items, set);
  }
  return set;
}

/** Capa vectorial dueña de una forma (de primer nivel o dentro de un grupo). */
export function layerOfShape(doc, shapeId) {
  for (const l of doc.layers) if (l.kind === 'vector' && deepOf(l.items).has(shapeId)) return l;
  return null;
}

/** Forma de PRIMER NIVEL por id (lo que se selecciona y ordena). */
export function findTopShape(doc, id) {
  for (const l of doc.layers) {
    if (l.kind !== 'vector') continue;
    const s = topOf(l.items).get(id);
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
  // sobre una capa de un grupo: la nueva entra al mismo grupo (así el grupo sigue contiguo)
  const ref = aboveId ? layers[idx] : null;
  if (ref?.group && !('group' in layer)) layer = { ...layer, group: ref.group };
  layers.splice(idx + 1, 0, layer);
  return normalizeGroups({ ...doc, layers, activeLayerId: layer.kind === 'vector' ? layer.id : doc.activeLayerId });
}

export function removeLayer(doc, id) {
  const layers = doc.layers.filter((l) => l.id !== id);
  let active = doc.activeLayerId;
  if (active === id) active = [...layers].reverse().find((l) => l.kind === 'vector')?.id || null;
  return normalizeGroups({ ...doc, layers, activeLayerId: active });
}

/** Elimina varias capas de una vez (un solo paso de historial). */
export function removeLayers(doc, ids) {
  const set = new Set(ids);
  const layers = doc.layers.filter((l) => !set.has(l.id));
  let active = doc.activeLayerId;
  if (set.has(active)) active = [...layers].reverse().find((l) => l.kind === 'vector')?.id || null;
  return normalizeGroups({ ...doc, layers, activeLayerId: active });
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

/* -------------------------------------------------------- grupos de capas */

/**
 * Grupos de capas (carpetas del panel). `doc.layerGroups` guarda cada grupo
 * `{ id, name, color, collapsed }` y cada capa miembro lleva `group: id`.
 * El orden de dibujo sigue siendo el de `doc.layers`; los miembros de un
 * grupo se mantienen CONTIGUOS en ese arreglo, así el grupo es un bloque.
 */
export function findGroup(doc, gid) {
  return (doc.layerGroups || []).find((g) => g.id === gid) || null;
}

export function groupMembers(doc, gid) {
  return doc.layers.filter((l) => l.group === gid);
}

/** Quita grupos vacíos y referencias a grupos inexistentes, y junta los miembros de cada grupo junto al de más arriba. */
export function normalizeGroups(doc) {
  const groups = doc.layerGroups || [];
  const known = new Set(groups.map((g) => g.id));
  let layers = doc.layers.map((l) => {
    if (!('group' in l) || (l.group && known.has(l.group))) return l;
    const { group, ...rest } = l;
    return rest;
  });
  for (const g of groups) {
    const idx = [];
    layers.forEach((l, i) => l.group === g.id && idx.push(i));
    if (idx.length < 2 || idx[idx.length - 1] - idx[0] + 1 === idx.length) continue;
    const top = idx[idx.length - 1];
    const members = idx.map((i) => layers[i]);
    const below = layers.slice(0, top).filter((l) => l.group !== g.id).length;
    const rest = layers.filter((l) => l.group !== g.id);
    rest.splice(below, 0, ...members);
    layers = rest;
  }
  const used = new Set(layers.map((l) => l.group).filter(Boolean));
  const layerGroups = groups.filter((g) => used.has(g.id));
  const same = layers.length === doc.layers.length && layers.every((l, i) => l === doc.layers[i]) && layerGroups.length === groups.length;
  if (same) return doc;
  return { ...doc, layers, layerGroups };
}

/** Agrupa las capas `ids` en un grupo nuevo (sale de los grupos que tuvieran). Devuelve { doc, id }. */
export function groupLayers(doc, ids, name = 'Grupo') {
  const set = new Set(ids);
  if (!doc.layers.some((l) => set.has(l.id))) return { doc, id: null };
  const id = newId('G');
  const layers = doc.layers.map((l) => (set.has(l.id) ? { ...l, group: id } : l));
  const layerGroups = [...(doc.layerGroups || []), { id, name, color: '', collapsed: false }];
  return { doc: normalizeGroups({ ...doc, layers, layerGroups }), id };
}

/** Deshace el grupo: sus capas quedan sueltas, en el mismo orden. */
export function ungroupLayers(doc, gid) {
  return normalizeGroups({ ...doc, layerGroups: (doc.layerGroups || []).filter((g) => g.id !== gid) });
}

export function updateGroup(doc, gid, patch) {
  return { ...doc, layerGroups: (doc.layerGroups || []).map((g) => (g.id === gid ? { ...g, ...patch } : g)) };
}

/** Mete la capa en el grupo `gid` (o la saca con null). */
export function setLayerGroup(doc, id, gid) {
  const layers = doc.layers.map((l) => {
    if (l.id !== id || (l.group || null) === (gid || null)) return l;
    if (gid) return { ...l, group: gid };
    const { group, ...rest } = l;
    return rest;
  });
  if (layers.every((l, i) => l === doc.layers[i])) return doc;
  return normalizeGroups({ ...doc, layers });
}

/** Arrastre de una capa en el panel: junto a `refId` y dentro del grupo `gid` (null = suelta). */
export function moveLayerTo(doc, id, refId, above, gid) {
  return setLayerGroup(moveLayerNextTo(doc, id, refId, above), id, gid);
}

/**
 * Mueve el grupo entero (bloque) encima o debajo de la capa `refId`; si esa
 * capa está en otro grupo, encima o debajo de ese grupo completo.
 */
export function moveGroupNextTo(doc, gid, refId, above) {
  const members = groupMembers(doc, gid);
  const ref = findLayer(doc, refId);
  if (!members.length || !ref || ref.group === gid) return doc;
  const rest = doc.layers.filter((l) => l.group !== gid);
  let j;
  if (ref.group) {
    const idx = [];
    rest.forEach((l, i) => l.group === ref.group && idx.push(i));
    j = above ? idx[idx.length - 1] + 1 : idx[0];
  } else {
    const r = rest.findIndex((l) => l.id === refId);
    j = above ? r + 1 : r;
  }
  rest.splice(j, 0, ...members);
  if (rest.every((l, i) => l === doc.layers[i])) return doc;
  return { ...doc, layers: rest };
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
