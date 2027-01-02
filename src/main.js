/**
 * GISDrawer: arranque y pegamento entre documento, vista, editor, capas raster,
 * paneles y archivos.
 */

import { openRichEditor } from './ui/richEditor.js';
import { History, addLayer, addShapes, findLayer, findTopShape, layerOfShape, makeRasterLayer, makeVectorLayer, mapShapes, newDocument, normalizeDoc, updateLayer, allTopShapes } from './doc.js';
import { View, paperUnits } from './view.js';
import { Editor, TOOLS } from './editor.js';
import { edgeWave, setEdgeWave, waveDefaults } from './waveEdge.js';
import { StageRenderer } from './render.js';
import { RasterView, demFiles, imageFiles, imageRect } from './raster/rasterView.js';
import { BASEMAPS } from './raster/basemap.js';
import { alignOf } from './textLayout.js';
import { Panels, FONTS } from './ui/panels.js';
import { LayoutEditor } from './ui/layoutEditor.js';
import { ALIGN_ICONS, ICONS } from './ui/icons.js';
import { h, isPhone, phoneQuery, popSlider, popSliderOpen } from './ui/dom.js';
import { askChoice, askConfirm, askForm, askPaste, askText } from './ui/dialog.js';
import { DASHES, defaultStyle, imageHrefs } from './style.js';
import { align, copyShapes, deleteEmpty, distribute, frozenPoints, insertShapes, pasteShapes, arrange, reflectShapes, REFLECT_AXES, group, ungroup, ungroupAll, joinPaths, splitPath, setShapeFlag, resetShapeFlag, selectSame, selectByType, invertSelection, SAME_CRITERIA, TEXT_CRITERIA, TYPE_KINDS, transformShapes } from './ops.js';
import { coordPreview, formatDMS, parseCoordText, toLonLat } from './proj.js';
import { cloneShape, mapPoints, scaleWaves, makeImage, relinkImage, cropImage, cropBounds, fullBounds, relinkBounds, shapeBBox, unionBBox, walkShapes, newId, DEFAULT_SMOOTH, canResmooth, canSmooth, adoptFreehand, resmooth, freehandToNodes, simplify } from './vector.js';
import { saveDoc, loadDoc, saveFile, loadFile, download, saveLocal, setExportHook, pickFiles, isAppleTouch, looksLikeProject, getDocKey, putDocKey } from './io/store.js';
import { parseQML, styleFor } from './io/qml.js';
import { parseAsciiGrid } from './raster/dem.js';
import { onAdjustReady } from './raster/imageAdjust.js';
import { lonLatToTransform, proj4Def } from './io/crs.js';
import { selectionSvg } from './io/illustrator.js';
import { assetMeta, packProject, referencedFiles, unpackFiles } from './io/project.js';
import { forgetRecent, hasContent, listRecent, loadRecent, rememberProject } from './io/recent.js';
import { buildTopology, simplifyArc, smoothArcLevel, smoothTopology } from './smoothTopo.js';
import { tidyShapes } from './tidy.js';
import { APP_VERSION, APP_AUTHOR, CHANGELOG } from './version.js';
import { initLang, lang, setLang } from './i18n/index.js';
import { CANVAS_MIN_MM, CANVAS_TABS, GIS_TABS, MODES, canvasCovering, canvasDefaults, canvasFromMm, canvasMm, canvasRect, modeOf, normalizeCanvas } from './mode.js';

const EXPORT_TARGETS = { device: 'este dispositivo', drive: 'Google Drive', both: 'dispositivo y Google Drive' };
const SETTINGS_KEY = 'gd.settings';

const makeCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
const canvasBlob = (c) => (c.convertToBlob ? c.convertToBlob({ type: 'image/png' }) : new Promise((r) => c.toBlob(r, 'image/png')));

/**
 * Lee el .ai / PDF en un hilo aparte (la interfaz sigue viva mientras tanto).
 * Si el navegador no puede crear el hilo, se lee aquí mismo.
 */
async function importPdfOffThread(buf, opts) {
  let worker = null;
  try {
    worker = await new Promise((resolve, reject) => {
      const w = new Worker(new URL('./io/importWorker.js', import.meta.url), { type: 'module' });
      w.onerror = (e) => {
        e.preventDefault?.();
        w.terminate();
        reject(new Error('worker'));
      };
      // la copia se traspasa (no se vuelve a copiar): en el iPad la memoria es poca
      const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      w.postMessage({ buf: copy, opts }, [copy]);
      w.onmessage = (e) => resolve({ w, data: e.data });
    });
  } catch {
    worker = null;
  }
  if (worker) {
    worker.w.terminate();
    if (!worker.data.ok) throw new Error(worker.data.error);
    const { unpackLayers } = await import('./io/transport.js');
    return { ...worker.data.result, layers: unpackLayers(worker.data.result.layers) };
  }
  const { importPdf } = await import('./io/pdfImport.js');
  return importPdf(buf, opts);
}

/** Píxeles de una imagen de un PDF / .ai (RGBA o JPEG, con su alfa) → lienzo del tamaño de la imagen. */
const pxCanvases = new WeakMap();
async function pdfPxCanvas(px) {
  if (pxCanvases.has(px)) return pxCanvases.get(px);
  const src = makeCanvas(px.w, px.h);
  const sctx = src.getContext('2d');
  if (px.rgba) sctx.putImageData(new ImageData(px.rgba, px.w, px.h), 0, 0);
  else {
    const bmp = await createImageBitmap(new Blob([px.jpeg], { type: 'image/jpeg' }));
    sctx.drawImage(bmp, 0, 0, px.w, px.h);
    if (px.alpha) {
      const id = sctx.getImageData(0, 0, px.w, px.h);
      for (let i = 0, k = 3; i < px.alpha.length; i++, k += 4) id.data[k] = px.alpha[i];
      sctx.putImageData(id, 0, 0);
    }
  }
  pxCanvases.set(px, src);
  return src;
}

/**
 * Dibuja objetos de una composición del PDF (rellenos, trazos, imágenes, cada
 * uno con sus recortes) en un lienzo; `B` lleva de la página (pt) al lienzo.
 */
async function drawPdfItems(ctx, items, B) {
  for (const it of items) {
    ctx.save();
    ctx.setTransform(...B);
    for (const c of it.clips || []) ctx.clip(new Path2D(c.d), c.rule || 'nonzero');
    ctx.globalAlpha = it.alpha ?? 1;
    if (it.kind === 'fill') {
      ctx.fillStyle = it.css;
      ctx.fill(new Path2D(it.d), it.rule || 'nonzero');
    } else if (it.kind === 'stroke') {
      ctx.strokeStyle = it.css;
      ctx.lineWidth = it.width;
      ctx.lineCap = ['butt', 'round', 'square'][it.cap] || 'butt';
      ctx.lineJoin = ['miter', 'round', 'bevel'][it.join] || 'miter';
      ctx.miterLimit = it.miter || 10;
      ctx.setLineDash(it.dash || []);
      ctx.stroke(new Path2D(it.d));
    } else if (it.kind === 'image') {
      const src = await pdfPxCanvas(it.px);
      // píxel (fila 0 arriba) → cuadrado unidad del PDF → página
      const M = it.M;
      const w = it.px.w;
      const h = it.px.h;
      ctx.transform(M[0] / w, M[1] / w, -M[2] / h, -M[3] / h, M[2] + M[4], M[3] + M[5]);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0);
    }
    ctx.restore();
  }
}

/** Píxeles por punto de las imágenes de una lista de objetos (para no perder detalle al rasterizar). */
function itemsPpu(items) {
  let ppu = 0;
  for (const it of items) {
    if (it.kind !== 'image') continue;
    const a = Math.abs(it.M[0] * it.M[3] - it.M[1] * it.M[2]) || 1;
    ppu = Math.max(ppu, Math.sqrt((it.px.w * it.px.h) / a));
  }
  return ppu;
}

/**
 * Imagen de un PDF / .ai → imagen alineada a los ejes, ya girada o volteada
 * como en la página, recortada por sus máscaras de recorte, en PNG para
 * guardarla. Una composición (lo pintado bajo una máscara de opacidad hecha
 * con raster) se dibuja entera y se le aplica la máscara.
 */
async function rasterizePdfImage(im) {  // → { bitmap, blob: Promise<Blob> }
  const { px, T, box } = im;
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  let ppu;
  if (im.composite) ppu = Math.max(itemsPpu(im.composite.items), itemsPpu(im.composite.mask.items)) || 4;
  else ppu = Math.sqrt((px.w * px.h) / (im.area || bw * bh || 1));
  // misma cantidad de píxeles que la original, hasta 8192 de lado y 40 Mpx
  ppu = Math.min(ppu, 8192 / Math.max(bw, bh, 1e-9), Math.sqrt(40e6 / Math.max(bw * bh, 1e-9)));
  const W = Math.max(1, Math.round(bw * ppu));
  const H = Math.max(1, Math.round(bh * ppu));
  const B = [W / bw, 0, 0, H / bh, (-box[0] * W) / bw, (-box[1] * H) / bh]; // página → lienzo
  if (im.composite) {
    const out = makeCanvas(W, H);
    const ctx = out.getContext('2d');
    await drawPdfItems(ctx, im.composite.items, B);
    // máscara: su luminosidad (sobre el gris de fondo /BC) o su alfa
    const mk = im.composite.mask;
    const mc = makeCanvas(W, H);
    const mctx = mc.getContext('2d');
    if (!mk.alphaMode) {
      const g = Math.round((mk.bc || 0) * 255);
      mctx.fillStyle = `rgb(${g},${g},${g})`;
      mctx.fillRect(0, 0, W, H);
    }
    await drawPdfItems(mctx, mk.items, B);
    const m = mctx.getImageData(0, 0, W, H).data;
    const id = ctx.getImageData(0, 0, W, H);
    const d = id.data;
    for (let k = 0; k < d.length; k += 4) {
      const a = mk.alphaMode ? m[k + 3] : 0.3 * m[k] + 0.59 * m[k + 1] + 0.11 * m[k + 2];
      d[k + 3] = (d[k + 3] * a) / 255;
    }
    ctx.putImageData(id, 0, 0);
    return { bitmap: await createImageBitmap(out), blob: canvasBlob(out) };
  }
  const src = await pdfPxCanvas(px);
  // imagen sin girar, volteada, recortada ni transparente, de su tamaño: no hace falta volver a dibujarla
  const plain = (im.opacity ?? 1) === 1 && !im.clips?.length && Math.abs(T[1]) < 1e-9 && Math.abs(T[2]) < 1e-9 && T[0] > 0 && T[3] > 0 && Math.abs(W - px.w) <= 1 && Math.abs(H - px.h) <= 1;
  let out = src;
  if (!plain) {
    out = makeCanvas(W, H);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    // recortes (en la página)
    ctx.setTransform(...B);
    for (const c of im.clips || []) ctx.clip(new Path2D(c.d), c.rule || 'nonzero');
    ctx.globalAlpha = im.opacity ?? 1;
    ctx.setTransform(T[0] * B[0], T[1] * B[3], T[2] * B[0], T[3] * B[3], T[4] * B[0], T[5] * B[3]);
    ctx.drawImage(src, 0, 0);
  }
  return { bitmap: await createImageBitmap(out), blob: canvasBlob(out) };
}

/**
 * Imagen incrustada de un SVG (data URL) con sus esquinas en el terreno
 * (sup. izq., sup. der., inf. izq.) → imagen alineada a los ejes, ya girada.
 */
async function rasterizeSvgImage(im) {  // → { bitmap, blob: Promise<Blob>, bounds }
  const blob0 = await (await fetch(im.href)).blob();
  const bmp = await createImageBitmap(blob0);
  const [a, b, c] = im.corners;
  const d = [b[0] + c[0] - a[0], b[1] + c[1] - a[1]];
  const xs = [a[0], b[0], c[0], d[0]];
  const ys = [a[1], b[1], c[1], d[1]];
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const bw = bounds[2] - bounds[0];
  const bh = bounds[3] - bounds[1];
  let ppu = bmp.width / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
  ppu = Math.min(ppu, 8192 / Math.max(bw, bh, 1e-9), Math.sqrt(40e6 / Math.max(bw * bh, 1e-9)));
  const W = Math.max(1, Math.round(bw * ppu));
  const H = Math.max(1, Math.round(bh * ppu));
  const out = makeCanvas(W, H);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = im.opacity ?? 1;
  // píxel → terreno (esquinas) → lienzo (y hacia abajo)
  const ux = [(b[0] - a[0]) / bmp.width, (b[1] - a[1]) / bmp.width];
  const vy = [(c[0] - a[0]) / bmp.height, (c[1] - a[1]) / bmp.height];
  const sx = W / bw;
  const sy = H / bh;
  ctx.setTransform(ux[0] * sx, -ux[1] * sy, vy[0] * sx, -vy[1] * sy, (a[0] - bounds[0]) * sx, (bounds[3] - a[1]) * sy);
  ctx.drawImage(bmp, 0, 0);
  return { bitmap: await createImageBitmap(out), blob: canvasBlob(out), bounds };
}

/** Lo que trae un DataTransfer (evento `paste`), leído de una vez: { texts, blobs, types }. */
function readTransfer(dt) {
  const texts = {};
  for (const t of dt?.types || []) {
    if (t === 'Files') continue;
    const v = dt.getData(t);
    if (v) texts[t] = v;
  }
  const files = [...(dt?.files || []), ...[...(dt?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile())].filter(Boolean);
  const blobs = [...new Map(files.map((f) => [`${f.name}|${f.size}|${f.type}`, f])).values()];
  return { texts, blobs, types: [...(dt?.types || [])] };
}

class App {
  constructor() {
    this.settings = {
      snap: true,
      trace: false,
      moveJoined: true,
      guides: true, // snap ligero a guías de alineación
      smoothLevel: 50, // intensidad del pincel de Suavizar (%)
      smoothRadius: 18, // radio del pincel de Suavizar (px)
      deformRadius: 60, // radio de influencia de Deform (px)
      dragReach: 100, // alcance de Drag a lo largo del trazo (%: 100 = hasta los extremos)
      gestureTaps: 'double', // dos dedos = deshacer, tres = rehacer: 'double' (dos toques) o 'single'
      fingerDraws: false,
      pencilSmooth: DEFAULT_SMOOTH, // % de suavizado del lápiz (trazo libre)
      opentopoKey: '',
      mode: 'canvas',
      googleClientId: '',
      googleApiKey: '',
      wheelMode: 'zoom',
      ...readJSON(SETTINGS_KEY),
    };
    this.currentStyle = { ...defaultStyle(), ...readJSON('gd.style') };
    this.history = new History(newDocument());
    this.view = new View();
    this.viewport = document.getElementById('viewport');
    this.raster = new RasterView(this.view, () => this.settings);
    this.editor = new Editor({
      history: this.history,
      view: this.view,
      host: document.getElementById('input-host'),
      settings: this.settings,
      getCurrentStyle: () => this.currentStyle,
      onChange: () => this.onEditorChange(),
      onMessage: (m) => this.message(m),
      onEditText: (t, isNew) => this.editText(t, isNew),
      onStyleEdit: (patch, final) => this.editStyle(patch, final),
    });
    // en un celular no hay lápiz: el dedo dibuja, mueve y estira (se elige solo la primera vez; el botón Dedo lo cambia)
    if (isPhone() && !this.settings.phoneReady) {
      this.settings.phoneReady = true;
      this.settings.fingerDraws = true;
      writeJSON(SETTINGS_KEY, this.settings);
    }
    const onPhone = () => {
      this.editor.touchHandles = isPhone();
      this.ctxBarSig = null;
      this.onEditorChange();
    };
    this.editor.touchHandles = isPhone();
    phoneQuery?.addEventListener?.('change', onPhone);
    this.editor.onEditOrnament = () => this.showPanel('geology');
    this.editor.onCrop = (id, patch, final) => this.cropImageTarget(id, patch, final);
    this.editor.onCommandKey = (e) => this.commandKey(e);
    this.editor.onPlainKey = (e) => this.plainKey(e);
    this.editor.onCutLine = (c) => this.runCutLine(c).catch((err) => this.message(`Error: ${err.message}`, 6000));
    this.editor.onCutTouch = (c) => this.runCutTouch(c).catch((err) => this.message(`Error: ${err.message}`, 6000));
    this.editor.onRadius = (key, v) => {
      this.saveSettings({ [key]: v });
      this.renderPropbar();
      this.message(`Radio: ${v} px`, 900);
    };
    setExportHook((blob, name) => this.exportHook(blob, name));
    this.editor.onContextMenu = (sp, info) => this.showContextMenu(sp, info);
    this.editor.onPointerStart = () => this.hideContextMenu();
    this.editor.onCut = (mode, pts) => this.runCut(mode, pts);
    this.swatchFront = 'stroke';
    this.editor.onStylePicked = (st) => {
      if (!this.editor.selection.size) this.setCurrentStyle(st);
    };
    // tocar una línea o un polígono deja su estilo como el de lo próximo que se dibuje
    this.editor.onStyleAdopt = (st) => this.setCurrentStyle(st);
    this.renderer = new StageRenderer({
      stage: document.getElementById('stage'),
      view: this.view,
      raster: this.raster,
      getDoc: () => this.history.doc,
      editor: this.editor,
    });
    this.editor.labelAt = (sp) => this.renderer.labelAt(sp);
    // el halo de las formas compuestas necesita JSTS: al llegar se redibuja
    window.addEventListener('gisdraw:jsts', () => this.redrawAll());
    this.raster.onNeedRedraw = () => this.renderer.request();
    this.raster.onStatus = (_, msg) => this.message(msg, msg ? 0 : 1);
    this.raster.onStaleChange = () => this.updateRedraw();
    this.raster.onRendered = () => {
      if (this.panels.tab === 'relief') this.panels.render();
    };
    // ajustes de imagen: hay una versión ajustada (o un histograma) nuevo
    onAdjustReady(() => {
      this.renderer.request();
      if (this.panels.tab === 'image') this.panels.drawImageHist();
    });
    this.layout = new LayoutEditor(this);
    this.panels = new Panels(this);
    this.panels.onShow = (tab) => {
      this.updatePage();
      return tab === 'layout' ? this.layout.show() : this.layout.hide();
    };
    this.clipboard = [];

    this.history.onChange((doc, meta) => this.onDocChange(doc, meta));
    this.view.onChange(() => this.onViewChange());

    this.buildToolbar();
    this.buildTopbar();
    this.buildContextMenu();
    this.setupTooltips();
    this.setupFileDrop();
    this.setupClipboard();
    this.observeSize();
    this.applyMode();
    this.restore();
  }

  /* ------------------------------------------------------------- estado */

  saveSettings(patch) {
    Object.assign(this.settings, patch);
    writeJSON(SETTINGS_KEY, this.settings);
    this.syncToggles();
  }

  /**
   * `render: false` durante un arrastre de deslizador o del selector de color:
   * reconstruir el panel en ese momento destruiría el control en uso (el
   * selector de color se cerraba al primer movimiento).
   */
  setCurrentStyle(st, { render = true } = {}) {
    this.currentStyle = { ...defaultStyle(), ...st };
    writeJSON('gd.style', this.currentStyle);
    this.updateSwatch();
    if (!render) return;
    if (['style', 'geology', 'canvas'].includes(this.panels.tab)) this.panels.render();
    this.renderPropbar();
  }

  layerOf(id) {
    return layerOfShape(this.history.doc, id);
  }

  onDocChange(doc, meta = {}) {
    if (!meta.preview) this.editor.pruneSelection();
    this.editor.snapDirty = true;
    this.renderer.request();
    this.updateRedraw();
    this.updatePage();
    if (!meta.preview) {
      if (!this.layout.el.hidden) this.layout.schedule();
      this.panels.render();
      this.renderPropbar();
      this.updateUndo();
      this.updateAttribution();
      this.scheduleSave();
    }
  }

  onEditorChange() {
    this.renderer.request();
    this.syncToggles();
    this.updateUndo();
    this.updateContextBar();
    if (this.lastTool !== this.editor.tool) {
      this.lastTool = this.editor.tool;
      for (const b of this.toolbarEl.querySelectorAll('button[data-tool]')) b.classList.toggle('on', b.dataset.tool === this.editor.tool);
    }
    const sig = `${[...this.editor.selection].join(',')}|${this.editor.tool}|${this.editor.imageSel || ''}|${this.editor.cropTarget || ''}`;
    if (sig !== this.lastSelSig) {
      this.lastSelSig = sig;
      // en celulares la barra de propiedades solo aparece con algo seleccionado
      document.getElementById('app').classList.toggle('has-sel', this.editor.selection.size > 0);
      if (['layers', 'style', 'geology', 'attrs', 'arrange', 'image'].includes(this.panels.tab)) this.panels.render();
      this.renderPropbar();
    }
    this.updateSwatch();
    if (this.editor.hover?.wp) this.updateCoords(this.editor.hover.wp);
  }

  /** Botón «Redraw»: visible si hay relieve; resaltado cuando la imagen en caché ya no cubre la vista. */
  updateRedraw() {
    const b = document.getElementById('btn-redraw');
    if (!b) return;
    const st = this.raster.hillshadeStale(this.history.doc.layers);
    b.hidden = st === null;
    b.classList.toggle('stale', st === true);
  }

  onViewChange() {
    this.renderer.request();
    this.updateRedraw();
    this.updateScaleBox();
    this.updatePage();
    this.applyRotation();
    clearTimeout(this.viewSaveT);
    this.viewSaveT = setTimeout(() => writeJSON('gd.view', { cx: this.view.cx, cy: this.view.cy, mpp: this.view.mpp }), 400);
  }

  /** Escala 1:N en GIS; zoom en % en Canvas (100 % = la hoja a su tamaño real en pantalla). */
  updateScaleBox() {
    if (!this.scaleInput || document.activeElement === this.scaleInput) return;
    const canvas = this.mode !== 'gis';
    const n = this.history.doc.refScale;
    this.scaleInput.value = canvas ? String(Math.round((n / this.view.scale) * 100)) : Math.round(this.view.scale).toLocaleString('es-CL');
    const label = document.getElementById('scale-label');
    if (label) label.textContent = canvas ? 'Zoom' : '1:';
    const unit = document.getElementById('scale-unit');
    if (unit) unit.textContent = canvas ? '%' : '';
  }

  /** Gira el escenario (y la hoja) con CSS según la rotación de la vista; con 0° queda como siempre. */
  applyRotation() {
    const v = this.view;
    const el = document.getElementById('rot');
    if (el) {
      el.style.cssText = v.rot ? `inset:auto;left:${(v.vw - v.w) / 2}px;top:${(v.vh - v.h) / 2}px;width:${v.w}px;height:${v.h}px;transform:rotate(${v.rot}deg)` : '';
    }
    const btn = document.getElementById('btn-north');
    if (btn) {
      btn.hidden = !v.rot;
      btn.style.setProperty('--north-rot', `${v.rot}deg`);
    }
  }

  /** Hoja del lienzo (solo en Canvas): un rectángulo blanco que sigue a la vista. */
  updatePage() {
    const el = document.getElementById('page');
    if (!el) return;
    el.hidden = this.mode === 'gis';
    if (el.hidden) return;
    const r = canvasRect(this.history.doc);
    const [x0, y0] = this.view.toScreen(r.x, r.y + r.h);
    const [x1, y1] = this.view.toScreen(r.x + r.w, r.y);
    Object.assign(el.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    this.updatePageHandles([x0, y0, x1, y1]);
  }

  /**
   * Tiradores de la hoja personalizada: 4 vértices y 4 bordes. Solo con la hoja en «Personalizado»
   * y la pestaña Lienzo a la vista (así no estorban al dibujar).
   */
  updatePageHandles([x0, y0, x1, y1]) {
    const host = document.getElementById('page-edit');
    if (!host) return;
    const on = !this.view.rot && this.mode !== 'gis' && this.history.doc.canvas?.size === 'custom' && this.panels?.tab === 'canvas' && !document.getElementById('app').classList.contains('panel-hidden');
    host.hidden = !on;
    if (!on) return;
    if (!host.firstChild) {
      host.append(h('div', { class: 'pe-frame' }));
      for (const k of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
        const hd = h('div', { class: `pe-h ${k}${k.length === 1 ? ' edge' : ''}`, 'data-h': k });
        hd.addEventListener('pointerdown', (e) => this.pageHandleDown(e, k));
        host.append(hd);
      }
    }
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const at = { nw: [x0, y0], n: [mx, y0], ne: [x1, y0], e: [x1, my], se: [x1, y1], s: [mx, y1], sw: [x0, y1], w: [x0, my] };
    Object.assign(host.firstChild.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    for (const hd of host.querySelectorAll('.pe-h')) {
      const [x, y] = at[hd.dataset.h];
      hd.style.left = `${x}px`;
      hd.style.top = `${y}px`;
    }
  }

  /** Arrastre de un tirador: el lado u esquina opuesta queda fija; las medidas se redondean al mm. */
  pageHandleDown(e, k) {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const doc0 = this.history.doc;
    const r = canvasRect(doc0);
    const m = doc0.refScale / 1000; // metros de terreno por mm de papel
    const vr = this.viewport.getBoundingClientRect();
    this.history.begin();
    const move = (ev) => {
      const [wx, wy] = this.view.toWorld(...this.view.hostToStage(ev.clientX - vr.left, ev.clientY - vr.top));
      let { x, y, w, h } = r;
      const size = (v) => Math.max(CANVAS_MIN_MM, Math.round(v / m)) * m;
      if (k.includes('w')) {
        w = size(r.x + r.w - wx);
        x = r.x + r.w - w;
      } else if (k.includes('e')) w = size(wx - r.x);
      if (k.includes('n')) h = size(wy - r.y); // norte: y hacia arriba
      else if (k.includes('s')) {
        h = size(r.y + r.h - wy);
        y = r.y + r.h - h;
      }
      this.history.preview({ ...this.history.doc, canvas: normalizeCanvas({ ...doc0.canvas, ...canvasCovering({ x, y, w, h }, doc0.refScale) }) });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      this.history.end(); // un solo paso de deshacer; guarda y refresca el panel
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** Encajar a objetos: la hoja pasa a ser exactamente la caja de lo dibujado (capas visibles). */
  fitCanvasToObjects() {
    const doc = this.history.doc;
    const box = unionBBox(allTopShapes(doc).map((x) => shapeBBox(x.shape, this.editor.est())));
    if (!box || !(box.w >= 0)) return this.message('No hay objetos dibujados (en capas visibles) a los que encajar la hoja');
    this.setCanvas(canvasCovering(box, doc.refScale), { defaults: false });
    const [w, h] = canvasMm(this.history.doc.canvas);
    this.message(`Hoja encajada a los objetos: ${w.toFixed(1)} × ${h.toFixed(1)} mm${w <= CANVAS_MIN_MM || h <= CANVAS_MIN_MM ? ` (mínimo ${CANVAS_MIN_MM} mm)` : ''}`);
  }

  /** Encuadra la hoja entera en la vista. */
  fitCanvas() {
    const r = canvasRect(this.history.doc);
    this.view.fit({ x: r.x, y: r.y, w: r.w, h: r.h }, 64); // deja libre la barra de propiedades de arriba
  }

  /**
   * Cambia la hoja del lienzo (tamaño, orientación) y ajusta el grosor de
   * trazo y la letra por defecto a una figura de media hoja.
   */
  setCanvas(patch, { fit = true, defaults = true } = {}) {
    const doc = this.history.doc;
    const canvas = normalizeCanvas({ ...doc.canvas, ...patch });
    this.history.commit({ ...doc, canvas });
    // el layout de impresión sigue a la hoja (si es una de sus hojas)
    if (doc.layout && ['A4', 'A3', 'A2', 'A1', 'A0', 'Carta'].includes(canvas.size)) {
      this.history.silent({ ...this.history.doc, layout: { ...doc.layout, page: canvas.size, orientation: canvas.orientation } });
    }
    if (defaults) this.applyCanvasDefaults();
    if (fit) this.fitCanvas();
    this.updatePage();
  }

  /** Grosor de trazo y letra por defecto de esta hoja (media página). */
  applyCanvasDefaults() {
    const d = canvasDefaults(this.history.doc.canvas);
    this.setCurrentStyle({ ...this.currentStyle, strokeWidth: d.strokeWidth, fontSize: d.fontSize });
    this.saveSettings({ canvasStyleInit: true });
  }

  scheduleSave() {
    clearTimeout(this.saveT);
    // en medio de un arrastre se espera a que termine
    this.saveT = setTimeout(() => (this.editor.drag ? this.scheduleSave() : this.flushSave()), 800);
    if (!this.flushBound) {
      // al cerrar o ocultar la pestaña se guarda ya, sin esperar los 800 ms
      this.flushBound = true;
      const now = () => this.saveT && this.flushSave();
      addEventListener('pagehide', now);
      document.addEventListener('visibilitychange', () => document.hidden && now());
    }
  }

  /**
   * Guarda ya el documento en el navegador: como «el actual» (lo que se abre
   * al volver a la app) y como su versión en la lista de recientes.
   */
  flushSave(meta = {}) {
    clearTimeout(this.saveT);
    this.saveT = null;
    const doc = this.history.doc;
    return Promise.all([saveDoc(doc), rememberProject(doc, meta).catch(() => null)]);
  }

  /** Proyectos recientes: elegir uno de los últimos 10 y abrir su última versión. */
  async openRecent() {
    await this.flushSave();
    const list = await listRecent();
    const cur = this.history.doc.projectId;
    const when = (iso) => {
      const d = new Date(iso);
      return Number.isFinite(d.getTime()) ? d.toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    };
    const id = await askChoice({
      title: 'Abrir reciente',
      hint: 'Los últimos 10 proyectos en este navegador, con su última versión (se guardan solos mientras trabajas).',
      empty: 'Todavía no hay proyectos recientes.',
      items: list.map((x) => ({
        value: x.id,
        label: `${x.name}${x.id === cur ? '  (abierto)' : ''}`,
        hint: [when(x.savedAt), x.source === 'drive' ? 'Google Drive' : x.source === 'archivo' ? 'archivo' : 'navegador', `${x.shapes} objeto(s)`].filter(Boolean).join(' · '),
        onRemove: x.id === cur ? null : () => forgetRecent(x.id),
      })),
    });
    if (!id || id === cur) return;
    const doc = await loadRecent(id);
    if (!doc?.layers) {
      await forgetRecent(id);
      throw new Error('Ese proyecto ya no está guardado en este navegador');
    }
    this.loadDocument(normalizeDoc(doc));
    await this.restoreFileHandle();
    this.message(`Abierto: ${list.find((x) => x.id === id)?.name || 'proyecto'}`, 3000);
  }

  /** Pone un documento como el actual: sus archivos raster y la vista. */
  loadDocument(doc, embedded = new Map(), meta = {}) {
    this.history.commit(doc);
    for (const id of referencedFiles(doc).keys()) this.reloadFile(id, embedded.get(id)).catch(() => null);
    if (this.mode !== 'gis') this.fitCanvas();
    else this.zoomToShapes(allTopShapes(doc).map((x) => x.shape));
    return this.flushSave(meta);
  }

  /**
   * Imágenes y modelos de elevación de un proyecto guardado en Drive (van como
   * archivos aparte) que no están en este navegador: se bajan, se guardan y se
   * muestran. Avisa de los que no se pueden recuperar.
   */
  async fetchDriveAssets(doc) {
    const need = [];
    const lost = [];
    for (const [id, layerName] of referencedFiles(doc)) {
      if (imageFiles.has(id) || demFiles.has(id) || (await loadFile(id))?.buffer) continue;
      if (doc.driveAssets?.[id]?.driveId) need.push(id);
      else lost.push(layerName);
    }
    if (need.length) {
      const gd = await import('./io/gdrive.js');
      const { googleApiKey: apiKey } = this.settings;
      let done = 0;
      for (const id of need) {
        const m = doc.driveAssets[id];
        this.message(`Bajando de Google Drive las imágenes del proyecto… ${done + 1}/${need.length}`, 0);
        try {
          const f = await gd.downloadDriveFile({ id: m.driveId, name: m.name || id, mimeType: m.mime || 'application/octet-stream' }, { apiKey });
          const { driveId, ...meta } = m;
          const rec = { ...meta, buffer: await f.arrayBuffer() };
          await saveFile(id, rec);
          await this.reloadFile(id, rec);
          done++;
        } catch (err) {
          lost.push(`${m.name || id} (${err.message})`);
        }
      }
      if (done) this.message(`${done} imagen(es) del proyecto bajadas de Google Drive`, 3500);
    }
    if (lost.length) this.message(`Faltan archivos raster en este equipo: ${lost.slice(0, 3).join(', ')}${lost.length > 3 ? '…' : ''}. Inicia sesión con Google (o vuelve a importarlos) y abre de nuevo.`, 12000);
  }

  message(text, ms = 2600) {
    const el = document.getElementById('status');
    clearTimeout(this.msgT);
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.hidden = false;
    if (ms) this.msgT = setTimeout(() => (el.hidden = true), ms);
  }

  /* --------------------------------------------------------- arranque */

  async restore() {
    const v = readJSON('gd.view');
    if (v?.mpp) Object.assign(this.view, { cx: v.cx, cy: v.cy, mpp: v.mpp });
    let saved = await loadDoc();
    // sin «actual» (o vacío): el último de los recientes
    if (!saved?.layers || !hasContent(saved)) {
      const [last] = await listRecent();
      const rec = last && (await loadRecent(last.id));
      if (rec?.layers) saved = rec;
    }
    if (saved?.layers) {
      this.history.reset(normalizeDoc(saved));
      // archivos pesados (DEM, imágenes) desde IndexedDB
      for (const fid of referencedFiles(saved).keys()) {
        if (!demFiles.has(fid) && !imageFiles.has(fid)) this.reloadFile(fid).catch(() => null);
      }
    } else {
      this.history.reset(this.history.doc);
    }
    if (this.mode !== 'gis') {
      // la vista guardada puede ser de otro lugar (GIS): si no cae sobre la hoja, se encuadra la hoja
      const r = canvasRect(this.history.doc);
      const inside = Math.abs(this.view.cx - (r.x + r.w / 2)) < r.w && Math.abs(this.view.cy - (r.y + r.h / 2)) < r.h && this.view.mpp < r.h / 20;
      if (!v?.mpp || !inside) this.fitCanvas();
      if (!this.settings.canvasStyleInit) this.applyCanvasDefaults();
    }
    this.view.emit();
    await this.restoreFileHandle();
    this.editor.setTool('select');
    this.panels.render();
    this.panels.onShow?.(this.panels.tab);
  }

  async reloadFile(fileId, known = null) {
    const rec = known || (await loadFile(fileId));
    if (!rec) return;
    if (rec.kind === 'dem') demFiles.set(fileId, await this.buildDem(rec));
    if (rec.kind === 'image') imageFiles.set(fileId, await this.buildImage(rec));
    if (rec.kind === 'image' && rec.format === 'bitmap') await this.registerImageHref(fileId, rec);
    this.renderer.invalidate();
    for (const st of this.raster.state.values()) st.key = '';
    this.renderer.request({ settled: true });
  }

  /** Celular: al abrir el panel el lienzo se achica; si lo seleccionado quedó fuera, la vista se corre hasta él. */
  keepSelectionInView() {
    const box = this.editor.selectionBox();
    const v = this.view;
    if (!box || v.rot || !v.vh) return;
    const [x, y] = v.toScreen(box.x + box.w / 2, box.y + box.h / 2);
    const h = v.vh - 70; // abajo están las barras flotantes
    const inside = x > 40 && x < v.vw - 40 && y > 60 && y < h - 40;
    if (!inside) v.panBy(v.vw / 2 - x, Math.max(h, 0) / 2 + 10 - y);
  }

  observeSize() {
    const ro = new ResizeObserver(() => {
      const r = this.viewport.getBoundingClientRect();
      this.view.resize(r.width, r.height);
      if (isPhone()) {
        this.keepSelectionInView();
        this.layout.schedule(200); // la hoja se vuelve a encajar
      }
    });
    ro.observe(this.viewport);
  }

  /* --------------------------------------------------------- barras */

  buildToolbar() {
    this.toolbarEl = document.getElementById('toolbar');
    const groups = [['select', 'node', 'drag', 'lasso'], ['pen', 'polygon', 'pencil', 'smooth', 'deform', 'line', 'arrow'], ['split', 'reshape', 'rotate'], ['rect', 'wavyrect', 'ellipse', 'text', 'point'], ['scissors', 'eyedropper', 'pan', 'zoom']];
    const els = [];
    groups.forEach((g, gi) => {
      if (gi) els.push(h('div', { class: 'tsep' }));
      for (const t of g) {
        const b = h('button', { 'data-tool': t, 'aria-label': TOOLS[t].label, 'data-tip': `${TOOLS[t].label}  ${TOOLS[t].key.toUpperCase()}${t === 'lasso' ? ' / Mayús+V' : ''}`.trim(), html: ICONS[t], onclick: () => this.editor.setTool(t) });
        els.push(b);
      }
    });
    els.push(h('div', { class: 'tsep' }), this.buildSwatch());
    this.toolbarEl.replaceChildren(...els);
    this.updateSwatch();
  }

  /**
   * Relleno y trazo, como en Illustrator: cada cuadro abre su selector de
   * color (el input va encima, transparente, para que funcione también en
   * iPad); el que está al frente es el que afectan X, / y el menú.
   */
  buildSwatch() {
    const chip = (kind) => {
      const input = h('input', { type: 'color', class: 'sw-input', 'aria-label': kind === 'fill' ? 'Color de relleno' : 'Color de trazo' });
      input.addEventListener('pointerdown', () => this.setSwatchFront(kind));
      input.addEventListener('input', () => this.editStyle({ [kind]: input.value }, false));
      input.addEventListener('change', () => this.editStyle({ [kind]: input.value }, true));
      const el = h('div', { class: `sw-chip sw-${kind}`, 'data-tip': kind === 'fill' ? 'Relleno (X alterna)' : 'Trazo (X alterna)' }, h('div', { class: 'sw-paint' }), input);
      el.input = input;
      return el;
    };
    this.swFill = chip('fill');
    this.swStroke = chip('stroke');
    const mini = (label, tip, f) => h('button', { class: 'sw-mini', 'data-tip': tip, 'aria-label': tip, onclick: f }, label);
    this.swatch = h(
      'div',
      { class: 'swatch' },
      h('div', { class: 'sw-chips' }, this.swFill, this.swStroke),
      h(
        'div',
        { class: 'sw-row' },
        mini('◩', 'Predeterminado  D', () => this.defaultColors()),
        mini('⇄', 'Intercambiar  Mayús+X', () => this.swapColors()),
        mini('⌀', 'Activar / quitar (el cuadro del frente)  /', () => this.noneColor()),
        (this.swGrad = h('button', { class: 'sw-mini sw-grad', 'data-tip': 'Relleno con degradado (arrastra sus colores y ángulo sobre el dibujo)', 'aria-label': 'Relleno con degradado', onclick: () => this.gradientColor() })),
      ),
    );
    this.setSwatchFront(this.swatchFront);
    return this.swatch;
  }

  setSwatchFront(kind) {
    this.swatchFront = kind;
    this.swatch?.classList.toggle('fill-front', kind === 'fill');
  }

  shownStyle() {
    const sel = this.editor.selectedShapes();
    let target = null;
    for (const s of sel) walkShapes([s], (x) => {
      if (!target && x.style) target = x;
    });
    return target?.style || this.currentStyle;
  }

  defaultColors() {
    this.editStyle({ fill: 'none', stroke: '#000000', strokeWidth: 0.35, strokeOpacity: 1 }, true);
    this.message('Predeterminado: sin relleno, trazo negro 0,35 mm');
  }

  /** Intercambia relleno y trazo en cada objeto seleccionado (cada uno con sus propios colores y opacidades). */
  swapColors() {
    this.editStyle(swapStyle, true);
    this.updateSwatch();
  }

  /** Activa o quita el relleno o el trazo (el cuadro que está al frente). */
  noneColor() {
    const k = this.swatchFront;
    const on = isPainted(this.shownStyle()[k]);
    this.setPaint(k, !on);
  }

  /** Activa (recuperando el último color) o quita el relleno o el trazo de lo seleccionado, objeto por objeto. */
  setPaint(kind, on) {
    this.editStyle((st) => paintPatch(st, kind, on), true);
    this.updateSwatch();
  }

  /** Activa o quita el relleno degradado de lo seleccionado (o del próximo dibujo). */
  gradientColor() {
    const st = { ...defaultStyle(), ...this.shownStyle() };
    if (st.fillType === 'linear' || st.fillType === 'radial') {
      this.editStyle({ fillType: 'solid' }, true);
      return;
    }
    const base = st.fill && st.fill !== 'none' ? st.fill : st.lastFill || '#86efac';
    this.editStyle({ fill: base, fillType: 'linear', gradient: { angle: 0, stops: [[0, base, 1], [1, '#ffffff', 1]] } }, true);
    this.setSwatchFront('fill');
    this.message('Degradado: arrastra sus colores y el ángulo sobre el dibujo');
  }

  updateSwatch() {
    if (!this.swatch) return;
    const st = this.shownStyle();
    this.swGrad?.classList.toggle('on', st.fillType === 'linear' || st.fillType === 'radial');
    const paint = (chip, color) => {
      const none = !color || color === 'none';
      chip.classList.toggle('none', none);
      chip.firstChild.style.setProperty('--c', none ? 'transparent' : color);
      if (!none && /^#[0-9a-f]{6}$/i.test(color)) chip.input.value = color;
    };
    paint(this.swFill, st.fill);
    paint(this.swStroke, st.stroke);
  }

  /* ------------------------------------------------ barra de propiedades */

  /** Barra de control (como la de Illustrator): trazo, grosor, tipo, relleno y opacidad a mano. */
  renderPropbar() {
    const bar = document.getElementById('propbar');
    if (!bar || bar.contains(document.activeElement) || popSliderOpen('pb')) return;
    const ed = this.editor;
    const sel = ed.selectedShapes();
    const st = { ...defaultStyle(), ...this.shownStyle() };
    const text = sel.length === 1 && sel[0].type === 'text' ? sel[0] : null;
    const items = [];
    const lbl = (t) => h('span', { class: 'pb-l' }, t);
    const colorIn = (kind) => {
      const has = st[kind] && st[kind] !== 'none';
      const i = h('input', { type: 'color', value: has && /^#[0-9a-f]{6}$/i.test(st[kind]) ? st[kind] : kind === 'fill' ? '#86efac' : '#000000' });
      i.addEventListener('input', () => this.editStyle({ [kind]: i.value }, false));
      i.addEventListener('change', () => this.editStyle({ [kind]: i.value }, true));
      const wrap = h('label', { class: `pb-color${has ? '' : ' none'}`, 'data-tip': kind === 'fill' ? 'Color de relleno' : 'Color de trazo' }, i);
      const off = h('button', { class: `pb-btn${has ? '' : ' on'}`, 'data-tip': has ? 'Quitar' : 'Activar', onclick: () => this.setPaint(kind, !has) }, '⌀');
      return [wrap, off];
    };
    items.push(h('span', { class: 'pb-head' }, sel.length ? `${sel.length} sel.` : 'Nuevo'));
    // una imagen (objeto, o capa de imagen elegida en el lienzo): opacidad, recorte y vínculo
    const imgId = sel.length === 1 && sel[0].type === 'image' ? sel[0].id : !sel.length && ed.tool === 'select' ? ed.imageSel : null;
    if (imgId && this.imageTarget(imgId)) {
      this.imagePropbar(bar, imgId, items);
      return;
    }
    // solo textos seleccionados: opciones de texto en lugar de trazo/relleno
    if (sel.length && sel.every((s) => s.type === 'text')) {
      this.textPropbar(bar, sel, items, st);
      return;
    }
    // con el lápiz (o un trazo libre seleccionado) el suavizado va primero: es lo que se está ajustando
    const smooth = this.smoothControl();
    if (smooth) items.push(...smooth, h('span', { class: 'pb-sep' }));
    items.push(lbl('Trazo'), ...colorIn('stroke'));
    const w = h('input', { type: 'number', class: 'pb-num', min: 0, step: 0.05, value: Number(st.strokeWidth || 0).toFixed(2), 'data-tip': 'Grosor del trazo (mm en el papel)' });
    w.addEventListener('change', () => {
      const v = Number(String(w.value).replace(',', '.'));
      if (Number.isFinite(v) && v >= 0) this.editStyle({ strokeWidth: v }, true);
    });
    const widths = h('select', { class: 'pb-sel pb-w', 'data-tip': 'Grosores frecuentes', onchange: (e) => e.target.value && this.editStyle({ strokeWidth: Number(e.target.value) }, true) }, h('option', { value: '' }, '▾'), ...[0.1, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2, 3, 5, 8, 12, 20, 30].map((v) => h('option', { value: v }, `${v} mm`)));
    // tocar el número abre un deslizador: se ve el cambio en vivo y queda un solo deshacer
    const reRender = () => setTimeout(() => this.renderPropbar(), 0);
    popSlider(w, { min: 0.05, max: 30, step: 0.01, log: true, get: () => Number(st.strokeWidth) || 0.35, fmt: (v) => v.toFixed(2), oninput: (v) => this.editStyle({ strokeWidth: v }, false), onchange: (v) => this.editStyle({ strokeWidth: v }, true), onclose: reRender, cls: 'pb' });
    items.push(w, h('span', { class: 'pb-u' }, 'mm'), widths);
    const dash = h('select', { class: 'pb-sel', 'data-tip': 'Tipo de línea', onchange: (e) => this.editStyle({ dash: e.target.value }, true) }, ...Object.entries(DASHES).map(([k, d]) => h('option', { value: k, selected: (st.dash || 'solid') === k }, d.label)));
    items.push(dash, h('span', { class: 'pb-sep' }));
    items.push(lbl('Relleno'), ...colorIn('fill'));
    const op = h('input', { type: 'number', class: 'pb-num pb-pct', min: 0, max: 100, step: 5, value: Math.round((st.opacity ?? 1) * 100), 'data-tip': 'Opacidad del objeto (%)' });
    op.addEventListener('change', () => {
      const v = Math.max(0, Math.min(100, Number(op.value)));
      if (Number.isFinite(v)) this.editStyle({ opacity: v / 100 }, true);
    });
    popSlider(op, { min: 0, max: 100, step: 1, get: () => Math.round((st.opacity ?? 1) * 100), oninput: (v) => this.editStyle({ opacity: v / 100 }, false), onchange: (v) => this.editStyle({ opacity: v / 100 }, true), onclose: reRender, cls: 'pb' });
    items.push(h('span', { class: 'pb-sep' }), lbl('Opac.'), op, h('span', { class: 'pb-u' }, '%'));
    if (text) {
      const fs = h('input', { type: 'number', class: 'pb-num', min: 0.5, step: 0.5, value: text.fontSize, 'data-tip': 'Tamaño de letra (pt a la escala de referencia)' });
      fs.addEventListener('change', () => {
        const v = Number(fs.value);
        if (v > 0) this.history.commit(mapShapes(this.history.doc, [text.id], (x) => ({ ...x, fontSize: v })));
      });
      const fsBase = this.history.doc;
      const setFs = (v, final) => {
        const next = mapShapes(fsBase, [text.id], (x) => ({ ...x, fontSize: v }));
        if (!final) {
          if (!this.history.anchor) this.history.begin();
          this.history.preview(next);
        } else if (this.history.anchor) {
          this.history.preview(next);
          this.history.end();
        } else this.history.commit(next);
      };
      popSlider(fs, { min: 1, max: 96, step: 0.5, log: true, get: () => text.fontSize, oninput: (v) => setFs(v, false), onchange: (v) => setFs(v, true), onclose: reRender, cls: 'pb' });
      items.push(h('span', { class: 'pb-sep' }), lbl('Letra'), fs, h('span', { class: 'pb-u' }, 'pt'));
    }
    items.push(
      h('span', { class: 'pb-sep' }),
      h('button', { class: 'pb-btn pb-more', 'data-tip': 'Todo el estilo  Ctrl+F10', onclick: () => this.showPanel('style') }, 'Estilo…'),
      h('button', { class: 'pb-btn pb-more', 'data-tip': 'Tramas, fallas y tipos de línea geológicos', onclick: () => this.showPanel('geology') }, 'Geología…'),
    );
    bar.replaceChildren(...items);
  }

  /** Barra superior para una selección que son solo textos. */
  /** Barra de arriba con una imagen seleccionada: su nombre, recorte y vínculo (en la pestaña Imagen). */
  imagePropbar(bar, id, items) {
    const t = this.imageTarget(id);
    const open = () => {
      this.panels.show('image');
      document.getElementById('app').classList.remove('panel-hidden');
    };
    const c = t.crop;
    items[0].textContent = t.kind === 'shape' ? 'Imagen' : 'Capa imagen';
    items.push(h('span', { class: 'pb-l' }, t.name || 'imagen'), h('span', { class: 'pb-sep' }));
    if (t.kind === 'shape') {
      const opv = Math.round((t.shape.style?.opacity ?? 1) * 100);
      const op = h('input', { type: 'number', class: 'pb-num pb-pct', min: 0, max: 100, step: 5, value: opv, 'data-tip': 'Opacidad de la imagen (%)' });
      op.addEventListener('change', () => {
        const v = Math.max(0, Math.min(100, Number(op.value)));
        if (Number.isFinite(v)) this.editStyle({ opacity: v / 100 }, true);
      });
      popSlider(op, { min: 0, max: 100, step: 1, get: () => Number(op.value) || opv, oninput: (v) => this.editStyle({ opacity: v / 100 }, false), onchange: (v) => this.editStyle({ opacity: v / 100 }, true), onclose: () => setTimeout(() => this.renderPropbar(), 0), cls: 'pb' });
      items.push(h('span', { class: 'pb-l' }, 'Opac.'), op, h('span', { class: 'pb-u' }, '%'), h('span', { class: 'pb-sep' }));
    }
    items.push(
      (() => {
        const on = this.editor.cropTarget === id;
        return h(
          'button',
          {
            class: `pb-btn pb-wide${on || c ? ' pb-on' : ''}`,
            'data-tip': on ? 'Terminar el recorte (Enter)' : 'Recortar arrastrando las asas de las esquinas y los lados de la imagen',
            onclick: () => {
              this.editor.setCrop(on ? null : id);
              this.renderPropbar();
            },
          },
          on ? '✓ Listo' : '✂ Recortar',
        );
      })(),
      h('button', { class: 'pb-btn', 'data-tip': 'Recorte por porcentajes (pestaña Imagen)', onclick: open }, '%…'),
      h('button', { class: 'pb-btn pb-wide', 'data-tip': t.link ? `Cargar la última versión de ${t.link.name}` : 'Sin archivo vinculado: elegir uno', onclick: () => (t.link ? this.refreshImageLink(id) : this.replaceImageFile(id)) }, t.link ? '⟳ Actualizar vínculo' : '⟳ Vincular archivo…'),
      h('button', { class: 'pb-btn pb-wide', 'data-tip': 'Reemplazar por otro archivo', onclick: () => this.replaceImageFile(id) }, 'Reemplazar…'),
      h('span', { class: 'pb-sep' }),
      h(
        'button',
        {
          class: 'pb-btn pb-wide pb-danger',
          'data-tip': 'Eliminar la imagen (Supr). Se deshace con Ctrl+Z',
          onclick: () => {
            this.editor.cropTarget = null;
            if (this.editor.deleteSelection()) this.renderPropbar();
          },
        },
        '🗑 Eliminar',
      ),
    );
    bar.replaceChildren(...items);
  }

  textPropbar(bar, texts, items, st) {
    const t = texts[0];
    const ids = texts.map((x) => x.id);
    const lbl = (x) => h('span', { class: 'pb-l' }, x);
    const set = (patch, final = true) => {
      if (!final && !this.history.anchor) this.history.begin();
      const base = this.history.anchor || this.history.doc;
      const next = mapShapes(base, ids, (x) => ({ ...x, ...patch }));
      if (final) {
        if (this.history.anchor) {
          this.history.preview(next);
          this.history.end();
        } else this.history.commit(next);
      } else this.history.preview(next);
    };
    const reRender = () => setTimeout(() => this.renderPropbar(), 0);
    const font = h('select', { class: 'pb-sel', 'data-tip': 'Fuente', onchange: (e) => set({ fontFamily: e.target.value }) }, ...Object.entries({ ...FONTS, ...(FONTS[t.fontFamily] ? {} : { [t.fontFamily]: t.fontFamily }) }).map(([k, label]) => h('option', { value: k, selected: t.fontFamily === k }, label)));
    const fs = h('input', { type: 'number', class: 'pb-num', min: 0.5, step: 0.5, value: t.fontSize, 'data-tip': 'Tamaño de letra (pt a la escala de referencia)' });
    fs.addEventListener('change', () => Number(fs.value) > 0 && set({ fontSize: Number(fs.value) }));
    popSlider(fs, { min: 1, max: 96, step: 0.5, log: true, get: () => t.fontSize, oninput: (v) => set({ fontSize: v }, false), onchange: (v) => set({ fontSize: v }), onclose: reRender, cls: 'pb' });
    const tog = (label, tip, on, patch, style = '') => h('button', { class: `pb-btn${on ? ' on' : ''}`, 'data-tip': tip, style, onclick: () => set(patch) }, label);
    const align = (id, label, tip) => tog(label, tip, alignOf(t) === id, { align: id, anchor: id === 'center' ? 'middle' : id === 'right' ? 'end' : 'start' });
    const col = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(st.fill) ? st.fill : '#111827' });
    col.addEventListener('input', () => this.editStyle({ fill: col.value }, false));
    col.addEventListener('change', () => this.editStyle({ fill: col.value }, true));
    const rot = h('input', { type: 'number', class: 'pb-num', step: 5, value: Math.round(t.rotation || 0), 'data-tip': 'Rotación (°)' });
    rot.addEventListener('change', () => Number.isFinite(Number(rot.value)) && set({ rotation: Number(rot.value) }));
    const hc = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(t.haloColor) ? t.haloColor : '#ffffff' });
    hc.addEventListener('input', () => set({ haloColor: hc.value }, false));
    hc.addEventListener('change', () => set({ haloColor: hc.value }));
    items.push(
      lbl('Fuente'), font, fs, h('span', { class: 'pb-u' }, 'pt'),
      tog('N', 'Negrita', t.fontWeight >= 600, { fontWeight: t.fontWeight >= 600 ? 400 : 700 }, 'font-weight:700'),
      tog('K', 'Cursiva', !!t.italic, { italic: !t.italic }, 'font-style:italic'),
      h('span', { class: 'pb-sep' }), lbl('Color'), h('label', { class: 'pb-color', 'data-tip': 'Color de la letra' }, col),
      h('span', { class: 'pb-sep' }), align('left', '⬅', 'Izquierda'), align('center', '↔', 'Centro'), align('right', '➡', 'Derecha'),
      h('span', { class: 'pb-sep' }), lbl('Rot.'), rot,
      h('span', { class: 'pb-sep' }), tog('Halo', 'Halo alrededor de las letras', !!t.halo, { halo: !t.halo }), h('label', { class: 'pb-color', 'data-tip': 'Color del halo' }, hc),
      h('span', { class: 'pb-sep' }),
      h('button', { class: 'pb-btn pb-more', 'data-tip': 'Todo el estilo del texto  Ctrl+F10', onclick: () => this.showPanel('style') }, 'Texto…'),
    );
    bar.replaceChildren(...items);
  }

  buildTopbar() {
    const $ = (id) => document.getElementById(id);
    $('btn-undo').onclick = () => this.history.undo();
    // celular: deshacer / rehacer junto al pulgar; con un trazo a medio dibujar, deshace su último vértice
    $('btn-undo-m').onclick = () => (this.editor.draft ? this.editor.undoDraftNode() : this.history.undo());
    $('btn-redo-m').onclick = () => this.history.redo();
    this.setupSheet();
    $('btn-save').onclick = () => this.saveProject().catch((err) => this.message(`Error: ${err.message}`, 6000));
    $('btn-redo').onclick = () => this.history.redo();
    $('btn-snap').onclick = () => this.saveSettings({ snap: !this.settings.snap });
    $('btn-trace').onclick = () => this.saveSettings({ trace: !this.settings.trace });
    $('btn-joined').onclick = () => this.saveSettings({ moveJoined: !this.settings.moveJoined });
    $('btn-guides').onclick = () => {
      this.saveSettings({ guides: this.settings.guides === false });
      this.editor.guides = null;
      this.editor.changed();
    };
    $('btn-finger').onclick = () => this.saveSettings({ fingerDraws: !this.settings.fingerDraws });
    $('btn-redraw').onclick = () => {
      const n = this.raster.redrawHillshades(this.history.doc.layers);
      if (n) this.message('Recalculando relieve para la vista actual…', 2500);
    };
    $('btn-mode-canvas').onclick = () => this.setMode('canvas');
    $('btn-mode-gis').onclick = () => this.setMode('gis');
    $('btn-google').onclick = () => this.configureDrive();
    this.updateGoogleButton();
    $('btn-panel').onclick = () => this.togglePanel();
    $('btn-help').onclick = () => this.toggleHelp();
    $('btn-north').onclick = () => this.view.resetRotation();
    if (window.innerWidth < 900 || isPhone()) document.getElementById('app').classList.add('panel-hidden');
    this.scaleInput = $('in-scale');
    this.scaleInput.addEventListener('change', () => {
      const v = Number(this.scaleInput.value.replace(/[.\s]/g, '').replace(',', '.'));
      if (!(v > 0)) return;
      if (this.mode === 'gis') this.view.setScale(v);
      else this.view.setScale(this.history.doc.refScale / (v / 100));
    });
    // deslizador de zoom (Canvas, %) o de escala (GIS, 1:N), logarítmico
    const zoomTo = (v) => (this.mode === 'gis' ? this.view.setScale(v) : this.view.setScale(this.history.doc.refScale / (v / 100)));
    popSlider(this.scaleInput, {
      min: () => (this.mode === 'gis' ? 100 : 5),
      max: () => (this.mode === 'gis' ? 1e7 : 3200),
      log: true,
      get: () => (this.mode === 'gis' ? this.view.scale : (this.history.doc.refScale / this.view.scale) * 100),
      fmt: (v) => (this.mode === 'gis' ? Math.round(v).toLocaleString('es-CL') : String(Math.round(v))),
      oninput: zoomTo,
    });
    // menús desplegables de la barra: Archivo, Importar, Exportar, Geometría, Selección y Opciones (engranaje)
    const menus = [
      ['btn-file', 'menu-file', () => this.fileMenuItems()],
      ['btn-import', 'menu-import', () => this.importMenuItems()],
      ['btn-export', 'menu-export', () => this.exportMenuItems()],
      ['btn-geom', 'menu-geom', () => this.geomMenuItems()],
      ['btn-select', 'menu-select', () => this.selectMenuItems()],
      ['btn-settings', 'menu-settings', () => this.settingsMenuItems()],
    ].map(([b, m, items]) => ({ btn: $(b), menu: $(m), items }));
    for (const m of menus) {
      m.btn.onclick = (e) => {
        e.stopPropagation();
        if (!m.menu.hidden) {
          m.menu.hidden = true;
          return;
        }
        for (const o of menus) o.menu.hidden = true;
        const r = e.currentTarget.getBoundingClientRect();
        m.menu.replaceChildren(...m.items());
        m.menu.style.top = `${r.bottom + 4}px`;
        // se mide en x = 0 (un fixed pegado al borde se angosta) y no se deja salir por la derecha (el engranaje está al final de la barra)
        m.menu.style.left = '0px';
        m.menu.hidden = false;
        const w = m.menu.offsetWidth;
        m.menu.style.left = `${Math.max(6, Math.min(r.left, window.innerWidth - w - 6))}px`;
      };
    }
    document.addEventListener('pointerdown', (e) => {
      for (const m of menus) if (!m.menu.hidden && !m.menu.contains(e.target) && !m.btn.contains(e.target)) m.menu.hidden = true;
    });
    this.viewport.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = this.viewport.getBoundingClientRect();
      this.updateCoords(this.view.toWorld(...this.view.hostToStage(e.clientX - r.left, e.clientY - r.top)));
    });
    this.syncToggles();
    initLang($('btn-lang'), () => this.message('No se pudo cargar el otro idioma'));
    // la lámina se compone como texto: hay que rehacerla
    document.addEventListener('langchange', () => this.layout?.schedule?.(0));
    // notas largas: dos líneas, y completas al tocarlas (`.hint` en styles.css)
    document.addEventListener('click', (e) => {
      if (!e.target.closest('a, button, input, select')) e.target.closest('.hint')?.classList.toggle('open');
    });
  }

  /** Botón de menú: cierra el menú que lo contiene y ejecuta la acción. */
  menuItem(label, f) {
    return h(
      'button',
      {
        onclick: (e) => {
          e.currentTarget.closest('.menu')?.setAttribute('hidden', '');
          Promise.resolve(f()).catch((err) => this.message(`Error: ${err.message}`, 6000));
        },
      },
      label,
    );
  }

  /** Archivo: el proyecto (nuevo, abrir, guardar). */
  fileMenuItems() {
    const item = (label, f) => this.menuItem(label, f);
    return [
      h('div', { class: 'mh' }, 'Proyecto'),
      item('Nuevo', async () => {
        if (!(await askConfirm('Se empieza un dibujo vacío. El actual queda en Archivo → Abrir reciente (y se puede recuperar con Ctrl+Z).', { title: 'Dibujo nuevo', ok: 'Empezar' }))) return;
        await this.flushSave();
        this.fileHandle = null;
        this.history.commit(newDocument());
        if (this.mode !== 'gis') {
          this.applyCanvasDefaults();
          this.fitCanvas();
        }
      }),
      item('Abrir proyecto (.gisdrawer)…', () => this.openProject()),
      item('Abrir reciente…', () => this.openRecent()),
      h('div', { class: 'mh' }, 'Guardar'),
      item(`Guardar proyecto${this.fileHandle ? ` en ${this.fileHandle.name}` : ' (.gisdrawer, con imágenes incrustadas)'}   Ctrl+S`, () => this.saveProject()),
      item('Guardar proyecto como…   Ctrl+Mayús+S', () => this.saveProject({ as: true })),
      h('div', { class: 'mh' }, 'Google Drive'),
      item('Abrir desde Google Drive…', () => this.importFromDrive()),
      item(this.history.doc.driveFileId ? `Guardar en Google Drive (actualiza ${this.history.doc.fileName || 'el archivo'})   Ctrl+S+D` : 'Guardar en Google Drive (elegir carpeta)…   Ctrl+S+D', () => this.saveToDrive()),
      item('Guardar en Google Drive en otra carpeta…', () => this.saveToDrive({ choose: true })),
    ];
  }

  /** Importar: capas, imágenes, estilos y dibujos de otros programas. */
  importMenuItems() {
    const item = (label, f) => this.menuItem(label, f);
    const gis = this.mode === 'gis';
    return [
      gis && h('div', { class: 'mh' }, 'Datos GIS'),
      gis && item('GeoPackage (.gpkg)…', () => this.importGpkg()),
      gis && item('GeoJSON…', () => this.importGeoJSON()),
      gis && item('Proyecto FieldDraw (.fdproj.json / .zip / GeoJSON)…', () => this.importFieldDraw()),
      gis && item('Estilo QGIS (.qml / .qlr) a la capa activa…', () => this.applyQmlToLayer(this.history.doc.activeLayerId)),
      gis && h('div', { class: 'mh' }, 'Rásters'),
      gis && item('GeoTIFF / ASCII grid de elevación…', () => this.importDemForLayer(null)),
      gis && item('GeoTIFF imagen (orto, mapa escaneado)…', () => this.importImage()),
      gis && item('Georreferenciar imagen (JPG/PNG/TIFF)…', () => this.startGeoref()),
      h('div', { class: 'mh' }, 'Georreferenciar'),
      item('Georreferenciar capas dibujadas (vectores e imágenes)…', () => this.startVectorGeoref()),
      h('div', { class: 'mh' }, 'Dibujo'),
      item('Illustrator (.ai, .svg) / PDF vectorial, una capa por capa…', () => this.importSvgFile()),
      !gis && item('Imagen (PNG / JPG) como capa de imagen…', () => this.importPlainImage()),
      h('div', { class: 'mh' }, 'Google Drive'),
      item('Desde Google Drive…', () => this.importFromDrive({ all: true })),
    ].filter(Boolean);
  }

  /**
   * Exportar: una entrada por tipo de archivo; lo que cambia (área, formato,
   * resolución, capas) se elige en su diálogo. El destino (dispositivo o
   * Drive) está en ⚙ Opciones.
   */
  exportMenuItems() {
    const item = (label, f) => this.menuItem(label, f);
    const gis = this.mode === 'gis';
    return [
      h('div', { class: 'mh' }, 'Illustrator / SVG'),
      item('SVG de lo que se ve en pantalla (Illustrator, por capas)', () => this.exportView()),
      item('Illustrator o SVG: vista, hoja o todo, con opciones…', () => this.exportVectorDialog()),
      h('div', { class: 'mh' }, 'Lámina e imagen'),
      item('Lámina del layout (PDF, SVG, Illustrator, PNG, JPG)…', () => this.showLayoutExport()),
      item('Imagen (PNG, JPG, TIFF, WebP): vista, hoja o todo…', () => this.exportImageDialog()),
      gis && h('div', { class: 'mh' }, 'QGIS / SIG'),
      gis && item('GeoPackage con estilo QGIS (todo, grupo o capas; .qlr)…', () => this.exportGpkgDialog()),
      gis && item('GeoJSON de la capa activa (WGS84 o UTM 19S)…', () => this.exportGeoJSONDialog()),
      gis && item('Estilo QGIS (.qml) de la capa activa', () => this.exportQML()),
      gis && item('GeoTIFF georreferenciado de una imagen o relieve…', () => this.exportGeoTIFFDialog()),
    ].filter(Boolean);
  }

  /** Panel Layout, en su sección Exportar (todos los formatos de la lámina). */
  showLayoutExport() {
    this.showPanel('layout');
    requestAnimationFrame(() => document.getElementById('layout-export')?.scrollIntoView({ block: 'start' }));
  }

  /** Engranaje: opciones del programa, vista y ayuda. */
  settingsMenuItems() {
    const item = (label, f) => this.menuItem(label, f);
    const gis = this.mode === 'gis';
    return [
      h('div', { class: 'mh' }, 'Opciones'),
      item(`Idioma: ${lang() === 'es' ? 'español → English' : 'inglés → español'}`, () => setLang(lang() === 'es' ? 'en' : 'es')),
      item(`Modo: ${MODES[this.mode]} → cambiar a ${this.mode === 'gis' ? MODES.canvas : MODES.gis}`, () => this.setMode(this.mode === 'gis' ? 'canvas' : 'gis')),
      item(`Rueda del mouse: ${this.settings.wheelMode === 'pan' ? 'desplaza (Ctrl/Alt = zoom) → cambiar a zoom' : 'zoom → cambiar a desplazar'}`, () => {
        this.saveSettings({ wheelMode: this.settings.wheelMode === 'pan' ? 'zoom' : 'pan' });
        this.message(`Rueda del mouse: ${this.settings.wheelMode === 'pan' ? 'desplaza el mapa' : 'zoom'}`);
      }),
      item(`Deshacer con 2 dedos / rehacer con 3: ${this.settings.gestureTaps === 'single' ? 'un toque → cambiar a dos' : 'dos toques → cambiar a uno'}`, () => {
        this.saveSettings({ gestureTaps: this.settings.gestureTaps === 'single' ? 'double' : 'single' });
        this.message(`Gestos de tablet: ${this.settings.gestureTaps === 'single' ? 'un toque' : 'dos toques seguidos'}`);
      }),
      item(`Destino de las exportaciones: ${EXPORT_TARGETS[this.settings.exportTarget] || EXPORT_TARGETS.device} → cambiar`, () => this.cycleExportTarget()),
      this.settings.exportTarget && this.settings.exportTarget !== 'device' && item(`Carpeta de Drive para exportar: ${this.settings.exportDriveFolder?.name || '(sin elegir)'}…`, () => this.pickExportFolder()),
      item('Cuenta de Google y Drive…', () => this.configureDrive()),
      h('div', { class: 'mh' }, 'Vista'),
      gis && item('Ir a coordenadas…', () => this.gotoCoords()),
      item('Zoom a todo el dibujo   Ctrl+0', () => this.zoomToShapes(allTopShapes(this.history.doc).map((x) => x.shape))),
      h('div', { class: 'mh' }, 'Ayuda'),
      item(`Atajos, gestos y versión (${APP_VERSION})…`, () => this.toggleHelp(true)),
      item('Acerca de la app…', () => {
        this.toggleHelp(true);
        document.getElementById('about')?.scrollIntoView({ block: 'start' });
      }),
    ].filter(Boolean);
  }

  get mode() {
    return modeOf(this.settings);
  }

  /**
   * Canvas / GIS. El modo no toca el proyecto: solo decide qué se muestra
   * (mapa base y relieve, coordenadas, pestañas y menús GIS).
   */
  setMode(mode, { silent = false } = {}) {
    mode = mode === 'gis' ? 'gis' : 'canvas';
    const before = this.mode;
    if (mode !== before) {
      // cada modo recuerda su vista: GIS donde se estaba trabajando, Canvas la hoja
      this.modeViews = { ...this.modeViews, [before]: { cx: this.view.cx, cy: this.view.cy, mpp: this.view.mpp } };
      this.saveSettings({ mode });
    }
    this.applyMode();
    if (mode !== before) {
      const v = this.modeViews?.[mode];
      if (v) Object.assign(this.view, v), this.view.emit();
      else if (mode === 'canvas') this.fitCanvas();
    }
    if (!silent) this.message(mode === 'gis' ? 'Modo GIS: mapa base, relieve, coordenadas y formatos GIS' : 'Modo Canvas: solo dibujo', 3500);
  }

  applyMode() {
    const gis = this.mode === 'gis';
    document.getElementById('app').classList.toggle('mode-gis', gis);
    document.getElementById('app').classList.toggle('mode-canvas', !gis);
    document.getElementById('btn-mode-canvas')?.classList.toggle('on', !gis);
    document.getElementById('btn-mode-gis')?.classList.toggle('on', gis);
    if ((!gis && GIS_TABS.includes(this.panels.tab)) || (gis && CANVAS_TABS.includes(this.panels.tab))) this.panels.tab = 'layers';
    this.panels.renderTabs();
    this.panels.render();
    this.panels.onShow?.(this.panels.tab);
    this.updateRedraw();
    this.updateAttribution();
    this.updateScaleBox();
    this.updatePage();
    if (this.layout) this.layout.schedule?.();
    for (const st of this.raster.state.values()) st.key = '';
    this.renderer.request({ settled: true });
  }

  syncToggles() {
    const set = (id, on) => document.getElementById(id)?.classList.toggle('on', !!on);
    set('btn-snap', this.settings.snap);
    set('btn-trace', this.settings.trace);
    set('btn-joined', this.settings.moveJoined !== false);
    set('btn-guides', this.settings.guides !== false);
    set('btn-finger', this.settings.fingerDraws);
  }

  updateUndo() {
    const $ = (id) => document.getElementById(id);
    const { past, future } = this.history;
    $('btn-undo').disabled = !past.length;
    $('btn-undo-m').disabled = !past.length && !this.editor.draft;
    $('btn-redo').disabled = $('btn-redo-m').disabled = !future.length;
  }

  updateAttribution() {
    const src = new Set();
    for (const l of this.history.doc.layers) {
      if (!l.visible || (this.mode !== 'gis' && (l.kind === 'basemap' || l.kind === 'hillshade'))) continue;
      if (l.kind === 'basemap') src.add(BASEMAPS[l.settings.source]?.attribution);
      if (l.kind === 'hillshade') src.add(l.settings.source === 'terrarium' ? 'DEM: Terrarium/AWS (SRTM, GMTED, ETOPO1)' : l.settings.source === 'opentopo' ? `DEM: ${l.settings.demtype} vía OpenTopography` : 'DEM: archivo');
    }
    document.getElementById('attribution').textContent = [...src].filter(Boolean).join(' · ');
  }

  updateCoords(wp) {
    if (this.mode !== 'gis') return;
    const [lon, lat] = toLonLat(wp[0], wp[1]);
    const z = this.raster.elevationAt(wp[0], wp[1]);
    document.getElementById('coords').innerHTML = `${formatDMS(lat, true)} ${formatDMS(lon, false)}<br>${Math.round(wp[0])} E ${Math.round(wp[1])} N${z != null ? ` · ${Math.round(z)} m` : ''}`;
  }

  /**
   * Celular (sin teclado ni clic derecho): lo más usado primero, a la vista. «Pegar» está siempre,
   * porque lo copiado en otra app (una foto, un texto) no se sabe hasta leer el portapapeles.
   */
  phoneClipActions(b) {
    const ed = this.editor;
    const paste = b('Pegar', () => this.paste(false).catch((err) => this.message(`Pegar: ${err.message}`, 6000)));
    if (!ed.selection.size) return [paste];
    return [b('Copiar', () => this.copy()), paste, b('Duplicar', () => ed.duplicate()), b('Eliminar', () => ed.deleteSelection()), b('Cortar', () => this.cut())];
  }

  /** Duplicar, cortar, copiar, orden y pegar: lo que se hace con la selección (selección y nodos). */
  selectionActions(items, b, { duplicate = true, clip = true } = {}) {
    const ed = this.editor;
    if (ed.selection.size) {
      items.push(
        this.canSimplify() ? b('Simplificar', () => this.simplifyDialog().catch((err) => this.message(`Error: ${err.message}`, 6000))) : null,
        duplicate && clip ? b('Duplicar', () => ed.duplicate()) : null,
        clip ? b('Cortar', () => this.cut()) : null,
        clip ? b('Copiar', () => this.copy()) : null,
        b('Al frente', () => this.history.commit(arrange(this.history.doc, ed.selection, 'front'))),
        b('Al fondo', () => this.history.commit(arrange(this.history.doc, ed.selection, 'back'))),
        clip ? b('Eliminar', () => ed.deleteSelection()) : null,
      );
    }
    for (let i = items.length - 1; i >= 0; i--) if (!items[i]) items.splice(i, 1);
    if (ed.selection.size >= 2) items.push(...this.alignIcons());
    if (this.clipboard.length && clip) items.push(b('Pegar', () => this.paste(false)));
    if (this.clipboard.length) items.push(b('Pegar en el lugar', () => this.paste(true)));
  }

  /**
   * Alinear (≥ 2 objetos) y distribuir (≥ 3) como iconos de la barra flotante. Alinean a la caja de la
   * selección; «distribuir» reparte centros o espacios entre los dos extremos.
   */
  alignIcons() {
    const ed = this.editor;
    const n = ed.selection.size;
    const run = (f) => () => {
      const next = f(this.history.doc, ed.selection, ed.est());
      if (next !== this.history.doc) this.history.commit(next);
    };
    const ib = (key, tip, f, min = 2) => {
      const el = h('button', { class: 'ico', title: tip, 'data-tip': tip, 'aria-label': tip, html: ALIGN_ICONS[key], onclick: run(f) });
      if (n < min) el.disabled = true;
      return el;
    };
    const sep = () => h('span', { class: 'sep' });
    return [
      sep(),
      ib('left', 'Alinear a la izquierda', (d, ids, est) => align(d, ids, 'left', est)),
      ib('hcenter', 'Centrar horizontalmente', (d, ids, est) => align(d, ids, 'hcenter', est)),
      ib('right', 'Alinear a la derecha', (d, ids, est) => align(d, ids, 'right', est)),
      ib('top', 'Alinear arriba', (d, ids, est) => align(d, ids, 'top', est)),
      ib('vcenter', 'Centrar verticalmente', (d, ids, est) => align(d, ids, 'vcenter', est)),
      ib('bottom', 'Alinear abajo', (d, ids, est) => align(d, ids, 'bottom', est)),
      sep(),
      ib('distHCenters', 'Distribuir centros horizontalmente (3 o más)', (d, ids, est) => distribute(d, ids, 'h', est), 3),
      ib('distVCenters', 'Distribuir centros verticalmente (3 o más)', (d, ids, est) => distribute(d, ids, 'v', est), 3),
      ib('distHSpace', 'Distribuir espacio horizontal igual (3 o más)', (d, ids, est) => distribute(d, ids, 'h', est, { spacing: true }), 3),
      ib('distVSpace', 'Distribuir espacio vertical igual (3 o más)', (d, ids, est) => distribute(d, ids, 'v', est, { spacing: true }), 3),
    ];
  }

  /** Tablet o celular: pantalla táctil (o ya se usó un lápiz). */
  isTouchUI() {
    return this.editor.penSeen || !!window.matchMedia?.('(pointer: coarse)').matches;
  }

  /** ¿Está congelado el nodo activo (el elegido con la herramienta Nodos)? `null` si no hay nodo activo. */
  activeNodeFrozen() {
    const ed = this.editor;
    const a = ed.tool === 'node' ? ed.activeNode : null;
    const shape = a && ed.nodeTarget();
    if (!shape || shape.id !== a.id) return null;
    const nd = ed.ringNodes(shape, a.ring)?.[a.index];
    return nd ? !!ed.frozenAt(nd) : null;
  }

  /** Hay líneas o polígonos editables seleccionados: se puede simplificar. */
  canSimplify() {
    return this.editor.selectedShapes().some((s) => s.type === 'path' && !s.locked);
  }

  updateContextBar() {
    const bar = document.getElementById('contextbar');
    const ed = this.editor;
    // se llama en cada movimiento del puntero: rehacer los botones solo si cambia lo que muestran
    const nodeFrozen = this.activeNodeFrozen();
    const an = ed.tool === 'node' && ed.activeNode ? `${ed.activeNode.id}:${ed.activeNode.ring}:${ed.activeNode.index}:${nodeFrozen}` : '';
    const sig = [ed.tool, !!ed.draft, ed.nodeTarget()?.id, an, ed.selection.size, ed.selection.size ? this.canSimplify() : '', this.clipboard.length, ed.addMode, this.settings.trace, this.settings.insertOnTap, this.settings.moveJoined, this.isTouchUI()].join('|');
    if (sig === this.ctxBarSig) return;
    this.ctxBarSig = sig;
    const touch = this.isTouchUI();
    const b = (label, f, cls = '') => h('button', { class: cls, onclick: f }, label);
    const items = [];
    if (ed.draft) {
      items.push(
        b('Terminar', () => ed.finishDraft(false), 'primary'),
        b('Cerrar forma', () => ed.finishDraft(true)),
        b('Quitar vértice', () => ed.undoDraftNode()),
        b(this.settings.trace ? 'Trace ✓' : 'Trace', () => this.saveSettings({ trace: !this.settings.trace }), this.settings.trace ? 'on' : ''),
        b('Cancelar', () => ed.cancelDraft()),
      );
    } else if (ed.tool === 'node') {
      if (ed.nodeTarget()) {
        items.push(
          b('Borrar nodo', () => ed.deleteActiveNode()),
          b('Esquina / curva', () => ed.activeNode && ed.toggleSmooth(ed.activeNode.id, ed.activeNode.ring, ed.activeNode.index)),
        );
        // con un nodo elegido: dejarlo fijo (Freeze) o liberarlo, según esté
        if (ed.activeNode && nodeFrozen != null) {
          items.push(
            b(nodeFrozen ? 'Unfreeze node' : 'Freeze node', () => {
              ed.freezeNode(ed.activeNode, !nodeFrozen);
              this.updateContextBar();
            }, nodeFrozen ? 'on' : ''),
          );
        }
      }
      items.push(
        b(this.settings.insertOnTap ? 'Insertar al tocar ✓' : 'Insertar al tocar', () => {
          this.saveSettings({ insertOnTap: !this.settings.insertOnTap });
          this.updateContextBar();
        }, this.settings.insertOnTap ? 'on' : ''),
      );
      // en tablet, una barra más despejada: Move Joined sigue en la barra superior y Duplicar en el menú contextual (mantener apretado)
      if (!touch) {
        items.push(b(this.settings.moveJoined !== false ? 'Move Joined ✓' : 'Move Joined', () => {
          this.saveSettings({ moveJoined: this.settings.moveJoined === false });
          this.updateContextBar();
        }, this.settings.moveJoined !== false ? 'on' : ''));
      }
      if (ed.nodeTarget()) {
        if (!touch) items.push(b('Abrir / cerrar', () => ed.toggleClosed()));
        items.push(b('Invertir', () => ed.reverseSelected()));
      }
      this.selectionActions(items, b, { duplicate: !touch });
    } else if (['select', 'lasso'].includes(ed.tool)) {
      if (isPhone()) items.push(...this.phoneClipActions(b));
      items.push(b(ed.addMode ? 'Añadir a selección ✓' : 'Añadir a selección', () => {
        ed.addMode = !ed.addMode;
        this.updateContextBar();
      }, ed.addMode ? 'on' : ''));
      this.selectionActions(items, b, { clip: !isPhone() });
    }
    bar.replaceChildren(...items);
    bar.hidden = !items.length;
  }

  showPanel(tab) {
    document.getElementById('app').classList.remove('panel-hidden');
    this.panels.show(tab);
  }

  /** Celular: el panel es una hoja inferior; su manija la agranda (arriba) o la achica y cierra (abajo). */
  setupSheet() {
    const app = document.getElementById('app');
    const grip = document.getElementById('panel-grip');
    let y0 = null;
    grip.addEventListener('pointerdown', (e) => {
      y0 = e.clientY;
      grip.setPointerCapture?.(e.pointerId);
    });
    grip.addEventListener('pointercancel', () => (y0 = null));
    grip.addEventListener('pointerup', (e) => {
      if (y0 == null) return;
      const dy = e.clientY - y0;
      y0 = null;
      if (Math.abs(dy) < 12) app.classList.toggle('panel-tall');
      else if (dy < 0) app.classList.add('panel-tall');
      else if (app.classList.contains('panel-tall')) app.classList.remove('panel-tall');
      else this.togglePanel();
    });
    // teclado y lectores de pantalla (un toque ya lo atendió pointerup)
    grip.addEventListener('click', (e) => e.detail === 0 && app.classList.toggle('panel-tall'));
  }

  togglePanel() {
    document.getElementById('app').classList.toggle('panel-hidden');
    this.updatePage();
  }

  /* --------------------------------------------------- menú contextual */

  buildContextMenu() {
    this.ctxEl = document.getElementById('ctx-menu');
    document.addEventListener('pointerdown', (e) => {
      // en el lienzo lo cierra el editor (el mismo clic derecho lo abre)
      if (!this.ctxEl.hidden && !this.ctxEl.contains(e.target) && !e.target.closest?.('#input-host')) this.hideContextMenu();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.hideContextMenu();
        this.toggleHelp(false);
      }
    });
    window.addEventListener('blur', () => this.hideContextMenu());
    // el clic secundario (y mantener apretado en pantallas táctiles) nunca abre el menú del navegador:
    // solo el de la app, y solo sobre el lienzo. Se exceptúan los campos de texto, donde el menú del
    // sistema (copiar / pegar) hace falta. Mayús + clic secundario en Firefox lo fuerza el navegador y no se puede impedir.
    document.addEventListener(
      'contextmenu',
      (e) => {
        if (e.target.closest?.('input:not([type=range]):not([type=checkbox]):not([type=color]):not([type=button]), textarea, [contenteditable=true], [contenteditable=""]')) return;
        e.preventDefault();
      },
      true,
    );
  }

  hideContextMenu() {
    if (this.ctxEl) this.ctxEl.hidden = true;
  }

  /** Menú del botón derecho o de mantener apretado: lo que tiene sentido según lo que hay bajo el puntero. */
  showContextMenu(sp, info = {}) {
    const ed = this.editor;
    const doc = this.history.doc;
    const sel = ed.selectedShapes();
    const n = sel.length;
    const groups = [];
    const it = (label, key, f, opts = {}) => ({ label, key, f, ...opts });
    const run = (f) => () => {
      this.hideContextMenu();
      Promise.resolve(f()).catch((err) => this.message(`Error: ${err.message}`, 6000));
    };
    const commitSel = (r) => {
      if (r.error) return this.message(r.error);
      this.history.commit(r.doc);
      if (r.id) ed.setSelection([r.id]);
      else if (r.ids) ed.setSelection(r.ids);
    };

    if (ed.draft) {
      groups.push([
        it('Terminar línea', 'Enter', () => ed.finishDraft(false)),
        it('Cerrar forma', '', () => ed.finishDraft(true)),
        it('Quitar último vértice', '⌫', () => ed.undoDraftNode()),
        it('Cancelar trazo', 'Esc', () => ed.cancelDraft()),
      ]);
    }
    if (info.node) {
      const a = info.node;
      const nd = ed.ringNodes(allTopShapes(doc, { visibleOnly: false }).find((x) => x.shape.id === a.id)?.shape || { nodes: [] }, a.ring)?.[a.index];
      const frozen = ed.frozenAt(nd);
      groups.push([
        frozen ? it('Unfreeze node (descongelar)', '', () => ed.freezeNode(a, false)) : it('Freeze node (dejar fijo)', '', () => ed.freezeNode(a, true)),
        it('Borrar nodo', 'Supr', () => ed.deleteActiveNode()),
        it('Esquina ↔ curva', 'Mayús+C', () => ed.toggleSmooth(a.id, a.ring, a.index)),
        a.ring < 0 ? it('Cortar en este nodo', 'C', () => commitSel(splitPath(this.history.doc, a.id, a.index, 0))) : null,
      ]);
    }
    if (n) {
      const paths = sel.filter((s) => s.type === 'path');
      groups.push([
        it('Cortar', 'Ctrl+X', () => this.cut()),
        it('Copiar', 'Ctrl+C', () => this.copy()),
        it('Duplicar', 'Ctrl+D', () => ed.duplicate()),
        it('Eliminar', 'Supr', () => ed.deleteSelection(), { danger: true }),
      ]);
      groups.push([
        it('Estilo…', 'Ctrl+F10', () => this.showPanel('style')),
        it('Geología: tramas y fallas…', '', () => this.showPanel('geology')),
        n === 1 && this.mode === 'gis' ? it('Atributos…', '', () => this.showPanel('attrs')) : null,
        n === 1 && sel[0].type === 'text' ? it('Editar texto', 'Doble clic', () => this.editText(sel[0])) : null,
        n === 1 && sel[0].type === 'path' ? it('Editar nodos', 'A', () => ed.setTool('node')) : null,
        it('Transformar: mover, rotar, escalar, reflejar…', 'Ctrl+Mayús+M', () => this.transformDialog()),
        it('Transformar en el lugar: escalar tamaño y grosor sin mover…', 'Ctrl+Alt+Mayús+M', () => this.transformDialog({ inPlace: true })),
        it('Reflejar ↔ (eje vertical)', '', () => this.history.commit(reflectShapes(doc, ed.selection, 'v', ed.est()))),
        it('Reflejar ↕ (eje horizontal)', '', () => this.history.commit(reflectShapes(doc, ed.selection, 'h', ed.est()))),
        paths.length ? it('Simplificar (menos nodos)…', '', () => this.simplifyDialog()) : null,
        paths.length > 1 ? it('Tidy: compartir nodos cercanos…', '', () => this.tidyDialog()) : null,
        paths.some((s) => [s.nodes, ...(s.holes || [])].some((r) => r?.some((q) => q.frozen))) ? it('Unfreeze nodes (descongelar todos)', '', () => ed.unfreezeSelection()) : null,
      ]);
      groups.push([
        it('Traer al frente', 'Ctrl+Mayús+]', () => this.history.commit(arrange(doc, ed.selection, 'front'))),
        it('Hacia adelante', 'Ctrl+]', () => this.history.commit(arrange(doc, ed.selection, 'forward'))),
        it('Hacia atrás', 'Ctrl+[', () => this.history.commit(arrange(doc, ed.selection, 'backward'))),
        it('Enviar al fondo', 'Ctrl+Mayús+[', () => this.history.commit(arrange(doc, ed.selection, 'back'))),
      ]);
      groups.push([
        n > 1 ? it('Agrupar', 'Ctrl+G', () => commitSel(group(doc, ed.selection))) : null,
        sel.some((s) => s.type === 'group') ? it('Desagrupar', 'Ctrl+Mayús+G', () => commitSel(ungroup(doc, ed.selection))) : null,
        paths.length ? it('Invertir dirección', '', () => ed.reverseSelected()) : null,
        it('Seleccionar mismo relleno y trazo', '', () => ed.setSelection(selectSame(doc, ed.selection, 'fillstroke', { scope: 'all' }))),
      ]);
      const g = this.geomState();
      groups.push(
        [
          g.canJoin ? it(g.lines.length === 1 ? 'Cerrar trazo (Join)' : 'Unir líneas (Join)', 'Ctrl+J', () => this.joinSelected()) : null,
          g.canMerge ? it('Fusionar polígonos (Merge)', 'Ctrl+J', () => this.mergeSelected()) : null,
          it('Dividir (Split): línea que cruza o corte arrastrado…', 'U', () => ed.setTool('split')),
          g.polys.length + g.lines.length ? it('Reshape: redibujar una línea o contorno…', 'L', () => ed.setTool('reshape')) : null,
          g.canHole ? it('Hueco con la forma de arriba (Hole)', '', () => this.holeSelected(false)) : null,
          g.canHole ? it('Hueco conservando la forma (Hole)', '', () => this.holeSelected(true)) : null,
          g.canHoleDraw ? it('Hueco dibujando una forma (Hole)…', '', () => this.holeByDrawing()) : null,
        ],
      );
      groups.push([
        it('Bloquear', 'Ctrl+2', () => this.lockSelection()),
        it('Ocultar', 'Ctrl+3', () => this.hideSelection()),
        it('Zoom a la selección', '', () => this.zoomToShapes(sel)),
      ]);
    }
    groups.push([
      this.clipboard.length || navigator.clipboard?.readText ? it('Pegar', 'Ctrl+V', () => this.paste(false)) : null,
      this.clipboard.length || navigator.clipboard?.readText ? it('Pegar delante, en el lugar', 'Ctrl+F', () => this.paste(true, 'front')) : null,
      this.clipboard.length || navigator.clipboard?.readText ? it('Pegar detrás, en el lugar', 'Ctrl+B', () => this.paste(true, 'back')) : null,
      it('Seleccionar todo (capa activa)', 'Ctrl+A', () => ed.selectAll()),
      n ? it('Seleccionar todo lo de la capa del objeto', '', () => ed.selectLayer(layerOfShape(doc, [...ed.selection][0]))) : null,
      n ? it('Deseleccionar', 'Ctrl+Mayús+A', () => ed.setSelection([])) : null,
    ]);
    groups.push([
      it('Desbloquear todo', 'Ctrl+Alt+2', () => this.unlockAll()),
      it('Mostrar todo', 'Ctrl+Alt+3', () => this.showAll()),
      it('Zoom a todo el dibujo', 'Ctrl+0', () => this.zoomToShapes(allTopShapes(doc).map((x) => x.shape))),
      it(`Escala de referencia 1:${Number(doc.refScale).toLocaleString('es-CL')}`, 'Ctrl+1', () => this.view.setScale(doc.refScale)),
      info.wp ? it('Copiar coordenadas de este punto', '', () => this.copyCoords(info.wp)) : null,
    ]);

    const els = [];
    for (const g of groups) {
      const items = g.filter(Boolean);
      if (!items.length) continue;
      if (els.length) els.push(h('div', { class: 'msep' }));
      for (const x of items) els.push(h('button', { class: x.danger ? 'danger' : '', onclick: run(x.f) }, h('span', {}, x.label), x.key ? h('kbd', {}, x.key) : null));
    }
    const m = this.ctxEl;
    m.replaceChildren(...els);
    m.hidden = false;
    const vr = this.viewport.getBoundingClientRect();
    sp = this.view.stageToHost(...sp);
    const mw = m.offsetWidth;
    const mh = m.offsetHeight;
    m.style.left = `${Math.max(4, Math.min(vr.left + sp[0], window.innerWidth - mw - 6))}px`;
    m.style.top = `${Math.max(4, Math.min(vr.top + sp[1], window.innerHeight - mh - 6))}px`;
  }

  copyCoords(wp) {
    const [lon, lat] = toLonLat(wp[0], wp[1]);
    const t = `${lat.toFixed(6)}, ${lon.toFixed(6)}  (${formatDMS(lat, true)} ${formatDMS(lon, false)} · ${Math.round(wp[0])} E ${Math.round(wp[1])} N UTM 19S)`;
    navigator.clipboard?.writeText(t).then(
      () => this.message('Coordenadas copiadas'),
      () => askText('Coordenadas', t, { ok: 'Cerrar', hint: 'No se pudo copiar solo: selecciona el texto y cópialo.' }),
    ) ?? askText('Coordenadas', t, { ok: 'Cerrar' });
  }

  /** Qué se puede hacer con la selección: Join, Merge, Split y Hole. */
  geomState() {
    const sel = this.editor.selectedShapes().filter((s) => s.type === 'path');
    const lines = sel.filter((s) => !s.closed);
    const polys = sel.filter((s) => s.closed);
    return {
      lines,
      polys,
      canJoin: lines.length >= 1 && !polys.length,
      canMerge: polys.length >= 2 && !lines.length,
      canSplitSel: polys.length >= 1 && lines.length >= 1,
      canSplitDraw: polys.length >= 1,
      canHole: polys.length >= 2,
      canHoleDraw: polys.length >= 1,
    };
  }

  /** Tolerancia (m) con que se aplanan las curvas al operar: lo que se ve en el papel, sin facetas. */
  geomTol() {
    return Math.max(1e-3, Math.min(this.history.doc.refScale * 5e-5, this.view.mpp * 0.25));
  }

  /** Confirma el resultado de una operación de geometría y selecciona lo que quedó. */
  applyGeom(r, done = '') {
    if (r.error) return this.message(r.error, 6000);
    this.history.commit(r.doc);
    this.editor.setSelection(r.ids || (r.id ? [r.id] : []));
    this.editor.snapDirty = true;
    this.message(r.warning || done, r.warning ? 7000 : 3000);
  }

  /** Ctrl+J: une líneas (Join) o fusiona polígonos (Merge), según lo seleccionado. */
  async joinOrMerge() {
    const g = this.geomState();
    if (g.polys.length >= 2 && !g.lines.length) return this.mergeSelected();
    return this.joinSelected();
  }

  /** Join: dos o más líneas en una; una sola línea se cierra. */
  joinSelected() {
    const r = joinPaths(this.history.doc, this.editor.selection, 2 * this.view.mpp);
    this.applyGeom(r, this.geomState().lines.length > 1 ? 'Líneas unidas en una' : 'Trazo cerrado');
  }

  /** Merge: la unión de los polígonos seleccionados. */
  async mergeSelected() {
    const { mergePolygons, loadJsts } = await import('./geomOps.js');
    const r = mergePolygons(await loadJsts(), this.history.doc, this.editor.selection, { tol: this.geomTol() });
    this.applyGeom(r, 'Polígonos fusionados');
  }

  /** Split con las líneas seleccionadas (existentes) sobre los polígonos seleccionados. */
  async splitSelected() {
    const { splitPolygons, selectedLines, loadJsts } = await import('./geomOps.js');
    const tol = this.geomTol();
    const doc = this.history.doc;
    const r = splitPolygons(await loadJsts(), doc, this.editor.selection, selectedLines(doc, this.editor.selection, tol), { tol });
    this.applyGeom(r, `${r.divided || 1} polígono(s) dividido(s)`);
  }

  /** Split dibujando una línea nueva que cruce el polígono (la línea no queda dibujada). */
  splitByDrawing() {
    const polys = this.geomState().polys;
    if (!polys.length) return this.message('Selecciona un polígono para dividir');
    this.editor.beginCut('split', polys.map((p) => p.id));
  }

  /**
   * Split con la línea dibujada al arrastrar: corta lo seleccionado (líneas en
   * los cruces, polígonos de borde a borde) o, sin selección, todo lo visible
   * y desbloqueado que la línea cruza.
   */
  async runCutLine({ kind, pts, raw, alt, touch }) {
    const { splitShapes, reshapeShapes, loadJsts } = await import('./geomOps.js');
    const tol = this.geomTol();
    const doc = this.history.doc;
    const ids = this.editor.selection.size ? new Set(this.editor.selection) : null;
    if (kind === 'reshape') {
      // en una línea el tramo nuevo queda suavizado como un trazo del lápiz
      const mpp = this.view.mpp;
      const toNodes = (p) => freehandToNodes(simplify(p.map(([x, y]) => ({ x, y })), mpp * 0.25), this.settings.pencilSmooth ?? DEFAULT_SMOOTH, mpp, false);
      const r = reshapeShapes(doc, ids, pts, { tol, keep: alt ? 'smaller' : 'larger', touch, rawPts: raw, toNodes });
      return this.applyGeom(r, `Reshape: ${r.changed || 1} forma(s) redibujada(s)${alt ? ' (con Alt: el otro lado)' : ''}`);
    }
    const r = splitShapes(await loadJsts(), doc, ids, pts, { tol });
    this.applyGeom(r, `Dividido: ${r.lines ? `${r.lines} línea(s)` : ''}${r.lines && r.polys ? ' y ' : ''}${r.polys ? `${r.polys} polígono(s)` : ''}`);
  }

  /**
   * Un toque con Split: con algo seleccionado, la línea (o contorno) tocada lo
   * corta donde lo cruza; sin selección, el toque selecciona.
   */
  async runCutTouch({ kind, hit, shift }) {
    const ed = this.editor;
    const sel = new Set(ed.selection);
    if (!hit) {
      if (!shift) ed.setSelection([]);
      return;
    }
    if (kind === 'reshape') return ed.setSelection(shift ? [...sel, hit.id] : [hit.id]);
    const targets = new Set([...sel].filter((id) => id !== hit.id));
    if (!targets.size || hit.type !== 'path') {
      ed.setSelection(shift && hit.type === 'path' ? [...sel, hit.id] : [hit.id]);
      return this.message('Dividir: con la línea o el polígono seleccionado, toca otra línea que lo cruce (o arrastra un corte)', 5000);
    }
    const { splitShapes, cutterFromShape, loadJsts } = await import('./geomOps.js');
    const tol = this.geomTol();
    const r = splitShapes(await loadJsts(), this.history.doc, targets, cutterFromShape(hit, tol), { tol });
    if (r.error) {
      // no cruza nada: el toque elige esa línea (si no, con varias seleccionadas no habría forma de quedarse con una)
      ed.setSelection(shift ? [...sel, hit.id] : [hit.id]);
      return this.message(r.error, 6000);
    }
    this.applyGeom(r, `Dividido: ${r.lines ? `${r.lines} línea(s)` : ''}${r.lines && r.polys ? ' y ' : ''}${r.polys ? `${r.polys} polígono(s)` : ''}`);
  }

  /** Hole: al polígono de más abajo se le resta lo que cubren los demás. */
  async holeSelected(keep) {
    const { holePolygons, loadJsts } = await import('./geomOps.js');
    const r = holePolygons(await loadJsts(), this.history.doc, this.editor.selection, { keepCutters: keep, tol: this.geomTol() });
    this.applyGeom(r, 'Hueco hecho');
  }

  /** Hole dibujando el contorno del hueco. */
  holeByDrawing() {
    const polys = this.geomState().polys;
    if (!polys.length) return this.message('Selecciona un polígono para hacerle un hueco');
    this.editor.beginCut('hole', polys.map((p) => p.id));
  }

  /** La forma dibujada para Split / Hole llegó: se aplica y se descarta. */
  async runCut(mode, pts) {
    const { splitPolygons, holeWithPoints, loadJsts } = await import('./geomOps.js');
    const J = await loadJsts();
    const tol = this.geomTol();
    const doc = this.history.doc;
    const ids = new Set(mode.ids);
    const r = mode.kind === 'split' ? splitPolygons(J, doc, ids, [pts], { tol }) : holeWithPoints(J, doc, ids, pts, { tol });
    this.applyGeom(r, mode.kind === 'split' ? 'Polígono dividido' : 'Hueco hecho');
  }

  /** Menú «Geometría»: lo que no aplica a la selección se ve apagado, con la razón en el tooltip. */
  geomMenuItems() {
    const g = this.geomState();
    const item = (label, f, enabled, why, key = '') =>
      h('button', {
        disabled: !enabled,
        title: enabled ? '' : why,
        onclick: () => {
          document.getElementById('menu-geom').hidden = true;
          Promise.resolve(f()).catch((err) => this.message(`Error: ${err.message}`, 6000));
        },
      }, h('span', {}, label), key ? h('kbd', {}, key) : null);
    return [
      h('div', { class: 'mh' }, 'Líneas'),
      item(g.lines.length === 1 ? 'Cerrar trazo (Join)' : 'Unir líneas (Join)', () => this.joinSelected(), g.canJoin, 'Selecciona dos o más líneas (o una para cerrarla)', 'Ctrl+J'),
      item('Invertir dirección', () => this.editor.reverseSelected(), g.lines.length + g.polys.length > 0, 'Selecciona un trazo'),
      h('div', { class: 'mh' }, 'Polígonos'),
      item('Fusionar polígonos (Merge)', () => this.mergeSelected(), g.canMerge, 'Selecciona dos o más polígonos', 'Ctrl+J'),
      item('Dividir (Split): tocar una línea que cruza, o arrastrar un corte…', () => this.editor.setTool('split'), true, '', 'U'),
      item('Reshape: redibujar una línea o contorno…', () => this.editor.setTool('reshape'), g.lines.length + g.polys.length > 0, 'Selecciona un polígono o una línea', 'L'),
      item('Hueco con la forma de arriba (Hole)', () => this.holeSelected(false), g.canHole, 'Selecciona el polígono y, encima, la forma que lo abre'),
      item('Hueco conservando la forma (Hole)', () => this.holeSelected(true), g.canHole, 'Selecciona el polígono y, encima, la forma que lo abre'),
      item('Hueco dibujando una forma (Hole)…', () => this.holeByDrawing(), g.canHoleDraw, 'Selecciona un polígono'),
      h('div', { class: 'mh' }, 'Selección'),
      item('Transformar: mover, rotar, escalar, reflejar…', () => this.transformDialog(), this.editor.selection.size > 0, 'Selecciona uno o más objetos', 'Ctrl+Mayús+M'),
      item('Transformar en el lugar: escalar tamaño y grosor sin mover…', () => this.transformDialog({ inPlace: true }), this.editor.selection.size > 0, 'Selecciona uno o más objetos', 'Ctrl+Alt+Mayús+M'),
      item('Unfreeze nodes (descongelar todos)', () => this.editor.unfreezeSelection(), this.editor.selection.size > 0, 'Selecciona los objetos con nodos congelados'),
      item('Agrupar forma compuesta (un objeto, un halo)', () => this.compoundSelected(), this.editor.selection.size >= 2, 'Selecciona dos o más objetos'),
      item('Liberar forma compuesta', () => this.releaseCompound(), this.editor.selectedShapes().some((s) => s.type === 'group' && s.compound), 'Selecciona una forma compuesta'),
      item('Desagrupar todo (todos los niveles)', () => this.ungroupEverything(), this.history.doc.layers.some((l) => l.kind === 'vector' && l.items.some((x) => x.type === 'group')), 'No hay grupos en el documento'),
      item('Borrar vacíos (sin relleno ni trazo)', () => this.deleteEmptyShapes(), true, ''),
      item('Unfreeze all nodes (todo el documento)', () => this.editor.unfreezeAll(), frozenPoints(this.history.doc).length > 0, 'No hay nodos congelados en el documento'),
      h('div', { class: 'mh' }, 'Limpieza'),
      item('Simplificar: menos nodos, misma forma…', () => this.simplifyDialog(), g.lines.length + g.polys.length > 0, 'Selecciona líneas o polígonos'),
      item('Tidy: compartir nodos cercanos…', () => this.tidyDialog(), g.lines.length + g.polys.length > 0, 'Selecciona las líneas o polígonos que deben compartir nodos'),
    ];
  }

  /**
   * Menú «Selección»: todo, invertir, por tipo, y «lo mismo que la selección»
   * por estilo o por texto. El alcance (todas las capas / solo la de la
   * referencia) se cambia desde el mismo menú.
   */
  selectMenuItems() {
    const ed = this.editor;
    const doc = this.history.doc;
    const scope = this.selectScope || 'all';
    const sel = ed.selectedShapes();
    const hasSel = sel.length > 0;
    const hasText = sel.some((s) => s.type === 'text');
    const close = () => (document.getElementById('menu-select').hidden = true);
    const apply = (ids, what) => {
      ed.setSelection(ids);
      this.message(ids.size ? `${ids.size} objeto(s) seleccionado(s)${what ? ` — ${what}` : ''}` : `Nada coincide${what ? ` (${what})` : ''}`);
    };
    const item = (label, f, enabled = true, why = '', key = '') =>
      h('button', {
        disabled: !enabled,
        title: enabled ? '' : why,
        onclick: () => {
          close();
          Promise.resolve(f()).catch((err) => this.message(`Error: ${err.message}`, 6000));
        },
      }, h('span', {}, label), key ? h('kbd', {}, key) : null);
    const layerId = scope === 'layer' ? doc.activeLayerId : null;
    const same = (crit) => item(SAME_CRITERIA[crit].replace(/^Texto: /, ''), () => apply(selectSame(doc, ed.selection, crit, { scope }), SAME_CRITERIA[crit].toLowerCase()),
      TEXT_CRITERIA.has(crit) ? hasText : hasSel, TEXT_CRITERIA.has(crit) ? 'Selecciona uno o más textos de referencia' : 'Selecciona primero un objeto de referencia');
    const scopeBtn = h('button', {
      title: 'Cambia dónde se busca: en todas las capas visibles o solo en la capa del objeto (o la capa activa)',
      onclick: (e) => {
        e.stopPropagation();
        this.selectScope = scope === 'all' ? 'layer' : 'all';
        document.getElementById('menu-select').replaceChildren(...this.selectMenuItems());
      },
    }, h('span', {}, `Alcance: ${scope === 'all' ? 'todas las capas visibles' : 'solo la capa del objeto / activa'}`), h('kbd', {}, '⇄'));
    return [
      scopeBtn,
      h('div', { class: 'mh' }, 'General'),
      item('Seleccionar todo', () => apply(selectByType(doc, 'all', { layerId }), scope === 'all' ? 'todas las capas' : 'capa activa')),
      item('Todo en la capa activa', () => ed.selectAll(), true, '', 'Ctrl+A'),
      item('Invertir selección', () => apply(invertSelection(doc, ed.selection, { layerId }), 'selección invertida')),
      item('Deseleccionar', () => ed.setSelection([]), hasSel, 'No hay nada seleccionado'),
      h('div', { class: 'mh' }, 'Por tipo'),
      ...Object.entries(TYPE_KINDS).map(([k, label]) => item(label, () => apply(selectByType(doc, k, { layerId }), label.toLowerCase()))),
      item('Mismo tipo que la selección', () => apply(selectSame(doc, ed.selection, 'type', { scope }), 'mismo tipo'), hasSel, 'Selecciona primero un objeto de referencia'),
      h('div', { class: 'mh' }, 'Igual que la selección: estilo'),
      ...['fill', 'stroke', 'fillstroke', 'strokeWidth', 'dash', 'opacity', 'pattern', 'ornament', 'pointShape', 'style'].map(same),
      h('div', { class: 'mh' }, 'Igual que la selección: texto'),
      ...['fontFamily', 'fontSize', 'font', 'textColor', 'textContent'].map(same),
      h('div', { class: 'mh' }, 'Otros'),
      item('Misma longitud (±1 %, línea o perímetro)', () => apply(selectSame(doc, ed.selection, 'length', { scope }), 'misma longitud'), hasSel, 'Selecciona primero una línea o polígono de referencia'),
      same('name'),
      item('Todo en la misma capa que la selección', () => apply(selectSame(doc, ed.selection, 'layer'), 'misma capa'), hasSel, 'Selecciona primero un objeto de referencia'),
      item('Por atributo / valor de atributo…', () => this.showPanel('arrange'), true),
    ];
  }

  /** Geometría → Desagrupar todo: deshace todos los grupos, anidados incluidos, de todas las capas. */
  /** Geometría → Agrupar forma compuesta: un solo objeto con un halo por fuera del contorno del conjunto. */
  async compoundSelected() {
    const ids = this.editor.selection;
    const r = group(this.history.doc, ids, { compound: true });
    if (!r.id) return this.message(r.error || 'Selecciona dos o más objetos (en capas sin bloquear) para agruparlos como forma compuesta', 6000);
    const { ensureJsts } = await import('./compound.js');
    this.history.commit(r.doc);
    this.editor.setSelection([r.id]);
    this.editor.snapDirty = true;
    this.message('Forma compuesta creada: se mueve y selecciona como un objeto, y su halo envuelve el contorno del conjunto (ajústalo en Estilo)');
    ensureJsts(); // al llegar JSTS se avisa con «gisdraw:jsts» y se redibuja
  }

  /** Geometría → Liberar forma compuesta: vuelven las formas originales, cada una por su lado. */
  releaseCompound() {
    const ids = new Set(this.editor.selectedShapes().filter((s) => s.type === 'group' && s.compound).map((s) => s.id));
    if (!ids.size) return this.message('Selecciona una forma compuesta');
    const r = ungroup(this.history.doc, ids);
    this.history.commit(r.doc);
    this.editor.setSelection(r.ids);
    this.editor.snapDirty = true;
    this.message(`Forma compuesta liberada: ${r.ids.size} objeto(s)`);
  }

  /** Redibuja todo (por ejemplo, cuando llega una biblioteca que faltaba). */
  redrawAll() {
    this.renderer.invalidate();
    this.renderer.request({ settled: true });
  }

  ungroupEverything() {
    const r = ungroupAll(this.history.doc);
    if (!r.count) return this.message('No hay grupos en el documento');
    this.history.commit(r.doc);
    this.editor.setSelection([]);
    this.editor.snapDirty = true;
    this.message(`${r.count} grupo(s) deshecho(s), en todos los niveles`);
  }

  /** Geometría → Borrar vacíos: líneas sin trazo y polígonos sin relleno ni trazo. */
  deleteEmptyShapes() {
    const r = deleteEmpty(this.history.doc);
    if (!r.count) return this.message('No hay líneas ni polígonos vacíos (las capas y formas bloqueadas no se tocan)');
    this.history.commit(r.doc);
    this.editor.setSelection([]);
    this.editor.snapDirty = true;
    this.message(`${r.count} objeto(s) vacío(s) borrado(s)`);
  }

  /** Unidad de las distancias de los diálogos: mm de papel en Canvas, metros en GIS. */
  lengthUnit() {
    const gis = this.mode === 'gis';
    return { gis, unit: gis ? 'm' : 'mm', k: gis ? 1 : this.history.doc.refScale / 1000 };
  }

  /** Cuenta los nodos de unas formas. */
  nodeCount(doc, ids) {
    let n = 0;
    for (const { shape } of allTopShapes(doc, { visibleOnly: false })) if (ids.has(shape.id) && shape.type === 'path') n += shape.nodes.length + (shape.holes || []).reduce((a, h) => a + h.length, 0);
    return n;
  }

  /**
   * Simplificar: menos nodos sin perder la forma. Tolerancia con deslizador y
   * vista previa en vivo; los bordes compartidos con otras formas se
   * simplifican igual en todas (por arcos), así no se abre el cierre.
   */
  async simplifyDialog() {
    const ids = new Set(this.editor.selectedShapes().filter((s) => s.type === 'path' && !s.locked).map((s) => s.id));
    if (!ids.size) return this.message('Selecciona líneas o polígonos para simplificar');
    const { gis, unit, k } = this.lengthUnit();
    const mpp = this.view.mpp;
    const round = (v) => Number(v.toPrecision(3));
    this.history.begin();
    const base = this.history.doc;
    const topo = buildTopology(base, ids, Math.min(mpp * 0.35, 0.5));
    const before = this.nodeCount(base, ids);
    const curvy = this.editor.selectedShapes().some((s) => s.type === 'path' && s.nodes.some((n) => n.hIn || n.hOut));
    const run = (v) => {
      const tol = Math.max(1e-9, Number(v.tol) * k);
      const next = smoothTopology(topo, base, (nodes, closed) => simplifyArc(nodes, closed, tol, { curves: v.curves, flat: Math.min(tol / 4, mpp * 0.5) }));
      this.history.preview(next);
      this.message(`Simplificar: ${before} → ${this.nodeCount(next, ids)} nodos`, 0);
      return next;
    };
    const tol0 = round((1.5 * mpp) / k);
    const asked = askForm({
      title: 'Simplificar',
      hint: `Quita los nodos que no hacen falta: ningún punto del trazo se aleja más que la tolerancia. ${ids.size} forma(s), ${before} nodos.`,
      fields: [
        { key: 'tol', label: `Tolerancia (${unit})`, type: 'number', value: tol0, min: round((0.1 * mpp) / k), max: round((40 * mpp) / k), step: gis ? 0.01 : 0.01, unit, log: true },
        { key: 'curves', label: 'Rehacer con curvas suaves (para trazos curvos)', type: 'check', value: curvy },
      ],
      ok: 'Simplificar',
      live: true,
      validate: (v) => (Number(v.tol) > 0 ? '' : 'La tolerancia debe ser mayor que 0.'),
      onchange: (v) => Number(v.tol) > 0 && run(v),
    });
    run({ tol: tol0, curves: curvy }); // vista previa desde que se abre
    const r = await asked;
    if (!r) {
      this.message('');
      return this.history.cancel();
    }
    run(r);
    this.history.end();
    this.editor.snapDirty = true;
    this.message(`Simplificado: ${before} → ${this.nodeCount(this.history.doc, ids)} nodos`, 4000);
  }

  /**
   * Tidy: las líneas y polígonos seleccionados pasan a compartir sus nodos
   * donde están a menos del umbral (fusiona vértices cercanos e inserta en
   * cada borde los vértices del vecino que caen sobre él). Vista previa en vivo.
   */
  async tidyDialog() {
    const ids = new Set(this.editor.selectedShapes().filter((s) => s.type === 'path' && !s.locked).map((s) => s.id));
    if (ids.size < 2) return this.message('Tidy: selecciona dos o más líneas o polígonos (Mayús + clic, o el lazo)');
    const { unit, k } = this.lengthUnit();
    const mpp = this.view.mpp;
    const round = (v) => Number(v.toPrecision(3));
    this.history.begin();
    const base = this.history.doc;
    const run = (v) => {
      const res = tidyShapes(base, ids, Math.max(1e-9, Number(v.tol) * k));
      this.history.preview(res.doc);
      this.message(`Tidy: ${res.merged} grupo(s) de nodos fusionados, ${res.inserted} nodo(s) insertados en bordes vecinos, ${res.shaped} borde(s) con la misma curva`, 0);
      return res;
    };
    const tol0 = round(((this.settings.tidyPx ?? 6) * mpp) / k);
    const asked = askForm({
      title: 'Tidy: compartir nodos cercanos',
      hint: 'Los nodos de formas distintas a menos del umbral se juntan en uno, y los que caen sobre el borde de una vecina se agregan a ese borde. Los bordes comunes comparten también los tiradores de la curva Bézier.',
      fields: [{ key: 'tol', label: `Umbral de cercanía (${unit})`, type: 'number', value: tol0, min: round((0.5 * mpp) / k), max: round((80 * mpp) / k), step: 0.01, unit, log: true }],
      ok: 'Aplicar',
      live: true,
      validate: (v) => (Number(v.tol) > 0 ? '' : 'El umbral debe ser mayor que 0.'),
      onchange: (v) => Number(v.tol) > 0 && run(v),
    });
    run({ tol: tol0 }); // vista previa desde que se abre
    const r = await asked;
    if (!r) {
      this.message('');
      return this.history.cancel();
    }
    const res = run(r);
    this.saveSettings({ tidyPx: Math.round((Number(r.tol) * k) / mpp) });
    this.history.end();
    this.editor.snapDirty = true;
    this.message(res.merged + res.inserted ? `Tidy: ${res.merged} grupo(s) de nodos fusionados, ${res.inserted} insertado(s)` : 'Tidy: no había nodos a menos del umbral', 4000);
  }

  /**
   * Transformar con valores exactos: desplazamiento (mm de papel en Canvas,
   * metros en GIS), rotación y escala, con deslizadores y vista previa en vivo.
   * Aceptar deja un solo paso en el historial; Cancelar no deja nada.
   * `inPlace` («Transformar en el lugar»): sin desplazamiento y con cada objeto
   * escalado, girado o reflejado sobre su propio centro, así que ninguno se
   * corre de donde está.
   */
  async transformDialog({ inPlace = false } = {}) {
    const ed = this.editor;
    const ids = new Set(ed.selection);
    const sel = ed.selectedShapes();
    if (!sel.length) return this.message('Selecciona algo para transformar');
    const gis = this.mode === 'gis';
    const k = gis ? 1 : this.history.doc.refScale / 1000; // metros del mundo por unidad mostrada
    const unit = gis ? 'm' : 'mm';
    const box = unionBBox(sel.map((s) => shapeBBox(s, ed.est())));
    const f = (v) => (gis ? Math.round(v) : (v / k).toFixed(1));
    const last = this.lastTransform || {};
    this.history.begin();
    const base = this.history.doc;
    const opts = (v) => ({
      dx: (Number(v.dx) || 0) * k,
      dy: (Number(v.dy) || 0) * k,
      angle: Number(v.angle) || 0,
      sx: (Number(v.sx) || 100) / 100,
      sy: (v.uniform ? Number(v.sx) || 100 : Number(v.sy) || 100) / 100,
      reflect: v.reflect === 'angle' ? Number(v.reflectAngle) || 0 : REFLECT_AXES[v.reflect] ?? null,
      pivot: inPlace ? 'each' : v.pivot,
      strokes: v.strokes,
    });
    const r = await askForm({
      title: inPlace ? 'Transformar en el lugar' : 'Transformar',
      hint: `${sel.length} objeto(s) · ${f(box.w)} × ${f(box.h)} ${unit}. ${inPlace ? 'Cada objeto cambia sobre su propio centro y no se mueve de su sitio.' : 'Se aplica en orden: reflejo, escala, rotación y desplazamiento.'}`,
      fields: [
        ...(inPlace ? [] : [
          { key: 'dx', label: `Mover → este (${unit})`, type: 'number', value: 0, step: gis ? 1 : 0.5 },
          { key: 'dy', label: `Mover ↑ norte (${unit})`, type: 'number', value: 0, step: gis ? 1 : 0.5 },
        ]),
        {
          key: 'reflect',
          label: 'Reflejar',
          type: 'select',
          value: 'none',
          options: { none: 'No reflejar', v: '↔ Eje vertical (izquierda ↔ derecha)', h: '↕ Eje horizontal (arriba ↔ abajo)', d1: '⤢ Eje diagonal 45°', d2: '⤡ Eje diagonal −45°', angle: 'Eje con otro ángulo…' },
        },
        { key: 'reflectAngle', label: 'Ángulo del eje (°, antihorario desde el este)', type: 'number', value: last.reflectAngle ?? 30, min: -90, max: 90, step: 1, unit: '°', when: (v) => v.reflect === 'angle' },
        { key: 'angle', label: 'Rotar (°, antihorario)', type: 'number', value: 0, min: -180, max: 180, step: 1, unit: '°' },
        { key: 'sx', label: 'Escala', type: 'number', value: 100, min: 5, max: 500, step: 1, unit: '%', log: true },
        { key: 'uniform', label: 'Escala uniforme (vertical = horizontal)', type: 'check', value: last.uniform ?? true },
        { key: 'sy', label: 'Escala vertical', type: 'number', value: 100, min: 5, max: 500, step: 1, unit: '%', log: true, when: (v) => !v.uniform },
        { key: 'strokes', label: 'Escalar también grosores, tramas, ornamentos y letras', type: 'check', value: last.strokes ?? true },
        ...(inPlace ? [] : [{ key: 'pivot', label: 'Centro de reflejo, rotación y escala', type: 'select', value: last.pivot || 'center', options: { center: 'Centro de la selección', each: 'Centro de cada objeto' } }]),
      ],
      ok: 'Aplicar',
      live: true,
      validate: (v) => (Number(v.sx) > 0 && (v.uniform || Number(v.sy) > 0) ? '' : 'La escala debe ser mayor que 0 %.'),
      onchange: (v) => this.history.preview(transformShapes(base, ids, opts(v), ed.est())),
    });
    if (!r) return this.history.cancel();
    this.lastTransform = { uniform: r.uniform, strokes: r.strokes, pivot: inPlace ? last.pivot : r.pivot, reflectAngle: r.reflectAngle };
    this.history.preview(transformShapes(base, ids, opts(r), ed.est()));
    this.history.end();
  }

  lockSelection() {
    const ed = this.editor;
    if (!ed.selection.size) return;
    this.history.commit(setShapeFlag(this.history.doc, ed.selection, 'locked', true));
    ed.setSelection([]);
    this.message('Bloqueado · Ctrl+Alt+2 desbloquea todo');
  }

  hideSelection() {
    const ed = this.editor;
    if (!ed.selection.size) return;
    this.history.commit(setShapeFlag(this.history.doc, ed.selection, 'visible', false));
    ed.setSelection([]);
    this.message('Oculto · Ctrl+Alt+3 muestra todo');
  }

  unlockAll() {
    const r = resetShapeFlag(this.history.doc, 'locked');
    if (!r.ids.length) return this.message('No hay objetos bloqueados');
    this.history.commit(r.doc);
    this.editor.setSelection(r.ids);
  }

  showAll() {
    const r = resetShapeFlag(this.history.doc, 'visible');
    if (!r.ids.length) return this.message('No hay objetos ocultos');
    this.history.commit(r.doc);
    this.editor.setSelection(r.ids);
  }

  /* ------------------------------------------------------ portapapeles */

  setupClipboard() {
    const editable = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const put = (e, svg) => {
      if (!svg) return;
      e.clipboardData.setData('text/plain', svg);
      try {
        e.clipboardData.setData('image/svg+xml', svg);
      } catch {
        /* tipo no admitido por el navegador: basta el texto */
      }
      e.preventDefault();
    };
    document.addEventListener('copy', (e) => {
      if (editable(e.target) || !this.editor.selection.size) return;
      put(e, this.copy({ toSystem: false }));
      this.clipSynced = true;
    });
    document.addEventListener('cut', (e) => {
      if (editable(e.target) || !this.editor.selection.size) return;
      put(e, this.cut({ toSystem: false }));
      this.clipSynced = true;
    });
    document.addEventListener('paste', (e) => {
      if (editable(e.target)) return;
      e.preventDefault();
      const inPlace = !!this.pasteInPlaceNext;
      this.pasteInPlaceNext = false;
      this.pasteData(readTransfer(e.clipboardData), { inPlace, apiFallback: true }).catch((err) => this.message(`Pegar: ${err.message}`, 6000));
    });
  }

  /* ------------------------------------------------------ ayuda */

  /** Globos de ayuda con el atajo, solo con ratón (en tablet estorban). */
  setupTooltips() {
    const tip = document.getElementById('tip');
    let t = null;
    let cur = null;
    const hide = () => {
      clearTimeout(t);
      tip.hidden = true;
      cur = null;
    };
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const el = e.target.closest?.('[data-tip]');
      if (el === cur) return;
      hide();
      if (!el) return;
      cur = el;
      t = setTimeout(() => {
        const [label, key] = el.dataset.tip.split(/\s{2,}/);
        tip.replaceChildren(h('span', {}, label), key ? h('kbd', {}, key) : '');
        tip.hidden = false;
        const r = el.getBoundingClientRect();
        const w = tip.offsetWidth;
        const hgt = tip.offsetHeight;
        const vertical = el.closest('#toolbar');
        let x = vertical ? r.right + 8 : r.left + r.width / 2 - w / 2;
        let y = vertical ? r.top + r.height / 2 - hgt / 2 : r.bottom + 8;
        if (y + hgt > window.innerHeight - 4) y = r.top - hgt - 8;
        x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
        tip.style.left = `${x}px`;
        tip.style.top = `${Math.max(4, y)}px`;
      }, 450);
    });
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('pointerout', (e) => {
      if (cur && !cur.contains(e.relatedTarget)) hide();
    });
  }

  toggleHelp(force) {
    const el = document.getElementById('help');
    const show = force ?? el.hidden;
    if (!show) {
      el.hidden = true;
      return;
    }
    if (!el.childElementCount) el.append(...helpContent(() => this.toggleHelp(false)));
    el.onpointerdown = (e) => e.target === el && this.toggleHelp(false);
    el.hidden = false;
  }

  /* --------------------------------------------------------- edición */

  /** Cambia el estilo de la selección (todas las hojas de los grupos) o el de dibujo. */
  /** Trazos libres seleccionados que aún se pueden re-suavizar (recién dibujados y sin editar). */
  resmoothable() {
    return this.editor.selectedShapes().filter(canSmooth);
  }

  /** Suavizado actual: el del trazo libre seleccionado, o el que se usará al dibujar. */
  smoothLevel() {
    const sel = this.resmoothable();
    if (sel.length) return canResmooth(sel[0]) ? sel[0].freehand.level : 0; // una línea que no es trazo libre parte de «tal cual está»
    return this.settings.pencilSmooth ?? DEFAULT_SMOOTH;
  }

  /**
   * Nivel de suavizado (0–100 %). Es el de por defecto para los próximos trazos
   * libres y, si hay trazos libres recién dibujados seleccionados, los
   * re-suaviza en vivo a partir de los puntos originales.
   */
  setSmooth(level, final) {
    level = Math.max(0, Math.min(100, Math.round(level)));
    const targets = this.resmoothable();
    // es también el valor de los próximos trazos libres, salvo que solo se esté suavizando una línea ajena (pluma, importada…)
    if (!targets.length || targets.some(canResmooth) || this.editor.tool === 'pencil') this.saveSettings({ pencilSmooth: level });
    if (!targets.length) return;
    if (!final && !this.history.anchor) this.history.begin();
    const base = this.history.anchor || this.history.doc;
    const ids = targets.map((s) => s.id);
    // nodos compartidos con otras líneas o polígonos (misma tolerancia que Move Joined): se suavizan por arcos, sin romper el cierre
    const key = ids.join();
    if (this.smoothTopoCache?.base !== base || this.smoothTopoCache.key !== key) this.smoothTopoCache = { base, key, topo: buildTopology(base, ids, Math.min(this.view.mpp * 0.35, 0.5)) };
    const topo = this.smoothTopoCache.topo;
    const next = topo.sharesNodes
      ? smoothTopology(topo, base, (nodes, closed) => smoothArcLevel(nodes, closed, level, this.view.mpp))
      : mapShapes(base, ids, (s) => resmooth(adoptFreehand(s, this.view.mpp), level));
    if (final) {
      if (this.history.anchor) {
        this.history.preview(next);
        this.history.end();
      } else this.history.commit(next);
    } else this.history.preview(next);
  }

  /** Control de suavizado (lápiz activo o trazo libre seleccionado); null si no viene al caso. */
  smoothControl() {
    if (this.editor.tool === 'drag') {
      // Drag: alcance del gradiente a lo largo del trazo
      const val = h('span', { class: 'pb-u pb-val' }, `${this.settings.dragReach} %`);
      const r = h('input', { type: 'range', class: 'pb-range pb-wide', min: 5, max: 100, step: 1, value: this.settings.dragReach, 'data-tip': 'Alcance: 100 % = el gradiente llega hasta los extremos de la línea (que quedan fijos) o al punto opuesto del polígono; menos = movimiento más localizado alrededor del nodo ([ y ])' });
      r.addEventListener('input', () => {
        val.textContent = `${r.value} %`;
        this.saveSettings({ dragReach: Number(r.value) });
      });
      const joined = this.settings.moveJoined !== false;
      const mj = h('button', { class: `pb-btn${joined ? ' pb-on' : ''}`, 'data-tip': 'Move Joined: arrastrar también los nodos que otras líneas y polígonos comparten (mantiene el cierre topológico)', onclick: () => (this.saveSettings({ moveJoined: !joined }), this.renderPropbar()) }, joined ? 'Move Joined ✓' : 'Move Joined');
      return [h('span', { class: 'pb-l' }, 'Alcance'), r, val, mj];
    }
    if (this.editor.tool === 'deform') {
      // Deform: radio del área de influencia (también con [ y ]) y si arrastra lo compartido
      const val = h('span', { class: 'pb-u pb-val' }, `${this.settings.deformRadius} px`);
      const r = h('input', { type: 'range', class: 'pb-range pb-wide', min: 10, max: 300, step: 1, value: this.settings.deformRadius, 'data-tip': 'Área de influencia: los nodos dentro del círculo se mueven, más cuanto más cerca de donde se toma ([ y ] la achican o agrandan)' });
      r.addEventListener('input', () => {
        val.textContent = `${r.value} px`;
        this.saveSettings({ deformRadius: Number(r.value) });
        this.editor.changed();
      });
      const joined = this.settings.moveJoined !== false;
      const mj = h('button', { class: `pb-btn${joined ? ' pb-on' : ''}`, 'data-tip': 'Move Joined: arrastrar también los nodos que otras líneas y polígonos comparten con la selección (mantiene el cierre topológico)', onclick: () => (this.saveSettings({ moveJoined: !joined }), this.renderPropbar()) }, joined ? 'Move Joined ✓' : 'Move Joined');
      return [h('span', { class: 'pb-l' }, 'Radio'), r, val, mj];
    }
    if (this.editor.tool === 'smooth') {
      // pincel de Suavizar: intensidad y radio
      const range = (key, min, max, label, tip, unit) => {
        const val = h('span', { class: 'pb-u pb-val' }, `${this.settings[key]}${unit}`);
        const r = h('input', { type: 'range', class: 'pb-range', min, max, step: 1, value: this.settings[key], 'data-tip': tip });
        r.addEventListener('input', () => {
          val.textContent = `${r.value}${unit}`;
          this.saveSettings({ [key]: Number(r.value) });
          this.editor.changed();
        });
        return [h('span', { class: 'pb-l' }, label), r, val];
      };
      return [
        ...range('smoothLevel', 1, 100, 'Intensidad', 'Cuánto suaviza cada pasada del pincel (pasar de nuevo suaviza más)', ' %'),
        ...range('smoothRadius', 6, 80, 'Radio', 'Tamaño del pincel en píxeles', ' px'),
      ];
    }
    if (this.editor.tool !== 'pencil' && !this.resmoothable().length) return null;
    const n = this.resmoothable().length;
    const level = this.smoothLevel();
    const val = h('span', { class: 'pb-u pb-val' }, `${level} %`);
    const r = h('input', { type: 'range', class: 'pb-range', min: 0, max: 100, step: 1, value: level, 'data-tip': n ? `Suavizado de la selección (${n} línea${n > 1 ? 's' : ''}): 0 = tal cual está, 100 = muy redondeado. Se aplica en vivo a cualquier línea o polígono; con el lápiz es también el valor para los próximos trazos.` : 'Suavizado del trazo libre: 0 = tal cual se dibujó, 100 = muy redondeado. Es el valor para los próximos trazos.' });
    r.addEventListener('input', () => {
      val.textContent = `${r.value} %`;
      this.setSmooth(Number(r.value), false);
    });
    r.addEventListener('change', () => this.setSmooth(Number(r.value), true));
    return [h('span', { class: 'pb-l' }, 'Suavizado'), r, val];
  }

  /**
   * `patch` puede ser un objeto (el mismo cambio para todo) o una función
   * `(estilo completo) => cambio`, para cambios que dependen del estilo de cada
   * objeto (intercambiar relleno y trazo, activar o quitar uno de ellos).
   */
  editStyle(patch, final) {
    const ed = this.editor;
    const sel = ed.selectedShapes();
    const patchFor = (st) => (typeof patch === 'function' ? patch({ ...defaultStyle(), ...st }) : patch);
    if (!sel.length) {
      this.setCurrentStyle({ ...this.currentStyle, ...patchFor(this.currentStyle) }, { render: final });
      return;
    }
    if (!final && !this.history.anchor) this.history.begin();
    const base = this.history.anchor || this.history.doc;
    const apply = (s) => {
      if (s.type === 'group') return { ...s, children: s.children.map((c, i) => (s.clip && i === 0 ? c : apply(c))) };
      return { ...s, style: { ...s.style, ...patchFor(s.style) } };
    };
    const next = mapShapes(base, sel.map((s) => s.id), apply);
    if (final) {
      if (this.history.anchor) {
        this.history.preview(next);
        this.history.end();
      } else this.history.commit(next);
    } else this.history.preview(next);
  }

  /**
   * Discordancia en el techo ('t') o la base ('b') de los polígonos
   * seleccionados. `patch`: { on, amp, len, ph }, con medidas en mm de papel.
   * Lo elegido queda también para el próximo rectángulo con discordancia.
   */
  editWave(side, patch, final = true) {
    const all = { ...waveDefaults(), ...this.settings.waveEdges };
    const set = { ...all[side], ...patch };
    const sel = this.editor.selectedShapes();
    if (final) this.saveSettings({ waveEdges: { ...all, [side]: set } });
    if (!sel.length) return final && this.panels.render();
    const k = this.history.doc.refScale / 1000;
    if (!final && !this.history.anchor) this.history.begin();
    const base = this.history.anchor || this.history.doc;
    const apply = (s) => {
      if (s.type === 'group') return { ...s, children: s.children.map(apply) };
      const now = edgeWave(s, side);
      if (patch.on === false) return setEdgeWave(s, side, null);
      if (!now && !patch.on) return s;
      const pick = (key, m) => (patch[key] != null ? patch[key] * m : now ? now[key] : set[key] * m);
      return setEdgeWave(s, side, { amp: pick('amp', k), len: pick('len', k), ph: pick('ph', 1) || 0 });
    };
    const next = mapShapes(base, sel.map((s) => s.id), apply);
    if (final) {
      if (this.history.anchor) {
        this.history.preview(next);
        this.history.end();
      } else this.history.commit(next);
      this.editor.snapDirty = true;
    } else this.history.preview(next);
  }

  /** Cambia el halo (o lo que sea del grupo) de las formas compuestas seleccionadas; `final` = deja paso en el historial. */
  editCompound(patch, final) {
    const ids = this.editor.selectedShapes().filter((s) => s.type === 'group' && s.compound).map((s) => s.id);
    if (!ids.length) return;
    if (!final && !this.history.anchor) this.history.begin();
    const base = this.history.anchor || this.history.doc;
    const next = mapShapes(base, ids, (g) => ({ ...g, ...patch }));
    if (final) {
      if (this.history.anchor) {
        this.history.preview(next);
        this.history.end();
      } else this.history.commit(next);
    } else this.history.preview(next);
  }

  /**
   * Copia lo seleccionado. Además del portapapeles interno, deja en el del
   * sistema un SVG en puntos (Illustrator lo pega como dibujo editable) que
   * lleva dentro las formas de GISDrawer (al pegarlo aquí vuelve exacto y
   * georreferenciado). Devuelve ese SVG.
   */
  copy({ toSystem = true } = {}) {
    this.clipboard = copyShapes(this.history.doc, this.editor.selection);
    this.pasteN = 0;
    this.updateContextBar();
    if (!this.clipboard.length) return null;
    const svg = selectionSvg(this.clipboard, { refScale: this.history.doc.refScale, est: this.editor.est(), name: this.layerOf(this.clipboard[0].id)?.name || 'GISDrawer' });
    // ¿quedó también en el portapapeles del sistema? Si es así, un texto que aparezca ahí después es más nuevo
    this.clipSynced = false;
    if (toSystem && svg) navigator.clipboard?.writeText(svg).then(() => (this.clipSynced = true), () => null);
    this.message(`${this.clipboard.length} objeto(s) copiado(s) · se pueden pegar en Illustrator`);
    return svg;
  }

  cut(opts) {
    const svg = this.copy(opts);
    this.editor.deleteSelection();
    return svg;
  }

  /**
   * Pega un recorte (captura de pantalla o imagen copiada). Una imagen sin
   * georreferencia casi siempre es un mapa o una figura que hay que ubicar:
   * se ofrece georreferenciarla; si no, queda como capa de imagen en la vista
   * (y se puede georreferenciar después desde Archivo).
   */
  async pasteImage(file, { georef = false, hint = false, handle = null } = {}) {
    if (georef) return this.startGeoref(file);
    const layer = this.editor.ensureDrawableLayer();
    if (!layer) return;
    const bitmap = await createImageBitmap(file);
    const v = this.view;
    const wM = Math.min(v.w * 0.6, (v.h * 0.6 * bitmap.width) / bitmap.height) * v.mpp;
    const hM = (wM * bitmap.height) / bitmap.width;
    bitmap.close?.();
    const bounds = [v.cx - wM / 2, v.cy - hM / 2, v.cx + wM / 2, v.cy + hM / 2];
    let n = 1;
    walkShapes(allTopShapes(this.history.doc, { visibleOnly: false }).map((x) => x.shape), (s) => {
      if (s.type === 'image') n++;
    });
    // archivo del disco (no un recorte del portapapeles): queda vinculado por su nombre para actualizarlo después
    const fromDisk = file.name && file.name !== 'image.png' && !hint;
    const name = fromDisk ? file.name.replace(/\.\w+$/, '') : `Recorte ${n}`;
    const fileId = newId('F');
    const rec = { kind: 'image', name, format: 'bitmap', mime: file.type || 'image/png', buffer: await file.arrayBuffer(), bounds };
    await saveFile(fileId, rec);
    await this.registerImageHref(fileId, rec);
    // un objeto más de la capa activa: se mueve, escala, ordena y borra (Supr) como cualquier dibujo
    let img = makeImage(fileId, bounds, { name });
    if (fromDisk) {
      img = { ...img, link: { name: file.name, modified: file.lastModified || 0 } };
      if (handle) await putDocKey(`link:${fileId}`, handle);
    }
    this.history.commit(addShapes(this.history.doc, layer.id, [img]));
    this.editor.setSelection([img.id]);
    this.editor.changed();
    this.lastPastedImage = file;
    // solo llegó una imagen: si venía de Illustrator, su dibujo vectorial no se pudo leer
    const tip = hint && !isPhone() ? ' ¿Era un dibujo de Illustrator? Ctrl+Z y activa en Illustrator Preferencias → Gestión del portapapeles → «Copiar como: código SVG», o impórtalo con Importar → Illustrator / PDF.' : '';
    this.message(`Imagen pegada en la capa «${layer.name}»: arrástrala para moverla, ${isPhone() ? 'tira de una esquina para escalarla o de un lado para estirarla' : 'tira de sus esquinas para escalarla, de sus lados para estirarla y Supr la borra'}.${tip}`, tip ? 11000 : 6000);
  }

  /**
   * Lee el portapapeles del sistema con la API asíncrona (botones, Ctrl+F/B y,
   * si el evento `paste` no trajo dibujo, para buscar el SVG de Illustrator en
   * formatos que el evento no expone). Pide HTML y SVG sin «sanear» donde se
   * puede: el saneado de Chrome quita el SVG en línea del HTML.
   * @returns {Promise<{texts: Object<string,string>, blobs: Blob[], types: string[]}|null>}
   */
  async readClipboardApi() {
    if (!navigator.clipboard?.read) {
      try {
        const t = await navigator.clipboard?.readText?.();
        return t ? { texts: { 'text/plain': t }, blobs: [], types: ['text/plain'] } : null;
      } catch {
        return null;
      }
    }
    let items;
    try {
      // Safari muestra su globo «Pegar» en cada lectura y solo la permite dentro del toque: una sola, sin reintentos
      items = await (isAppleTouch() ? navigator.clipboard.read() : navigator.clipboard.read({ unsanitized: ['text/html', 'image/svg+xml'] }));
    } catch {
      if (isAppleTouch()) return null;
      try {
        items = await navigator.clipboard.read();
      } catch {
        try {
          const t = await navigator.clipboard.readText();
          return t ? { texts: { 'text/plain': t }, blobs: [], types: ['text/plain'] } : null;
        } catch {
          return null; // sin permiso
        }
      }
    }
    const data = { texts: {}, blobs: [], types: [] };
    for (const item of items || []) {
      for (const t of item.types) {
        data.types.push(t);
        try {
          const b = await item.getType(t);
          if (/^image\/(?!svg)|^application\/(pdf|illustrator|postscript)$/.test(t)) data.blobs.push(b);
          else data.texts[t] = await b.text();
        } catch {
          /* formato que no se deja leer */
        }
      }
    }
    return data;
  }

  /** Pegar desde un botón o Ctrl+F/B: el portapapeles del sistema si se puede leer, si no el interno. */
  async paste(inPlace, where = 'front') {
    let data = await this.readClipboardApi();
    // sin permiso y sin nada copiado aquí: en pantalla táctil no hay Ctrl+V, se pega a mano en un recuadro
    if (!data && !this.clipboard.length && this.isTouchUI()) {
      data = await askPaste(readTransfer);
      if (!data) return;
    }
    data ||= { texts: {}, blobs: [], types: [] };
    // Ctrl+F/B: como en Illustrator, justo delante o detrás de lo seleccionado
    return this.pasteData(data, { inPlace, where, anchor: inPlace && this.editor.selection.size ? new Set(this.editor.selection) : null });
  }

  /**
   * Pega lo que traiga el portapapeles, en este orden: archivos vectoriales
   * (SVG, PDF, AI), código SVG (de Illustrator, Inkscape, un navegador o el
   * propio GISDrawer), geometrías GIS en texto (GeoJSON, WKT, tabla de QGIS),
   * una imagen (captura, «Copiar imagen» del navegador, otro programa), texto
   * suelto y, si no hay nada de eso, lo copiado dentro de GISDrawer.
   */
  async pasteData(data, { inPlace = false, where = 'front', anchor = null, apiFallback = false } = {}) {
    const { hasSvg, svgFromHtml, svgFromDataUrl, imageSourcesFromHtml, featuresFromText } = await import('./io/clipFormats.js');
    const texts = data.texts || {};
    const blobs = data.blobs || [];
    const opts = { inPlace, where, anchor };
    // 1. archivos vectoriales copiados en el explorador de archivos o arrastrados al portapapeles
    for (const f of blobs) {
      const name = f.name || '';
      if (f.type === 'image/svg+xml' || /\.svg$/i.test(name)) return this.pasteText(await f.text(), opts);
      if (/^application\/(pdf|illustrator|postscript)$/.test(f.type) || /\.(pdf|ai)$/i.test(name)) return this.pastePdf(new Uint8Array(await f.arrayBuffer()), opts);
    }
    // 2. código SVG, bajo el nombre de formato que sea (según programa, versión y sistema)
    const plain = texts['text/plain'] || '';
    const html = texts['text/html'] || '';
    let svg = texts['image/svg+xml'] || (hasSvg(plain) ? plain : '') || svgFromDataUrl(plain) || svgFromHtml(html);
    if (!svg) for (const [t, v] of Object.entries(texts)) if (!/^text\/(plain|html)$/.test(t) && hasSvg(v)) svg = v;
    const image = blobs.find((f) => /^image\//.test(f.type) && f.type !== 'image/svg+xml');
    if (!svg && apiFallback && (image || !Object.keys(texts).length)) {
      // Illustrator deja el SVG en un formato que el evento `paste` no muestra: se busca por la API asíncrona
      const more = await this.readClipboardApi();
      const t = more?.texts || {};
      svg = t['image/svg+xml'] || svgFromHtml(t['text/html']) || Object.values(t).find(hasSvg) || '';
    }
    if (svg) return this.pasteText(svg, opts);
    // 3. geometrías GIS en texto
    if (this.mode === 'gis') {
      const feats = featuresFromText(plain);
      if (feats) return this.pasteFeatures(feats, opts);
    }
    // 4. imagen
    if (image) return this.pasteImage(image, { hint: !html });
    for (const src of imageSourcesFromHtml(html)) {
      const blob = await this.fetchImage(src);
      if (blob) return this.pasteImage(blob);
    }
    if (/^(https?:|data:image\/)\S+$/i.test(plain.trim()) && /^data:|\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|$)/i.test(plain.trim())) {
      const blob = await this.fetchImage(plain.trim());
      if (blob?.type === 'image/svg+xml') return this.pasteText(await blob.text(), opts);
      if (blob) return this.pasteImage(blob);
    }
    // 5. texto suelto (una nota, un mensaje), si es posterior a lo copiado aquí
    const words = plain.replace(/\r\n?/g, '\n').trim();
    if (words && (!this.clipboard.length || this.clipSynced)) {
      const layer = this.editor.addText(words.slice(0, 5000));
      if (layer) this.message(`Texto pegado en la capa «${layer.name}»`);
      return;
    }
    // 6. lo copiado en GISDrawer
    if (this.clipboard.length) return this.pasteInternal(inPlace, where, anchor);
    if (imageSourcesFromHtml(html).length) return this.message('La página no deja leer esa imagen: usa clic derecho → «Copiar imagen» y vuelve a pegar.', 8000);
    if (isPhone()) return this.message('El portapapeles está vacío o no trae dibujo, imagen ni texto.', 5000);
    this.message('El portapapeles no trae dibujo ni imagen. Desde Illustrator: Preferencias → Gestión del portapapeles → «Copiar como: código SVG».', 9000);
  }

  /** Imagen desde una URL (o data URL) de un HTML copiado; null si la página no la deja leer (CORS). */
  async fetchImage(src) {
    try {
      const r = await fetch(src, { mode: 'cors', credentials: 'omit' });
      if (!r.ok) return null;
      const b = await r.blob();
      return /^image\//.test(b.type) ? b : null;
    } catch {
      return null;
    }
  }

  /** Capa donde cae lo pegado: la de lo seleccionado si se pega delante/detrás de ello, si no la activa. */
  pasteLayer(anchor) {
    if (anchor?.size) {
      const l = layerOfShape(this.history.doc, [...anchor][0]);
      if (l && !l.locked && l.visible) return l;
    }
    return this.editor.ensureDrawableLayer();
  }

  /** PDF o .ai en el portapapeles: su dibujo, en la capa activa (las imágenes incrustadas no). */
  async pastePdf(bytes, opts) {
    const { pdfToSvg } = await import('./io/pdfImport.js');
    const r = pdfToSvg(bytes, { name: 'Portapapeles' });
    return this.pasteText(r.svg, { ...opts, unitMm: 25.4 / 72 });
  }

  /**
   * Pega código SVG: se convierte en dibujo (si lo copió GISDrawer, vuelven
   * sus formas exactas y georreferenciadas). Lo de fuera cae en el centro de
   * la vista.
   */
  async pasteText(text, { inPlace = false, where = 'front', anchor = null, unitMm = null } = {}) {
    const { importSvg } = await import('./io/svgImport.js');
    const doc = this.history.doc;
    const r = importSvg(text, { refScale: doc.refScale, center: [this.view.cx, this.view.cy], unitMm });
    if (r.region) return this.openRegion(r.region);
    if (r.gisdrawer) {
      this.clipboard = r.gisdrawer.shapes;
      this.pasteN = 0;
      return this.pasteInternal(inPlace, where, anchor);
    }
    if (r.images?.length) r.warnings.push(`${r.images.length} imagen(es) del SVG no se pegan: ábrelo con Importar → Illustrator / PDF`);
    if (!r.shapes.length) return this.message(`El SVG del portapapeles no trae formas${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, r.warnings.length ? 9000 : 4000);
    const layer = this.pasteLayer(anchor);
    if (!layer) return;
    const ids = new Set(r.shapes.map((x) => x.id));
    this.history.commit(insertShapes(doc, layer.id, r.shapes, { where, anchor }));
    this.editor.setSelection(ids);
    this.editor.snapDirty = true;
    const [w, hgt] = r.sizeMm;
    this.message(`${r.shapes.length} objeto(s) pegados desde SVG (${w.toFixed(0)} × ${hgt.toFixed(0)} mm de papel a 1:${doc.refScale.toLocaleString('es-CL')})${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, r.warnings.length ? 9000 : 4000);
  }

  /**
   * Geometrías GIS en texto (GeoJSON, WKT, «Copiar objetos» de QGIS): caen en
   * su lugar en el terreno, con sus atributos. Sin CRS declarado: lon/lat si
   * las coordenadas lo parecen, si no, el sistema del proyecto (UTM 19S).
   */
  async pasteFeatures(feats, { where = 'front', anchor = null } = {}) {
    const { toDocTransform } = await import('./io/crs.js');
    const { geometryToShapes, guessName } = await import('./io/features.js');
    const { looksLonLat } = await import('./io/clipFormats.js');
    const T = await toDocTransform(feats.crs || (looksLonLat(feats.coords) ? 4326 : 32719));
    const shapes = [];
    for (const f of feats.features) {
      for (const s of geometryToShapes(f.geometry, f.properties, T)) {
        s.name = guessName(f.properties, s.name);
        shapes.push(s);
      }
    }
    if (!shapes.length) return this.message('Las geometrías del portapapeles están vacías');
    const layer = this.pasteLayer(anchor);
    if (!layer) return;
    this.history.commit(insertShapes(this.history.doc, layer.id, shapes, { where, anchor }));
    this.editor.setSelection(shapes.map((s) => s.id));
    this.editor.snapDirty = true;
    const b = unionBBox(shapes.map((s) => shapeBBox(s, this.editor.est())));
    const v = this.view;
    const [hw, hh] = [(v.w * v.mpp) / 2, (v.h * v.mpp) / 2];
    if (b && (b.x > v.cx + hw || b.x + b.w < v.cx - hw || b.y > v.cy + hh || b.y + b.h < v.cy - hh)) this.zoomToShapes(shapes);
    this.message(`${shapes.length} objeto(s) pegados en su lugar desde ${feats.crs ? `el CRS ${feats.crs}` : looksLonLat(feats.coords) ? 'lon/lat (WGS84)' : 'coordenadas del proyecto'}`, 5000);
  }

  /**
   * Pega lo copiado en GISDrawer. Ctrl+V: en el centro de la vista (si se
   * pega otra vez sin mover la vista, cada copia se corre un poco); en el
   * lugar (Ctrl+F/B, Ctrl+Mayús+V): mismas coordenadas.
   */
  pasteInternal(inPlace, where = 'front', anchor = null) {
    if (!this.clipboard.length) return;
    const layer = this.pasteLayer(anchor);
    if (!layer) return;
    const v = this.view;
    const at = `${v.cx}|${v.cy}|${v.mpp}`;
    this.pasteN = !inPlace && this.lastPasteAt === at ? (this.pasteN || 0) + 1 : 0;
    if (!inPlace) this.lastPasteAt = at;
    const step = 12 * v.mpp * this.pasteN;
    const r = pasteShapes(this.history.doc, this.clipboard, layer.id, { inPlace, center: [v.cx, v.cy], est: this.editor.est(), offset: [step, -step], where, anchor });
    this.history.commit(r.doc);
    this.editor.setSelection(r.ids);
    this.editor.snapDirty = true;
  }

  commandKey(e) {
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const ed = this.editor;
    const doc = this.history.doc;
    const run = (f) => {
      e.preventDefault();
      f();
    };
    if (!mod) return;
    if (e.key === 'F10') return run(() => this.showPanel('style'));
    if (k === 'z' && !e.shiftKey) return run(() => this.history.undo());
    if ((k === 'z' && e.shiftKey) || k === 'y') return run(() => this.history.redo());
    // Ctrl+C/X/V los atienden los eventos copy/cut/paste del navegador (ver
    // setupClipboard): son los únicos que leen y escriben el portapapeles del
    // sistema sin pedir permiso, y por ahí entra lo copiado en Illustrator.
    if (k === 'c' || k === 'x') return;
    if (k === 'v') {
      this.pasteInPlaceNext = e.shiftKey || e.altKey;
      return;
    }
    // Ctrl+F / Ctrl+B: pegar en el lugar, delante o detrás (Illustrator)
    if (k === 'f') return run(() => this.paste(true, 'front'));
    if (k === 'b') return run(() => this.paste(true, 'back'));
    // Ctrl+S+D (S y luego D, sin soltar Ctrl): guardar en Google Drive, en el mismo archivo
    if (k === 'd' && this.sChordT) {
      clearTimeout(this.sChordT);
      this.sChordT = null;
      return run(() => this.saveToDrive().catch((err) => this.message(`Error: ${err.message}`, 6000)));
    }
    if (k === 'd') return run(() => ed.duplicate());
    if ((k === 'm' || e.code === 'KeyM') && e.shiftKey) return run(() => this.transformDialog({ inPlace: e.altKey }));
    if (k === 'a' && e.shiftKey) return run(() => ed.setSelection([]));
    if (k === 'a') return run(() => ed.selectAll());
    if (k === 's' && e.shiftKey) return run(() => this.saveProject({ as: true }).catch((err) => this.message(`Error: ${err.message}`, 6000)));
    if (k === 's') {
      // Ctrl+S: guardado rápido en el mismo archivo. Se espera un instante por si sigue la D (Ctrl+S+D = Drive)
      return run(() => {
        clearTimeout(this.sChordT);
        this.sChordT = setTimeout(() => {
          this.sChordT = null;
          this.saveProject().catch((err) => this.message(`Error: ${err.message}`, 6000));
        }, 450);
      });
    }
    if (k === 'o') return run(() => this.openProject().catch((err) => this.message(`Error: ${err.message}`, 6000)));
    if (k === 'p') return run(() => this.showPanel('layout'));
    if (k === 'j') return run(() => this.joinOrMerge());
    if (k === 'l')
      return run(() => {
        const l = makeVectorLayer(`Capa ${doc.layers.filter((x) => x.kind === 'vector').length + 1}`);
        this.history.commit(addLayer(doc, l, doc.activeLayerId));
        this.message(`Nueva capa: ${l.name}`);
      });
    if (e.code === 'Digit1') return run(() => this.view.setScale(doc.refScale));
    if (e.code === 'Digit2') return run(() => (e.altKey ? this.unlockAll() : this.lockSelection()));
    if (e.code === 'Digit3') return run(() => (e.altKey ? this.showAll() : this.hideSelection()));
    if (k === 'g' && !e.shiftKey)
      return run(() => {
        const r = group(doc, ed.selection);
        if (r.id) {
          this.history.commit(r.doc);
          ed.setSelection([r.id]);
        }
      });
    if (k === 'g' && e.shiftKey)
      return run(() => {
        const r = ungroup(doc, ed.selection);
        if (r.ids.size) {
          this.history.commit(r.doc);
          ed.setSelection(r.ids);
        }
      });
    if (e.code === 'Digit7')
      return run(() => {
        const r = e.altKey ? ungroup(doc, ed.selection) : group(doc, ed.selection, { clip: true });
        if (r.error) return this.message(r.error);
        if (r.id || r.ids?.size) {
          this.history.commit(r.doc);
          ed.setSelection(r.id ? [r.id] : r.ids);
        }
      });
    if (e.code === 'BracketRight') return run(() => this.history.commit(arrange(doc, ed.selection, e.shiftKey ? 'front' : 'forward')));
    if (e.code === 'BracketLeft') return run(() => this.history.commit(arrange(doc, ed.selection, e.shiftKey ? 'back' : 'backward')));
    if (k === '0') return run(() => this.zoomToShapes(allTopShapes(doc).map((x) => x.shape)));
    if (k === '=' || k === '+') return run(() => this.view.zoomAt(1 / 1.5));
    if (k === '-') return run(() => this.view.zoomAt(1.5));
  }

  /** Atajos de una tecla que no son herramientas (X, Mayús+X, D, /, Tab, ?, F1, F7). */
  plainKey(e) {
    const run = (f) => {
      e.preventDefault();
      f();
      return true;
    };
    if (e.key === '?' || e.key === 'F1') return run(() => this.toggleHelp());
    if (e.key === 'Tab' && (document.activeElement === document.body || !document.activeElement)) return run(() => this.togglePanel());
    if (e.key === 'F7') return run(() => this.showPanel('layers'));
    if (e.key === '/') return run(() => this.noneColor());
    const k = e.key.toLowerCase();
    if (k === 'x' && e.shiftKey) return run(() => this.swapColors());
    if (k === 'x') return run(() => this.setSwatchFront(this.swatchFront === 'fill' ? 'stroke' : 'fill'));
    if (k === 'd' && !e.shiftKey) return run(() => this.defaultColors());
    // [ y ]: radio de Deform y del pincel de Suavizar
    if ((e.key === '[' || e.key === ']') && this.editor.tool === 'drag') {
      const v = Math.max(5, Math.min(100, this.settings.dragReach + (e.key === ']' ? 10 : -10)));
      return run(() => {
        this.saveSettings({ dragReach: v });
        this.renderPropbar();
        this.message(`Alcance: ${v} %`, 1200);
      });
    }
    if ((e.key === '[' || e.key === ']') && (this.editor.tool === 'deform' || this.editor.tool === 'smooth')) {
      const key = this.editor.tool === 'deform' ? 'deformRadius' : 'smoothRadius';
      const [lo, hi] = key === 'deformRadius' ? [10, 300] : [6, 80];
      const v = Math.max(lo, Math.min(hi, Math.round(this.settings[key] * (e.key === ']' ? 1.2 : 1 / 1.2))));
      return run(() => {
        this.saveSettings({ [key]: v });
        this.renderPropbar();
        this.editor.changed();
        this.message(`Radio: ${v} px`, 1200);
      });
    }
    return false;
  }

  /* --------------------------------------------------------- texto */

  /**
   * Cuadro de edición de texto sobre el mapa. Se abre con la letra a un
   * tamaño legible (no el del mapa, que puede ser diminuto), crece con lo que
   * se escribe y se cierra con Enter (Mayús+Enter = salto de línea), Esc o
   * tocando fuera.
   */
  editText(shape, isNew = false) {
    const host = document.getElementById('text-editor').parentElement;
    const [x, y] = this.view.stageToHost(...this.view.toScreen(shape.x, shape.y));
    const fpx = Math.max(15, Math.min(40, shape.fontSize * paperUnits(this.view, this.history.doc.refScale).ptToPx));
    this.closeTextEditor?.();
    const color = shape.style?.fill && shape.style.fill !== 'none' ? shape.style.fill : '#111827';
    const ed = openRichEditor({
      host,
      rect: { left: Math.max(4, Math.min(x - 8, this.view.vw - 260)), top: Math.max(4, y - fpx * 1.35), width: Math.min(this.view.vw - 16, Math.max(260, (shape.text || '').split('\n').reduce((m, l) => Math.max(m, l.length), 9) * fpx * 0.62 + 20)) },
      shape,
      fontPx: fpx,
      color,
      isNew,
      onDone: (res) => {
        this.closeTextEditor = null;
        const current = findTopShape(this.history.doc, shape.id)?.shape;
        if (!current) return;
        // Esc descarta: un texto nuevo desaparece, uno existente queda como estaba
        if ((!res && isNew) || (res && !res.text.trim())) {
          this.history.commit(mapShapes(this.history.doc, [shape.id], () => null));
          this.editor.setSelection([]);
          return;
        }
        if (!res) return;
        const runs = res.runs;
        if (res.text !== current.text || JSON.stringify(runs) !== JSON.stringify(current.runs || [])) {
          this.history.commit(mapShapes(this.history.doc, [shape.id], (s) => {
            const n = { ...s, text: res.text, name: res.text.split('\n')[0].slice(0, 40) };
            if (runs.length) n.runs = runs;
            else delete n.runs;
            return n;
          }));
        }
        if (isNew) this.editor.setTool('select');
      },
    });
    this.closeTextEditor = () => ed.close(true);
  }

  /* --------------------------------------------------------- vista */

  zoomToShapes(shapes) {
    const box = unionBBox(shapes.map((s) => shapeBBox(s, this.editor.est())));
    if (box) this.view.fit(box.w || box.h ? box : { x: box.x - 500, y: box.y - 500, w: 1000, h: 1000 });
  }

  zoomToImage(layer) {
    const img = imageRect(layer);
    if (img) this.view.fit({ x: img.x0, y: img.y0, w: img.x1 - img.x0, h: img.y1 - img.y0 });
  }

  async gotoCoords() {
    const t = await askText('Ir a coordenadas', '', {
      placeholder: '33°27\'12"S, 70°40\'W  ·  -33.45, -70.67  ·  346000 6297000',
      hint: '«lat, lon» en grados (decimales o con °\'") o «E N» en metros UTM 19S.',
      ok: 'Ir',
      preview: coordPreview,
      validate: (v) => (parseCoordText(v) ? '' : 'No entiendo esas coordenadas.'),
    });
    const xy = t && parseCoordText(t);
    if (!xy) return;
    [this.view.cx, this.view.cy] = xy;
    if (this.view.mpp > 20) this.view.mpp = 10;
    this.view.emit();
  }

  /**
   * Sistema de coordenadas de un archivo que no lo declara: lista de los
   * habituales en Chile y un código EPSG libre, validado.
   */
  async askEpsg(title, value = 32719) {
    const common = {
      32719: 'WGS84 / UTM 19S (32719)',
      32718: 'WGS84 / UTM 18S (32718)',
      32720: 'WGS84 / UTM 20S (32720)',
      4326: 'WGS84 geográficas, lat/lon (4326)',
      24879: 'PSAD56 / UTM 19S (24879)',
      24878: 'PSAD56 / UTM 18S (24878)',
      29189: 'SAD69 / UTM 19S (29189)',
      31979: 'SIRGAS 2000 / UTM 19S (31979)',
      3857: 'Web Mercator (3857)',
      other: 'Otro código EPSG…',
    };
    const r = await askForm({
      title,
      fields: [
        { key: 'pick', label: 'Sistema', type: 'select', options: common, value: common[value] ? value : 'other' },
        { key: 'code', label: 'EPSG (si es «otro»)', type: 'text', value: common[value] ? '' : String(value), placeholder: 'p. ej. 32719' },
      ],
      validate: (v) => (v.pick !== 'other' || proj4Def(v.code) ? '' : 'Código EPSG no reconocido (UTM WGS84, PSAD56, SAD69, SIRGAS, 4326 o 3857).'),
    });
    if (!r) return null;
    return Number(r.pick === 'other' ? r.code : r.pick);
  }

  async startGeoref(file = null) {
    const { startGeoref } = await import('./ui/georefSession.js');
    return startGeoref(this, file);
  }

  layoutPanel() {
    return this.layout.panel();
  }

  /* --------------------------------------------------------- archivos */

  /** Cierra los editores de texto abiertos (confirmando lo escrito) para que el guardado no pierda nada. */
  flushEdits() {
    this.closeTextEditor?.();
    this.layout?.closeEditor?.();
  }

  /**
   * Registro de un archivo raster para incrustarlo en el proyecto: el de
   * IndexedDB o, si aún no se escribió allí (recién pegado, importación de PDF
   * en curso) o falló, la imagen que está en memoria codificada como PNG.
   */
  async fileRecord(id) {
    const rec = await loadFile(id);
    if (rec?.buffer) return rec;
    const img = imageFiles.get(id);
    if (!img?.bitmap) return null;
    const c = new OffscreenCanvas(img.bitmap.width, img.bitmap.height);
    c.getContext('2d').drawImage(img.bitmap, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    return { kind: 'image', name: 'imagen.png', format: 'bitmap', mime: 'image/png', buffer: await blob.arrayBuffer(), bounds: [img.x0, img.y0, img.x1, img.y1] };
  }

  /** Proyecto como Blob, con sus imágenes y modelos de elevación incrustados; avisa si alguno no pudo ir. */
  async projectBlob() {
    this.flushEdits();
    const r = await packProject(this.history.doc, (id) => this.fileRecord(id));
    if (r.missing.length) this.message(`Atención: no se pudo incrustar el archivo de ${r.missing.length} capa(s) (${r.missing.slice(0, 3).join(', ')}); en otro equipo esas capas quedarán vacías. Vuelve a importarlas y guarda de nuevo.`, 12000);
    return r;
  }

  /** ¿El navegador deja escribir de nuevo en el mismo archivo? (Chrome / Edge de escritorio) */
  get canWriteFiles() {
    return typeof window.showSaveFilePicker === 'function';
  }

  /** Archivo del disco ligado al proyecto (para Ctrl+S); se recuerda por proyecto en el navegador. */
  async setFileHandle(handle) {
    this.fileHandle = handle || null;
    const id = this.history.doc.projectId;
    if (id) await putDocKey(`handle:${id}`, this.fileHandle).catch(() => null);
  }

  async restoreFileHandle() {
    this.fileHandle = null;
    const id = this.history.doc.projectId;
    if (!id || !this.canWriteFiles) return;
    const h = await getDocKey(`handle:${id}`).catch(() => null);
    if (h && typeof h.createWritable === 'function') this.fileHandle = h;
  }

  /**
   * Guardar proyecto. Ctrl+S: en el MISMO archivo de la última vez (abierto o
   * guardado), sin preguntar; la primera vez, o con «Guardar como…»
   * (Ctrl+Mayús+S), se elige dónde. Donde el navegador no deja escribir en
   * un archivo (Safari, Firefox, iPad) se descarga una copia.
   */
  async saveProject({ as = false } = {}) {
    const doc = this.history.doc;
    const r = await this.projectBlob();
    const suggested = /\.gisdrawer$/i.test(doc.fileName || '') ? doc.fileName : `${fileBase(doc.title)}.gisdrawer`;
    const size = r.count ? ` con ${r.count} archivo(s) raster (${(r.blob.size / 1048576).toFixed(1)} MB)` : '';
    if (this.canWriteFiles) {
      let handle = as ? null : this.fileHandle;
      if (handle) {
        // el permiso de escritura puede haber vencido (otra sesión): se vuelve a pedir
        const ok = (await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted' || (await handle.requestPermission?.({ mode: 'readwrite' })) === 'granted';
        if (!ok) handle = null;
      }
      if (!handle) {
        try {
          handle = await window.showSaveFilePicker({ suggestedName: suggested, types: [{ description: 'Proyecto GISDrawer', accept: { 'application/json': ['.gisdrawer'] } }] });
        } catch (err) {
          if (err?.name === 'AbortError') return;
          throw err;
        }
      }
      const w = await handle.createWritable();
      await w.write(r.blob);
      await w.close();
      await this.setFileHandle(handle);
      this.history.silent({ ...this.history.doc, fileName: handle.name });
      rememberProject(this.history.doc, { name: handle.name, source: 'archivo' }).catch(() => null);
      if (!r.missing.length) this.message(`Guardado en ${handle.name}${size}`, 3000);
      return;
    }
    download(r.blob, suggested, 'application/json');
    this.history.silent({ ...this.history.doc, fileName: suggested });
    rememberProject(this.history.doc, { name: suggested, source: 'archivo' }).catch(() => null);
    if (!r.missing.length) this.message(`Proyecto descargado${size}. Este navegador no deja escribir en el mismo archivo: guarda una copia nueva (el trabajo además queda guardado solo en el navegador).`, 6000);
  }

  async openProject(file = null) {
    let handle = null;
    let f = file;
    if (!f && typeof window.showOpenFilePicker === 'function') {
      // con el selector del sistema queda el archivo ligado: Ctrl+S guarda ahí mismo
      try {
        [handle] = await window.showOpenFilePicker({ types: [{ description: 'Proyecto GISDrawer', accept: { 'application/json': ['.gisdrawer', '.json'] } }] });
      } catch (err) {
        if (err?.name === 'AbortError') return;
        throw err;
      }
      f = await handle.getFile();
    } else if (!f) [f] = await pickFiles(isAppleTouch() ? '' : '.gisdrawer,.json'); // en iPad, sin filtro: iOS deja .gisdrawer en gris
    if (!f) return;
    let raw = null;
    try {
      raw = JSON.parse(await f.text());
    } catch {
      raw = null;
    }
    if (!raw?.layers) throw new Error(`«${f.name}» no es un proyecto de GISDrawer (.gisdrawer)`);
    delete raw.app;
    // archivos raster incrustados: se pasan a IndexedDB (para la próxima vez) y se cargan ya
    const embedded = unpackFiles(raw);
    for (const [id, rec] of embedded) await saveFile(id, rec);
    const doc = normalizeDoc(raw);
    if (f.driveId) doc.driveFileId = f.driveId; // abierto desde Drive: «Guardar en Drive» lo actualiza
    else delete doc.driveFileId;
    doc.fileName = f.name;
    await this.flushSave();
    await this.loadDocument(doc, embedded, { name: f.name, source: f.driveId ? 'drive' : 'archivo' });
    await this.setFileHandle(handle);
    if (embedded.size) this.message(`Proyecto abierto con ${embedded.size} archivo(s) raster incrustado(s)`, 3500);
    await this.fetchDriveAssets(doc);
  }

  async importGpkg(files = null) {
    files ??= await pickFiles('.gpkg', true);
    if (!files.length) return;
    this.message('Leyendo GeoPackage…', 0);
    const { importGeoPackage } = await import('./io/gpkg.js');
    let doc = this.history.doc;
    const all = [];
    const warnings = [];
    for (const f of files) {
      const res = await importGeoPackage(await f.arrayBuffer(), { refScale: doc.refScale });
      warnings.push(...res.warnings);
      for (const L of res.layers) {
        const layer = makeVectorLayer(L.name, { items: L.items, fields: L.fields });
        if (L.labels) layer.labels = { ...layer.labels, ...L.labels };
        doc = addLayer(doc, layer, doc.activeLayerId);
        all.push(...L.items);
      }
    }
    this.history.commit(doc);
    if (all.length) this.zoomToShapes(all);
    this.message(`${all.length} elemento(s) importados${warnings.length ? ` · ${warnings.length} aviso(s): ${warnings.slice(0, 2).join(' / ')}` : ''}`, warnings.length ? 9000 : 3000);
  }

  /** Proyecto de FieldDraw: una capa por tipo (unidades, trazas, medidas, puntos de control), con su simbología. */
  async importFieldDraw(file = null) {
    const [f] = file ? [file] : await pickFiles('.json,.fdproj,.zip,.geojson');
    if (!f) return;
    this.message('Leyendo proyecto de FieldDraw…', 0);
    const { readFieldDrawFile, importFieldDraw } = await import('./io/fielddraw.js');
    const r = importFieldDraw(await readFieldDrawFile(f), { refScale: this.history.doc.refScale });
    if (!r.count) return this.message('El proyecto no trae elementos dibujables');
    let doc = this.history.doc;
    const all = [];
    for (const L of r.layers) {
      const layer = makeVectorLayer(L.name, { items: L.items, fields: L.fields });
      if (L.labels) layer.labels = { ...layer.labels, ...L.labels };
      doc = addLayer(doc, layer, doc.activeLayerId);
      all.push(...L.items);
    }
    this.history.commit(doc);
    this.zoomToShapes(all);
    this.message(`FieldDraw «${r.name}»: ${r.count} elemento(s) en ${r.layers.length} capa(s)${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, r.warnings.length ? 9000 : 4000);
  }

  /**
   * Archivo SVG (Illustrator, Inkscape…), .ai nativo de Illustrator o PDF
   * vectorial: una capa de GISDrawer por cada capa de primer nivel (en el .ai,
   * por cada capa de Illustrator; las ocultas llegan ocultas).
   */
  async importSvgFile(file = null) {
    const [f] = file ? [file] : await pickFiles('.svg,.ai,.pdf,image/svg+xml,application/pdf,application/illustrator,application/postscript');
    if (!f) return;
    this.message(`Leyendo ${f.name}…`, 0);
    let buf;
    try {
      buf = new Uint8Array(await f.arrayBuffer());
    } catch {
      buf = new Uint8Array(0);
    }
    // un archivo de la nube (Drive, iCloud) que el sistema no terminó de bajar llega vacío o no se deja leer
    if (!buf.length) throw new Error(`No se pudo leer «${f.name}» porque llegó vacío o no terminó de bajar de la nube. Guárdalo primero en el iPad o el equipo y vuelve a importarlo`);
    const head = new TextDecoder('latin1').decode(buf.subarray(0, 1024));
    const base = f.name.replace(/\.\w+$/, '');
    if (/%PDF-|%!PS-Adobe/.test(head) || /\.(ai|pdf)$/i.test(f.name)) return this.openPdfProject(buf, f.name);
    const doc0 = this.history.doc;
    const { importSvg } = await import('./io/svgImport.js');
    const r = importSvg(new TextDecoder().decode(buf), { refScale: doc0.refScale, center: [this.view.cx, this.view.cy] });
    if (r.region) return this.openRegion(r.region, f.name);
    if (r.gisdrawer) {
      this.message('');
      this.clipboard = r.gisdrawer.shapes;
      return this.pasteInternal(true);
    }
    let doc = doc0;
    const all = [];
    const made = []; // capa vectorial de cada capa del SVG (o null)
    for (const L of r.layers) {
      if (!L.shapes.length) {
        made.push(null);
        continue;
      }
      const layer = makeVectorLayer(L.name || base, { items: L.shapes });
      doc = addLayer(doc, layer, doc.activeLayerId);
      made.push(layer);
      all.push(...L.shapes);
    }
    // imágenes incrustadas: bajo la capa que las contiene (encima, si se funden multiplicando)
    let nImg = 0;
    const boxes = [];
    for (const im of r.images || []) {
      let built;
      try {
        built = await rasterizeSvgImage(im);
      } catch (err) {
        console.warn('imagen del SVG', err);
        continue;
      }
      const fileId = newId('F');
      const [x0, y0, x1, y1] = built.bounds;
      imageFiles.set(fileId, { bitmap: built.bitmap, x0, y0, x1, y1 });
      built.blob
        .then((b) => b.arrayBuffer())
        .then((buffer) => saveFile(fileId, { kind: 'image', name: `${base}.png`, format: 'bitmap', mime: 'image/png', buffer, bounds: built.bounds }))
        .catch(() => null);
      const owner = made[im.layer] || null;
      const l = makeRasterLayer('image', `${owner?.name || im.name || base} · imagen`, { fileId, bounds: built.bounds }, { blend: im.blend || 'normal' });
      const layers = doc.layers.slice();
      const prev = !owner && im.after >= 0 ? made.slice(0, im.after + 1).reverse().find(Boolean) : null;
      let at;
      if (owner) at = layers.findIndex((x) => x.id === owner.id) + (l.blend !== 'normal' ? 1 : 0);
      else if (prev) at = layers.findIndex((x) => x.id === prev.id) + 1;
      else at = layers.findIndex((x) => made.includes(x));
      if (at < 0) at = layers.length;
      layers.splice(at, 0, l);
      doc = { ...doc, layers };
      boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      nImg++;
    }
    if (!all.length && !nImg) return this.message(`${f.name} no trae formas vectoriales${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, 6000);
    this.history.commit(doc);
    if (boxes.length) {
      const box = unionBBox([...all.map((s) => shapeBBox(s, this.editor.est())), ...boxes]);
      if (box) this.view.fit(box);
    } else this.zoomToShapes(all);
    this.message(`${all.length} objeto(s) en ${r.layers.length} capa(s)${nImg ? ` y ${nImg} imagen(es)` : ''} desde ${f.name}${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, r.warnings.length ? 12000 : 6000);
  }

  /**
   * SVG exportado por GISDrawer y sin cambios: vuelven sus capas y objetos
   * originales (textos, tramas, halos, ornamentos, etiquetas), en su lugar, y
   * la vista queda en el mismo encuadre. En un proyecto vacío toma también la
   * escala de referencia y la hoja; en uno con dibujo a otra escala, la
   * geometría se ajusta para conservar el tamaño en papel.
   */
  async openRegion(region, fileName = 'el SVG') {
    let doc = this.history.doc;
    const empty = !doc.layers.some((l) => (l.kind === 'vector' ? l.items.length : l.kind === 'image'));
    let rect = region.rect;
    let f = null;
    if (empty) doc = { ...doc, refScale: region.refScale, ...(region.canvas ? { canvas: normalizeCanvas(region.canvas) } : {}) };
    else if (this.mode !== 'gis' && doc.refScale !== region.refScale) {
      const k = doc.refScale / region.refScale;
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      f = (p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k });
      rect = { x: cx - (rect.w * k) / 2, y: cy - (rect.h * k) / 2, w: rect.w * k, h: rect.h * k };
    }
    const blobOf = async (href) => (await fetch(href)).blob();
    const added = [];
    const files = new Map(); // archivo original → copia en este proyecto
    let n = 0;
    for (const { id: _id, group: _group, raster, items, ...rest } of region.layers) {
      if (raster) {
        if (!region.hrefs[raster]) continue;
        const blob = await blobOf(region.hrefs[raster]);
        const fileId = newId('F');
        const bounds = [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h];
        const [x0, y0, x1, y1] = bounds;
        imageFiles.set(fileId, { bitmap: await createImageBitmap(blob), x0, y0, x1, y1 });
        await saveFile(fileId, { kind: 'image', name: rest.name, format: 'bitmap', mime: blob.type, buffer: await blob.arrayBuffer(), bounds });
        added.push(makeRasterLayer('image', rest.name, { fileId, bounds }, { opacity: rest.opacity, blend: rest.blend }));
        continue;
      }
      const offsets = {};
      const out = [];
      for (const item of items) {
        const c = cloneShape(item);
        if (rest.labels?.offsets?.[item.id]) offsets[c.id] = rest.labels.offsets[item.id];
        // imágenes dentro de la capa: su archivo viene en el SVG
        const from = [];
        walkShapes([item], (s) => from.push(s));
        let i = 0;
        const pics = [];
        walkShapes([c], (s) => pics.push([s, from[i++]]));
        for (const [s, old] of pics) {
          if (s.type !== 'image' || !region.hrefs[old.id]) continue;
          if (!files.has(old.fileId)) {
            const blob = await blobOf(region.hrefs[old.id]);
            const fileId = newId('F');
            const rec = { kind: 'image', name: s.name || 'Imagen', format: 'bitmap', mime: blob.type, buffer: await blob.arrayBuffer(), bounds: [0, 0, 1, 1] };
            await saveFile(fileId, rec);
            await this.registerImageHref(fileId, rec);
            files.set(old.fileId, fileId);
          }
          s.fileId = files.get(old.fileId);
        }
        out.push(f ? scaleWaves(mapPoints(c, f), doc.refScale / region.refScale) : c);
      }
      n += out.length;
      added.push(makeVectorLayer(rest.name, { ...rest, items: out, ...(rest.labels ? { labels: { ...rest.labels, offsets } } : {}) }));
    }
    if (!added.length) return this.message(`${fileName} no trae objetos`, 6000);
    const active = [...added].reverse().find((l) => l.kind === 'vector');
    this.history.commit({ ...doc, layers: [...doc.layers, ...added], ...(active ? { activeLayerId: active.id } : {}) });
    this.view.fit(rect, 0);
    this.message(`${n} objeto(s) en ${added.length} capa(s) desde ${fileName}, tal como se exportaron`, 6000);
  }

  /**
   * .ai de Illustrator o PDF: se abre como PROYECTO NUEVO (Ctrl+Z vuelve al
   * anterior), con una capa vectorial por capa de Illustrator y una capa de
   * imagen por cada imagen incrustada, bajo las vectoriales. El mapa base
   * queda oculto: la figura no está georreferenciada.
   */
  async openPdfProject(buf, fileName) {
    this.flushEdits();
    this.message(`Leyendo ${fileName}…`, 0);
    await new Promise((r) => setTimeout(r, 30));
    const title = fileName.replace(/\.\w+$/, '');
    const fresh = { ...newDocument(), title };
    const canvasMode = this.mode !== 'gis';
    // en Canvas la hoja toma el tamaño de la mesa de trabajo del .ai y el dibujo cae sobre ella
    const r = await importPdfOffThread(buf, { refScale: fresh.refScale, center: [this.view.cx, this.view.cy], name: title, placeCanvas: canvasMode });
    if (r.canvas) fresh.canvas = r.canvas;
    if (!r.layers.some((L) => L.shapes.length) && !r.images.length) return this.message(`${fileName} no trae formas ni imágenes${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, 6000);
    const placeholder = fresh.activeLayerId; // la capa «Dibujo» vacía del proyecto nuevo
    const doc0 = { ...fresh, layers: fresh.layers.map((l) => (l.kind === 'basemap' ? { ...l, visible: false } : l)) };
    const hidden = new Set(r.hiddenLayers || []);
    const locked = new Set(r.lockedLayers || []);
    // apilado de abajo hacia arriba, como en Illustrator: capas vectoriales e imágenes intercaladas
    const byId = new Map(r.layers.filter((L) => L.svgId).map((L) => [L.svgId, L]));
    const inStack = new Set((r.stack || []).filter((e) => e.svgId).map((e) => e.svgId));
    const looseVec = r.layers.filter((L) => !L.svgId || !inStack.has(L.svgId)).map((L) => ({ vec: L }));
    // sin apilado (no debería pasar): las imágenes debajo de todo, como antes
    const stack = r.stack?.length ? [...looseVec, ...r.stack] : [...r.images.map((_, i) => ({ image: i })), ...looseVec];
    const all = [];
    const boxes = [];
    const newLayers = [];
    const built = new Map();
    const count = new Map();
    for (const im of r.images) count.set(im.layer, (count.get(im.layer) || 0) + 1);
    const seen = new Map();
    if (r.images.length) this.message(`Preparando ${r.images.length} imagen(es) de ${fileName}…`, 0);
    for (const e of stack) {
      if (e.image == null) {
        const L = e.vec || byId.get(e.svgId);
        if (!L?.shapes.length) continue;
        const orig = e.layer ?? L.name;
        const layer = makeVectorLayer(L.name || title, { items: L.shapes, blend: e.blend || 'normal' });
        if (hidden.has(orig) || hidden.has(L.name)) layer.visible = false;
        if (locked.has(orig) || locked.has(L.name)) layer.locked = true;
        newLayers.push(layer);
        all.push(...L.shapes);
        continue;
      }
      const im = r.images[e.image];
      if (!im) continue;
      let fileId = null;
      // una misma imagen colocada varias veces con igual tamaño (y sin recortes) comparte el archivo
      const key = im.composite || im.clips?.length ? null : [im.T.slice(0, 4).map((v) => v.toFixed(6)).join(), im.opacity].join('|');
      let byPx = null;
      if (key) {
        byPx = built.get(im.px);
        if (!byPx) built.set(im.px, (byPx = new Map()));
        fileId = byPx.get(key) || null;
      }
      if (!fileId) {
        let made;
        try {
          made = await rasterizePdfImage(im);
        } catch (err) {
          console.warn('imagen del PDF', err);
          continue;
        }
        const { bitmap, blob } = made;
        fileId = newId('F');
        imageFiles.set(fileId, { bitmap, x0: im.bounds[0], y0: im.bounds[1], x1: im.bounds[2], y1: im.bounds[3] });
        // el PNG para guardar se codifica y escribe en segundo plano: el dibujo ya se puede ver y usar
        const id = fileId;
        blob
          .then((b) => b.arrayBuffer())
          .then((buffer) => saveFile(id, { kind: 'image', name: `${title}.png`, format: 'bitmap', mime: 'image/png', buffer, bounds: im.bounds }))
          .catch(() => null);
        if (byPx) byPx.set(key, fileId);
      }
      const k = (seen.get(im.layer) || 0) + 1;
      seen.set(im.layer, k);
      const name = `${im.layer || title}${count.get(im.layer) > 1 ? ` · imagen ${k}` : ' · imagen'}`;
      const l = makeRasterLayer('image', name, { fileId, bounds: im.bounds }, { blend: im.blend || 'normal' });
      if (hidden.has(im.layer)) l.visible = false;
      newLayers.push(l);
      boxes.push({ x: im.bounds[0], y: im.bounds[1], w: im.bounds[2] - im.bounds[0], h: im.bounds[3] - im.bounds[1] });
    }
    const base = all.length ? doc0.layers.filter((l) => l.id !== placeholder) : doc0.layers;
    const topVec = [...newLayers].reverse().find((l) => l.kind === 'vector');
    const doc = { ...doc0, layers: [...base, ...newLayers], activeLayerId: topVec?.id || doc0.activeLayerId };
    this.history.commit(doc);
    if (canvasMode) {
      this.applyCanvasDefaults();
      this.fitCanvas();
    } else {
      const box = unionBBox([...all.map((s) => shapeBBox(s, this.editor.est())), ...boxes]);
      if (box) this.view.fit(box);
    }
    const nVec = doc.layers.filter((l) => l.kind === 'vector').length;
    this.message(`Proyecto nuevo «${title}»: ${all.length} objeto(s) en ${nVec} capa(s)${r.images.length ? ` y ${r.images.length} imagen(es)` : ''} · Ctrl+Z vuelve al proyecto anterior${r.warnings.length ? ` · ${r.warnings.join(' · ')}` : ''}`, 9000);
  }

  /** Imagen PNG / JPG como capa de imagen en el centro de la vista (modo Canvas). */
  async importPlainImage() {
    const picked = await this.pickImageFile();
    if (!picked) return;
    return this.pasteImage(picked.file, { handle: picked.handle });
  }

  /**
   * Elige un PNG / JPG del disco. Donde el navegador lo permite (Chrome, Edge)
   * se guarda además el «manejador» del archivo, con el que la imagen se puede
   * actualizar a su última versión sin volver a buscarla.
   * @returns {Promise<{file: File, handle: FileSystemFileHandle|null}|null>}
   */
  async pickImageFile() {
    if (window.showOpenFilePicker) {
      try {
        const [handle] = await window.showOpenFilePicker({ types: [{ description: 'Imagen', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] } }] });
        return { file: await handle.getFile(), handle };
      } catch (e) {
        if (e?.name === 'AbortError') return null;
      }
    }
    const [file] = await pickFiles('image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp');
    return file ? { file, handle: null } : null;
  }

  /** La imagen (objeto de primer nivel) `id` del documento, o null. */
  imageShape(id) {
    return allTopShapes(this.history.doc, { visibleOnly: false }).find((x) => x.shape.id === id && x.shape.type === 'image')?.shape || null;
  }

  /**
   * Imagen a la que se aplican vínculo y recorte: un objeto imagen (id de forma)
   * o una capa de imagen raster (id de capa). → { kind, link, crop, fileId, name } o null.
   */
  imageTarget(id) {
    const shape = this.imageShape(id);
    if (shape) return { kind: 'shape', id, shape, link: shape.link, crop: shape.crop || null, fileId: shape.fileId, name: shape.name };
    const layer = this.history.doc.layers.find((l) => l.id === id && l.kind === 'image');
    if (layer) return { kind: 'layer', id, layer, link: layer.settings.link, crop: layer.settings.crop || null, fileId: layer.settings.fileId, name: layer.name };
    return null;
  }

  /** Cambia el recorte de una imagen (objeto o capa) sin moverla. `final`: entra al historial. */
  cropImageTarget(id, patch, final) {
    const hist = this.history;
    if (!final && !hist.anchor) hist.begin();
    const base = hist.anchor || hist.doc;
    let next = base;
    const shape = allTopShapes(base, { visibleOnly: false }).find((x) => x.shape.id === id && x.shape.type === 'image')?.shape;
    if (shape) next = mapShapes(base, [id], () => cropImage(shape, patch));
    else {
      const layer = base.layers.find((l) => l.id === id && l.kind === 'image');
      const img = layer && imageRect(layer);
      if (!img) return;
      const r = cropBounds([img.x0, img.y0, img.x1, img.y1], layer.settings.crop, patch);
      next = updateLayer(base, id, (l) => {
        const settings = { ...l.settings, bounds: r.bounds };
        if (r.crop) settings.crop = r.crop;
        else delete settings.crop;
        return { ...l, settings };
      });
    }
    if (!final) return hist.preview(next);
    if (hist.anchor) {
      hist.preview(next);
      hist.end();
    } else hist.commit(next);
    this.panels.render();
  }

  /**
   * Cambia el archivo de la imagen `id` (objeto o capa) por `file` —versión
   * nueva o reemplazo—: queda en el mismo lugar, con el mismo ancho, giro y
   * recorte. Se deshace con Ctrl+Z.
   */
  async swapImageFile(id, file, { handle = null, link = undefined, verb = 'actualizada' } = {}) {
    const t = this.imageTarget(id);
    if (!t) return;
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      return this.message(`No se pudo leer «${file.name || 'la imagen'}» como imagen (PNG, JPG o WebP).`, 6000);
    }
    const { width, height } = bitmap;
    const fileId = newId('F');
    const newLink = link === null ? null : link || (file.name ? { name: file.name, modified: file.lastModified || 0 } : t.link || null);
    const old = t.link ? await getDocKey(`link:${t.fileId}`) : null;
    const hnd = handle || (link !== null ? old : null);
    if (hnd) await putDocKey(`link:${fileId}`, hnd);
    const rec = { kind: 'image', name: file.name || t.name, format: 'bitmap', mime: file.type || 'image/png', buffer: await file.arrayBuffer(), bounds: [0, 0, 1, 1] };
    let next;
    if (t.kind === 'shape') {
      bitmap.close?.();
      await saveFile(fileId, rec);
      await this.registerImageHref(fileId, rec);
      const s = relinkImage(t.shape, fileId, width, height, newLink ? { link: newLink } : {});
      if (!newLink) delete s.link;
      next = mapShapes(this.history.doc, [id], () => s);
    } else {
      const img = imageRect(t.layer);
      const vis = img ? [img.x0, img.y0, img.x1, img.y1] : t.layer.settings.bounds;
      if (!vis) return this.message('El archivo de esta imagen no está cargado: no se sabe dónde ubicar la versión nueva.', 6000);
      const bounds = relinkBounds(vis, t.crop, width, height);
      rec.bounds = fullBounds(bounds, t.crop);
      await saveFile(fileId, rec);
      imageFiles.set(fileId, { bitmap, x0: rec.bounds[0], y0: rec.bounds[1], x1: rec.bounds[2], y1: rec.bounds[3] });
      next = updateLayer(this.history.doc, id, (l) => {
        const settings = { ...l.settings, fileId, bounds };
        if (newLink) settings.link = newLink;
        else delete settings.link;
        return { ...l, settings };
      });
    }
    this.history.commit(next);
    this.editor.changed();
    this.panels.render();
    this.message(`Imagen «${t.name}» ${verb}${newLink ? ` · vinculada a ${newLink.name}` : ''} · Ctrl+Z la deshace`, 5000);
  }

  /**
   * Actualiza la imagen a la última versión de su archivo vinculado. Con el
   * manejador guardado (Chrome/Edge) la vuelve a leer del disco; si no (Safari,
   * iPad, o una imagen arrastrada) pide elegir el archivo otra vez.
   */
  async refreshImageLink(id) {
    const t = this.imageTarget(id);
    if (!t) return;
    const handle = await getDocKey(`link:${t.fileId}`);
    if (handle?.getFile) {
      try {
        const opts = { mode: 'read' };
        if ((await handle.queryPermission?.(opts)) !== 'granted' && (await handle.requestPermission?.(opts)) !== 'granted') throw new Error('sin permiso');
        const file = await handle.getFile();
        if (t.link?.modified && file.lastModified === t.link.modified) return this.message(`«${file.name}» no ha cambiado: la imagen ya es la última versión.`, 4000);
        return this.swapImageFile(id, file, { handle });
      } catch (e) {
        this.message(`No se pudo leer «${t.link?.name || 'el archivo'}» (${e?.message || 'movido o borrado'}): elígelo de nuevo.`, 6000);
      }
    } else if (t.link) this.message(`Elige la versión nueva de «${t.link.name}»`, 4000);
    return this.replaceImageFile(id, { verb: 'actualizada' });
  }

  /** Reemplaza (o vuelve a vincular) la imagen `id` por un archivo elegido. */
  async replaceImageFile(id, { verb = 'reemplazada' } = {}) {
    const picked = await this.pickImageFile();
    if (!picked) return;
    return this.swapImageFile(id, picked.file, { handle: picked.handle, verb });
  }

  /** Reemplaza la imagen `id` por la imagen del portapapeles (una captura nueva). */
  async replaceImageFromClipboard(id) {
    const data = await this.readClipboardApi();
    const blob = data?.blobs.find((b) => /^image\/(png|jpeg|webp|gif)/.test(b.type));
    if (!blob) return this.message('El portapapeles no tiene una imagen: copia o captura la versión nueva y vuelve a intentarlo.', 5000);
    return this.swapImageFile(id, blob, { link: null, verb: 'reemplazada por la del portapapeles' });
  }

  /** Importa un archivo según su extensión (lo usa Google Drive, que entrega un archivo cualquiera). */
  async importFile(f) {
    const ext = (/\.(\w+)$/.exec(f.name)?.[1] || '').toLowerCase();
    // proyecto con la extensión cambiada (Safari/iPad lo guarda como .gisdrawer.txt, o sin extensión)
    if (!['gisdrawer', 'json'].includes(ext) && f.size < 512 * 1024 * 1024 && /^(txt|text|bin|dat|)$/.test(ext) && looksLikeProject(await f.text())) return this.openProject(f);
    if (this.mode !== 'gis' && ['gpkg', 'geojson', 'fdproj', 'zip', 'asc', 'tif', 'tiff', 'qml', 'qlr'].includes(ext)) {
      throw new Error(`.${ext} es un formato GIS: cambia a modo GIS (botón GIS, arriba) para importarlo`);
    }
    switch (ext) {
      case 'gisdrawer':
        return this.openProject(f);
      case 'gpkg':
        return this.importGpkg([f]);
      case 'geojson':
        return this.importGeoJSON([f]);
      case 'json': {
        const raw = JSON.parse(await f.text());
        if (raw?.layers && raw.app === 'GISDrawer') return this.openProject(f);
        if (this.mode !== 'gis') throw new Error('Este .json es un formato GIS: cambia a modo GIS (botón GIS, arriba) para importarlo');
        if (raw?.type === 'FeatureCollection' || raw?.type === 'Feature') return this.importGeoJSON([f]);
        return this.importFieldDraw(f);
      }
      case 'fdproj':
      case 'zip':
        return this.importFieldDraw(f);
      case 'svg':
      case 'ai':
      case 'pdf':
        return this.importSvgFile(f);
      case 'asc':
        return this.importDemForLayer(null, f);
      case 'tif':
      case 'tiff': {
        // GeoTIFF de una banda: elevación; en color: imagen; sin georreferencia: a georreferenciar
        const { readGeoTIFF } = await import('./io/geotiff.js');
        const info = await readGeoTIFF(await f.arrayBuffer()).catch(() => null);
        if (!info) return this.startGeoref(f);
        return info.isRGB ? this.importImage(f) : this.importDemForLayer(null, f);
      }
      case 'jpg':
      case 'jpeg':
      case 'png':
        return this.mode === 'gis' ? this.startGeoref(f) : this.pasteImage(f);
      case 'qml':
      case 'qlr':
        return this.applyQmlToLayer(this.history.doc.activeLayerId, f);
      default:
        // .ai o PDF sin su extensión (pasa al bajarlo de la nube): se reconoce por el contenido
        if (/%PDF-/.test(await f.slice(0, 1024).text())) return this.importSvgFile(f);
        throw new Error(`No sé importar archivos .${ext || '(sin extensión)'}`);
    }
  }

  /**
   * Archivos arrastrados sobre la ventana: del escritorio o, en el iPad, de la
   * app Archivos en pantalla dividida (no pasa por el selector del sistema).
   */
  setupFileDrop() {
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    document.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('drop', async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // si no, el navegador abre el archivo y se sale de la app
      const files = [...e.dataTransfer.files];
      try {
        for (const f of files) await this.importFile(f);
      } catch (err) {
        this.message(`Error: ${err.message}`, 7000);
      }
    });
  }

  /** Enlace de un archivo de Drive compartido → [{ id }], o null si se cancela. */
  async askDriveLink(gd) {
    const link = await askText('Abrir desde Google Drive', '', {
      label: 'Enlace del archivo',
      placeholder: 'https://drive.google.com/file/d/…',
      hint: 'El archivo debe estar compartido con «cualquier persona con el enlace».',
      validate: (v) => (gd.parseDriveId(v) ? '' : 'No reconozco el enlace de Google Drive.'),
    });
    return link ? [{ id: gd.parseDriveId(link) }] : null;
  }

  /**
   * Google Drive: selector de Google con sesión iniciada, o enlace compartido
   * con la clave de API. `all`: en la lista propia, mostrar todos los archivos
   * y no solo los proyectos.
   */
  async importFromDrive({ all = false } = {}) {
    const { googleClientId: clientId, googleApiKey: apiKey } = this.settings;
    if (!clientId && !apiKey) {
      this.message('Primero configura Google Drive (ID de cliente y/o clave de API de Google Cloud)', 6000);
      return this.configureDrive();
    }
    const gd = await import('./io/gdrive.js');
    let picked;
    if (clientId && gd.pickerBlocked()) {
      picked = await this.chooseFromDriveList(gd, { all });
      if (!picked) return;
    } else if (clientId) picked = await gd.pickDriveFiles({ clientId, apiKey });
    else {
      picked = await this.askDriveLink(gd);
      if (!picked) return;
    }
    for (const p of picked) {
      this.message(`Bajando ${p.name || 'archivo'} de Google Drive…`, 0);
      const file = await gd.downloadDriveFile(p, {
        apiKey,
        onProgress: (q) => this.message(`Bajando ${p.name || 'archivo'} de Google Drive… ${Math.round(q * 100)} %`, 0),
      });
      this.message('');
      await this.importFile(file);
    }
  }

  /**
   * iPad / Safari: lista propia de los archivos de Drive (el selector de Google
   * no funciona ahí). Devuelve lo elegido, o null si se canceló o se abrió un
   * archivo desde la app Archivos.
   */
  async chooseFromDriveList(gd, { all = false } = {}) {
    const { googleClientId: clientId, googleApiKey: apiKey } = this.settings;
    await gd.ensureSignedIn(clientId);
    this.updateGoogleButton();
    this.message('Buscando tus archivos en Google Drive…', 0);
    let files;
    try {
      ({ files } = await gd.listDriveItems());
    } finally {
      this.message('');
    }
    const { chooseDriveFile } = await import('./ui/driveDialog.js');
    const onLocal = () =>
      pickFiles('')
        .then(([f]) => f && this.importFile(f))
        .catch((err) => this.message(`Error: ${err.message}`, 7000));
    const r = await chooseDriveFile(files, { onLocal, all, link: !!apiKey });
    if (r?.link) return this.askDriveLink(gd);
    if (r?.picker) return gd.pickDriveFiles({ clientId, apiKey });
    return r?.file ? [r.file] : null;
  }

  /** Carpeta de Drive donde guardar: selector de Google o, donde no funciona, lista propia. */
  async chooseDriveFolder(gd, startIn) {
    const { googleClientId: clientId, googleApiKey: apiKey, driveFolder, exportDriveFolder } = this.settings;
    if (!gd.pickerBlocked()) return gd.pickDriveFolder({ clientId, apiKey, startIn });
    await gd.ensureSignedIn(clientId);
    const { folders } = await gd.listDriveItems();
    // las usadas antes en este equipo van primero
    const recent = [driveFolder, exportDriveFolder].filter((f) => f?.id && f.id !== 'root');
    const seen = new Set();
    const list = [...recent, ...folders].filter((f) => !seen.has(f.id) && seen.add(f.id));
    const { chooseDriveFolder } = await import('./ui/driveDialog.js');
    const r = await chooseDriveFolder(list, (name) => gd.createDriveFolder(name));
    if (r?.picker) return gd.pickDriveFolder({ clientId, apiKey, startIn });
    return r?.folder || null;
  }

  /** Cuenta de Google: inicio de sesión, credenciales y atajos de Drive. */
  async configureDrive() {
    const { openGoogleDialog } = await import('./ui/googleDialog.js');
    openGoogleDialog(this);
  }

  /** Botón «G» de la barra: la inicial de la cuenta si hay sesión. */
  async updateGoogleButton() {
    const b = document.getElementById('btn-google');
    if (!b) return;
    const { googleUser, isSignedIn } = await import('./io/gdrive.js');
    const u = googleUser();
    b.classList.toggle('on', isSignedIn());
    b.textContent = u?.name ? u.name[0].toUpperCase() : 'G';
    b.dataset.tip = u ? `Google: ${u.name} (${u.email})${isSignedIn() ? '' : ' · sesión vencida'}` : 'Cuenta de Google / Drive';
  }

  /** Elegir la carpeta de Drive donde van las exportaciones (hay que estar con la sesión iniciada). */
  async pickExportFolder() {
    const { googleClientId: clientId, googleApiKey: apiKey } = this.settings;
    if (!clientId) {
      this.message('Primero configura tu cuenta de Google (ID de cliente)', 6000);
      this.configureDrive();
      return null;
    }
    const gd = await import('./io/gdrive.js');
    await gd.ensureSignedIn(clientId);
    this.updateGoogleButton();
    const folder = await this.chooseDriveFolder(gd, this.settings.exportDriveFolder?.id || this.settings.driveFolder?.id || null);
    if (folder) {
      this.saveSettings({ exportDriveFolder: folder });
      this.message(`Las exportaciones se guardarán en Drive: «${folder.name}»`, 4000);
    }
    return folder;
  }

  /** Destino de las exportaciones: este dispositivo → Google Drive → ambos. */
  async cycleExportTarget() {
    const order = ['device', 'drive', 'both'];
    const cur = this.settings.exportTarget || 'device';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    if (next !== 'device' && !this.settings.exportDriveFolder) {
      try {
        const f = await this.pickExportFolder();
        if (!f) return this.message('Sin carpeta de Drive no se puede exportar allí: el destino sigue siendo ' + EXPORT_TARGETS[cur], 5000);
      } catch (err) {
        return this.message(`Error: ${err.message}`, 7000);
      }
    }
    this.saveSettings({ exportTarget: next });
    this.message(`Exportaciones: ${EXPORT_TARGETS[next]}`, 3500);
  }

  /**
   * Llamado por cada exportación. Con destino Drive (o ambos) sube el archivo a la carpeta
   * elegida; si no se puede (sin sesión, sin red), lo descarga al dispositivo para no perderlo.
   * Devuelve true si el archivo ya no hay que descargarlo.
   */
  exportHook(blob, name) {
    const target = this.settings.exportTarget || 'device';
    const folder = this.settings.exportDriveFolder;
    if (target === 'device' || !folder) return false;
    (async () => {
      const gd = await import('./io/gdrive.js');
      try {
        if (!gd.isSignedIn()) throw new Error('la sesión de Google venció (⚙ Opciones → Cuenta de Google y Drive)');
        this.message(`Subiendo ${name} a Google Drive…`, 0);
        const r = await gd.uploadDriveFile({ name, mimeType: blob.type || 'application/octet-stream', data: blob, parentId: folder.id });
        this.message(`Exportado a Google Drive: «${folder.name}» / ${r.name}`, 6000);
      } catch (err) {
        this.message(`No se pudo subir a Drive (${err.message}); se descarga al dispositivo`, 8000);
        if (target === 'drive') saveLocal(blob, name);
      }
    })();
    return target === 'drive';
  }

  /**
   * Guarda el proyecto en Google Drive. La primera vez crea el archivo (en «Mi
   * unidad» o, con `choose`, en la carpeta que se elija) y recuerda su id en
   * el proyecto; las siguientes lo actualiza.
   */
  /**
   * Guardar en Google Drive. La primera vez (o «en otra carpeta») se elige la
   * carpeta y el nombre; después se actualiza el mismo archivo. Para que sea
   * rápido, las imágenes y modelos de elevación se suben una sola vez, como
   * archivos binarios en una carpeta junto al proyecto, y cada guardado sube
   * solo el JSON del dibujo con sus referencias.
   */
  async saveToDrive({ choose = false } = {}) {
    const { googleClientId: clientId, googleApiKey: apiKey } = this.settings;
    if (!clientId) {
      this.message('Primero configura tu cuenta de Google (ID de cliente)', 6000);
      return this.configureDrive();
    }
    const gd = await import('./io/gdrive.js');
    this.flushEdits();
    await gd.ensureSignedIn(clientId);
    this.updateGoogleButton();
    let doc = this.history.doc;
    let name = /\.gisdrawer$/i.test(doc.fileName || '') ? doc.fileName : `${fileBase(doc.title)}.gisdrawer`;
    let fileId = choose ? null : doc.driveFileId || null;
    let folderId = choose ? null : doc.driveFolderId || null;
    if (!fileId) {
      const folder = await this.chooseDriveFolder(gd, this.settings.driveFolder?.id || null);
      if (!folder) return;
      folderId = folder.id;
      this.saveSettings({ driveFolder: folder });
      const n = await askText('Guardar en Google Drive', name, { label: `Nombre del archivo en «${folder.name}»`, ok: 'Guardar', validate: (v) => (v ? '' : 'Escribe un nombre.') });
      if (!n) return;
      name = /\.gisdrawer$/i.test(n) ? n : `${n}.gisdrawer`;
    }
    const t0 = performance.now();

    // 1) archivos raster que aún no están en Drive: una vez, binarios (sin base64)
    const assets = { ...(doc.driveAssets || {}) };
    let assetsFolder = doc.driveAssetsFolder || null;
    const pending = [...referencedFiles(doc).keys()].filter((id) => !assets[id]?.driveId);
    let uploaded = 0;
    for (const id of pending) {
      const rec = await this.fileRecord(id);
      if (!rec?.buffer) continue;
      try {
        if (!assetsFolder) {
          const parent = folderId || (fileId ? await gd.driveParentOf(fileId) : null);
          assetsFolder = (await gd.createDriveFolder(`${name.replace(/\.gisdrawer$/i, '')} – imágenes (GISDrawer)`, parent)).id;
        }
        this.message(`Subiendo a Google Drive ${uploaded + 1}/${pending.length}: ${rec.name || 'imagen'} (${(rec.buffer.byteLength / 1048576).toFixed(1)} MB)…`, 0);
        const r = await gd.uploadDriveFile({ name: rec.name || id, mimeType: rec.mime || 'application/octet-stream', data: new Blob([rec.buffer]), parentId: assetsFolder });
        assets[id] = assetMeta(rec, r.id);
        uploaded++;
      } catch (err) {
        // si no se pudo subir aparte, va incrustado en el proyecto (más lento, pero no se pierde)
        console.warn('GISDrawer: imagen incrustada en vez de enlazada', err);
      }
    }

    // 2) el proyecto: solo el dibujo y las referencias
    doc = { ...this.history.doc, driveAssets: assets, driveAssetsFolder: assetsFolder, driveFolderId: folderId };
    const packed = await packProject(doc, (id) => this.fileRecord(id), { linked: assets });
    if (packed.missing.length) this.message(`Atención: falta el archivo de ${packed.missing.length} capa(s) (${packed.missing.slice(0, 3).join(', ')}); en otro equipo quedarán vacías.`, 9000);
    this.message(`Guardando en Google Drive (${(packed.blob.size / 1048576).toFixed(2)} MB)…`, 0);
    let res;
    try {
      res = await gd.uploadDriveFile({ name, mimeType: 'application/json', data: packed.blob, fileId, parentId: fileId ? null : folderId });
    } catch (err) {
      // el archivo guardado antes ya no existe o no es accesible: se crea uno nuevo
      if (fileId && (err.status === 404 || err.status === 403)) res = await gd.uploadDriveFile({ name, mimeType: 'application/json', data: packed.blob, parentId: folderId });
      else throw err;
    }
    this.history.silent({ ...this.history.doc, driveFileId: res.id, driveFolderId: folderId, driveAssets: assets, driveAssetsFolder: assetsFolder, fileName: res.name || name });
    rememberProject(this.history.doc, { name: res.name || name, source: 'drive' }).catch(() => null);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    this.message(`Guardado en Google Drive: ${res.name} (${secs} s${uploaded ? `, ${uploaded} imagen(es) subidas una vez` : ''})`, 5000);
    return res;
  }

  async importGeoJSON(files = null) {
    files ??= await pickFiles('.geojson,.json', true);
    if (!files.length) return;
    const { importGeoJSON } = await import('./io/geojson.js');
    let doc = this.history.doc;
    const all = [];
    for (const f of files) {
      const res = await importGeoJSON(await f.text());
      const layer = makeVectorLayer(f.name.replace(/\.(geo)?json$/i, ''), { items: res.items, fields: res.fields });
      doc = addLayer(doc, layer, doc.activeLayerId);
      all.push(...res.items);
    }
    this.history.commit(doc);
    if (all.length) this.zoomToShapes(all);
  }

  async applyQmlToLayer(layerId, file = null) {
    const layer = findLayer(this.history.doc, layerId);
    if (!layer || layer.kind !== 'vector') return this.message('Elige una capa vectorial');
    if (layer.locked) return this.message(`La capa «${layer.name}» está bloqueada: no se puede cambiar su estilo`);
    const [f] = file ? [file] : await pickFiles('.qml,.qlr,.xml');
    if (!f) return;
    const parsed = parseQML(await f.text(), { refScale: this.history.doc.refScale, layerName: layer.name });
    const items = layer.items.map((s) => {
      const st = styleFor(parsed.rules, s.attrs || {});
      return st ? { ...s, style: { ...defaultStyle(), ...st } } : s;
    });
    let next = updateLayer(this.history.doc, layerId, (l) => ({ ...l, items, labels: parsed.labels ? { ...l.labels, ...parsed.labels } : l.labels }));
    this.history.commit(next);
    this.message(`Estilo ${parsed.rendererType} aplicado (${parsed.rules.length} regla(s))${parsed.warnings.length ? ` · ${parsed.warnings[0]}` : ''}`, 6000);
  }

  async buildDem(rec) {
    if (rec.format === 'asc') {
      const grid = parseAsciiGrid(new TextDecoder().decode(rec.buffer));
      grid.toGrid = await lonLatToTransform(rec.epsg || 4326);
      return grid;
    }
    const { readGeoTIFF, geotiffToDemGrid } = await import('./io/geotiff.js');
    const info = await readGeoTIFF(rec.buffer, { epsgOverride: rec.epsg || null });
    return geotiffToDemGrid(info);
  }

  /** Direcciones (blob: y data:) de una imagen incrustada en una capa vectorial. */
  async registerImageHref(fileId, rec) {
    if (imageHrefs.get(fileId)?.data) return;
    const blob = new Blob([rec.buffer], { type: rec.mime || 'image/png' });
    const entry = imageHrefs.get(fileId) || { url: URL.createObjectURL(blob), data: '' };
    imageHrefs.set(fileId, entry);
    entry.data = await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => res('');
      fr.readAsDataURL(blob);
    });
  }

  async buildImage(rec) {
    // imagen pegada (PNG/JPG) con sus límites en UTM
    if (rec.format === 'bitmap') {
      const bitmap = await createImageBitmap(new Blob([rec.buffer], { type: rec.mime || 'image/png' }));
      const [x0, y0, x1, y1] = rec.bounds;
      return { bitmap, x0, y0, x1, y1 };
    }
    const { readGeoTIFF, geotiffToUtmImage } = await import('./io/geotiff.js');
    const info = await readGeoTIFF(rec.buffer, { epsgOverride: rec.epsg || null });
    return geotiffToUtmImage(info);
  }

  async importDemForLayer(layerId, file = null) {
    const [f] = file ? [file] : await pickFiles('.tif,.tiff,.asc');
    if (!f) return;
    this.message('Leyendo modelo de elevación…', 0);
    const buffer = await f.arrayBuffer();
    const rec = { kind: 'dem', name: f.name, buffer, format: /\.asc$/i.test(f.name) ? 'asc' : 'tif', epsg: null };
    if (rec.format === 'tif') {
      const { readGeoTIFF } = await import('./io/geotiff.js');
      const info = await readGeoTIFF(buffer);
      if (!info.epsg) rec.epsg = await this.askEpsg('El GeoTIFF no declara su sistema de coordenadas');
    } else {
      rec.epsg = (await this.askEpsg('Sistema del ASCII grid', 4326)) || 4326;
    }
    const fileId = newId('F');
    const grid = await this.buildDem(rec);
    demFiles.set(fileId, grid);
    await saveFile(fileId, rec);
    let doc = this.history.doc;
    const settings = { source: 'file', fileId, fileName: f.name };
    if (layerId) doc = updateLayer(doc, layerId, (l) => ({ ...l, settings: { ...l.settings, ...settings } }));
    else {
      const { defaultHillshadeSettings } = await import('./raster/hillshade.js');
      const l = makeRasterLayer('hillshade', `Relieve: ${f.name}`, { ...defaultHillshadeSettings(), ...settings });
      const layers = doc.layers.slice();
      const fv = layers.findIndex((x) => x.kind === 'vector');
      layers.splice(fv < 0 ? layers.length : fv, 0, l);
      doc = { ...doc, layers };
      this.panels.reliefLayerId = l.id;
    }
    this.history.commit(doc);
    // zoom al DEM
    const g = grid;
    const toDoc = await (await import('./io/crs.js')).toDocTransform(rec.epsg || g.crs?.replace('EPSG:', '') || 4326);
    const a = toDoc(g.x0, g.y0);
    const b = toDoc(g.x0 + g.w * g.dx, g.y0 + g.h * g.dy);
    this.view.fit({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) });
    this.message('');
    this.showPanel('relief');
  }

  async importImage(file = null) {
    const [f] = file ? [file] : await pickFiles('.tif,.tiff');
    if (!f) return;
    this.message('Leyendo GeoTIFF…', 0);
    const buffer = await f.arrayBuffer();
    const { readGeoTIFF } = await import('./io/geotiff.js');
    const info = await readGeoTIFF(buffer);
    const rec = { kind: 'image', name: f.name, buffer, epsg: info.epsg ? null : await this.askEpsg('El GeoTIFF no declara su sistema de coordenadas') };
    const img = await this.buildImage(rec);
    const fileId = newId('F');
    imageFiles.set(fileId, img);
    await saveFile(fileId, rec);
    const l = makeRasterLayer('image', f.name, { fileId });
    const doc = this.history.doc;
    const layers = doc.layers.slice();
    const fv = layers.findIndex((x) => x.kind === 'vector');
    layers.splice(fv < 0 ? layers.length : fv, 0, l);
    this.history.commit({ ...doc, layers });
    this.view.fit({ x: img.x0, y: img.y0, w: img.x1 - img.x0, h: img.y1 - img.y0 });
    this.message('');
  }

  /**
   * GeoPackage con estilo de QGIS (en `layer_styles`, como estilo por defecto:
   * QGIS lo aplica al agregar la capa). `layerIds` null = todas las capas
   * vectoriales. Con `qlr` también va el .qlr (árbol de capas con su orden).
   */
  async exportGpkg({ layerIds = null, name = null, qlr = false, quiet = false } = {}) {
    const doc = this.history.doc;
    const base = fileBase(name || doc.title);
    this.message('Generando GeoPackage…', 0);
    const { exportGeoPackage } = await import('./io/gpkg.js');
    const manifest = [];
    let bytes;
    try {
      bytes = await exportGeoPackage(doc, { layerIds, manifest });
    } catch (err) {
      this.message(err.message, 6000);
      return 0;
    }
    download(new Blob([bytes], { type: 'application/geopackage+sqlite3' }), `${base}.gpkg`, 'application/geopackage+sqlite3');
    if (qlr) {
      const { buildQLR } = await import('./io/qml.js');
      await new Promise((r) => setTimeout(r, 400));
      download(buildQLR(manifest, { gpkgName: `${base}.gpkg`, title: name || doc.title || 'GISDrawer' }), `${base}.qlr`, 'application/xml');
    }
    if (!quiet) this.message(`GeoPackage exportado: ${base}.gpkg, ${manifest.length} tabla(s) en EPSG:32719, con su simbología para QGIS${qlr ? ` (+ ${base}.qlr)` : ''}`, 7000);
    return manifest.length;
  }

  /**
   * Exportar a GeoPackage eligiendo qué: todo, la capa activa, un grupo de
   * capas o capas sueltas; en un solo archivo, uno por capa o uno por grupo.
   * `preset`: { which: 'all'|'active'|'g:<id>'|'pick', ids: [...] }.
   */
  async exportGpkgDialog(preset = {}) {
    const doc = this.history.doc;
    const vec = doc.layers.filter((l) => l.kind === 'vector' && l.items.length).reverse();
    if (!vec.length) return this.message('No hay capas vectoriales con objetos para exportar', 5000);
    const groups = (doc.layerGroups || []).filter((g) => vec.some((l) => l.group === g.id));
    const gname = (id) => groups.find((g) => g.id === id)?.name;
    const active = vec.find((l) => l.id === doc.activeLayerId);
    const which = {
      all: `Todas las capas vectoriales (${vec.length})`,
      ...(active ? { active: `La capa activa: ${active.name}` } : {}),
      ...Object.fromEntries(groups.map((g) => [`g:${g.id}`, `Grupo «${g.name}» (${vec.filter((l) => l.group === g.id).length} capas)`])),
      pick: 'Elegir capas…',
    };
    const last = this.settings.gpkgExport || {};
    const presetIds = new Set(preset.ids || []);
    const v = await askForm({
      title: 'Exportar a GeoPackage',
      hint: 'Una tabla por capa (y por tipo de geometría), en UTM 19S (EPSG:32719), con su simbología y etiquetas guardadas como estilo por defecto: QGIS las aplica solo al agregar la capa. Los atributos van como columnas.',
      fields: [
        { key: 'which', label: 'Qué exportar', type: 'select', options: which, value: which[preset.which] ? preset.which : 'all' },
        ...vec.map((l) => ({ key: `L:${l.id}`, label: `${l.group ? `${gname(l.group)} › ` : ''}${l.name} (${l.items.length})`, type: 'check', value: presetIds.size ? presetIds.has(l.id) : l.id === doc.activeLayerId, when: (x) => x.which === 'pick' })),
        { key: 'split', label: 'Archivos', type: 'select', options: { one: 'Un solo .gpkg con todas las capas elegidas', layer: 'Un .gpkg por capa', group: 'Un .gpkg por grupo de capas' }, value: last.split || 'one' },
        { key: 'qlr', label: 'Incluir .qlr (abre en QGIS todas las capas, en orden y agrupadas)', type: 'check', value: !!last.qlr },
      ],
      ok: 'Exportar',
      validate: (x) => (x.which === 'pick' && !vec.some((l) => x[`L:${l.id}`]) ? 'Marca al menos una capa' : ''),
    });
    if (!v) return;
    this.saveSettings({ gpkgExport: { split: v.split, qlr: v.qlr } });
    let chosen;
    if (v.which === 'all') chosen = vec;
    else if (v.which === 'active') chosen = [active];
    else if (v.which.startsWith('g:')) chosen = vec.filter((l) => l.group === v.which.slice(2));
    else chosen = vec.filter((l) => v[`L:${l.id}`]);
    // conjuntos de capas → un archivo cada uno
    const title = v.which.startsWith('g:') ? gname(v.which.slice(2)) : v.which === 'active' ? active.name : doc.title;
    let sets;
    if (v.split === 'layer') sets = chosen.map((l) => ({ name: l.name, ids: [l.id] }));
    else if (v.split === 'group') {
      const by = new Map();
      for (const l of chosen) {
        const k = l.group && gname(l.group) ? l.group : '';
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(l.id);
      }
      sets = [...by].map(([k, ids]) => ({ name: k ? gname(k) : chosen.length === ids.length ? title : `${doc.title || 'dibujo'}_sin_grupo`, ids }));
    } else sets = [{ name: title, ids: chosen.map((l) => l.id) }];
    let files = 0;
    let tables = 0;
    for (const s of sets) {
      if (files) await new Promise((r) => setTimeout(r, 600)); // el navegador bloquea descargas seguidas
      const n = await this.exportGpkg({ layerIds: s.ids, name: s.name, qlr: v.qlr, quiet: true });
      if (n) {
        files++;
        tables += n;
      }
    }
    if (files) this.message(`${files} GeoPackage(s) exportado(s), ${tables} tabla(s) con su simbología para QGIS (EPSG:32719)${v.qlr ? '. Deja cada .qlr en la misma carpeta que su .gpkg y arrástralo a QGIS' : ''}`, v.qlr ? 9000 : 7000);
  }

  /** Capas y objetos raster que se pueden exportar a GeoTIFF. */
  rasterExportables() {
    const doc = this.history.doc;
    const out = [];
    for (const l of doc.layers.slice().reverse()) {
      if (l.kind === 'image' && imageFiles.get(l.settings.fileId)) out.push({ value: `L:${l.id}`, label: l.name, hint: 'Capa de imagen' });
      else if (l.kind === 'hillshade' && this.mode === 'gis') out.push({ value: `L:${l.id}`, label: l.name, hint: 'Relieve sombreado' });
      else if (l.kind === 'vector') {
        walkShapes(l.items, (s) => {
          if (s.type === 'image' && imageHrefs.get(s.fileId)) out.push({ value: `S:${l.id}:${s.id}`, label: s.name || 'Imagen', hint: `Imagen en la capa ${l.name}` });
        });
      }
    }
    return out;
  }

  async exportGeoTIFFDialog() {
    const items = this.rasterExportables();
    if (!items.length) return this.message('No hay imágenes ni relieves para exportar', 5000);
    const v = items.length === 1 ? items[0].value : await askChoice({ title: 'Exportar GeoTIFF (UTM 19S)', hint: 'Elige el ráster: sale georreferenciado en EPSG:32719, con transparencia, listo para QGIS.', items });
    if (!v) return;
    const [kind, a, b] = v.split(':');
    return kind === 'L' ? this.exportRasterGeoTIFF(a) : this.exportImageShapeGeoTIFF(a, b);
  }

  /** Capa de imagen o relieve → GeoTIFF georreferenciado (EPSG:32719). */
  async exportRasterGeoTIFF(layerId) {
    const layer = findLayer(this.history.doc, layerId);
    if (!layer) return;
    if (layer.kind === 'hillshade') return this.exportHillshade(layerId);
    if (layer.kind !== 'image') return this.message('Esa capa no es un ráster', 4000);
    try {
      this.message('Generando GeoTIFF…', 0);
      const s = layer.settings;
      const rec = await loadFile(s.fileId);
      const name = `${fileBase(layer.name)}_utm19s.tif`;
      // sin cambios desde que se importó: el GeoTIFF original, con su resolución completa
      if (rec?.buffer && /\.tiff?$/i.test(rec.name || '') && !rec.epsg && !s.bounds && !s.crop && !s.adjust) {
        const { readGeoTIFF } = await import('./io/geotiff.js');
        const info = await readGeoTIFF(rec.buffer.slice(0)).catch(() => null);
        if (info?.epsg) {
          download(new Blob([rec.buffer], { type: 'image/tiff' }), name.replace('_utm19s', ''), 'image/tiff');
          return this.message(`GeoTIFF exportado (el original, EPSG:${info.epsg})`, 5000);
        }
      }
      const { imageRectFull, drawImageRect } = await import('./raster/rasterView.js');
      const r = await imageRectFull(layer);
      if (!r) throw new Error('La imagen aún no está cargada');
      const bm = r.bitmap;
      const c = r.crop;
      const W = Math.max(1, Math.round(c ? (1 - c.l - c.r) * bm.width : bm.width));
      const H = Math.max(1, Math.round(c ? (1 - c.t - c.b) * bm.height : bm.height));
      const cv = new OffscreenCanvas(W, H);
      const g = cv.getContext('2d');
      drawImageRect(g, r, 0, 0, W, H);
      const rgba = g.getImageData(0, 0, W, H).data;
      if ((layer.opacity ?? 1) < 1) for (let k = 3; k < rgba.length; k += 4) rgba[k] = Math.round(rgba[k] * layer.opacity);
      const { writeUtmGeoTIFF } = await import('./io/geotiff.js');
      const buf = await writeUtmGeoTIFF(rgba, W, H, r.x0, r.y1, [(r.x1 - r.x0) / W, (r.y1 - r.y0) / H]);
      download(new Blob([buf], { type: 'image/tiff' }), name, 'image/tiff');
      this.message(`GeoTIFF exportado: ${W} × ${H} px, ${((r.x1 - r.x0) / W).toFixed(2)} m/píxel, EPSG:32719`, 6000);
    } catch (err) {
      this.message(`No se pudo exportar el GeoTIFF: ${err.message}`, 7000);
    }
  }

  /** Imagen colocada en una capa vectorial (girada o no) → GeoTIFF alineado al norte. */
  async exportImageShapeGeoTIFF(layerId, shapeId) {
    try {
      const layer = findLayer(this.history.doc, layerId);
      let shape = null;
      walkShapes(layer?.items || [], (s) => {
        if (s.id === shapeId) shape = s;
      });
      const href = shape && imageHrefs.get(shape.fileId);
      if (!href) throw new Error('La imagen no está cargada');
      this.message('Generando GeoTIFF…', 0);
      const bm = await createImageBitmap(await (await fetch(href.url || href.data)).blob());
      const cr = shape.crop || {};
      const [l, t, rr, b] = [cr.l || 0, cr.t || 0, cr.r || 0, cr.b || 0];
      const k = Math.min(1, 8000 / Math.max(bm.width * (1 - l - rr), bm.height * (1 - t - b)));
      const W = Math.max(1, Math.round(bm.width * (1 - l - rr) * k));
      const H = Math.max(1, Math.round(bm.height * (1 - t - b) * k));
      const cv = new OffscreenCanvas(W, H);
      const g = cv.getContext('2d');
      g.drawImage(bm, l * bm.width, t * bm.height, (1 - l - rr) * bm.width, (1 - t - b) * bm.height, 0, 0, W, H);
      const data = g.getImageData(0, 0, W, H);
      // píxel → mundo: el paralelogramo tl, tr, bl de la imagen visible
      const { tl, tr, bl } = shape;
      const fwd = ([cx, cy]) => [tl.x + ((tr.x - tl.x) * cx) / W + ((bl.x - tl.x) * cy) / H, tl.y + ((tr.y - tl.y) * cx) / W + ((bl.y - tl.y) * cy) / H];
      const ax = [(tr.x - tl.x) / W, (tr.y - tl.y) / W];
      const ay = [(bl.x - tl.x) / H, (bl.y - tl.y) / H];
      const det = ax[0] * ay[1] - ay[0] * ax[1];
      const inv = ([x, y]) => {
        const dx = x - tl.x;
        const dy = y - tl.y;
        return [(dx * ay[1] - dy * ay[0]) / det, (ax[0] * dy - ax[1] * dx) / det];
      };
      const { warpToUtm } = await import('./georef.js');
      const out = warpToUtm(data, W, H, { forward: fwd, inverse: inv }, { maxSize: 8192 });
      const op = shape.style?.opacity ?? 1;
      if (op < 1) for (let q = 3; q < out.rgba.length; q += 4) out.rgba[q] = Math.round(out.rgba[q] * op);
      const { writeUtmGeoTIFF } = await import('./io/geotiff.js');
      const buf = await writeUtmGeoTIFF(out.rgba, out.w, out.h, out.x0, out.y1, out.cell);
      download(new Blob([buf], { type: 'image/tiff' }), `${fileBase(shape.name || 'imagen')}_utm19s.tif`, 'image/tiff');
      this.message(`GeoTIFF exportado: ${out.w} × ${out.h} px, ${out.cell.toFixed(2)} m/píxel, EPSG:32719`, 6000);
    } catch (err) {
      this.message(`No se pudo exportar el GeoTIFF: ${err.message}`, 7000);
    }
  }

  /** Georreferenciar lo dibujado (capas vectoriales e imágenes) por puntos de control. */
  async startVectorGeoref() {
    if (this.mode !== 'gis') {
      this.setMode('gis');
      this.message('Modo GIS activado: la georreferenciación necesita coordenadas y mapa base', 5000);
    }
    const { startVectorGeoref } = await import('./ui/vectorGeorefSession.js');
    startVectorGeoref(this);
  }

  /** Estilo .qml de la capa activa (para «Cargar estilo» en QGIS sobre una capa existente). */
  async exportQML() {
    const layer = findLayer(this.history.doc, this.history.doc.activeLayerId);
    if (!layer || layer.kind !== 'vector') return this.message('Elige una capa vectorial activa');
    const { exportGeoPackage } = await import('./io/gpkg.js');
    const { buildCategorizedQML } = await import('./io/qml.js');
    const manifest = [];
    await exportGeoPackage(this.history.doc, { layerIds: [layer.id], manifest });
    for (const t of manifest) {
      download(buildCategorizedQML(t.styles, t.kind, t.labelCfg, t.labels), `${t.table}.qml`, 'application/xml');
    }
    this.message(manifest.length > 1 ? `${manifest.length} estilos .qml (uno por tipo de geometría). Se aplican sobre el campo gd_style.` : 'Estilo .qml exportado (categorizado por el campo gd_style)', 6000);
  }

  async exportGeoJSONDialog() {
    const layer = findLayer(this.history.doc, this.history.doc.activeLayerId);
    if (!layer || layer.kind !== 'vector') return this.message('Elige una capa vectorial activa');
    const v = await askChoice({
      title: `Exportar GeoJSON: ${layer.name}`,
      hint: 'Elige el sistema de coordenadas.',
      items: [
        { value: 'wgs84', label: 'WGS84 (longitud y latitud)', hint: 'El estándar de GeoJSON: visores web y cualquier SIG' },
        { value: 'utm', label: 'UTM 19S (EPSG:32719)', hint: 'Coordenadas en metros, las mismas del dibujo' },
      ],
    });
    if (v) return this.exportGeoJSON(v === 'wgs84');
  }

  async exportGeoJSON(wgs84) {
    const layer = findLayer(this.history.doc, this.history.doc.activeLayerId);
    if (!layer || layer.kind !== 'vector') return this.message('Elige una capa vectorial activa');
    const { exportGeoJSON } = await import('./io/geojson.js');
    download(exportGeoJSON(layer, { wgs84 }), `${layer.name.replace(/\W+/g, '_')}${wgs84 ? '' : '_utm19s'}.geojson`, 'application/geo+json');
  }

  async exportHillshade(layerId) {
    const snap = this.raster.snapshotOf(layerId);
    if (!snap?.rendered) return this.message('El relieve aún no se ha calculado');
    const { canvas, rendered: r } = snap;
    const rgba = canvas.getContext('2d').getImageData(0, 0, r.w, r.h).data;
    const { writeUtmGeoTIFF } = await import('./io/geotiff.js');
    const buf = await writeUtmGeoTIFF(rgba, r.w, r.h, r.x0, r.y0, r.cell);
    download(new Blob([buf], { type: 'image/tiff' }), 'relieve_utm19s.tif');
  }

  /** Áreas que se pueden exportar (imagen y SVG para Illustrator). */
  exportAreas() {
    return {
      ...(this.mode !== 'gis' ? { sheet: 'Hoja del lienzo' } : {}),
      all: 'Todo lo dibujado (capas visibles)',
      view: 'Lo que se ve ahora en pantalla',
    };
  }

  /** Rectángulo del mundo {x, y, w, h} de un área de `exportAreas` (null si no hay nada dibujado). */
  exportRegion(area) {
    const doc = this.history.doc;
    const v = this.view;
    if (area === 'sheet') return canvasRect(doc);
    if (area === 'view') return { x: v.cx - (v.vw * v.mpp) / 2, y: v.cy - (v.vh * v.mpp) / 2, w: v.vw * v.mpp, h: v.vh * v.mpp };
    return unionBBox(allTopShapes(doc).map((x) => shapeBBox(x.shape, this.editor.est())));
  }

  /** SVG para Illustrator (o script .jsx) de la vista, la hoja del lienzo o todo lo dibujado. */
  async exportVectorDialog() {
    const doc = this.history.doc;
    const { view, ...rest } = this.exportAreas();
    const areas = { view, ...rest };
    const last = this.settings.vectorExport || {};
    const v = await askForm({
      title: 'Exportar a Illustrator / SVG',
      hint: `Sale en puntos y a su tamaño real de papel (escala de referencia 1:${doc.refScale.toLocaleString('es-CL')}): un texto de 9 pt es de 9 pt en Illustrator, sin importar el zoom. Solo van los objetos que caen en el área; los que cruzan el borde quedan con máscara de recorte.`,
      fields: [
        { key: 'area', label: 'Qué exportar', type: 'select', options: areas, value: areas[last.area] ? last.area : 'view' },
        { key: 'format', label: 'Formato', type: 'select', options: { svg: 'SVG (un grupo por capa)', jsx: 'Script de Illustrator .jsx (una capa real por capa)' }, value: last.format === 'jsx' ? 'jsx' : 'svg' },
        { key: 'background', label: 'Fondo', type: 'select', options: { transparent: 'Sin fondo', white: 'Rectángulo blanco' }, value: last.background || 'transparent' },
        { key: 'dpi', label: 'Capas de imagen', type: 'select', options: Object.fromEntries([150, 200, 300, 400, 600].map((d) => [d, `${d} dpi`])), value: last.dpi || 300 },
      ],
      ok: 'Exportar',
      validate: (x) => {
        const r = this.exportRegion(x.area);
        return r && r.w > 0 && r.h > 0 ? '' : 'No hay nada que exportar en esa área (¿hay objetos en capas visibles?)';
      },
    });
    if (!v) return;
    const opts = { format: v.format, background: v.background, dpi: Number(v.dpi) };
    this.saveSettings({ vectorExport: { area: v.area, ...opts } });
    if (v.area === 'view') await this.straightenView();
    const rect = this.exportRegion(v.area);
    if (v.area === 'all') {
      // que no se corten los bordes, puntas y ornamentos de lo que está en la orilla
      const { symbolReach } = await import('./layout/compose.js');
      const pad = (Math.max(1, ...allTopShapes(doc).map((x) => symbolReach(x.shape))) + 0.5) * (doc.refScale / 1000);
      Object.assign(rect, { x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad });
    }
    await this.exportVector(rect, opts);
  }

  /** Una región del mundo a SVG en puntos, o a script de Illustrator, con una capa por capa del dibujo. */
  async exportVector(rect, { format = 'svg', background = 'transparent', dpi = 300 } = {}) {
    this.message('Generando SVG para Illustrator…', 0);
    try {
      const out = await this.layout.renderRegion(rect, { dpi, transparent: background !== 'white', illustrator: true });
      const base = fileBase(this.history.doc.title);
      if (format === 'jsx') {
        const { illustratorJsx } = await import('./io/illustrator.js');
        download(new Blob([illustratorJsx(out, { title: this.history.doc.title || 'Mapa' })], { type: 'application/octet-stream' }), `${base}_illustrator.jsx`, 'application/octet-stream');
      } else download(out.svg, `${base}.svg`, 'image/svg+xml');
      const { W, H } = out.geometry;
      const small = out.pt.reduced < 1 ? ` Superaba el tamaño máximo de Illustrator: todo va reducido al ${(out.pt.reduced * 100).toLocaleString('es-CL', { maximumFractionDigits: 1 })} %, en la misma proporción.` : '';
      this.message(`${format === 'jsx' ? 'Script de Illustrator' : 'SVG'} exportado: ${out.parts.length} capa(s), ${W.toFixed(0)} × ${H.toFixed(0)} mm de papel.${small}`, small ? 10000 : 6000);
    } catch (err) {
      this.message(`No se pudo exportar: ${err.message}`, 8000);
    }
  }

  /** Lo exportado sale con el norte arriba: se endereza la vista y se espera a que se redibuje. */
  async straightenView() {
    if (!this.view.rot) return;
    this.view.resetRotation();
    this.renderer.request({ settled: true });
    await new Promise((r) => setTimeout(r, 400));
  }

  /**
   * Exportar imagen: PNG, JPG, TIFF o WebP, de la hoja del lienzo (Canvas), de todo lo dibujado o de la
   * vista, a 72–1200 dpi. El tamaño de papel sale de la escala de referencia (1 mm de papel = refScale/1000 m).
   * La vista también sale tal como se ve (`screen`): los píxeles de la pantalla al doble, a cualquier zoom.
   */
  async exportImageDialog() {
    const { IMAGE_DPIS, IMAGE_FORMATS, mmToPx, sizeProblem } = await import('./io/imageExport.js');
    const doc = this.history.doc;
    const canvasMode = this.mode !== 'gis';
    const areas = this.exportAreas();
    const regionOf = (area) => this.exportRegion(area);
    const last = this.settings.imageExport || {};
    const dpis = Object.fromEntries(IMAGE_DPIS.map((d) => [d, `${d} dpi${d === 72 ? ' (pantalla)' : d === 300 ? ' (impresión)' : d >= 1200 ? ' (muy pesado)' : ''}`]));
    // las claves numéricas de un objeto van siempre primero: «d300» conserva el orden
    const viewDpis = { screen: 'Tal como se ve (pantalla × 2)', ...Object.fromEntries(Object.entries(dpis).map(([d, l]) => [`d${d}`, l])) };
    const dpiOf = (x) => (x.area !== 'view' ? Number(x.dpi) : x.viewDpi === 'screen' ? 'screen' : Number(x.viewDpi.slice(1)));
    const v = await askForm({
      title: 'Exportar imagen',
      hint: `El tamaño en papel sale de la escala de referencia 1:${doc.refScale.toLocaleString('es-CL')}. Más dpi, más píxeles: 300 dpi para imprimir, 72–96 para pantalla.`,
      fields: [
        { key: 'area', label: 'Qué exportar', type: 'select', options: areas, value: areas[last.area] ? last.area : canvasMode ? 'sheet' : 'all' },
        { key: 'format', label: 'Formato', type: 'select', options: Object.fromEntries(Object.entries(IMAGE_FORMATS).filter(([, f]) => !f.geo || !canvasMode).map(([k, f]) => [k, f.label])), value: IMAGE_FORMATS[last.format] && !(IMAGE_FORMATS[last.format].geo && canvasMode) ? last.format : 'png' },
        { key: 'dpi', label: 'Resolución', type: 'select', options: dpis, value: last.dpi || 300, when: (x) => x.area !== 'view' },
        { key: 'viewDpi', label: 'Resolución', type: 'select', options: viewDpis, value: viewDpis[last.viewDpi] ? last.viewDpi : 'screen', when: (x) => x.area === 'view' },
        { key: 'quality', label: 'Calidad', type: 'number', min: 10, max: 100, step: 1, unit: '%', value: last.quality || 92, when: (x) => IMAGE_FORMATS[x.format].quality },
        { key: 'background', label: 'Fondo', type: 'select', options: { white: 'Blanco', transparent: 'Transparente' }, value: last.background || 'white', when: (x) => IMAGE_FORMATS[x.format].alpha },
      ],
      ok: 'Exportar',
      validate: (x) => {
        const r = regionOf(x.area);
        if (!r || !(r.w > 0) || !(r.h > 0)) return 'No hay nada que exportar en esa área (¿hay objetos en capas visibles?)';
        const dpi = dpiOf(x);
        if (dpi === 'screen') return '';
        return sizeProblem(mmToPx((r.w * 1000) / doc.refScale, dpi), mmToPx((r.h * 1000) / doc.refScale, dpi));
      },
    });
    if (!v) return;
    this.saveSettings({ imageExport: { area: v.area, format: v.format, dpi: Number(v.dpi), viewDpi: v.viewDpi, quality: v.quality, background: v.background } });
    if (v.area === 'view') await this.straightenView();
    await this.exportImage(regionOf(v.area), { ...v, dpi: dpiOf(v) });
  }

  /** `dpi` numérico: la región compuesta en papel. `dpi: 'screen'`: la vista tal como se ve. */
  async exportImage(rect, { format, dpi: res, quality = 92, background = 'white' }) {
    const { IMAGE_FORMATS, buildTiff, jpegWithDpi, mmToPx, paintFrame, pngWithDpi, rasterizeSvg } = await import('./io/imageExport.js');
    const fmt = IMAGE_FORMATS[format];
    const transparent = fmt.alpha && background === 'transparent';
    const screen = res === 'screen';
    const dpi = screen ? 192 : res; // 2 × los 96 px por pulgada de la pantalla
    this.message(screen ? `Generando imagen ${format.toUpperCase()} de la vista…` : `Generando imagen ${format.toUpperCase()} a ${dpi} dpi: relieve y capas raster…`, 0);
    try {
      await paintFrame();
      let canvas;
      if (screen) canvas = await this.viewCanvas({ transparent });
      else {
        const { svg, geometry } = await this.layout.renderRegion(rect, { dpi, transparent });
        const w = mmToPx(geometry.W, dpi);
        const hgt = mmToPx(geometry.H, dpi);
        this.message(`Generando imagen ${format.toUpperCase()}: dibujando ${w.toLocaleString('es-CL')} × ${hgt.toLocaleString('es-CL')} px…`, 0);
        await paintFrame();
        canvas = await rasterizeSvg(svg, w, hgt, { background: transparent ? null : '#ffffff', willReadFrequently: format === 'tiff' || format === 'geotiff' });
      }
      const wPx = canvas.width;
      const hPx = canvas.height;
      const ctx = canvas.getContext('2d');
      let blob;
      if (format === 'geotiff') {
        // la región es un rectángulo del mundo: cada píxel mide rect.w / wPx metros
        const { writeUtmGeoTIFF } = await import('./io/geotiff.js');
        const buf = await writeUtmGeoTIFF(ctx.getImageData(0, 0, wPx, hPx).data, wPx, hPx, rect.x, rect.y + rect.h, [rect.w / wPx, rect.h / hPx]);
        blob = new Blob([buf], { type: 'image/tiff' });
      } else if (format === 'tiff') {
        blob = buildTiff({ width: wPx, height: hPx, dpi, alpha: transparent, readRows: (y, n) => ctx.getImageData(0, y, wPx, n).data });
      } else {
        const raw = await new Promise((res) => canvas.toBlob(res, fmt.mime, quality / 100));
        if (!raw) throw new Error('No se pudo codificar la imagen');
        if (raw.type !== fmt.mime) throw new Error(`Este navegador no sabe guardar ${format.toUpperCase()}: elige PNG, JPG o TIFF`);
        const bytes = new Uint8Array(await raw.arrayBuffer());
        const tagged = format === 'png' ? pngWithDpi(bytes, dpi) : format === 'jpg' ? jpegWithDpi(bytes, dpi) : bytes;
        blob = new Blob([tagged], { type: fmt.mime });
      }
      const base =
        String(this.history.doc.title || 'mapa')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^\w-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'mapa';
      download(blob, `${base}_${screen ? 'vista' : `${dpi}dpi`}${fmt.geo ? '_utm19s' : ''}.${fmt.ext}`, fmt.mime);
      this.message(`${fmt.geo ? 'GeoTIFF (EPSG:32719)' : `Imagen ${format.toUpperCase()}`} exportad${fmt.geo ? 'o' : 'a'}: ${wPx.toLocaleString('es-CL')} × ${hPx.toLocaleString('es-CL')} px${screen ? ', tal como se ve' : ` a ${dpi} dpi`} (${(blob.size / 1e6).toFixed(1)} MB)`, 7000);
    } catch (err) {
      this.message(`No se pudo exportar la imagen: ${err.message}`, 8000);
    }
  }

  /** Un toque: lo que se ve en pantalla a SVG en puntos para Illustrator. */
  async exportView() {
    await this.straightenView();
    return this.exportVector(this.exportRegion('view'), { dpi: Number(this.settings.vectorExport?.dpi) || 300 });
  }

  /** La vista tal como se ve (los lienzos y el SVG de la pantalla, sin guías ni selección) en un canvas al doble. */
  async viewCanvas({ transparent = false } = {}) {
    const w = Math.round(this.view.w);
    const hgt = Math.round(this.view.h);
    const stage = document.getElementById('stage');
    this.renderer.renderFull();
    const scale = 2;
    const out = document.createElement('canvas');
    out.width = w * scale;
    out.height = hgt * scale;
    const ctx = out.getContext('2d');
    if (!transparent) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    const vr = this.viewport.getBoundingClientRect();
    for (const el of stage.querySelectorAll('.layer-svg, .layer-canvas, .labels-svg')) {
      if (el.style.display === 'none') continue;
      ctx.globalAlpha = el.style.opacity === '' ? 1 : Number(el.style.opacity);
      ctx.globalCompositeOperation = el.style.mixBlendMode && el.style.mixBlendMode !== 'normal' ? el.style.mixBlendMode : 'source-over';
      if (el.tagName.toLowerCase() === 'canvas') {
        const r = el.getBoundingClientRect();
        ctx.drawImage(el, (r.left - vr.left) * scale, (r.top - vr.top) * scale, r.width * scale, r.height * scale);
      } else {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}">${el.innerHTML}</svg>`;
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        await img.decode();
        ctx.drawImage(img, 0, 0, out.width, out.height);
      }
    }
    return out;
  }
}

const SHORTCUTS = [
  ['Herramientas', [
    ['V', 'Selección'], ['A', 'Nodos'], ['Q / Mayús+V', 'Lazo'], ['P', 'Pluma / línea'], ['Y', 'Polígono'], ['B', 'Lápiz'], ['N', 'Suavizar (pincel local)'],
    ['\\', 'Segmento'], ['W', 'Flecha'], ['M', 'Rectángulo'], ['E', 'Elipse'], ['T', 'Texto'], ['O', 'Punto'],
    ['C', 'Tijera'], ['I', 'Cuentagotas'], ['H', 'Mano'], ['Z', 'Zoom (Alt = alejar)'], ['Espacio', 'Mano temporal'],
  ]],
  ['Color', [['X', 'Alternar relleno / trazo'], ['Mayús+X', 'Intercambiar relleno y trazo'], ['D', 'Colores predeterminados'], ['/', 'Ninguno']]],
  ['Edición', [
    ['Ctrl+Z / Ctrl+Mayús+Z', 'Deshacer / rehacer'], ['Ctrl+C / X / V', 'Copiar / cortar / pegar (también desde y hacia Illustrator)'], ['Ctrl+F / Ctrl+B', 'Pegar en el lugar delante / detrás'],
    ['Ctrl+D', 'Duplicar'], ['Ctrl+Mayús+M', 'Transformar: mover, rotar, escalar con valores exactos'], ['Alt+arrastrar', 'Duplicar al mover'], ['Supr', 'Eliminar'], ['Flechas', 'Mover 1 px (Mayús: 10)'],
    ['Ctrl+A / Ctrl+Mayús+A', 'Seleccionar todo / nada'], ['Ctrl+G / Ctrl+Mayús+G', 'Agrupar / desagrupar'], ['Ctrl+J', 'Unir líneas (Join) / fusionar polígonos (Merge)'],
    ['Ctrl+7 / Ctrl+Alt+7', 'Máscara de recorte / liberar'], ['Ctrl+] / Ctrl+[', 'Adelante / atrás (Mayús: al frente / al fondo)'],
    ['Ctrl+2 / Ctrl+Alt+2', 'Bloquear / desbloquear todo'], ['Ctrl+3 / Ctrl+Alt+3', 'Ocultar / mostrar todo'], ['Mayús+C', 'Nodo esquina ↔ curva'],
  ]],
  ['Dibujo', [['Enter / doble clic', 'Terminar línea'], ['Clic en el 1er vértice', 'Cerrar polígono'], ['⌫', 'Quitar último vértice'], ['Esc', 'Cancelar'], ['S / K', 'Snapping / trace'], ['Alt (con Trace)', 'Recorrido alterno, por el otro lado'], ['Move Joined', 'Mover juntos los nodos compartidos (botón de eslabones)'], ['Freeze node', 'Botón de la barra flotante al elegir un nodo (o menú contextual sobre él): queda fijo ante transformaciones y frena Deform, Drag y Suavizar (Unfreeze nodes lo libera; Geometría → Unfreeze all nodes, todos los del documento)'], ['Guías', 'Alinear con el nivel o la vertical de otros vértices, aunque estén lejos'], ['Mayús', 'Restringir ángulo o proporción']]],
  ['Tablet (táctil)', [['Dos dedos, dos toques', 'Deshacer'], ['Tres dedos, dos toques', 'Rehacer'], ['Mantener el dedo', 'Menú contextual (Join, Merge, Split, Hole…)'], ['Dos dedos arrastrar / pellizcar', 'Desplazar / zoom']]],
  ['Vista y archivo', [
    ['Ctrl+0', 'Zoom a todo'], ['Ctrl+1', 'Escala de referencia'], ['Ctrl++ / Ctrl+−', 'Acercar / alejar'], ['Rueda del mouse', 'Zoom (⚙ Opciones: cambiar a desplazar)'], ['Ctrl + rueda', 'Desplazar a izquierda / derecha'], ['Alt + rueda', 'Zoom'], ['R', 'Rotar: 1.er clic = pivote, luego arrastrar'], ['Trackpad', 'Dos dedos desplazan, pellizco = zoom'],
    ['Tab', 'Mostrar / ocultar panel'], ['F7 / Ctrl+F10', 'Capas / Estilo'], ['Ctrl+L', 'Capa nueva'], ['Ctrl+S', 'Guardar en el mismo archivo'], ['Ctrl+Mayús+S', 'Guardar como…'], ['Ctrl+S+D', 'Guardar en el mismo archivo de Google Drive'], ['Ctrl+O', 'Abrir proyecto'], ['Ctrl+P', 'Layout de impresión'], ['? o F1', 'Esta ayuda'],
  ]],
  ['Ratón y tablet', [['Botón derecho', 'Menú contextual (o terminar línea)'], ['Mantener el dedo', 'Menú contextual'], ['Un dedo / dos dedos', 'Desplazar / zoom'], ['Toque corto con el dedo', 'Seleccionar']]],
];

function helpContent(close) {
  return [
    h('div', { class: 'help-card' },
      h('div', { class: 'help-head' }, h('h2', {}, 'Atajos de teclado'), h('button', { class: 'help-x', onclick: close, 'aria-label': 'Cerrar' }, '✕')),
      h('p', { class: 'hint' }, `Inspirados en Illustrator. En Mac, Ctrl es ⌘ y Alt es ⌥. Versión de la app: ${APP_VERSION}.`),
      h('div', { class: 'help-grid' }, ...SHORTCUTS.map(([title, rows]) => h('section', {}, h('h3', {}, title), h('table', {}, ...rows.map(([k, d]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, d))))))),
      h('section', { class: 'about', id: 'about' },
        h('h3', {}, 'Acerca de la app'),
        h('p', {}, h('b', {}, 'GISDrawer'), ` ${APP_VERSION} · dibujo vectorial georreferenciado`),
        h('p', {}, APP_AUTHOR.name, ' · ', h('a', { href: `mailto:${APP_AUTHOR.email}` }, APP_AUTHOR.email)),
        h('h3', {}, 'Últimos cambios'),
        h('ul', { class: 'changelog' }, ...CHANGELOG.slice(0, 2).map(([v, d]) => h('li', {}, h('b', {}, v), ` ${d}`))),
      ),
    ),
  ];
}

/** Nombre de archivo a partir del título (sin tildes ni símbolos). */
function fileBase(title) {
  return (
    String(title || 'dibujo')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'dibujo'
  );
}

function readJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}

function writeJSON(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* sin almacenamiento */
  }
}

window.gisdrawer = new App();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Si ya había un service worker y llega uno nuevo (versión publicada), la
  // página se recarga sola una vez para no seguir con el código viejo.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (!hadController || reloading) return;
    reloading = true;
    const app = window.gisdrawer;
    app.message(`Nueva versión (${APP_VERSION}): recargando…`, 0);
    // esperar a que termine un trazo en curso, y guardar antes de recargar
    while (app.editor.draft || app.editor.drag) await new Promise((r) => setTimeout(r, 500));
    await saveDoc(app.history.doc).catch(() => null);
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => null);
}

export { paperUnits, walkShapes };

/* --------------------------------------------- relleno y trazo (puras) */

function isPainted(c) {
  return !!c && c !== 'none';
}

/**
 * Cambio de estilo que intercambia relleno y trazo. Las opacidades se quedan
 * en su papel, salvo que dejen invisible el color recién llegado; un relleno
 * degradado pasa al trazo con su primer color.
 */
function swapStyle(st) {
  const gradient = st.fillType === 'linear' || st.fillType === 'radial';
  const fillColor = isPainted(st.fill) ? (gradient ? st.gradient?.stops?.[0]?.[1] || st.fill : st.fill) : 'none';
  const strokeColor = isPainted(st.stroke) ? st.stroke : 'none';
  const patch = { fill: strokeColor, stroke: fillColor };
  if (gradient) patch.fillType = 'solid';
  if (isPainted(strokeColor)) {
    patch.lastFill = strokeColor;
    if (!(st.fillOpacity > 0.05)) patch.fillOpacity = 0.35;
  } else if (isPainted(fillColor)) patch.lastFill = fillColor;
  if (isPainted(fillColor)) {
    patch.lastStroke = fillColor;
    if (!(st.strokeOpacity > 0.05)) patch.strokeOpacity = 1;
    if (!(st.strokeWidth > 0)) patch.strokeWidth = 0.35;
  } else if (isPainted(strokeColor)) patch.lastStroke = strokeColor;
  return patch;
}

/** Cambio de estilo que activa (con el último color usado) o quita el relleno o el trazo. */
function paintPatch(st, kind, on) {
  const lastKey = kind === 'fill' ? 'lastFill' : 'lastStroke';
  if (!on) return isPainted(st[kind]) ? { [kind]: 'none', [lastKey]: st[kind] } : {};
  if (isPainted(st[kind])) return {};
  const color = isPainted(st[lastKey]) ? st[lastKey] : kind === 'fill' ? '#86efac' : '#000000';
  const patch = { [kind]: color };
  if (kind === 'fill' && !(st.fillOpacity > 0.05)) patch.fillOpacity = 0.35;
  if (kind === 'stroke') {
    if (!(st.strokeWidth > 0)) patch.strokeWidth = 0.35;
    if (!(st.strokeOpacity > 0.05)) patch.strokeOpacity = 1;
  }
  return patch;
}
