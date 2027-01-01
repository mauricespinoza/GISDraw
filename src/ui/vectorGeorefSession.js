/**
 * Interfaz para georreferenciar lo dibujado (capas vectoriales y sus
 * imágenes), sobre el propio mapa.
 *
 * Se eligen las capas a mover. Cada punto de control son dos toques: uno
 * SOBRE EL DIBUJO (con snapping a sus nodos: esquinas del marco, cruces de
 * la grilla, un pueblo...) y otro en el lugar REAL sobre el mapa base, o las
 * coordenadas escritas a mano (UTM 19S o grados). Con suficientes puntos el
 * dibujo se ve transformado en vivo, en naranjo, con el residuo de cada punto.
 * «Aplicar» mueve todas las capas elegidas en un solo paso (Ctrl+Z lo deshace)
 * y remuestrea a UTM las capas de imagen elegidas.
 */

import { TRANSFORMS, solveWorldGeoref, georefVectorLayers, imageLayerSol, shapesBounds, localScaleRotation, gcpsToPoints, pointsToGcps } from '../vectorGeoref.js';
import { warpToUtm } from '../georef.js';
import { coordPreview, parseCoordText, toLonLat, formatDMS } from '../proj.js';
import { askConfirm, askText } from './dialog.js';
import { h, sec, row, select, btn } from './dom.js';
import { newId } from '../vector.js';
import { expandWaves } from '../waveEdge.js';
import { imageFiles, imageRect, drawImageRect } from '../raster/rasterView.js';
import { saveFile, download, pickFiles } from '../io/store.js';

const MAX_GHOST_NODES = 40000;
const fmtE = (v) => Math.round(v).toLocaleString('es-CL');

export class VectorGeorefSession {
  constructor(app, layerIds) {
    this.app = app;
    this.vector = true;
    this.layerIds = new Set(layerIds);
    this.gcps = [];
    this.kind = 'affine';
    this.mode = 'idle'; // idle | src | dst
    this.preview = true;
    this.sol = null;
    this.error = '';
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'georef-svg');
    document.getElementById('input-host').before(this.svg);
    app.editor.intercept = (e, sp, wp) => this.onTap(e, sp, wp);
    this.offView = app.view.onChange(() => this.draw());
    this.draw();
  }

  get doc() {
    return this.app.history.doc;
  }

  /** Capas que se pueden georreferenciar: vectoriales e imágenes (no mapa base ni relieve). */
  candidates() {
    return this.doc.layers.filter((l) => l.kind === 'vector' || l.kind === 'image').slice().reverse();
  }

  chosen() {
    return this.doc.layers.filter((l) => this.layerIds.has(l.id) && (l.kind === 'vector' || l.kind === 'image'));
  }

  solve() {
    this.error = '';
    const n = this.gcps.filter((g) => g.on !== false && g.dst).length;
    if (n < TRANSFORMS[this.kind].min) {
      this.sol = null;
      return;
    }
    try {
      this.sol = solveWorldGeoref(this.gcps, this.kind);
    } catch (err) {
      this.sol = null;
      this.error = err.message;
    }
  }

  /* -------------------------------------------------------------- dibujo */

  /** Silueta transformada de las capas elegidas (naranjo) + marcas de los puntos. */
  draw() {
    const v = this.app.view;
    const S = (x, y) => {
      const [a, b] = v.toScreen(x, y);
      return `${a.toFixed(1)} ${b.toFixed(1)}`;
    };
    const parts = [];
    if (this.preview && this.sol) {
      const f = this.sol.forward;
      const T = (p) => {
        const [x, y] = f([p.x, p.y]);
        return S(x, y);
      };
      let budget = MAX_GHOST_NODES;
      const d = [];
      const ring = (nodes, closed) => {
        if (!nodes?.length || budget <= 0) return;
        budget -= nodes.length;
        let s = `M${T(nodes[0])}`;
        for (let i = 1; i < nodes.length + (closed ? 1 : 0); i++) {
          const a = nodes[i - 1];
          const b = nodes[i % nodes.length];
          s += a.hOut || b.hIn ? `C${T(a.hOut || a)} ${T(b.hIn || b)} ${T(b)}` : `L${T(b)}`;
        }
        d.push(closed ? `${s}Z` : s);
      };
      const walk = (s) => {
        if (s.type === 'group') return s.children.forEach(walk);
        if (s.type === 'text' || s.type === 'point') {
          const [x, y] = v.toScreen(...f([s.x, s.y]));
          return parts.push(`<circle cx="${x}" cy="${y}" r="2.5" fill="#f97316"/>`);
        }
        if (s.type === 'image') return ring([s.tl, s.tr, { x: s.tr.x + s.bl.x - s.tl.x, y: s.tr.y + s.bl.y - s.tl.y }, s.bl], true);
        ring(expandWaves(s.nodes, s.closed), s.closed);
        (s.holes || []).forEach((hn) => ring(expandWaves(hn, true), true));
      };
      for (const l of this.chosen()) {
        if (l.kind === 'vector') l.items.forEach(walk);
        else {
          const r = imageRect(l, { original: true });
          if (r) ring([{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }], true);
        }
      }
      parts.unshift(`<path d="${d.join('')}" fill="none" stroke="#f97316" stroke-width="1.3" stroke-opacity="0.9"/>`);
    }
    // marcas: rojo = en el dibujo, verde = lugar real
    this.gcps.forEach((g, i) => {
      const s = v.toScreen(...g.src);
      const off = g.on === false ? ' opacity="0.4"' : '';
      if (g.dst) {
        const t = v.toScreen(...g.dst);
        parts.push(`<line x1="${s[0]}" y1="${s[1]}" x2="${t[0]}" y2="${t[1]}" stroke="#facc15" stroke-width="1.5"${off}/>`);
        parts.push(`<circle cx="${t[0]}" cy="${t[1]}" r="6" fill="#22c55e" stroke="#fff" stroke-width="2"${off}/>`);
      }
      parts.push(`<path d="M${s[0] - 8} ${s[1]}H${s[0] + 8}M${s[0]} ${s[1] - 8}V${s[1] + 8}" stroke="#ef4444" stroke-width="2.5"${off}/>`);
      parts.push(`<text x="${s[0] + 9}" y="${s[1] - 7}" font-size="12" font-weight="700" fill="#111" stroke="#fff" stroke-width="3" paint-order="stroke">${i + 1}</text>`);
    });
    this.svg.innerHTML = parts.join('');
  }

  /* ----------------------------------------------------------- interacción */

  onTap(e, sp, wp) {
    if (this.mode === 'src') {
      const p = this.app.editor.snapPoint(wp).point;
      this.gcps.push({ id: newId('G'), src: [p[0], p[1]], dst: null, on: true });
      this.mode = 'dst';
      this.app.message('Ahora toca el lugar REAL en el mapa base, o escribe sus coordenadas (⌨)', 5000);
      this.refresh();
      return true;
    }
    if (this.mode === 'dst') {
      const g = this.gcps[this.gcps.length - 1];
      const p = this.app.editor.snapPoint(wp).point;
      g.dst = [p[0], p[1]];
      this.mode = 'idle';
      this.solve();
      this.refresh();
      return true;
    }
    return false;
  }

  refresh() {
    this.draw();
    if (this.app.panels.tab === 'georef') this.app.panels.render();
  }

  close() {
    this.svg.remove();
    this.offView?.();
    this.app.editor.intercept = null;
    this.app.georef = null;
    this.app.panels.show('layers');
  }

  /* --------------------------------------------------------------- panel */

  layerPicker() {
    const groups = new Map((this.doc.layerGroups || []).map((g) => [g.id, g]));
    const box = h('div', { class: 'vg-layers' });
    let lastGroup = null;
    for (const l of this.candidates()) {
      if (l.group && l.group !== lastGroup && groups.get(l.group)) {
        const g = groups.get(l.group);
        const members = this.candidates().filter((m) => m.group === g.id);
        const all = members.every((m) => this.layerIds.has(m.id));
        const gi = h('input', {
          type: 'checkbox',
          checked: all,
          onchange: (e) => {
            for (const m of members) e.target.checked ? this.layerIds.add(m.id) : this.layerIds.delete(m.id);
            this.refresh();
          },
        });
        box.append(h('label', { class: 'check', style: { fontWeight: 600 } }, gi, `📁 ${g.name}`));
      }
      lastGroup = l.group || null;
      const n = l.kind === 'vector' ? `${l.items.length} obj.` : 'imagen';
      const i = h('input', {
        type: 'checkbox',
        checked: this.layerIds.has(l.id),
        onchange: (e) => {
          if (e.target.checked) this.layerIds.add(l.id);
          else this.layerIds.delete(l.id);
          this.refresh();
        },
      });
      box.append(h('label', { class: 'check', style: { paddingLeft: l.group ? '18px' : '0' } }, i, `${l.name} `, h('small', {}, `(${n})`)));
    }
    return box;
  }

  panel() {
    const app = this.app;
    const list = h('table', { class: 'attr-table' });
    list.append(h('tr', {}, h('td', {}, '#'), h('td', {}, 'Dibujo → real (UTM 19S)'), h('td', {}, 'Res. (m)'), h('td', {}, '')));
    this.gcps.forEach((g, i) => {
      const r = this.sol?.residuals[i];
      const dst = g.dst ? `${fmtE(g.dst[0])} E ${fmtE(g.dst[1])} N` : '— falta el lugar real —';
      list.append(
        h(
          'tr',
          {},
          h('td', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: g.on !== false, onchange: (e) => { g.on = e.target.checked; this.solve(); this.refresh(); } }), String(i + 1))),
          h('td', { style: { fontSize: '12px' } }, `${fmtE(g.src[0])}, ${fmtE(g.src[1])}`, h('br'), dst),
          h('td', { style: { color: r && r.d > 2 * (this.sol?.rms || 0) && r.d > 1 ? '#dc2626' : '' } }, r ? r.d.toFixed(2) : ''),
          h(
            'td',
            {},
            h('button', { class: 'btn sm', title: 'Escribir las coordenadas reales', onclick: () => this.typeCoords(g) }, '⌨'),
            h('button', { class: 'btn sm danger', title: 'Borrar', onclick: () => { this.gcps.splice(i, 1); if (this.mode === 'dst' && i === this.gcps.length) this.mode = 'idle'; this.solve(); this.refresh(); } }, '✕'),
          ),
        ),
      );
    });
    const chosen = this.chosen();
    let status;
    if (this.mode === 'src') status = 'Toca un punto reconocible DEL DIBUJO (se ajusta a sus nodos)…';
    else if (this.mode === 'dst') status = 'Toca ese lugar en el MAPA BASE, o escribe sus coordenadas (⌨).';
    else if (this.error) status = this.error;
    else if (this.sol) {
      const b = shapesBounds(chosen.flatMap((l) => l.items || []));
      const c = b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : this.gcps[0].src;
      const { scale, rotation } = localScaleRotation(this.sol.forward, c);
      status = `RMS ${this.sol.rms.toFixed(2)} m con ${this.sol.n} puntos · escala ×${scale.toPrecision(4)} · giro ${rotation.toFixed(2)}°`;
    } else status = `Faltan puntos: ${TRANSFORMS[this.kind].label} necesita ${TRANSFORMS[this.kind].min}.`;
    return [
      sec(
        'Georreferenciar el dibujo',
        h('p', { class: 'hint' }, 'Mueve capas dibujadas o importadas (Illustrator, PDF, croquis) a su lugar real. Cada punto: un toque en el dibujo y otro en el mapa base, o sus coordenadas escritas. Usa esquinas del marco, cruces de la grilla o lugares conocidos.'),
        h('p', { class: 'hint', style: { fontWeight: 600 } }, `Capas a mover (${chosen.length}):`),
        this.layerPicker(),
        h(
          'div',
          { class: 'grid-btns two' },
          btn('Todas', () => { this.candidates().forEach((l) => this.layerIds.add(l.id)); this.refresh(); }),
          btn('Ninguna', () => { this.layerIds.clear(); this.refresh(); }),
        ),
      ),
      sec(
        'Puntos de control',
        row('Transformación', select(Object.fromEntries(Object.entries(TRANSFORMS).map(([k, t]) => [k, `${t.label} (≥${t.min})`])), this.kind, (v) => { this.kind = v; this.solve(); this.refresh(); })),
        h('p', { class: 'hint', style: { fontWeight: 600, color: this.error ? '#dc2626' : '#0f172a' } }, status),
        h(
          'div',
          { class: 'grid-btns two' },
          btn(this.mode === 'idle' ? '+ Añadir punto' : 'Cancelar punto', () => {
            if (this.mode !== 'idle') {
              if (this.mode === 'dst') this.gcps.pop();
              this.mode = 'idle';
            } else this.mode = 'src';
            this.refresh();
          }, 'primary'),
          btn(this.preview ? 'Ocultar vista previa' : 'Ver vista previa', () => { this.preview = !this.preview; this.refresh(); }),
        ),
        this.gcps.length ? list : h('p', { class: 'hint' }, 'Aún no hay puntos. Helmert (2 puntos) conserva la forma; afín (3) corrige escalas distintas; polinomial y thin-plate deforman.'),
        h('div', { class: 'grid-btns two' }, btn('Exportar .points', () => this.exportPoints()), btn('Importar .points', () => this.importPoints().catch((e) => app.message(e.message, 5000)))),
      ),
      sec(
        'Resultado',
        btn(`Aplicar a ${chosen.length} capa(s)`, () => this.apply().catch((e) => app.message(e.message, 6000)), 'primary'),
        h('p', { class: 'hint' }, 'Se deshace con Ctrl+Z. Las capas de imagen se remuestrean a UTM 19S.'),
        btn('Cerrar sin aplicar', async () => {
          if (!this.gcps.length || (await askConfirm('Se perderán los puntos de control que no hayas exportado (.points).', { title: 'Cerrar la georreferenciación', ok: 'Cerrar', danger: true }))) this.close();
        }, 'danger'),
      ),
    ];
  }

  async typeCoords(g) {
    const cur = g.dst ? toLonLat(...g.dst) : null;
    const t = await askText('Coordenadas reales del punto', g.dst ? `${formatDMS(cur[1], true)}, ${formatDMS(cur[0], false)}` : '', {
      placeholder: '33°27\'12"S, 70°40\'W  ·  -33.45, -70.67  ·  346000 6297000',
      hint: '«lat, lon» en grados (decimales o con °\'") o «E N» en metros UTM 19S.',
      preview: coordPreview,
      validate: (v) => (parseCoordText(v) ? '' : 'No entiendo esas coordenadas.'),
    });
    if (!t) return;
    g.dst = parseCoordText(t);
    if (this.mode === 'dst' && g === this.gcps[this.gcps.length - 1]) this.mode = 'idle';
    this.solve();
    this.refresh();
  }

  async apply() {
    if (!this.sol) throw new Error('Faltan puntos de control');
    const chosen = this.chosen();
    if (!chosen.length) throw new Error('Elige al menos una capa');
    const sol = this.sol;
    const app = this.app;
    app.message('Georreferenciando…', 0);
    await new Promise((r) => setTimeout(r, 30));
    let doc = georefVectorLayers(app.history.doc, chosen.filter((l) => l.kind === 'vector').map((l) => l.id), sol, this.gcps);
    // capas de imagen: remuestrear a UTM
    for (const l of chosen.filter((x) => x.kind === 'image')) {
      const warped = await warpImageLayer(l, sol);
      if (!warped) continue;
      doc = { ...doc, layers: doc.layers.map((x) => (x.id === l.id ? warped : x)) };
    }
    app.history.commit(doc);
    const b = shapesBounds(doc.layers.filter((l) => this.layerIds.has(l.id) && l.kind === 'vector').flatMap((l) => l.items));
    if (b) app.view.fit({ x: b[0], y: b[1], w: b[2] - b[0] || 1, h: b[3] - b[1] || 1 });
    app.message(`Dibujo georreferenciado: ${chosen.length} capa(s), RMS ${sol.rms.toFixed(2)} m. Ctrl+Z para deshacer.`, 6000);
    this.close();
  }

  exportPoints() {
    download(gcpsToPoints(this.gcps, this.sol), 'georref_dibujo.points', 'text/plain');
  }

  async importPoints() {
    const [f] = await pickFiles('.points,.txt,.csv');
    if (!f) return;
    this.gcps = pointsToGcps(await f.text(), newId);
    this.mode = 'idle';
    this.solve();
    this.refresh();
  }
}

/** Capa de imagen remuestreada a UTM con la transformación; null si su imagen no está cargada. */
async function warpImageLayer(layer, sol) {
  const r = imageRect(layer, { original: true });
  if (!r?.bitmap) return null;
  const bm = r.bitmap;
  const c = r.crop;
  const cw = c ? (1 - c.l - c.r) * bm.width : bm.width;
  const ch = c ? (1 - c.t - c.b) * bm.height : bm.height;
  const k = Math.min(1, 6000 / Math.max(cw, ch));
  const W = Math.max(1, Math.round(cw * k));
  const H = Math.max(1, Math.round(ch * k));
  const cv = new OffscreenCanvas(W, H);
  const g = cv.getContext('2d');
  drawImageRect(g, r, 0, 0, W, H);
  const data = g.getImageData(0, 0, W, H);
  const out = warpToUtm(data, W, H, imageLayerSol(r, W, H, sol), { maxSize: 8192 });
  const { writeUtmGeoTIFF } = await import('../io/geotiff.js');
  const buffer = await writeUtmGeoTIFF(out.rgba, out.w, out.h, out.x0, out.y1, out.cell);
  const bitmap = await createImageBitmap(new ImageData(out.rgba, out.w, out.h));
  const fileId = newId('F');
  const rect = { x0: out.x0, y0: out.y1 - out.h * out.cell, x1: out.x0 + out.w * out.cell, y1: out.y1 };
  imageFiles.set(fileId, { bitmap, ...rect });
  await saveFile(fileId, { kind: 'image', name: `${layer.name.replace(/\W+/g, '_')}_utm19s.tif`, buffer, epsg: 32719 });
  const { bounds, crop, ...settings } = layer.settings;
  return { ...layer, settings: { ...settings, fileId } };
}

/** Empieza la sesión con la capa activa (y su grupo) elegidas. */
export function startVectorGeoref(app) {
  const doc = app.history.doc;
  const active = doc.layers.find((l) => l.id === doc.activeLayerId);
  let ids = [];
  if (active?.group) ids = doc.layers.filter((l) => l.group === active.group && (l.kind === 'vector' || l.kind === 'image')).map((l) => l.id);
  else if (active) ids = [active.id];
  if (app.georef) app.georef.close();
  app.georef = new VectorGeorefSession(app, ids);
  app.showPanel('georef');
  app.message('Elige las capas y toca «+ Añadir punto»: primero en el dibujo, luego el lugar real', 6000);
}
