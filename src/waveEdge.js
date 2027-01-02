/**
 * Aristas de discordancia: tramos de un trazo que se dibujan ondulados.
 *
 * La onda es PARAMÉTRICA. El nodo donde empieza el tramo lleva
 * `wave: { side, amp, len, ph }` y las ondulaciones se calculan al vuelo
 * (`expandWaves`), así que no son nodos del usuario: la arista se sigue
 * editando por sus extremos (o por los nodos que se le agreguen, y entonces la
 * onda sigue el camino que formen). Como la onda sale de los nodos, el relleno,
 * el contorno, la selección, la caja y todas las exportaciones la siguen.
 *
 *  - side  't' (techo) o 'b' (base): la arista de la caja a la que pertenece.
 *  - amp   semialtura de la onda, en metros (unidades del dibujo).
 *  - len   longitud de onda, en metros. Se ajusta un poco para que quepa un
 *          número entero de ondas y la arista empiece y termine en sus vértices.
 *  - ph    desplazamiento lateral de las crestas, en fracción de onda (de -0,5
 *          a 0,5; positivo = a la derecha). Los vértices no se mueven: el lado
 *          de la caja se alarga o acorta hasta donde empieza la curva.
 *
 * (Las cajas de la v124 pueden traer además `c`, la concavidad; se ignora.)
 *
 * «Arriba» es el de la hoja, y la onda se recorre siempre de izquierda a
 * derecha: dos cajas que comparten la arista, aunque la recorran en sentidos
 * opuestos, dibujan exactamente la misma curva.
 */

const STEPS = 8; // curvas por onda
const MAX_WAVES = 1500;
const TAU = 2 * Math.PI;

const segsOf = (nodes, closed) => (nodes.length < 2 ? 0 : closed ? nodes.length : nodes.length - 1);
const same = (a, b) => !!a && !!b && a.side === b.side && a.amp === b.amp && a.len === b.len && (a.ph || 0) === (b.ph || 0);

export const hasWave = (nodes) => !!nodes && nodes.some((n) => n.wave);

/** Tramos ondulados seguidos con la misma onda: [{ start, count, wave }] (índices de nodo). */
export function waveRuns(nodes, closed) {
  const n = nodes.length;
  const segs = segsOf(nodes, closed);
  const out = [];
  for (let i = 0; i < segs; i++) {
    const w = nodes[i].wave;
    if (!w) continue;
    const prev = i > 0 ? nodes[i - 1].wave : closed ? nodes[n - 1].wave : null;
    if (same(prev, w)) continue;
    let count = 1;
    while (count < segs && (closed || i + count < segs) && same(nodes[(i + count) % n].wave, w)) count++;
    out.push({ start: i, count, wave: w });
  }
  // todo el anillo con la misma onda: ningún tramo tiene un anterior distinto
  if (!out.length && segs && nodes[0].wave) out.push({ start: 0, count: segs, wave: nodes[0].wave });
  return out;
}

/** ¿La arista de `a` a `b` ya va de izquierda a derecha (o de abajo hacia arriba, si es vertical)? */
export function goesRight(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.abs(dx) > 1e-6 * Math.abs(dy) ? dx > 0 : dy >= 0;
}

/** Camino recto o curvo de la arista, sin la onda: [[x, y]…]. */
function basePath(nodes, run) {
  const n = nodes.length;
  const pts = [[nodes[run.start].x, nodes[run.start].y]];
  for (let k = 0; k < run.count; k++) {
    const a = nodes[(run.start + k) % n];
    const b = nodes[(run.start + k + 1) % n];
    if (a.hOut || b.hIn) {
      const p = a.hOut || a;
      const q = b.hIn || b;
      for (let s = 1; s < 48; s++) {
        const t = s / 48;
        const u = 1 - t;
        const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        pts.push([w0 * a.x + w1 * p.x + w2 * q.x + w3 * b.x, w0 * a.y + w1 * p.y + w2 * q.y + w3 * b.y]);
      }
    }
    pts.push([b.x, b.y]);
  }
  return pts;
}

/** Nodos Bézier de la onda de una arista, en el orden del trazo; null si no se puede ondular. */
function waveNodes(nodes, run) {
  const { amp, len } = run.wave;
  const th0 = -TAU * (run.wave.ph || 0);
  let pts = basePath(nodes, run);
  const fwd = goesRight(nodes[run.start], nodes[(run.start + run.count) % nodes.length]);
  if (!fwd) pts = pts.reverse();
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[cum.length - 1];
  if (!(L > 0) || !(amp > 0) || !(len > 0)) return null;
  const waves = Math.max(1, Math.min(MAX_WAVES, Math.round(L / len)));
  const lam = L / waves;
  const at = (s) => {
    const d = Math.max(0, Math.min(L, s));
    let lo = 1;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < d) lo = mid + 1;
      else hi = mid;
    }
    const seg = cum[lo] - cum[lo - 1];
    const t = seg > 0 ? (d - cum[lo - 1]) / seg : 0;
    return [pts[lo - 1][0] + t * (pts[lo][0] - pts[lo - 1][0]), pts[lo - 1][1] + t * (pts[lo][1] - pts[lo - 1][1])];
  };
  const pos = (th) => {
    const s = (lam / TAU) * th;
    const p = at(s);
    // la normal se toma entre dos puntos algo separados: en un quiebre la onda gira sin cortarse
    const a = at(s - lam / 4);
    const b = at(s + lam / 4);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const off = amp * Math.sin(th0 + th);
    return [p[0] - ((b[1] - a[1]) / d) * off, p[1] + ((b[0] - a[0]) / d) * off];
  };
  const N = waves * STEPS;
  const h = TAU / STEPS;
  const e = 1e-3;
  const out = [];
  for (let k = 0; k <= N; k++) {
    const th = k * h;
    const p = pos(th);
    const a = k > 0 ? pos(th - e) : p;
    const b = k < N ? pos(th + e) : p;
    const f = h / 3 / (k > 0 && k < N ? 2 * e : e);
    const dx = (b[0] - a[0]) * f;
    const dy = (b[1] - a[1]) * f;
    out.push({ x: p[0], y: p[1], hIn: { x: p[0] - dx, y: p[1] - dy }, hOut: { x: p[0] + dx, y: p[1] + dy }, smooth: true });
  }
  return fwd ? out : out.reverse().map((q) => ({ ...q, hIn: q.hOut, hOut: q.hIn }));
}

const cache = new WeakMap(); // nodos -> [abierto, cerrado]

/**
 * Los nodos con las ondas ya convertidas en curvas Bézier (sin `wave`). Si no
 * hay ninguna devuelve el mismo arreglo.
 */
export function expandWaves(nodes, closed) {
  if (!hasWave(nodes)) return nodes;
  let known = cache.get(nodes);
  if (!known) cache.set(nodes, (known = []));
  const slot = closed ? 1 : 0;
  return known[slot] || (known[slot] = expand(nodes, closed));
}

const at = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9;

/** Lleva un nodo (y la manija con que llega su otro lado) hasta `q`. */
function moveTo(nd, q) {
  const dx = q.x - nd.x;
  const dy = q.y - nd.y;
  if (nd.hIn) nd.hIn = { x: nd.hIn.x + dx, y: nd.hIn.y + dy };
  if (nd.hOut) nd.hOut = { x: nd.hOut.x + dx, y: nd.hOut.y + dy };
  nd.x = q.x;
  nd.y = q.y;
}

function expand(nodes, closed) {
  const n = nodes.length;
  const segs = segsOf(nodes, closed);
  const runs = waveRuns(nodes, closed);
  const plain = (nd) => ({ x: nd.x, y: nd.y, hIn: nd.hIn || null, hOut: null, smooth: false });
  const startOf = new Map(runs.map((r) => [r.start, r]));
  // un tramo ondulado puede pasar por el nodo 0: se parte desde su comienzo
  const around = runs.find((r) => r.start + r.count > n);
  const i0 = around ? around.start : 0;
  const out = [];
  let cur = plain(nodes[i0]);
  for (let k = 0; k < segs; ) {
    const i = (i0 + k) % n;
    const run = startOf.get(i);
    const wave = run && waveNodes(nodes, run);
    const step = wave ? run.count : 1;
    const next = plain(nodes[(i + step) % n]);
    if (wave) {
      const end = wave[wave.length - 1];
      // la curva no parte en el vértice si las crestas están desplazadas: el lado llega hasta ella
      if (cur.waved && !at(cur, wave[0])) {
        out.push(cur);
        cur = { ...wave[0], hIn: null };
      } else moveTo(cur, wave[0]);
      cur.hOut = wave[0].hOut;
      out.push(cur, ...wave.slice(1, -1));
      moveTo(next, end);
      next.hIn = end.hIn;
      next.waved = true;
    } else {
      cur.hOut = nodes[i].hOut || null;
      out.push(cur);
    }
    cur = next;
    k += step;
  }
  if (!closed || !segs) out.push(cur);
  else if (startOf.has(i0) && cur.waved && !at(cur, out[0])) out.push(cur);
  else {
    if (cur.waved) moveTo(out[0], cur);
    out[0].hIn = cur.hIn;
  }
  return out.map(({ waved: _, ...nd }) => nd);
}

/* --------------------------------------------------------------- edición */

/**
 * Si el nodo `i` separa una arista recta de una ondulada sin nodos agregados,
 * el índice del otro extremo de la ondulada (los dos se mueven juntos); si no, -1.
 */
export function wavePartner(nodes, closed, i) {
  const n = nodes.length;
  const before = i > 0 ? i - 1 : closed ? n - 1 : -1;
  const after = closed || i < n - 1 ? i : -1;
  const wb = before >= 0 && !!nodes[before].wave;
  const wa = after >= 0 && !!nodes[after].wave;
  if (wb === wa) return -1;
  const seg = wa ? after : before;
  const run = waveRuns(nodes, closed).find((r) => r.count === 1 && r.start === seg);
  return run ? (wa ? (i + 1) % n : before) : -1;
}

/**
 * Las ondas de `after` (los nodos `before` ya transformados por `f`) con las
 * crestas donde se ven: al girar media vuelta o reflejar una caja cambia el
 * sentido en que se recorre la onda o su lado de arriba. Modifica `after`.
 */
export function carryWaves(before, after, closed, f) {
  for (const r of waveRuns(before, closed)) {
    const n = before.length;
    const j = (r.start + r.count) % n;
    let ph = r.wave.ph || 0;
    const a = before[r.start];
    const b = before[j];
    if (r.start !== j) {
      const s = goesRight(a, b) ? 1e-3 : -1e-3;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const q0 = f(m);
      const q1 = f({ x: m.x - s * (b.y - a.y), y: m.y + s * (b.x - a.x) }); // hacia arriba de la onda
      const A = after[r.start];
      const B = after[j];
      const left = (B.x - A.x) * (q1.y - q0.y) - (B.y - A.y) * (q1.x - q0.x) > 0;
      const turned = goesRight(a, b) !== goesRight(A, B);
      const flipped = left !== goesRight(A, B);
      if (turned) ph = -ph;
      if (turned !== flipped) ph += 0.5;
      ph = ph === 0 ? 0 : ph - Math.ceil(ph - 0.5); // entre -0,5 y 0,5
    }
    for (let k = 0; k < r.count; k++) {
      const i = (r.start + k) % n;
      after[i] = { ...after[i], wave: { side: r.wave.side, amp: r.wave.amp, len: r.wave.len, ph } };
    }
  }
  return after;
}

/** Nodos recorridos al revés: cada onda queda en el nodo donde ahora empieza su tramo. */
export function reverseWaves(reversed, closed) {
  if (!hasWave(reversed)) return reversed;
  const n = reversed.length;
  return reversed.map((nd, i) => {
    const { wave: _, ...rest } = nd;
    const w = i < n - 1 ? reversed[i + 1].wave : closed ? reversed[0].wave : null;
    return w ? { ...rest, wave: w } : rest;
  });
}

/** Amplitud y longitud de onda por `k` (al cambiar la escala del dibujo). */
export function scaleNodeWaves(nodes, k) {
  return hasWave(nodes) ? nodes.map((n) => (n.wave ? { ...n, wave: { ...n.wave, amp: n.wave.amp * k, len: n.wave.len * k } } : n)) : nodes;
}

/** Tramos que forman el techo ('t') o la base ('b') de un polígono: índices de nodo. */
export function sideSegments(nodes, side) {
  const n = nodes.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    area += (a.x - nodes[0].x) * (b.y - nodes[0].y) - (b.x - nodes[0].x) * (a.y - nodes[0].y);
  }
  const up = (area > 0 ? -1 : 1) * (side === 't' ? 1 : -1);
  const info = nodes.map((a, i) => {
    const b = nodes[(i + 1) % n];
    const dx = b.x - a.x;
    const len = Math.hypot(dx, b.y - a.y);
    return { len, face: len > 0 ? (up * dx) / len : -1, taken: !!a.wave };
  });
  const ok = info.map((s) => !s.taken && s.face >= Math.SQRT1_2 - 1e-9);
  // ninguno tan horizontal: el que más mire hacia ese lado
  if (!ok.some(Boolean)) {
    let best = -1;
    info.forEach((s, i) => {
      if (!s.taken && s.face > 1e-9 && (best < 0 || s.face > info[best].face)) best = i;
    });
    return best < 0 ? [] : [best];
  }
  if (ok.every(Boolean)) return info.map((_, i) => i);
  // el grupo de tramos seguidos más largo
  let best = { len: -1, list: [] };
  for (let i = 0; i < n; i++) {
    if (!ok[i] || ok[(i - 1 + n) % n]) continue;
    const list = [];
    let len = 0;
    for (let k = i; ok[k % n]; k++) {
      list.push(k % n);
      len += info[k % n].len;
    }
    if (len > best.len) best = { len, list };
  }
  return best.list;
}

/** Onda del techo o de la base de un polígono ({ amp, len, ph }), o null. */
export function edgeWave(shape, side) {
  return shape?.nodes?.find((n) => n.wave?.side === side)?.wave || null;
}

/** Pone, cambia o (con null) quita la onda del techo o de la base de un polígono. */
export function setEdgeWave(shape, side, wave) {
  if (shape.type !== 'path' || !shape.closed) return shape;
  const now = shape.nodes.flatMap((n, i) => (n.wave?.side === side ? [i] : []));
  const segs = new Set(now.length ? now : wave ? sideSegments(shape.nodes, side) : []);
  if (!segs.size) return shape;
  return {
    ...shape,
    nodes: shape.nodes.map((n, i) => {
      if (!segs.has(i)) return n;
      const { wave: _, ...rest } = n;
      return wave ? { ...rest, wave: { side, amp: wave.amp, len: wave.len, ph: wave.ph || 0 } } : rest;
    }),
  };
}

/** Medidas de papel (mm) y límites de los controles. */
export const WAVE_LIMITS = { amp: { min: 0.1, max: 5, step: 0.1 }, len: { min: 0.8, max: 20, step: 0.2 } };
export const waveDefaults = () => ({ t: { on: true, amp: 1, len: 8, ph: 0 }, b: { on: false, amp: 1, len: 8, ph: 0 } });
