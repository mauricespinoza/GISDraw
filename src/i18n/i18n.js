/**
 * Interfaz en español / inglés, sin tocar el código que la dibuja.
 *
 * La app sigue escribiendo sus textos en su idioma de origen; con el otro
 * idioma activo, este módulo los traduce en el DOM a medida que aparecen.
 * Con el idioma de origen no observa nada: cuesta cero.
 *
 * El diccionario es `{ 'texto de origen': 'traducción' }`. Un `{}` es un hueco
 * (números, nombres…) y en la traducción los huecos van en el mismo orden, o
 * numerados: `{1} de {0}`.
 *
 * No se traduce: lo que esté dentro de `skip` (el dibujo), los campos que se
 * escriben (`value`, `contenteditable`) ni lo marcado `data-no-i18n`.
 *
 * La elección se guarda en `geo-lang`, compartida por FieldDraw, GISDrawer y
 * StructuralSketcher, que viven en el mismo origen. Este archivo es idéntico
 * en FieldDraw y GISDrawer; StructuralSketcher lo lleva incrustado.
 */
const KEY = 'geo-lang';
const ATTRS = ['title', 'aria-label', 'placeholder', 'data-tip', 'alt', 'label'];
const LETTER = /\p{L}{2}|\p{L}/u;
const CACHE_MAX = 4000;
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function preferredLang() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'es' || saved === 'en') return saved;
  } catch { /* almacenamiento bloqueado */ }
  const nav = typeof navigator === 'undefined' ? '' : navigator.language || '';
  return /^es\b/i.test(nav) ? 'es' : 'en';
}

/** Traductor puro (sin DOM): diccionario → función texto → texto. */
export function makeTranslator(dict) {
  const exact = new Map();
  const pieces = new Map();
  const templates = [];
  for (const [src, out] of Object.entries(dict)) {
    const s = squash(src);
    if (!/\{\d*\}/.test(s)) { exact.set(s, out); continue; }
    const a = s.split(/\{\d*\}/);
    const b = out.split(/\{\d*\}/);
    const order = (out.match(/\{\d*\}/g) || []).map((h, i) => (h === '{}' ? i : Number(h.slice(1, -1))));
    const key = a.reduce((m, p) => (p.trim().length > m.length ? p.trim() : m), '');
    const letters = a.join('').match(/\p{L}/gu)?.length || 0;
    if (letters < 2) continue;
    templates.push({ a, b, order, key, weight: a.join('').length, re: null });
    // Un texto partido por etiquetas (<b>…</b>) llega al DOM en trozos.
    if (order.length === a.length - 1 && order.every((n, i) => n === i)) {
      a.forEach((p, i) => {
        const from = squash(p);
        if (from.length > 3 && LETTER.test(from) && b[i].trim()) pieces.set(from, b[i].trim());
      });
    }
  }
  templates.sort((x, y) => y.weight - x.weight);
  const regex = (t) => (t.re ||= new RegExp(`^${t.a.map((p) => {
    const core = esc(p.trim());
    return (/^\s/.test(p) ? ' ?' : '') + core + (core && /\s$/.test(p) ? ' ?' : '');
  }).join('([\\s\\S]*?)')}$`, 'u'));

  let cache = new Map();
  const find = (s, depth) => {
    if (exact.has(s)) return exact.get(s);
    if (s.length > 1500) return null;
    for (const t of templates) {
      if (!s.includes(t.key)) continue;
      const m = regex(t).exec(s);
      if (!m) continue;
      const fill = (n) => {
        const v = m[n + 1] ?? '';
        return depth < 3 && LETTER.test(v) ? look(v, depth + 1) : v;
      };
      return t.b.reduce((acc, p, i) => acc + (i ? fill(t.order[i - 1]) : '') + p, '').replace(/ {2,}/g, ' ').replace(/ +([:,;])/g, '$1').trim();
    }
    if (pieces.has(s)) return pieces.get(s);
    // «Ayuda (atajo)»: el atajo lo añade el código.
    const tail = depth < 3 && /^(.+) \(([^()]+)\)$/.exec(s);
    if (tail) {
      const head = find(tail[1], depth + 1);
      if (head !== null) return `${head} (${look(tail[2], 3)})`;
    }
    // «+ Capa», «⟳ Actualizar»: el signo de delante no cuenta.
    const sign = depth < 3 && /^([^\p{L}\d\s{(«"]+ )(.+)$/u.exec(s);
    if (sign) {
      const rest = find(sign[2], depth + 1);
      if (rest !== null) return sign[1] + rest;
    }
    // «Herramienta  Tecla» y «Capa 3».
    const key = depth < 3 && /^(.{3,}?) ((?:(?:Ctrl|Mayús|Shift|Alt)\+)?\S{1,3}(?: \/ \S+)?)$/.exec(s);
    if (key) {
      const head = find(key[1], 3);
      if (head !== null) return `${head} ${key[2].replace('Mayús', 'Shift')}`;
    }
    // Frases sueltas unidas por el código: cada una por separado.
    if (depth < 3) {
      for (const sep of [' · ', ' — ', '. ', '; ', ': ', ', ']) {
        const parts = s.split(sep);
        if (parts.length < 2 || parts.length > 12) continue;
        const done = parts.map((p) => {
          const tail = sep === '. ' && !p.endsWith('.') ? '.' : '';
          const hit = LETTER.test(p) ? (tail && find(squash(p) + tail, 3)) || find(squash(p), 3) : null;
          return hit === null ? null : tail && hit.endsWith('.') ? hit.slice(0, -1) : hit;
        });
        if (done.some((d) => d !== null)) return done.map((d, i) => d ?? parts[i]).join(sep);
      }
    }
    return null;
  };
  const look = (text, depth = 0) => {
    const s = squash(text);
    if (!s || !LETTER.test(s)) return text;
    let out = cache.get(s);
    if (out === undefined) {
      out = find(s, depth);
      if (cache.size >= CACHE_MAX) cache = new Map();
      cache.set(s, out);
    }
    if (out === null) return text;
    return /^\s*/.exec(text)[0] + out + /\s*$/.exec(text)[0];
  };
  return (text) => look(String(text));
}

/**
 * @param {{source: 'es'|'en', load: () => Promise<object>|object, skip?: string}} opts
 */
export function createI18n({ source, load, skip = '' }) {
  const deny = ['script', 'style', 'textarea', '[contenteditable]:not([contenteditable="false"])', '[data-no-i18n]', skip].filter(Boolean).join(',');
  const doneText = new WeakMap();
  const doneAttr = new WeakMap();
  const roots = new Map();
  let lang = source;
  let tr = null;
  let ready = null;

  const active = () => lang !== source && !!tr;
  const t = (s) => (active() && s != null ? tr(s) : s);
  const denied = (el) => !!el?.closest?.(deny);

  const textNode = (node) => {
    const rec = doneText.get(node);
    if (rec && node.data === rec.out) return;
    if (!LETTER.test(node.data)) return;
    const out = tr(node.data);
    if (out === node.data) return;
    // Sin `value`, un <option> vale su texto: se fija antes de traducirlo.
    const opt = node.parentNode?.nodeName === 'OPTION' ? node.parentNode : null;
    if (opt && !opt.hasAttribute('value')) opt.setAttribute('value', opt.value);
    doneText.set(node, { src: node.data, out });
    node.data = out;
  };
  const attribute = (el, name) => {
    const v = el.getAttribute(name);
    if (!v) return;
    let recs = doneAttr.get(el);
    if (recs?.[name]?.out === v) return;
    const out = tr(v);
    if (out === v) return;
    if (!recs) doneAttr.set(el, (recs = {}));
    recs[name] = { src: v, out };
    el.setAttribute(name, out);
  };
  const element = (el) => { for (const a of ATTRS) if (el.hasAttribute(a)) attribute(el, a); };

  const walk = (root, onText, onEl) => {
    if (root.nodeType === 3) { if (!denied(root.parentElement)) onText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1 && denied(root)) return;
    if (root.nodeType === 1) onEl(root);
    const w = (root.ownerDocument || root).createTreeWalker(root, 5, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(deny) ? 2 : 1),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) (n.nodeType === 3 ? onText : onEl)(n);
  };

  const connect = (root) => {
    const obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach((n) => n.isConnected && walk(n, textNode, element));
        else if (m.type === 'characterData') { if (!denied(m.target.parentElement)) textNode(m.target); }
        else if (!denied(m.target)) attribute(m.target, m.attributeName);
      }
      obs.takeRecords(); // lo que acaba de escribir él mismo
    });
    walk(root, textNode, element);
    obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    roots.set(root, obs);
  };
  const restore = (root) => walk(root, (n) => {
    const r = doneText.get(n);
    if (r && n.data === r.out) n.data = r.src;
    doneText.delete(n);
  }, (el) => {
    const recs = doneAttr.get(el);
    if (!recs) return;
    for (const [k, r] of Object.entries(recs)) if (el.getAttribute(k) === r.out) el.setAttribute(k, r.src);
    doneAttr.delete(el);
  });

  /** Vigila otra ventana u otro árbol (por ejemplo, un panel desacoplado). */
  const observe = (root) => {
    if (roots.has(root)) return;
    if (active()) connect(root);
    else roots.set(root, null);
  };

  /** Traduce de una vez un árbol suelto (una figura que se va a exportar). */
  const translate = (root) => { if (active()) walk(root, textNode, element); return root; };

  const apply = () => {
    for (const [root, obs] of roots) {
      obs?.disconnect();
      if (active()) connect(root);
      else { restore(root); roots.set(root, null); }
    }
  };

  async function setLang(next, { save = true } = {}) {
    if (next !== 'es' && next !== 'en') return;
    if (save) try { localStorage.setItem(KEY, next); } catch { /* sin almacenamiento */ }
    if (next !== source && !tr) {
      ready ||= Promise.resolve(load()).then((d) => { tr = makeTranslator(d); });
      try { await ready; } catch (e) { ready = null; throw e; }
    }
    if (next === lang) return;
    lang = next;
    document.documentElement.lang = lang;
    apply();
    document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
  }

  for (const name of ['alert', 'confirm', 'prompt']) {
    const native = window[name]?.bind(window);
    if (native) window[name] = (msg, ...rest) => native(t(msg), ...rest);
  }
  observe(document.body);

  return { t, setLang, observe, translate, get lang() { return lang; }, toggle: () => setLang(lang === 'es' ? 'en' : 'es') };
}
