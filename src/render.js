/**
 * La pila de capas en pantalla.
 *
 * Cada capa es un elemento propio dentro de #stage —<svg> las vectoriales,
 * <canvas> las raster— apilados en el orden del documento. Así la opacidad y
 * el MODO DE FUSIÓN de una capa (multiplicar, trama, superponer…) son CSS
 * puro (`mix-blend-mode`) y se componen contra todo lo que hay debajo, igual
 * que en un programa de dibujo: un relieve en "multiplicar" oscurece el mapa
 * base y los polígonos geológicos sin tocar sus colores.
 *
 * Arriba de todo van las etiquetas (una sola capa: las de todas las capas
 * compiten por el espacio) y la capa de interacción del editor.
 */

import { renderLabels } from './labels.js';
import { ornamentFits, shapeToSvg } from './style.js';
import { PX_PER_M, paperUnits } from './view.js';
import { hullBox, walkShapes } from './vector.js';
import { KeyedSvg, frameOf, frameTransform, isSame, patchChildren } from './keyedSvg.js';

export class StageRenderer {
  constructor({ stage, view, raster, getDoc, editor }) {
    this.stage = stage;
    this.view = view;
    this.raster = raster;
    this.getDoc = getDoc;
    this.editor = editor;
    this.vectorEls = new Map(); // layerId -> KeyedSvg
    this.labelsEl = svgEl('labels-svg');
    this.labelDefs = document.createElementNS(this.labelsEl.namespaceURI, 'defs');
    this.labelsG = document.createElementNS(this.labelsEl.namespaceURI, 'g');
    this.labelsEl.append(this.labelDefs, this.labelsG);
    // marcas de lo seleccionado: el halo de su capa y, encima, su contorno
    this.haloEl = svgEl('overlay-svg');
    this.halo = new KeyedSvg(this.haloEl, { exact: true });
    this.outlineEl = svgEl('overlay-svg');
    this.outline = new KeyedSvg(this.outlineEl, { exact: true });
    this.runs = []; // contenedores de capas vectoriales seguidas (se mueven juntas)
    this.overlayEl = svgEl('overlay-svg');
    this.pending = false;
    this.lastLayersSig = '';
  }

  request(opts = {}) {
    this.settled = this.settled || !!opts.settled;
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      const settled = this.settled;
      this.settled = false;
      this.render({ settled });
    });
  }

  /**
   * Etiqueta arrastrable (geocronología) bajo un punto del escenario, o null.
   * Solo vale con las etiquetas dibujadas para la vista actual (no mientras se
   * desplaza la vista con la transformación CSS provisional).
   */
  labelAt(sp, tol = 2) {
    if (!this.labelHits || this.labelsEl.style.transform) return null;
    for (let i = this.labelHits.length - 1; i >= 0; i--) {
      const h = this.labelHits[i];
      const b = h.box;
      if (sp[0] >= b.x0 - tol && sp[0] <= b.x1 + tol && sp[1] >= b.y0 - tol && sp[1] <= b.y1 + tol) return h;
    }
    return null;
  }

  ctxFor(uid, v = this.view) {
    const u = paperUnits(v, this.getDoc().refScale);
    return {
      P: (x, y) => v.toScreen(x, y),
      mmToPx: u.mmToPx,
      ptToPx: u.ptToPx,
      viewW: v.w,
      viewH: v.h,
      mpp: v.mpp,
      scale: v.mpp * PX_PER_M,
      defs: [],
      uid,
    };
  }

  /** Olvida lo dibujado: el próximo cuadro rehace todo (llegó una imagen, una biblioteca…). */
  invalidate() {
    for (const k of this.vectorEls.values()) k.clear();
    this.halo.clear();
    this.outline.clear();
    this.labelsDirty = true;
  }

  /** Redibuja ya, con todos los nodos y sin transformaciones: para copiar la pantalla a una imagen. */
  renderFull() {
    this.fullDetail = true;
    this.invalidate();
    this.forceFull = true;
    this.render({ settled: true });
    this.fullDetail = false;
  }

  /**
   * Capas vectoriales y marcas de la selección: cada una guarda un elemento por
   * forma (keyedSvg.js), así un cambio rehace solo las formas que cambiaron, y al
   * desplazar o hacer zoom se mueve lo ya dibujado sin generarlo de nuevo.
   */
  render({ settled = false } = {}) {
    const doc = this.getDoc();
    const v = this.view;
    const viewKey = `${v.cx}|${v.cy}|${v.mpp}|${v.w}|${v.h}|${doc.refScale}`;

    this.arrangeStage(doc);

    // reposo: la vista lleva un momento quieta (o es el primer cuadro con ella). Mientras se
    // mueve, todo queda dibujado para la última vista en reposo y se traslada con CSS
    const jumped = !this.rest || this.rest.w !== v.w || this.rest.h !== v.h || Math.abs(Math.log(this.rest.mpp / v.mpp)) > Math.log(4) || Math.hypot(v.cx - this.rest.cx, v.cy - this.rest.cy) / v.mpp > 3 * Math.max(v.w, v.h);
    if (this.forceFull || jumped) this.rest = frameOf(v);
    this.forceFull = false;
    const rest = this.rest;
    const move = frameTransform(rest, v);
    const moving = !isSame(move);
    const css = moving ? `translate(${move.x}px, ${move.y}px) scale(${move.k})` : '';

    const key = String(doc.refScale);
    const variant = (s, at) => ornamentVariant(s, paperUnits(at, doc.refScale).mmToPx);
    for (const l of doc.layers) {
      if (l.kind === 'vector') {
        const ks = this.vectorSvg(l);
        const el = ks.svg;
        el.style.display = l.visible ? '' : 'none';
        el.style.opacity = l.opacity;
        el.style.mixBlendMode = l.blend || 'normal';
        if (!l.visible) continue;
        const render = (s, frame) => {
          const ctx = this.ctxFor(`${l.id}_`, frame);
          if (!this.fullDetail) ctx.lod = LOD_PX;
          ctx.zoom = frame.mpp / v.mpp;
          const html = shapeToSvg(s, ctx);
          return { html, defs: ctx.defs.filter(Boolean) };
        };
        ks.update({ items: l.items, view: v, rest, key, render, visible: visibleIn, variant });
      } else {
        this.raster.draw(l, { settled });
      }
    }
    for (const el of this.runs) shift(el, css, this.runs.length <= 3);

    this.drawLabels(doc, viewKey, moving);

    if (this.editor) {
      const render = (m, frame) => ({ html: this.editor.markSvg(m, frame), defs: [] });
      const visible = (m, ext) => visibleIn(m.shape, ext);
      const { halo, outline } = this.editor.selectionMarks();
      const opts = { view: v, rest, key, render, visible, budget: MARKS_MS };
      // con miles de objetos las marcas se completan en varios cuadros, sin trabar el toque que selecciona
      const more = this.outline.update({ ...opts, items: outline });
      if (this.halo.update({ ...opts, items: halo, budget: more ? 0 : MARKS_MS }) || more) this.request();
      shift(this.haloEl, css, halo.length > 50);
      shift(this.outlineEl, css, false);
    }

    if (moving) {
      clearTimeout(this.settleT);
      this.settleT = setTimeout(() => {
        this.forceFull = true;
        this.request();
      }, 160);
    }
    const over = this.editor ? this.editor.overlay() : '';
    if (over !== this.lastOverlay) {
      this.overlayEl.innerHTML = over;
      this.lastOverlay = over;
    }
  }

  /**
   * Etiquetas: una sola capa (compiten por el espacio). Se recolocan cuando cambia
   * algo que las afecta y al quedar quieta la vista; mientras se mueve, se
   * traslada lo ya puesto.
   */
  drawLabels(doc, viewKey, moving) {
    const v = this.view;
    const layers = doc.layers.filter((l) => l.kind === 'vector' && l.visible && l.labels?.enabled);
    const c = this.labelShot;
    if (!this.labelsDirty && c && c.refScale === doc.refScale && c.w === v.w && c.h === v.h && sameLabelled(layers, this.lastLabelLayers)) {
      if (c.viewKey === viewKey) return shift(this.labelsEl, '', false);
      const t = frameTransform(c, v);
      const e = v.extent(0);
      const x = c.ext;
      if (moving && t.k <= 3 && e.minX >= x.minX && e.maxX <= x.maxX && e.minY >= x.minY && e.maxY <= x.maxY) {
        return shift(this.labelsEl, `translate(${t.x}px, ${t.y}px) scale(${t.k})`, layers.length > 0);
      }
    }
    const ctx = this.ctxFor('lbl_');
    ctx.labelHits = [];
    ctx.placeCache = true;
    ctx.parts = true;
    const { defs, out } = layers.length ? renderLabels(layers, ctx) : { defs: [], out: [] };
    patchChildren(this.labelDefs, defs);
    patchChildren(this.labelsG, out);
    this.labelHits = ctx.labelHits;
    shift(this.labelsEl, '', false);
    this.labelShot = Object.assign(frameOf(v), { viewKey, refScale: doc.refScale, ext: v.extent(Math.max(v.w, v.h)) });
    this.lastLabelLayers = layers;
    this.labelsDirty = false;
  }

  /**
   * Orden de los elementos en el escenario. Las capas vectoriales seguidas en
   * modo de fusión normal comparten un contenedor, que al desplazar se mueve
   * entero como una imagen (la fusión necesita ver lo que hay debajo: esas
   * capas van sueltas).
   */
  arrangeStage(doc) {
    const plain = (l) => l.kind === 'vector' && (l.blend || 'normal') === 'normal' && !blends(l.items);
    const sig = doc.layers.map((l) => `${l.id}:${l.kind}:${plain(l) ? 1 : 0}`).join(',');
    if (sig === this.lastLayersSig) return;
    this.lastLayersSig = sig;
    const keep = new Set(doc.layers.map((l) => l.id));
    for (const [id] of this.vectorEls) if (!keep.has(id)) this.vectorEls.delete(id);
    for (const id of [...this.raster.state.keys()]) if (!keep.has(id)) this.raster.forget(id);
    const els = [];
    this.runs = [];
    let run = null;
    for (const l of doc.layers) {
      const el = l.kind === 'vector' ? this.vectorSvg(l).svg : this.raster.element(l);
      if (l.kind === 'vector') shift(el, '', false);
      if (plain(l)) {
        if (!run) {
          run = document.createElement('div');
          run.className = 'layer-run';
          els.push(run);
          this.runs.push(run);
        }
        run.append(el);
        continue;
      }
      run = null;
      els.push(el);
      if (l.kind === 'vector') this.runs.push(el);
    }
    this.stage.replaceChildren(...els, this.labelsEl, this.haloEl, this.outlineEl, this.overlayEl);
  }

  vectorSvg(layer) {
    let ks = this.vectorEls.get(layer.id);
    if (!ks) {
      const el = svgEl('layer-svg');
      el.dataset.layer = layer.id;
      ks = new KeyedSvg(el);
      this.vectorEls.set(layer.id, ks);
    }
    return ks;
  }
}

/** Nodos más juntos que esto (px) no se distinguen: en pantalla se saltan (las exportaciones van completas). */
const LOD_PX = 0.15;

function svgEl(cls) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('class', cls);
  return el;
}

/** Tiempo por cuadro (ms) para ir completando las marcas de la selección. */
const MARKS_MS = 6;

/**
 * Traslada un elemento con CSS. `gpu`: mientras se mueve, el navegador lo
 * guarda como imagen y la desliza en vez de volver a pintar cada trazo; al
 * quedar quieto se suelta y se pinta nítido.
 */
function shift(el, css, gpu) {
  if (el.shiftCss === css) return;
  el.shiftCss = css;
  el.style.transformOrigin = '0 0';
  el.style.transform = css;
  el.style.willChange = css && gpu ? 'transform' : '';
}

const ornamented = new WeakMap(); // forma -> estilos con ornamento (también dentro de grupos)

/** Qué ornamentos de la forma alcanzan a verse a esta escala; undefined si no tiene. */
function ornamentVariant(shape, mmToPx) {
  let list = ornamented.get(shape);
  if (!list) {
    list = [];
    walkShapes([shape], (s) => s.style?.ornament && s.style.ornament !== 'none' && list.push(s.style));
    ornamented.set(shape, list);
  }
  return list.length ? list.map((st) => (ornamentFits(st, mmToPx) ? 1 : 0)).join('') : undefined;
}

const blendCache = new WeakMap();

/** ¿Alguna forma usa un modo de fusión propio? */
function blends(items) {
  let r = blendCache.get(items);
  if (r === undefined) {
    r = false;
    walkShapes(items, (s) => {
      if (s.style?.blend && s.style.blend !== 'normal') r = true;
    });
    blendCache.set(items, r);
  }
  return r;
}

/** ¿Las etiquetas de estas capas saldrían igual? (mismas formas y misma configuración) */
function sameLabelled(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].items !== b[i].items || a[i].labels !== b[i].labels) return false;
  return true;
}

/** ¿La forma toca la extensión? Textos y puntos (y grupos que los tengan) siempre: su tamaño va en papel. */
function visibleIn(shape, ext) {
  const b = hullBox(shape);
  if (!b) return true;
  return !(b[0] > ext.maxX || b[2] < ext.minX || b[1] > ext.maxY || b[3] < ext.minY);
}
