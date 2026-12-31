/**
 * Un <svg> cuyos hijos se actualizan de a uno.
 *
 * Antes, cualquier cambio en una capa (mover un nodo, arrastrar un objeto)
 * rehacía el SVG de TODA la capa en cada cuadro. Aquí cada forma guarda su
 * propio elemento: como las formas son inmutables, si la referencia no cambió
 * el elemento sirve tal cual, y solo se rehace el de la forma que cambió.
 *
 * MARCO. El dibujo se genera en las coordenadas de pantalla de una vista fija
 * (el «marco»), y se lleva a la vista actual con una transformación, que es
 * exacta porque grosores y textos van en unidades de papel (escalan con la
 * vista). Mientras la vista se mueve la transformación va por CSS en el
 * contenedor (render.js); al quedar quieta se pasa al grupo interno, sin
 * rehacer nada. Solo si el zoom se aleja
 * bastante del marco se genera todo de nuevo, para que los detalles que
 * dependen del tamaño en pantalla (ornamentos muy chicos, nodos que no se
 * distinguen) correspondan a la escala nueva.
 */

const NS = 'http://www.w3.org/2000/svg';

/** En reposo se acepta el dibujo de otro zoom si no difiere más que esto; durante el gesto, bastante más. */
const REST_ZOOM = 1.5;
const MOVE_ZOOM = 4;

/** Vista congelada: lo mínimo de `View` para proyectar. */
export function frameOf(v) {
  return {
    cx: v.cx,
    cy: v.cy,
    mpp: v.mpp,
    w: v.w,
    h: v.h,
    toScreen(x, y) {
      return [this.w / 2 + (x - this.cx) / this.mpp, this.h / 2 - (y - this.cy) / this.mpp];
    },
  };
}

/** Transformación que lleva lo dibujado en `frame` a la vista `v`: { k, x, y }. */
export function frameTransform(frame, v) {
  const k = frame.mpp / v.mpp;
  const [x, y] = v.toScreen(frame.cx - (frame.w / 2) * frame.mpp, frame.cy + (frame.h / 2) * frame.mpp);
  return { k, x, y };
}

export const isSame = (t) => Math.abs(t.k - 1) < 1e-9 && Math.abs(t.x) < 1e-6 && Math.abs(t.y) < 1e-6;

const scratch = () => document.createElementNS(NS, 'svg');

/** Marcado (una cadena por elemento) -> un nodo por cadena, analizado de una sola vez. */
function parseAll(list) {
  if (!list.length) return [];
  const box = scratch();
  box.innerHTML = list.join('');
  if (box.childNodes.length === list.length) return [...box.childNodes];
  // alguna cadena trae más de un elemento: esa va dentro de un <g>
  return list.map((html) => {
    const one = scratch();
    one.innerHTML = html;
    if (one.childNodes.length === 1) return one.firstChild;
    const g = document.createElementNS(NS, 'g');
    g.append(...one.childNodes);
    return g;
  });
}

export class KeyedSvg {
  /** `exact`: el dibujo tiene medidas en píxeles fijos y en reposo se rehace con cualquier cambio de zoom. */
  constructor(svg, { exact = false } = {}) {
    this.svg = svg;
    this.exact = exact;
    this.defsEl = document.createElementNS(NS, 'defs');
    this.root = document.createElementNS(NS, 'g');
    svg.replaceChildren(this.defsEl, this.root);
    this.clear();
  }

  clear() {
    this.defsEl.replaceChildren();
    this.root.replaceChildren();
    this.entries = new Map(); // forma -> { el, defs }
    this.defs = new Map(); // marcado -> { el, n }: los patrones se comparten entre formas
    this.frame = null;
    this.items = null;
    this.pending = false;
    this.placed = '';
    this.root.removeAttribute('transform');
  }

  /** Lleva el grupo interno del marco a la vista de reposo `at`. */
  place(at) {
    const t = frameTransform(this.frame, at);
    const attr = isSame(t) ? '' : `translate(${t.x} ${t.y}) scale(${t.k})`;
    if (attr === this.placed) return;
    this.placed = attr;
    if (attr) this.root.setAttribute('transform', attr);
    else this.root.removeAttribute('transform');
  }

  /**
   * Deja el dibujo al día con `items` y la vista `v`, en las coordenadas de la
   * vista de reposo `rest` (quien contiene al svg lo mueve de `rest` a `v`; en
   * reposo son la misma).
   * `render(item, frame)` -> { html, defs } en coordenadas del marco;
   * `visible(item, ext)`: ¿toca la extensión de mundo dibujada?
   * `variant(item, v)`: detalle que depende del zoom (undefined si ninguno); si cambia, se rehace;
   * `budget` (ms): si generar lo que falta tarda más, sigue en otro cuadro.
   * Devuelve true si quedó algo por dibujar.
   */
  update({ items, view: v, rest, key, render, visible, variant = null, budget = Infinity }) {
    const settle = rest === v || (rest.cx === v.cx && rest.cy === v.cy && rest.mpp === v.mpp);
    const f = this.frame;
    const pad = Math.max(v.w, v.h);
    let fresh = !f || this.key !== key || f.w !== v.w || f.h !== v.h;
    if (!fresh) {
      const k = f.mpp / v.mpp;
      const lim = settle ? (this.exact ? 1 + 1e-9 : REST_ZOOM) : MOVE_ZOOM;
      // el recorte de los bordes cubre 4 pantallas alrededor del marco: antes de salir de ahí se rehace
      const far = Math.max(Math.abs(v.cx - f.cx), Math.abs(v.cy - f.cy)) / f.mpp > 2 * pad;
      fresh = k > lim || k < 1 / lim || far;
    }
    if (fresh) {
      this.clear();
      this.frame = frameOf(v);
      this.key = key;
    }

    // extensión dibujada: una pantalla de margen; se amplía cuando la vista se sale (o, en reposo, se acerca al borde)
    const need = v.extent(settle ? pad * 0.4 : 0);
    const e = this.ext;
    const moved = fresh || need.minX < e.minX || need.maxX > e.maxX || need.minY < e.minY || need.maxY > e.maxY;
    if (moved) this.ext = v.extent(pad);
    // formas que a este zoom se dibujan distinto (ornamentos que aparecen o se ocultan): se rehacen
    let flipped = false;
    if (variant && settle && !fresh && this.variantMpp !== v.mpp) {
      for (const [s, en] of this.entries) {
        if (en.variant === undefined || en.variant === variant(s, v)) continue;
        en.stale = flipped = true;
      }
    }
    if (settle || fresh) this.variantMpp = v.mpp;
    this.variantOf = variant && ((s) => variant(s, v));
    if (moved || flipped || this.pending || !sameItems(items, this.items)) this.reconcile(items, render, visible, budget);
    this.items = items;
    this.place(rest);
    return this.pending;
  }

  reconcile(items, render, visible, budget) {
    const t0 = budget < Infinity ? performance.now() : 0;
    this.pending = false;
    const next = new Map();
    const order = [];
    const fresh = [];
    for (const s of items) {
      if (!visible(s, this.ext)) continue;
      let en = next.has(s) ? null : this.entries.get(s);
      if (en?.stale) en = null;
      if (!en) {
        if (budget < Infinity && performance.now() - t0 > budget) {
          this.pending = true;
          continue;
        }
        const { html, defs } = render(s, this.frame);
        en = { el: null, html, defs, variant: this.variantOf?.(s) };
        if (html) fresh.push(en);
      }
      // la misma forma dos veces en una capa no debería pasar; si pasa, cada una tiene su elemento
      next.set(next.has(s) ? {} : s, en);
      order.push(en);
    }
    const keep = new Set(order);
    for (const en of this.entries.values()) {
      if (keep.has(en)) continue;
      en.el?.remove();
      for (const d of en.defs) {
        const rec = this.defs.get(d);
        if (rec && --rec.n === 0) {
          rec.el.remove();
          this.defs.delete(d);
        }
      }
    }
    const newDefs = [];
    for (const en of order) {
      if (en.html === undefined) continue;
      for (const d of en.defs) {
        const rec = this.defs.get(d);
        if (rec) rec.n++;
        else {
          this.defs.set(d, { el: null, n: 1 });
          newDefs.push(d);
        }
      }
    }
    const defEls = parseAll(newDefs);
    newDefs.forEach((d, i) => (this.defs.get(d).el = defEls[i]));
    this.defsEl.append(...defEls);
    const els = parseAll(fresh.map((en) => en.html));
    fresh.forEach((en, i) => (en.el = els[i]));

    let cur = this.root.firstChild;
    if (!cur) {
      const frag = document.createDocumentFragment();
      for (const en of order) if (en.el) frag.append(en.el);
      this.root.append(frag);
    } else {
      for (const en of order) {
        if (!en.el) continue;
        if (en.el === cur) cur = cur.nextSibling;
        else this.root.insertBefore(en.el, cur);
      }
    }
    for (const en of order) en.html = undefined;
    this.entries = next;
  }
}

export function sameItems(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Deja los hijos de `el` iguales a la lista de marcado `list`, conservando los
 * elementos cuyo marcado no cambió (mover un objeto etiquetado rehace su
 * etiqueta, no las otras mil).
 */
export function patchChildren(el, list) {
  const old = el.patched || new Map(); // marcado -> [elementos]
  const now = new Map();
  const nodes = list.map((html) => {
    const node = old.get(html)?.pop() || null;
    return { html, node };
  });
  for (const left of old.values()) for (const n of left) n.remove();
  const missing = nodes.filter((q) => !q.node);
  const made = parseAll(missing.map((q) => q.html));
  missing.forEach((q, i) => (q.node = made[i]));
  let cur = el.firstChild;
  for (const { html, node } of nodes) {
    if (node === cur) cur = cur.nextSibling;
    else el.insertBefore(node, cur);
    const arr = now.get(html);
    if (arr) arr.push(node);
    else now.set(html, [node]);
  }
  el.patched = now;
}
