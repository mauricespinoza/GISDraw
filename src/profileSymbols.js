/**
 * Símbolos cinemáticos de perfil (cortes geológicos): cómo se movió cada
 * bloque de una falla vista en sección.
 *
 * Dos componentes independientes, para poder marcar también fallas oblicuas:
 *
 *  - Componente de manteo (`profileDip`): una media flecha paralela a la
 *    traza, SOLO en el bloque colgante (el que queda sobre la falla), que se
 *    mueve a lo largo de la línea con `profileHalfPos`:
 *      reverse   inversa: el colgante sube;
 *      normal    normal: el colgante baja;
 *      inverted  invertida (normal reactivada como inversa): dos medias
 *                flechas en el colgante, la normal (abajo) junto a la traza y
 *                la inversa (arriba) por fuera.
 *    Cada media flecha es UN trazo continuo (cola → punta → barba) con el
 *    quiebre en punta, como se dibujan en los perfiles estructurales.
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
};

const r2 = (v) => Math.round(v * 100) / 100;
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

/**
 * Media flecha: UN solo trazo cola → punta → barba, con unión en punta (miter)
 * en el quiebre y terminaciones planas; la barba sale hacia `out` (afuera de
 * la traza).
 */
function halfArrow(tail, tip, out, mm, color, sw) {
  const dx = tip[0] - tail[0];
  const dy = tip[1] - tail[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const barb = [tip[0] - ux * 1.25 * mm + out[0] * 0.75 * mm, tip[1] - uy * 1.25 * mm + out[1] * 0.75 * mm];
  return `<path d="M${pt(tail)}L${pt(tip)}L${pt(barb)}" fill="none" stroke="${color}" stroke-width="${r2(sw)}" stroke-linejoin="miter" stroke-miterlimit="10" stroke-linecap="butt"/>`;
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
  return s;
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
 * SVG de los símbolos de perfil de una línea.
 *
 * @param pts     polilínea en coordenadas de salida (y hacia abajo)
 * @param st      estilo (profileDip, profileStrike, profileSize,
 *                profileGap, profilePos, profileHalfPos, profileColor, strokeWidth)
 * @param mmToPx  mm de papel → unidades de salida
 * @param strokeColor color de la línea (lo usan los símbolos si no hay profileColor)
 */
export function profileSvg(pts, st, mmToPx, strokeColor) {
  if (!hasProfileSymbols(st) || !pts || pts.length < 2) return '';
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  if (!(total > 0)) return '';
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
    const half = 2 * mm;
    const arrows = dip === 'inverted' ? [-1, 1] : [dip === 'reverse' ? 1 : -1]; // −1 baja, +1 sube
    arrows.forEach((dir, i) => {
      const g = gap + sw / 2 + i * 1.2 * mm; // la segunda (inversa) por fuera de la primera
      const cx = p.x + f.nx * g;
      const cy = p.y + f.ny * g;
      const tail = [cx - dir * f.ux * half, cy - dir * f.uy * half];
      const tip = [cx + dir * f.ux * half, cy + dir * f.uy * half];
      out.push(halfArrow(tail, tip, [f.nx, f.ny], mm, color, sw * 0.85));
    });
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
  return out.length ? `<g data-profile="1">${out.join('')}</g>` : '';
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
