import { nearestOnSegment } from './geom.js';

/**
 * Índice de snapping y grafo de trazado, ambos en coordenadas de PANTALLA.
 *
 * Se reconstruye cuando el mapa se mueve o cambian los datos. A escala de
 * terreno (miles de segmentos en el viewport) proyectar y reindexar cuesta
 * pocos milisegundos, y a cambio las tolerancias quedan expresadas en píxeles
 * — que es como el geólogo las percibe — sin pelear con la latitud.
 */

/** Dos vértices a menos de 0,005 px se consideran el mismo nodo del grafo. */
const KEY_DECIMALS = 2;
const nodeKey = (p) => `${p[0].toFixed(KEY_DECIMALS)},${p[1].toFixed(KEY_DECIMALS)}`;

export class SnapIndex {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.grid = new Map();
    this.segments = [];
    this.order = 0; // orden de dibujo de lo que se está agregando: desempata entre distancias iguales
  }

  /** Otro índice sobre los mismos datos (para reconocer que hubo cambios). */
  fork() {
    const f = new SnapIndex(this.cellSize);
    f.grid = this.grid;
    f.segments = this.segments;
    return f;
  }

  /** Quita los segmentos [from, to): su número queda vacío, los demás no se corren. */
  drop(from, to) {
    for (let i = from; i < to; i++) {
      const s = this.segments[i];
      if (!s) continue;
      this.#cells(s.a, s.b, (k) => {
        const arr = this.grid.get(k);
        const at = arr ? arr.indexOf(i) : -1;
        if (at >= 0) arr.splice(at, 1);
      });
      this.segments[i] = null;
    }
  }

  clear() {
    this.grid.clear();
    this.segments.length = 0;
  }

  get size() {
    return this.segments.length;
  }

  addPolyline(pts, closed = false, meta = null) {
    if (pts.length < 2) return;
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const idx = this.segments.length;
      this.segments.push({ a, b, meta, ord: this.order });
      this.#insert(idx, a, b);
    }
  }

  #insert(idx, a, b) {
    this.#cells(a, b, (k) => {
      const arr = this.grid.get(k);
      if (arr) arr.push(idx);
      else this.grid.set(k, [idx]);
    });
  }

  #cells(a, b, f) {
    const c = this.cellSize;
    const x0 = Math.floor(Math.min(a[0], b[0]) / c);
    const x1 = Math.floor(Math.max(a[0], b[0]) / c);
    const y0 = Math.floor(Math.min(a[1], b[1]) / c);
    const y1 = Math.floor(Math.max(a[1], b[1]) / c);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) f(`${x},${y}`);
  }

  /** Índices de los segmentos cuya celda toca el entorno de `p` (para consultas de afuera, como el nodado). */
  near(p, tol) {
    return this.#candidates(p, tol);
  }

  #candidates(p, tol) {
    const c = this.cellSize;
    const x0 = Math.floor((p[0] - tol) / c);
    const x1 = Math.floor((p[0] + tol) / c);
    const y0 = Math.floor((p[1] - tol) / c);
    const y1 = Math.floor((p[1] + tol) / c);
    const seen = new Set();
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const arr = this.grid.get(`${x},${y}`);
        if (arr) for (const i of arr) seen.add(i);
      }
    }
    return seen;
  }

  /**
   * El vértice gana al segmento cuando ambos caen dentro de la tolerancia,
   * igual que en QGIS: si el geólogo apunta cerca de un nodo, quiere el nodo.
   */
  query(p, tol) {
    const tolSq = tol * tol;
    let bestVertex = null;
    let bestSegment = null;
    // a igual distancia (un vértice compartido por dos polígonos) manda el orden de dibujo
    const wins = (d, s, best) => !best || d < best.distSq || (d === best.distSq && s.ord < this.segments[best.segment].ord);

    for (const i of this.#candidates(p, tol)) {
      const s = this.segments[i];
      const da = (p[0] - s.a[0]) ** 2 + (p[1] - s.a[1]) ** 2;
      if (da <= tolSq && wins(da, s, bestVertex)) {
        bestVertex = { point: s.a.slice(), distSq: da, segment: i, t: 0, meta: s.meta };
      }
      const db = (p[0] - s.b[0]) ** 2 + (p[1] - s.b[1]) ** 2;
      if (db <= tolSq && wins(db, s, bestVertex)) {
        bestVertex = { point: s.b.slice(), distSq: db, segment: i, t: 1, meta: s.meta };
      }
      const r = nearestOnSegment(p, s.a, s.b);
      if (r.distSq <= tolSq && wins(r.distSq, s, bestSegment)) {
        bestSegment = { point: r.point, distSq: r.distSq, segment: i, t: r.t, meta: s.meta };
      }
    }

    if (bestVertex) return { ...bestVertex, type: 'vertex' };
    if (bestSegment) return { ...bestSegment, type: 'segment' };
    return null;
  }

  /**
   * Vuelve a ubicar en ESTE índice un snap tomado en otro (el índice se rehace
   * al mover o hacer zoom, y los números de segmento cambian): el segmento del
   * mismo elemento (`id`) más cercano a `p`, o cualquiera si ese no aparece.
   * Sin esto, el trazado partiría de un segmento ajeno y saltaría tramos.
   */
  locate(p, tol, id = null) {
    const tolSq = tol * tol;
    let best = null;
    for (const i of this.#candidates(p, tol)) {
      const s = this.segments[i];
      const r = nearestOnSegment(p, s.a, s.b);
      if (r.distSq > tolSq) continue;
      const own = id != null && s.meta?.id === id;
      if (!best || (own && !best.own) || (own === best.own && r.distSq < best.distSq)) best = { own, distSq: r.distSq, segment: i, t: r.t, meta: s.meta };
    }
    if (!best) return null;
    const s = this.segments[best.segment];
    const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) || 1;
    const t = best.t * L <= tol * 0.05 ? 0 : (1 - best.t) * L <= tol * 0.05 ? 1 : best.t;
    const point = t === 0 ? s.a.slice() : t === 1 ? s.b.slice() : [s.a[0] + t * (s.b[0] - s.a[0]), s.a[1] + t * (s.b[1] - s.a[1])];
    return { point, distSq: best.distSq, segment: best.segment, t, meta: best.meta, type: t === 0 || t === 1 ? 'vertex' : 'segment' };
  }
}

/* ============================================================ TRAZADO */

/**
 * Grafo no dirigido a partir de los segmentos indexados, ya NODADO como en el
 * Trace de QGIS: dos elementos quedan conectados donde comparten un vértice,
 * donde un vértice de uno cae sobre el segmento del otro (un contacto que
 * termina en el borde de un polígono) y donde sus segmentos se cruzan. Los
 * vértices que distan menos de `tol` se funden en un solo nodo. Sin eso, el
 * camino más corto no puede pasar de un elemento a otro por esos puntos, no
 * recorre los vértices del vecino que caen sobre el borde, y el trazo salta
 * tramos o se va en línea recta.
 *
 * El elemento en construcción queda FUERA: está en el índice para poder
 * engancharse a él, pero si además entrara al grafo, el camino más corto
 * podría devolverse por el propio trazo en vez de seguir el borde que se está
 * trazando — y el trace se salta un tramo o vuelve al punto de partida.
 *
 * @param {SnapIndex} index
 * @param {{tol?: number, maxSegments?: number}} opts `tol` en las unidades del
 *   índice (0 = solo coincidencias exactas); con más de `maxSegments` no se
 *   buscan cruces (cuesta O(n·vecinos)).
 * @returns {Map} nodos { point, edges }, con `splits[i]` = paradas del
 *   segmento i del índice: [{ t, key }] ordenadas por t, de 0 a 1.
 */
export function buildGraph(index, { tol = 0, maxSegments = 60000 } = {}) {
  const tt = tol > 0 ? tol : 1e-6; // tolerancia de coincidencia
  const nodes = new Map();
  const splits = new Array(index.segments.length).fill(null);

  /* ---- 1. nodos: vértices fundidos dentro de la tolerancia */
  const cell = Math.max(tt, 1e-9);
  const cgrid = new Map();
  let nextId = 0;
  const cellOf = (v) => Math.floor(v / cell);
  const addNode = (p, prefix = 'v') => {
    const key = `${prefix}${nextId++}`;
    const n = { point: p.slice(), edges: [] };
    nodes.set(key, n);
    const ck = `${cellOf(p[0])},${cellOf(p[1])}`;
    let arr = cgrid.get(ck);
    if (!arr) cgrid.set(ck, (arr = []));
    arr.push(key);
    return key;
  };
  const findNode = (p) => {
    const cx = cellOf(p[0]);
    const cy = cellOf(p[1]);
    let best = null;
    let bd = tt * tt;
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const k of cgrid.get(`${x},${y}`) || []) {
          const q = nodes.get(k).point;
          const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
          if (d <= bd) {
            bd = d;
            best = k;
          }
        }
      }
    }
    return best;
  };
  const nodeFor = (p) => findNode(p) ?? addNode(p);

  const live = []; // segmentos del grafo (sin los del borrador)
  index.segments.forEach((s, i) => {
    if (!s) return; // quitado al editar
    if (s.meta && s.meta.draft) return;
    const ka = nodeFor(s.a);
    const kb = nodeFor(s.b);
    if (ka === kb) return;
    splits[i] = [{ t: 0, key: ka }, { t: 1, key: kb }];
    live.push(i);
  });

  const len = (i) => Math.hypot(index.segments[i].b[0] - index.segments[i].a[0], index.segments[i].b[1] - index.segments[i].a[1]);
  const addStop = (i, t, key) => {
    const arr = splits[i];
    if (arr.some((q) => q.key === key)) return;
    arr.push({ t, key });
  };

  /* ---- 2. vértices que caen sobre el segmento de otro elemento */
  const vertexKeys = [...nodes.keys()];
  for (const k of vertexKeys) {
    const p = nodes.get(k).point;
    for (const i of index.near(p, tt)) {
      const arr = splits[i];
      if (!arr) continue;
      const s = index.segments[i];
      const r = nearestOnSegment(p, s.a, s.b);
      if (r.distSq > tt * tt) continue;
      const L = len(i);
      // los extremos ya están; solo interesa lo que cae en medio
      if (r.t * L <= tt || (1 - r.t) * L <= tt) continue;
      addStop(i, r.t, k);
    }
  }

  /* ---- 3. cruces entre segmentos */
  if (live.length <= maxSegments) {
    const done = new Set();
    for (const i of live) {
      const si = index.segments[i];
      const mid = [(si.a[0] + si.b[0]) / 2, (si.a[1] + si.b[1]) / 2];
      const reach = len(i) / 2 + tt;
      for (const j of index.near(mid, reach)) {
        if (j <= i || !splits[j]) continue;
        const key = i * 4294967296 + j;
        if (done.has(key)) continue;
        done.add(key);
        const sj = index.segments[j];
        const x = segmentCross(si.a, si.b, sj.a, sj.b);
        if (!x) continue;
        const Li = len(i);
        const Lj = len(j);
        // un cruce en un extremo ya lo resolvió el nodado por vértices
        if (x.t * Li <= tt || (1 - x.t) * Li <= tt || x.u * Lj <= tt || (1 - x.u) * Lj <= tt) continue;
        const k = nodeFor(x.point);
        addStop(i, x.t, k);
        addStop(j, x.u, k);
      }
    }
  }

  /* ---- 4. aristas entre paradas consecutivas */
  const seen = new Map();
  for (const i of live) {
    const arr = splits[i].sort((p, q) => p.t - q.t);
    for (let m = 0; m + 1 < arr.length; m++) {
      const ka = arr[m].key;
      const kb = arr[m + 1].key;
      if (ka === kb) continue;
      const pa = nodes.get(ka).point;
      const pb = nodes.get(kb).point;
      const w = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(ek)) continue; // trazos superpuestos: una sola arista
      seen.set(ek, true);
      nodes.get(ka).edges.push({ to: kb, w });
      nodes.get(kb).edges.push({ to: ka, w });
    }
  }
  nodes.splits = splits;
  return nodes;
}

/** Cruce propio de dos segmentos: { point, t, u } con t, u en (0, 1), o null (paralelos o sin cruce). */
function segmentCross(a, b, c, d) {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12 * (Math.hypot(rx, ry) * Math.hypot(sx, sy) || 1)) return null;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return { point: [a[0] + t * rx, a[1] + t * ry], t, u };
}

class MinHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(key, priority) {
    const items = this.items;
    items.push({ key, priority });
    let i = items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (items[p].priority <= items[i].priority) break;
      [items[p], items[i]] = [items[i], items[p]];
      i = p;
    }
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && items[l].priority < items[m].priority) m = l;
        if (r < items.length && items[r].priority < items[m].priority) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i], items[m]];
        i = m;
      }
    }
    return top;
  }
}

const EPS = 1e-6;

/**
 * Inserta nodos temporales donde el snap cayó en medio de una arista del
 * grafo (el tramo entre dos paradas consecutivas de su segmento), sin tocar
 * el grafo persistente.
 */
function overlayFor(index, graph, snaps) {
  const extra = new Map();
  const extraAdj = new Map();
  const temps = []; // nodos temporales, con el tramo del grafo en que caen
  const keys = snaps.map((snap, i) => {
    if (!snap) return null;
    const seg = index.segments[snap.segment];
    const stops = graph.splits?.[snap.segment];
    if (!seg || !stops) return null;
    // el tramo [stops[j], stops[j+1]] que contiene a t
    let j = 0;
    while (j + 2 < stops.length && stops[j + 1].t <= snap.t) j++;
    const A = stops[j];
    const B = stops[j + 1];
    if (Math.abs(snap.t - A.t) <= EPS) return A.key;
    if (Math.abs(B.t - snap.t) <= EPS) return B.key;
    const key = `#tmp${i}`;
    extra.set(key, { point: snap.point.slice(), edges: [] });
    temps.push({ key, ka: A.key, kb: B.key, ta: A.t, tb: B.t, t: snap.t, len: Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]) });
    return key;
  });

  // Cada tramo se parte por los puntos que caen en él, EN ORDEN: A — p1 — p2 — B. Sin eso, dos puntos del
  // mismo tramo se conectarían cada uno con los dos extremos y el camino pasaría por encima del otro punto
  // (saldría un ida y vuelta absurdo hasta la esquina).
  const link = (k1, k2, w) => {
    const link1 = (from, to) => {
      if (extra.has(from)) extra.get(from).edges.push({ to, w });
      else {
        if (!extraAdj.has(from)) extraAdj.set(from, []);
        extraAdj.get(from).push({ to, w });
      }
    };
    link1(k1, k2);
    link1(k2, k1);
  };
  const cut = new Set(); // aristas del grafo que los puntos temporales parten (ya no se pueden recorrer enteras)
  const groups = new Map();
  for (const t of temps) {
    const g = `${t.ka}|${t.kb}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  for (const list of groups.values()) {
    list.sort((p, q) => p.t - q.t);
    const { ka, kb, ta, tb, len } = list[0];
    cut.add(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`);
    let prevKey = ka;
    let prevT = ta;
    for (const t of list) {
      link(prevKey, t.key, (t.t - prevT) * len);
      prevKey = t.key;
      prevT = t.t;
    }
    link(prevKey, kb, (tb - prevT) * len);
  }

  return { extra, extraAdj, keys, cut };
}

/** Lo que cuesta, por unidad de largo, un tramo por el que ya pasó el cursor (el resto cuesta 1). */
const FOLLOWED_COST = 0.25;

/**
 * Cobertura del recorrido del cursor: `track.pts` son las posiciones (sobre la
 * geometría) por las que pasó el cursor desde el último vértice, y `track.r`
 * el radio en que una posición cubre el borde. Devuelve `(pa, pb) => largo`
 * del tramo pa–pb que el cursor recorrió (unión de las proyecciones ± r).
 */
function trackCoverage(track) {
  const pts = track?.pts;
  const r = track?.r;
  if (!pts?.length || !(r > 0)) return null;
  const cell = r * 4;
  const grid = new Map();
  for (const q of pts) {
    const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(q);
  }
  const near = (pa, pb) => {
    const x0 = Math.floor((Math.min(pa[0], pb[0]) - r) / cell);
    const x1 = Math.floor((Math.max(pa[0], pb[0]) + r) / cell);
    const y0 = Math.floor((Math.min(pa[1], pb[1]) - r) / cell);
    const y1 = Math.floor((Math.max(pa[1], pb[1]) + r) / cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > pts.length) return pts; // tramo largo: más barato mirar todas
    const out = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const q of grid.get(`${x},${y}`) || []) out.push(q);
    return out;
  };
  return (pa, pb) => {
    const L = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    if (!L) return 0;
    const iv = [];
    for (const q of near(pa, pb)) {
      const n = nearestOnSegment(q, pa, pb);
      if (n.distSq > r * r) continue;
      iv.push([Math.max(0, n.t * L - r), Math.min(L, n.t * L + r)]);
    }
    if (!iv.length) return 0;
    iv.sort((a, b) => a[0] - b[0]);
    let total = 0;
    let [s0, e0] = iv[0];
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] <= e0) e0 = Math.max(e0, iv[i][1]);
      else {
        total += e0 - s0;
        [s0, e0] = iv[i];
      }
    }
    return total + e0 - s0;
  };
}

/**
 * Camino más corto sobre el borde de la geometría existente entre dos puntos
 * snapeados — el equivalente de la herramienta Trace de QGIS.
 *
 * Con `alt` devuelve el recorrido alterno: el más corto que no pasa por los
 * vértices intermedios del principal (por el otro lado de un polígono, por
 * ejemplo); si no hay otro, el mismo.
 *
 * Con `track` (ver trackCoverage) el camino sigue por donde pasó el cursor: los
 * tramos recorridos cuestan FOLLOWED_COST de su largo. Así, al doblar una
 * esquina con el cursor el trazo dobla con él, y en un anillo no se pasa al
 * otro lado mientras el cursor no haya dado (casi) toda la vuelta.
 *
 * @returns {Array<[number,number]>|null} puntos en pantalla, incluidos ambos
 *   extremos, o null si no hay camino (features desconectadas).
 */
export function tracePath(index, graph, snapA, snapB, { maxVisited = 200000, alt = false, avoid = null, first = null, track = null } = {}) {
  if (!snapA || !snapB) return null;
  // Mismo punto: no hay nada que trazar, y sin este corte Dijkstra devolvería
  // un ida y vuelta hasta el extremo más cercano.
  if (Math.hypot(snapA.point[0] - snapB.point[0], snapA.point[1] - snapB.point[1]) < 1e-6) {
    return null;
  }
  const { extra, extraAdj, keys, cut } = overlayFor(index, graph, [snapA, snapB]);
  const [startKey, endKey] = keys;
  if (!startKey || !endKey) return null;
  if (startKey === endKey) return null;

  const pointOf = (k) => {
    const e = extra.get(k);
    if (e) return e.point;
    const n = graph.get(k);
    return n ? n.point : null;
  };
  const edgesOf = (k) => {
    let own = extra.has(k) ? extra.get(k).edges : (graph.get(k)?.edges ?? []);
    if (cut.size && !extra.has(k)) own = own.filter((e) => !cut.has(k < e.to ? `${k}|${e.to}` : `${e.to}|${k}`));
    const bonus = extraAdj.get(k);
    return bonus ? own.concat(bonus) : own;
  };
  if (!pointOf(startKey) || !pointOf(endKey)) return null;
  const covered = trackCoverage(track);
  const costMemo = new Map();
  const cost = (k, e) => {
    if (!covered) return e.w;
    const ek = k < e.to ? `${k}|${e.to}` : `${e.to}|${k}`;
    let c = costMemo.get(ek);
    if (c === undefined) {
      const cv = Math.min(e.w, covered(pointOf(k), pointOf(e.to)));
      c = e.w - (1 - FOLLOWED_COST) * cv;
      costMemo.set(ek, c);
    }
    return c;
  };

  // `avoid`: puntos por los que el recorrido no debe volver a pasar (lo ya trazado); el final sí puede ser uno de ellos (cerrar el anillo).
  // `first`: único vecino del punto de partida por el que se puede salir (el sentido que ya se venía siguiendo).
  const isAvoided = (k) => avoid && avoid.size && k !== endKey && avoid.has(pointKey(pointOf(k)));
  const search = (blocked, blockedNodes, forceFirst = first) => {
    const dist = new Map([[startKey, 0]]);
    const prev = new Map();
    const done = new Set();
    const heap = new MinHeap();
    heap.push(startKey, 0);
    let visited = 0;
    while (heap.size > 0) {
      const { key, priority } = heap.pop();
      if (done.has(key)) continue;
      done.add(key);
      if (key === endKey) break;
      if (++visited > maxVisited) return null;
      for (const e of edgesOf(key)) {
        if (done.has(e.to) || blockedNodes?.has(e.to) || isAvoided(e.to)) continue;
        if (forceFirst && key === startKey && pointKey(pointOf(e.to)) !== forceFirst) continue;
        if (blocked && blocked.has(key < e.to ? `${key}|${e.to}` : `${e.to}|${key}`)) continue;
        const nd = priority + cost(key, e);
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          prev.set(e.to, key);
          heap.push(e.to, nd);
        }
      }
    }
    if (!done.has(endKey)) return null;
    const out = [];
    for (let k = endKey; k !== undefined; k = prev.get(k)) {
      out.push(k);
      if (k === startKey) break;
    }
    return out.reverse();
  };

  let route = search(null);
  if (!route) return null;
  if (alt) {
    const blocked = new Set();
    for (let i = 0; i + 1 < route.length; i++) blocked.add(route[i] < route[i + 1] ? `${route[i]}|${route[i + 1]}` : `${route[i + 1]}|${route[i]}`);
    // sin pasar de nuevo por los vértices del principal (si no, «el otro camino» daría media vuelta sobre el mismo borde)
    route = search(blocked, new Set(route.slice(1, -1)), null) || route;
  }
  const path = route.map(pointOf).filter(Boolean).map((p) => p.slice());
  if (path.length < 2) return null;
  path.first = pointKey(path[1]); // por dónde sale: sirve para seguir el mismo sentido en el siguiente cálculo
  return path;
}

/** Clave de un punto de mundo (a 1 mm) para reconocerlo entre grafos reconstruidos. */
export const pointKey = (p) => (p ? `${Math.round(p[0] * 1000)}|${Math.round(p[1] * 1000)}` : '');

/** Largo de un recorrido. */
export const pathLength = (path) => path.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);

/**
 * Trace inteligente. Parte del camino más corto, pero:
 * - sigue por donde pasó el cursor (`track`, ver tracePath);
 * - sigue el SENTIDO que ya llevaba (`prefer`, el punto por el que salió el
 *   cálculo anterior desde el mismo origen) mientras no cueste más de
 *   `stick` veces el camino libre: en un anillo no cambia de lado de golpe
 *   cuando el cursor pasa la mitad, solo cuando el otro lado es mucho más corto;
 * - no vuelve a pasar por los puntos de `avoid` (lo ya trazado), salvo para
 *   terminar en uno de ellos.
 * @returns el camino (con `.first`) o null
 */
export function smartTrace(index, graph, snapA, snapB, { prefer = null, avoid = null, alt = false, stick = 3, maxVisited, track = null } = {}) {
  const base = { avoid, maxVisited, track };
  let free = tracePath(index, graph, snapA, snapB, base);
  if (!free) return null;
  if (prefer && free.first !== prefer) {
    const forced = tracePath(index, graph, snapA, snapB, { ...base, first: prefer });
    if (forced && pathLength(forced) <= stick * pathLength(free)) free = forced;
  }
  if (!alt) return free;
  // el otro lado: el más corto que no pasa por los vértices intermedios del elegido
  return tracePath(index, graph, snapA, snapB, { ...base, first: free.first, alt: true }) || free;
}
