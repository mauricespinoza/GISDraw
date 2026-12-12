/**
 * Símbolos cinemáticos de perfil (cortes geológicos): cómo se movió cada
 * bloque de una falla vista en sección.
 *
 * Dos componentes independientes, para poder marcar también fallas oblicuas:
 *
 *  - Componente de manteo (`profileDip`): una media flecha paralela a la
 *    traza, SOLO en el bloque colgante (el que queda sobre la falla), que se
 *    mueve a lo largo de la línea con `profileHalfPos`. Sus terminaciones son
 *    medias puntas con muesca (barba hacia afuera de la traza):
 *      reverse   inversa: media punta sólida en el extremo de arriba;
 *      normal    normal: media punta hueca blanca en el extremo de abajo;
 *      inverted  invertida (normal reactivada como inversa): la MISMA línea
 *                con las dos, sólida arriba y hueca abajo.
 *  - Componente de rumbo (`profileStrike`): un círculo a cada lado de la traza,
 *    con punto (⊙, el bloque viene hacia quien mira) o cruz (⊗, se aleja).
 *      dextral   ⊗ a la izquierda y ⊙ a la derecha;
 *      sinistral ⊙ a la izquierda y ⊗ a la derecha.
 *    Es la misma convención mire hacia donde mire el perfil: parado en un
 *    bloque, el otro se va hacia la derecha en una dextral. Se mueven a lo
 *    largo de la línea con `profilePos`.
 *
 * «Arriba» y «abajo», «izquierda» y «derecha» son los de la hoja (el perfil se
 * dibuja con el norte de la sección hacia arriba de la pantalla), así que no
 * importa en qué sentido se digitalizó la línea.
 *
 * Medidas en mm de papel (como grosores y ornamentos): `profileSize` es un
 * factor de tamaño y `profileGap` la distancia de los círculos y medias
 * flechas a la traza.
 *
 * Halo (`profileHalo`): una banda de `profileHaloColor`, `profileHaloWidth` mm
 * a cada lado del contorno de cada símbolo y opacidad `profileHaloOpacity`,
 * para que se lean sobre fondos oscuros. Es el mismo halo que el de líneas y
 * puntos (style.casing): va por debajo de los símbolos y de la traza.
 */

export const PROFILE_DIP = {
  none: 'Ninguna',
  reverse: 'Inversa (colgante sube)',
  normal: 'Normal (colgante baja)',
  inverted: 'Invertida (normal reactivada como inversa)',
};

/** Nombres de versiones anteriores (v104): las puntas enteras pasan a medias flechas. */
const DIP_ALIAS = { reverseHalf: 'reverse', normalHalf: 'normal' };
export const dipOf = (st) => DIP_ALIAS[st?.profileDip] || st?.profileDip || 'none';

export const PROFILE_STRIKE = {
  none: 'Ninguna',
  dextral: 'Dextral (⊗\uFE0E izquierda · ⊙ derecha)',
  sinistral: 'Sinestral (⊙ izquierda · ⊗\uFE0E derecha)',
};

export const PROFILE_LIMITS = {
  size: { min: 0.4, max: 3, step: 0.05 },
  gap: { min: 0.2, max: 5, step: 0.1 },
  haloWidth: { min: 0.05, max: 3, step: 0.05 },
};

const r2 = (v) => Math.round(v * 100) / 100;
const esc = (v) => String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const pt = (p) => `${r2(p[0])} ${r2(p[1])}`;

/** ¿El estilo lleva algún símbolo de perfil? */
export function hasProfileSymbols(st) {
  return !!st && (dipOf(st) !== 'none' || (st.profileStrike && st.profileStrike !== 'none'));
}

/** Longitudes acumuladas de una polilínea. */
function cumulative(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

/** Punto y tangente unitaria a distancia `d` del inicio. */
function at(pts, cum, d) {
  const total = cum[cum.length - 1];
  d = Math.max(0, Math.min(total, d));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  // tangente: el primer tramo con largo (evita vértices repetidos)
  let j = i;
  while (j < cum.length - 1 && cum[j] - cum[j - 1] < 1e-9) j++;
  const seg = Math.max(1e-9, cum[i] - cum[i - 1]);
  const t = (d - cum[i - 1]) / seg;
  const a = pts[i - 1];
  const b = pts[i];
  const ta = pts[j - 1];
  const tb = pts[j];
  const L = Math.hypot(tb[0] - ta[0], tb[1] - ta[1]) || 1;
  return { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), ux: (tb[0] - ta[0]) / L, uy: (tb[1] - ta[1]) / L };
}

/** Triángulo achicado hacia su incentro en `h` (el blanco de una punta hueca). */
function insetTriangle([A, B, C], h) {
  const a = Math.hypot(B[0] - C[0], B[1] - C[1]);
  const b = Math.hypot(A[0] - C[0], A[1] - C[1]);
  const c = Math.hypot(A[0] - B[0], A[1] - B[1]);
  const per = a + b + c || 1;
  const I = [(a * A[0] + b * B[0] + c * C[0]) / per, (a * A[1] + b * B[1] + c * C[1]) / per];
  const area = Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2;
  const r = (2 * area) / per;
  if (r <= h * 1.1) return null;
  const k = (r - h) / r;
  return [A, B, C].map((P) => [I[0] + (P[0] - I[0]) * k, I[1] + (P[1] - I[1]) * k]);
}

/**
 * Media flecha a lo largo de la traza como UN polígono relleno: el eje (de
 * ancho `w`) y sus medias puntas con muesca forman un solo contorno cerrado,
 * con la punta y la barba en ángulo vivo (sin uniones de trazos). La barba
 * sale hacia `out`. Punta en `b` (headB) y opcionalmente en `a` (headA):
 * 'solid' o 'hollow' (hueca: el interior de la punta va en blanco).
 */
function shearArrow(a, b, out, mm, color, w, headB = 'solid', headA = null) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  // (s a lo largo desde a, t hacia afuera) → hoja
  const P = (s, t) => [a[0] + ux * s + out[0] * t, a[1] + uy * s + out[1] * t];
  const hw = w / 2;
  const HL = 2.8 * mm; // largo de la punta
  const HB = 1.5 * mm; // barba más allá del eje
  const HN = 1.9 * mm; // muesca
  const poly = [P(0, -hw), P(L, -hw)];
  const heads = [];
  if (headB) {
    const tri = [P(L, -hw), P(L - HL, hw + HB), P(L - HN, hw)];
    poly.push(tri[1], tri[2]);
    heads.push([tri, headB]);
  } else poly.push(P(L, hw));
  if (headA) {
    const tri = [P(0, -hw), P(HL, hw + HB), P(HN, hw)];
    poly.push(tri[2], tri[1]);
    heads.push([tri, headA]);
  } else poly.push(P(0, hw));
  const d = `M${poly.map(pt).join('L')}Z`;
  let svg = `<path d="${d}" fill="${color}" stroke="none"/>`;
  for (const [tri, kind] of heads) {
    if (kind !== 'hollow') continue;
    const inner = insetTriangle(tri, Math.max(w * 0.45, 0.06 * mm));
    if (inner) svg += `<path d="M${inner.map(pt).join('L')}Z" fill="#ffffff" stroke="none"/>`;
  }
  return { svg, halo: (paint, hw) => `<path d="${d}" ${paint} stroke-width="${r2(2 * hw)}"/>` };
}

/** Círculo de rumbo: ⊙ (`toward`) o ⊗\uFE0E. */
function strikeCircle(c, r, toward, color, sw) {
  const [x, y] = c;
  let s = `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" fill="#ffffff" stroke="${color}" stroke-width="${r2(sw)}"/>`;
  if (toward) s += `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r * 0.3)}" fill="${color}" stroke="none"/>`;
  else {
    const k = r * 0.68 * Math.SQRT1_2;
    s += `<path d="M${pt([x - k, y - k])}L${pt([x + k, y + k])}M${pt([x - k, y + k])}L${pt([x + k, y - k])}" fill="none" stroke="${color}" stroke-width="${r2(sw)}" stroke-linecap="butt"/>`;
  }
  // el halo rodea el borde del círculo (la cruz y el punto quedan adentro)
  return { svg: s, halo: (paint, hw) => `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r + sw / 2)}" ${paint} stroke-width="${r2(2 * hw)}"/>` };
}

/** ¿Lleva halo? (activado y con ancho) */
export function hasProfileHalo(st) {
  return !!st?.profileHalo && (st.profileHaloWidth ?? 0.4) > 0;
}

/** Halo de los símbolos: cada figura rellena y con trazo del color del halo, en un grupo con su opacidad. */
function haloSvg(items, st, mmToPx) {
  if (!hasProfileHalo(st) || !items.length) return '';
  const c = esc(st.profileHaloColor || '#ffffff');
  const hw = Math.min(PROFILE_LIMITS.haloWidth.max, st.profileHaloWidth ?? 0.4) * mmToPx;
  const paint = `fill="${c}" stroke="${c}" stroke-linejoin="round"`;
  const op = Math.max(0, Math.min(1, st.profileHaloOpacity ?? 1));
  return `<g data-profile-halo="1"${op < 1 ? ` opacity="${op}"` : ''}>${items.map((it) => it.halo(paint, hw)).join('')}</g>`;
}

/** Tangente orientada hacia arriba de la hoja y normal hacia el bloque de arriba (colgante). */
function upFrame(p) {
  let ux = p.ux;
  let uy = p.uy;
  if (uy > 1e-9 || (Math.abs(uy) <= 1e-9 && ux < 0)) {
    ux = -ux;
    uy = -uy;
  }
  // normal hacia arriba de la hoja: la de y negativa (vertical: hacia la derecha)
  let nx = -uy;
  let ny = ux;
  if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  return { ux, uy, nx, ny };
}

/**
 * SVG de los símbolos de perfil de una línea: `{ halo, symbols }`. El halo va
 * por debajo de la traza (como el de los ornamentos) y los símbolos encima.
 *
 * @param pts     polilínea en coordenadas de salida (y hacia abajo)
 * @param st      estilo (profileDip, profileStrike, profileSize,
 *                profileGap, profilePos, profileHalfPos, profileColor, strokeWidth)
 * @param mmToPx  mm de papel → unidades de salida
 * @param strokeColor color de la línea (lo usan los símbolos si no hay profileColor)
 */
export function profileParts(pts, st, mmToPx, strokeColor) {
  const none = { halo: '', symbols: '' };
  if (!hasProfileSymbols(st) || !pts || pts.length < 2) return none;
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  if (!(total > 0)) return none;
  const size = Math.min(PROFILE_LIMITS.size.max, Math.max(PROFILE_LIMITS.size.min, st.profileSize || 1));
  const mm = mmToPx * size;
  const color = st.profileColor || (strokeColor && strokeColor !== 'none' ? strokeColor : '#000000');
  const lineMm = Math.max(0.15, Math.min(0.5, st.strokeWidth || 0.35));
  const sw = lineMm * mmToPx * Math.max(0.7, Math.min(1.4, size));
  const gap = (st.profileGap ?? 0.6) * mmToPx;
  const out = [];

  const dip = dipOf(st);
  if (dip === 'reverse' || dip === 'normal' || dip === 'inverted') {
    const p = at(pts, cum, total * Math.min(1, Math.max(0, st.profileHalfPos ?? 0.5)));
    const f = upFrame(p);
    const half = 3.6 * mm;
    const g = gap + sw / 2;
    const cx = p.x + f.nx * g;
    const cy = p.y + f.ny * g;
    const top = [cx + f.ux * half, cy + f.uy * half];
    const bot = [cx - f.ux * half, cy - f.uy * half];
    const side = [f.nx, f.ny];
    // inversa: media punta sólida arriba; normal: hueca blanca abajo;
    // invertida: la misma línea con las dos (sólida arriba, hueca abajo)
    const aw = sw * 0.8; // el eje, algo más fino que la falla
    if (dip === 'reverse') out.push(shearArrow(bot, top, side, mm, color, aw));
    else if (dip === 'normal') out.push(shearArrow(top, bot, side, mm, color, aw, 'hollow'));
    else out.push(shearArrow(bot, top, side, mm, color, aw, 'solid', 'hollow'));
  }

  const strike = st.profileStrike || 'none';
  if (strike === 'dextral' || strike === 'sinistral') {
    const p = at(pts, cum, total * Math.min(1, Math.max(0, st.profilePos ?? 0.5)));
    let nx = -p.uy;
    let ny = p.ux;
    // normal hacia la izquierda de la hoja (traza horizontal: hacia arriba)
    if (nx > 1e-9 || (Math.abs(nx) <= 1e-9 && ny > 0)) {
      nx = -nx;
      ny = -ny;
    }
    const r = 1.15 * mm;
    const d = gap + r;
    const left = [p.x + nx * d, p.y + ny * d];
    const right = [p.x - nx * d, p.y - ny * d];
    const dex = strike === 'dextral';
    out.push(strikeCircle(left, r, !dex, color, sw * 0.8), strikeCircle(right, r, dex, color, sw * 0.8));
  }
  if (!out.length) return none;
  return { halo: haloSvg(out, st, mmToPx), symbols: `<g data-profile="1">${out.map((o) => o.svg).join('')}</g>` };
}

/** Halo y símbolos juntos, en ese orden (miniaturas y usos sin traza aparte). */
export function profileSvg(pts, st, mmToPx, strokeColor) {
  const p = profileParts(pts, st, mmToPx, strokeColor);
  return p.halo + p.symbols;
}

/** Ajustes por defecto al activar los símbolos de perfil (no pisa lo que ya hay). */
export function profileDefaults(st = {}) {
  return {
    profileSize: st.profileSize || 1,
    profileGap: st.profileGap ?? 0.6,
    profilePos: st.profilePos ?? 0.5,
    profileHalfPos: st.profileHalfPos ?? 0.5,
  };
}

/** Valores al activar el halo: los del halo de la línea si ya tiene, si no blanco 0,4 mm. */
export function profileHaloDefaults(st = {}) {
  return {
    profileHaloColor: st.profileHaloColor || (st.casing && st.casingColor) || '#ffffff',
    profileHaloWidth: st.profileHaloWidth ?? (st.casing && st.casingWidth > 0 ? st.casingWidth : 0.4),
    profileHaloOpacity: st.profileHaloOpacity ?? (st.casing ? st.casingOpacity ?? 1 : 1),
  };
}

/**
 * Miniatura para el selector del panel: una falla inclinada con el símbolo.
 * `w`×`h` px.
 */
export function profilePreview(patch, color = '#1d4ed8', w = 56, h = 44) {
  const pts = [[w * 0.3, h * 0.12], [w * 0.7, h * 0.88]];
  const st = { strokeWidth: 0.35, profileGap: 0.6, profileSize: 1, ...patch };
  const k = 3.2; // px por mm en la miniatura
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="M${pt(pts[0])}L${pt(pts[1])}" stroke="${color}" stroke-width="${r2(0.35 * k * 1.6)}" stroke-linecap="round" fill="none"/>${profileSvg(pts, { ...st, profileSize: 1.6 }, k, color)}</svg>`;
}
