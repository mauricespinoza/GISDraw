/**
 * El documento en forma compacta para guardarlo en el navegador.
 *
 * IndexedDB copia lo que recibe en el hilo principal: con cien mil nodos son
 * cientos de miles de objetos pequeños, y cada autoguardado trababa la app.
 * Aquí los nodos de cada trazo van en un solo arreglo de números y los estilos
 * iguales se comparten. Cada forma se empaqueta una vez (son inmutables): un
 * autoguardado solo prepara lo que cambió desde el anterior.
 *
 * Sin pérdida: un trazo con algo que no cabe en el formato se guarda tal cual.
 * `unpackDoc` también acepta documentos guardados sin empaquetar (versiones
 * anteriores).
 */

const STRIDE = 7; // x, y, hIn.x, hIn.y, hOut.x, hOut.y, marcas
const HAS_IN = 1;
const HAS_OUT = 2;
const NO_IN = 4; // la propiedad no existe (distinto de null)
const NO_OUT = 8;
const SMOOTH = 16;
const NO_SMOOTH = 32;
const FROZEN = 64;

const isPoint = (p) => typeof p.x === 'number' && typeof p.y === 'number' && Object.keys(p).length === 2;

/** Nodos -> Float64Array, o el mismo arreglo si algún nodo trae algo más. */
export function packNodes(nodes) {
  if (!Array.isArray(nodes) || nodes.length < 3) return nodes;
  const a = new Float64Array(nodes.length * STRIDE);
  for (let i = 0, o = 0; i < nodes.length; i++, o += STRIDE) {
    const n = nodes[i];
    let f = 0;
    for (const k in n) {
      const v = n[k];
      if (k === 'x' || k === 'y') {
        if (typeof v !== 'number') return nodes;
      } else if (k === 'hIn' || k === 'hOut') {
        if (v === null) continue;
        if (!v || !isPoint(v)) return nodes;
        f |= k === 'hIn' ? HAS_IN : HAS_OUT;
      } else if (k === 'smooth') {
        if (typeof v !== 'boolean') return nodes;
        if (v) f |= SMOOTH;
      } else if (k === 'frozen' && v === true) f |= FROZEN;
      else return nodes;
    }
    if (!('x' in n) || !('y' in n)) return nodes;
    if (!('hIn' in n)) f |= NO_IN;
    if (!('hOut' in n)) f |= NO_OUT;
    if (!('smooth' in n)) f |= NO_SMOOTH;
    a[o] = n.x;
    a[o + 1] = n.y;
    if (f & HAS_IN) {
      a[o + 2] = n.hIn.x;
      a[o + 3] = n.hIn.y;
    }
    if (f & HAS_OUT) {
      a[o + 4] = n.hOut.x;
      a[o + 5] = n.hOut.y;
    }
    a[o + 6] = f;
  }
  return a;
}

export function unpackNodes(a) {
  if (!(a instanceof Float64Array)) return a;
  const out = new Array(a.length / STRIDE);
  for (let i = 0, o = 0; i < out.length; i++, o += STRIDE) {
    const f = a[o + 6];
    const n = { x: a[o], y: a[o + 1] };
    if (!(f & NO_IN)) n.hIn = f & HAS_IN ? { x: a[o + 2], y: a[o + 3] } : null;
    if (!(f & NO_OUT)) n.hOut = f & HAS_OUT ? { x: a[o + 4], y: a[o + 5] } : null;
    if (!(f & NO_SMOOTH)) n.smooth = !!(f & SMOOTH);
    if (f & FROZEN) n.frozen = true;
    out[i] = n;
  }
  return out;
}

const packed = new WeakMap(); // forma -> forma empaquetada
const styleOf = new WeakMap(); // estilo -> el primero que se vio con el mismo contenido
let styles = new Map();

/** Estilos iguales -> un solo objeto: la copia estructurada lo escribe una vez. */
function shareStyle(st) {
  let same = styleOf.get(st);
  if (!same) {
    const key = JSON.stringify(st, (_, v) => (v === undefined ? '\u0000u' : typeof v === 'number' && !Number.isFinite(v) ? `\u0000${v}` : v));
    if (styles.size > 5000) styles = new Map();
    same = styles.get(key);
    if (!same) styles.set(key, (same = st));
    styleOf.set(st, same);
  }
  return same;
}

function packShape(s) {
  let p = packed.get(s);
  if (!p) {
    p = { ...s };
    if (s.type === 'group' && Array.isArray(s.children)) p.children = s.children.map(packShape);
    if (s.type === 'path') {
      p.nodes = packNodes(s.nodes);
      if (Array.isArray(s.holes)) p.holes = s.holes.map(packNodes);
    }
    if (s.style && typeof s.style === 'object') p.style = shareStyle(s.style);
    packed.set(s, p);
  }
  return p;
}

function unpackShape(p) {
  const s = { ...p };
  if (p.type === 'group' && Array.isArray(p.children)) s.children = p.children.map(unpackShape);
  if (p.type === 'path') {
    s.nodes = unpackNodes(p.nodes);
    if (Array.isArray(p.holes)) s.holes = p.holes.map(unpackNodes);
  }
  return s;
}

const mapLayers = (doc, f) => ({ ...doc, layers: doc.layers.map((l) => (l.kind === 'vector' && Array.isArray(l.items) ? { ...l, items: l.items.map(f) } : l)) });

export function packDoc(doc) {
  return Array.isArray(doc?.layers) ? { ...mapLayers(doc, packShape), packed: 1 } : doc;
}

export function unpackDoc(rec) {
  if (!rec?.packed) return rec;
  const { packed: _, ...doc } = rec;
  return mapLayers(doc, unpackShape);
}
