/**
 * SVG que Illustrator abre con las medidas exactas del dibujo.
 *
 * Illustrator mide en puntos y no trata igual que un navegador varias partes
 * de SVG: un viewBox en mm obliga a escalar textos y trazos al abrir, y no
 * entiende bien `href` sin `xlink:`, las imágenes de 1 × 1 estiradas con una
 * matriz ni una lista de fuentes cuya primera no está instalada. Aquí el
 * marcado de la lámina (en mm) se reescribe con TODAS sus medidas en puntos
 * —1 unidad = 1 pt—, sin ninguna escala de por medio. Lo que depende de la
 * forma (puntas de flecha, degradados, recortes) lo resuelve style.js con
 * `ctx.ai`.
 */

/** Puntos por milímetro. */
export const PT_PER_MM = 72 / 25.4;

/** Lado máximo de una mesa de trabajo de Illustrator (pt). */
export const MAX_ARTBOARD_PT = 16383;

const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const r3 = (v) => Math.round(v * 1000) / 1000;
const r6 = (v) => Math.round(v * 1e6) / 1e6;

/** Datos de un `d` multiplicados por `k` (los giros y banderas de los arcos no). */
export function scalePathD(d, k) {
  return d.replace(/([a-zA-Z])([^a-zA-Z]*(?:e[-+]?\d+[^a-zA-Z]*)*)/g, (_, cmd, args) => {
    const n = (args.match(NUM) || []).map(Number);
    const arc = cmd === 'a' || cmd === 'A';
    return cmd + n.map((v, i) => (arc && i % 7 >= 2 && i % 7 <= 4 ? v : r3(v * k))).join(' ');
  });
}

/** La misma transformación con el espacio escalado por `k`: solo cambian las traslaciones y los centros de giro. */
export function scaleTransform(t, k) {
  return t.replace(/(\w+)\(([^)]*)\)/g, (_, fn, args) => {
    const n = (args.match(NUM) || []).map(Number);
    if (fn === 'translate') return `translate(${n.map((v) => r3(v * k)).join(' ')})`;
    if (fn === 'rotate') return `rotate(${n.map((v, i) => (i ? r3(v * k) : v)).join(' ')})`;
    if (fn === 'matrix') return `matrix(${n.map((v, i) => (i > 3 ? r3(v * k) : r6(v))).join(' ')})`;
    return `${fn}(${n.join(' ')})`;
  });
}

const LENGTHS = new Set([
  'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'dx', 'dy',
  'font-size', 'stroke-width', 'letter-spacing', 'word-spacing', 'stroke-dasharray', 'startOffset',
]);

/**
 * Marcado SVG con todas sus medidas multiplicadas por `k`, sin transformarlo.
 * Recorre las etiquetas a mano (no con una expresión regular): las imágenes
 * incrustadas son atributos de varios MB.
 * @param {(family: string) => string} [font] traduce cada `font-family` (y se escribe como lo hace Illustrator)
 */
export function scaleMarkup(s, k, font = null) {
  const out = [];
  let i = 0;
  let text = null; // fuente del último <text>, que heredan sus <tspan>
  for (;;) {
    const a = s.indexOf('<', i);
    if (a < 0) {
      out.push(s.slice(i));
      return out.join('');
    }
    out.push(s.slice(i, a));
    const name = /^[a-zA-Z][\w:-]*/.exec(s.slice(a + 1, a + 40))?.[0];
    if (!name) {
      const e = s.indexOf('>', a);
      out.push(s.slice(a, e + 1));
      i = e + 1;
      continue;
    }
    // atributos: [nombre, valor]
    const attrs = [];
    let p = a + 1 + name.length;
    let end;
    for (;;) {
      while (s[p] === ' ' || s[p] === '\n') p++;
      if (s[p] === '>' || s[p] === '/' || p >= s.length) {
        end = s.indexOf('>', p);
        break;
      }
      const q = s.indexOf('="', p);
      const z = s.indexOf('"', q + 2);
      attrs.push([s.slice(p, q), s.slice(q + 2, z)]);
      p = z + 1;
    }
    const gradient = name === 'linearGradient' || name === 'radialGradient';
    // un degradado sin userSpaceOnUse va en fracciones de su caja: no se escala
    const own = !gradient || attrs.some(([n, v]) => n === 'gradientUnits' && v === 'userSpaceOnUse');
    if (font && (name === 'text' || name === 'tspan')) {
      const get = (n) => attrs.find((q) => q[0] === n)?.[1];
      const face = { family: get('font-family') ? font(get('font-family')) : text?.family, weight: get('font-weight') ?? (name === 'tspan' ? text?.weight : null), style: get('font-style') ?? (name === 'tspan' ? text?.style : null) };
      if (name === 'text') text = face;
      const own = attrs.find((q) => q[0] === 'font-family');
      if (face.family && (own || get('font-weight') || get('font-style'))) {
        const v = illustratorFamily(face.family, Number(face.weight) >= 600 || face.weight === 'bold', face.style === 'italic');
        if (own) own[1] = v;
        else attrs.push(['font-family', v]);
      }
    }
    out.push('<', name);
    for (const [n, v] of attrs) {
      let key = n;
      let val = v;
      if (n === 'href') key = 'xlink:href';
      else if (n === 'd') val = scalePathD(v, k);
      else if (n === 'transform' || (n === 'gradientTransform' && own)) val = scaleTransform(v, k);
      else if (LENGTHS.has(n) && own && !v.includes('%')) val = v.replace(NUM, (x) => String(r3(Number(x) * k)));
      out.push(' ', key, '="', val, '"');
    }
    out.push(s[p] === '/' ? '/>' : '>');
    i = end + 1;
  }
}

/* --------------------------------------------------------------- imágenes */

/** Tamaño en píxeles de una imagen PNG, JPEG o GIF incrustada (data:), leído de su cabecera; null si no se reconoce. */
export function dataUriSize(uri) {
  const at = /^data:[^,]*;base64,/.exec(String(uri || '').slice(0, 200));
  if (!at) return null;
  const read = (chars) => {
    const b64 = uri.slice(at[0].length, at[0].length + chars);
    try {
      return Uint8Array.from(atob(b64.slice(0, b64.length - (b64.length % 4))), (c) => c.charCodeAt(0));
    } catch {
      return new Uint8Array(0);
    }
  };
  let b = read(64);
  if (b[0] === 0x89 && b[1] === 0x50) return { w: ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, h: ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0 };
  if (b[0] === 0x47 && b[1] === 0x49) return { w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // JPEG: el marco SOF puede venir después de metadatos largos (EXIF, perfil de color)
  b = read(1 << 20);
  for (let p = 2; p + 9 < b.length; ) {
    if (b[p] !== 0xff) {
      p++;
      continue;
    }
    const m = b[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: (b[p + 7] << 8) | b[p + 8], h: (b[p + 5] << 8) | b[p + 6] };
    p += m === 0xff ? 1 : (m >= 0xd0 && m <= 0xd9) || m === 1 ? 2 : 2 + ((b[p + 2] << 8) | b[p + 3]);
  }
  return null;
}

/* ---------------------------------------------------------------- fuentes */

const GENERIC = { 'sans-serif': 'Arial', serif: 'Times New Roman', monospace: 'Courier New', 'system-ui': 'Arial', cursive: '', fantasy: '' };
/**
 * Fuentes que solo trae Mac (en Windows el navegador las reemplaza sin avisar) y su gemela, con los mismos
 * anchos de letra, que traen los dos: el archivo se ve igual lo abra quien lo abra.
 */
const ALIAS = { helvetica: 'Arial', times: 'Times New Roman', courier: 'Courier New' };

/**
 * La lista de fuentes con la que de verdad se dibuja el texto en primer lugar.
 * Illustrator no recorre la lista como un navegador: si no tiene la primera
 * la cambia por otra, de otro ancho, y los textos quedan más largos o cortos.
 * @param {(name: string) => boolean} installed ¿está instalada?
 */
export function drawnFont(list, installed) {
  const names = String(list).replace(/&quot;/g, '"').split(',').map((n) => n.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  let hit = '';
  for (const n of names) {
    const g = GENERIC[n.toLowerCase()];
    if (g !== undefined) hit = g;
    else if (installed(n)) hit = ALIAS[n.toLowerCase()] || n;
    if (hit) break;
  }
  if (!hit) return list;
  const quote = (n) => (/^[A-Za-z-]+$/.test(n) ? n : `'${n}'`);
  return [hit, ...names.filter((n) => n.toLowerCase() !== hit.toLowerCase())].map(quote).join(', ');
}

/** Nombres PostScript [normal, negrita, cursiva, negrita cursiva]: con ellos identifica Illustrator una fuente. */
const PS_NAMES = {
  arial: ['ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'Arial-BoldItalicMT'],
  'times new roman': ['TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'TimesNewRomanPS-ItalicMT', 'TimesNewRomanPS-BoldItalicMT'],
  'courier new': ['CourierNewPSMT', 'CourierNewPS-BoldMT', 'CourierNewPS-ItalicMT', 'CourierNewPS-BoldItalicMT'],
  georgia: ['Georgia', 'Georgia-Bold', 'Georgia-Italic', 'Georgia-BoldItalic'],
  calibri: ['Calibri', 'Calibri-Bold', 'Calibri-Italic', 'Calibri-BoldItalic'],
  'trebuchet ms': ['TrebuchetMS', 'TrebuchetMS-Bold', 'TrebuchetMS-Italic', 'Trebuchet-BoldItalic'],
};

/** `font-family` como lo escribe Illustrator: nombre PostScript de la variante y nombre de la familia. */
export function illustratorFamily(list, bold = false, italic = false) {
  const names = String(list).split(',').map((n) => n.trim());
  const ps = PS_NAMES[names[0].replace(/^'|'$/g, '').toLowerCase()]?.[(bold ? 1 : 0) + (italic ? 2 : 0)];
  return ps && ps !== names[0] ? [ps, ...names].join(', ') : names.join(', ');
}

/* ------------------------------------------------- volver a abrir en GISDrawer */

const META_RE = /<metadata id="gisdrawer">[\s\S]*?<\/metadata>/;

/** Huella del SVG sin su <metadata>: dice si otro programa lo cambió. */
export function svgSeal(svg) {
  const s = String(svg).replace(META_RE, '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

const fontCache = new Map();

/** `drawnFont` con las fuentes de este equipo (se detectan por el ancho de un texto de muestra). */
export function deviceFont(list) {
  if (typeof document === 'undefined') return list;
  if (fontCache.has(list)) return fontCache.get(list);
  const ctx = document.createElement('canvas').getContext('2d');
  const width = (family) => {
    ctx.font = `72px ${family}`;
    return ctx.measureText('mmMWwlli10ñQ@').width;
  };
  const installed = (n) => ['monospace', 'serif'].some((g) => width(`"${n}", ${g}`) !== width(g));
  const res = drawnFont(list, installed);
  fontCache.set(list, res);
  return res;
}
