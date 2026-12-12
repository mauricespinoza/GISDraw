/**
 * Símbolos cinemáticos de perfil (cortes geológicos): cómo se movió cada
 * bloque de una falla vista en sección.
 *
 * Dos componentes independientes, para poder marcar también fallas oblicuas:
 *
 *  - Componente de manteo (`profileDip`):
 *      reverse   inversa: el extremo SUPERIOR de la traza termina en una flecha
 *                hacia arriba (por defecto sólida, del color de la línea);
 *      normal    normal: el extremo INFERIOR termina en una flecha hacia abajo
 *                (por defecto cerrada y blanca);
 *      inverted  invertida: las dos, la normal blanca abajo y la inversa
 *                sólida arriba (falla normal reactivada como inversa);
 *      reverseHalf / normalHalf
 *                un par de medias flechas paralelas a la traza, una en cada
 *                bloque: el colgante (el que queda sobre la falla) sube en la
 *                inversa y baja en la normal; se mueven a lo largo de la línea
 *                con `profileHalfPos`.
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
  reverse: 'Inversa (flecha arriba)',
  normal: 'Normal (flecha abajo)',
  inverted: 'Invertida (normal abajo + inversa arriba)',
  reverseHalf: 'Inversa (medias flechas)',
  normalHalf: 'Normal (medias flechas)',
};

export const PROFILE_STRIKE = {
  none: 'Ninguna',
  dextral: 'Dextral (⊗\uFE0E izquierda · ⊙ derecha)',
  sinistral: 'Sinestral (⊙ izquierda · ⊗\uFE0E derecha)',
};

/** Diseño de la punta de flecha en los extremos. */
export const PROFILE_HEADS = {
  auto: 'Clásica (inversa sólida, normal blanca)',
  solid: 'Sólida',
  white: 'Cerrada blanca',
  half: 'Media punta',
  open: 'Abierta (V)',
};

export const PROFILE_LIMITS = {
  size: { min: 0.4, max: 3, step: 0.05 },
  gap: { min: 0.2, max: 5, step: 0.1 },
};

const r2 = (v) => Math.round(v * 100) / 100;
const pt = (p) => `${r2(p[0])} ${r2(p[1])}`;

/** ¿El estilo lleva algún símbolo de perfil? */
export function hasProfileSymbols(st) {
  return !!st && ((st.profileDip && st.profileDip !== 'none') || (st.profileStrike && st.profileStrike !== 'none'));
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
 * Los dos extremos de la traza, con la dirección hacia AFUERA de la línea
 * medida sobre un tramo `look` (así un último vértice tembloroso no tuerce la
 * flecha). `top` es el más alto en la hoja (y menor).
 */
export function lineEnds(pts, look) {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  if (pts.length < 2 || total <= 0) return null;
  const back = Math.min(look, total / 2);
  const end = (atStart) => {
    const E = atStart ? pts[0] : pts[pts.length - 1];
    const q = at(pts, cum, atStart ? back : total - back);
    let dx = E[0] - q.x;
    let dy = E[1] - q.y;
    const L = Math.hypot(dx, dy) || 1;
    return { x: E[0], y: E[1], dx: dx / L, dy: dy / L };
  };
  const a = end(true);
  const b = end(false);
  return a.y <= b.y ? { top: a, bottom: b } : { top: b, bottom: a };
}

/** Punta de flecha con la punta en (x, y) apuntando a (dx, dy). */
function arrowHead(e, kind, L, W, color, sw) {
  const B = [e.x - e.dx * L, e.y - e.dy * L];
  const nx = -e.dy;
  const ny = e.dx;
  const tip = [e.x, e.y];
  const l = [B[0] + nx * W, B[1] + ny * W];
  const r = [B[0] - nx * W, B[1] - ny * W];
  switch (kind) {
    case 'white':
      return `<path d="M${pt(tip)}L${pt(l)}L${pt(r)}Z" fill="#ffffff" stroke="${color}" stroke-width="${r2(sw)}" stroke-linejoin="miter"/>`;
    case 'half':
      return `<path d="M${pt(tip)}L${pt(l)}L${pt(B)}Z" fill="${color}" stroke="${color}" stroke-width="${r2(sw * 0.5)}" stroke-linejoin="miter"/>`;
    case 'open':
      return `<path d="M${pt(l)}L${pt(tip)}L${pt(r)}" fill="none" stroke="${color}" stroke-width="${r2(sw)}" stroke-linejoin="miter" stroke-linecap="butt"/>`;
    default:
      return `<path d="M${pt(tip)}L${pt(l)}L${pt(r)}Z" fill="${color}" stroke="none"/>`;
  }
}

/** Media flecha recta: cola → punta, con la barba hacia `out`. */
function halfArrow(tail, tip, out, mm, color, sw) {
  const dx = tip[0] - tail[0];
  const dy = tip[1] - tail[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const bl = 1.3 * mm;
  const bw = 0.95 * mm;
  const neck = [tip[0] - ux * 0.8 * mm, tip[1] - uy * 0.8 * mm];
  const barb = [tip[0] - ux * bl + out[0] * bw, tip[1] - uy * bl + out[1] * bw];
  return (
    `<path d="M${pt(tail)}L${pt(neck)}" fill="none" stroke="${color}" stroke-width="${r2(sw)}" stroke-linecap="butt"/>` +
    `<path d="M${pt(tip)}L${pt(barb)}L${pt(neck)}Z" fill="${color}" stroke="none"/>`
  );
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
 * @param st      estilo (profileDip, profileStrike, profileHead, profileSize,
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
  const gap = (st.profileGap ?? 1) * mmToPx;
  const out = [];

  const dip = st.profileDip || 'none';
  if (dip === 'reverse' || dip === 'normal' || dip === 'inverted') {
    const L = 3 * mm;
    const W = 1.15 * mm;
    const ends = lineEnds(pts, L);
    if (ends) {
      const head = st.profileHead || 'auto';
      // la punta sobresale medio trazo, para tapar la terminación redonda de la línea
      const push = (e) => ({ ...e, x: e.x + e.dx * (lineMm * mmToPx) / 2, y: e.y + e.dy * (lineMm * mmToPx) / 2 });
      if (dip === 'normal' || dip === 'inverted') out.push(arrowHead(push(ends.bottom), head === 'auto' ? 'white' : head, L, W, color, sw));
      if (dip === 'reverse' || dip === 'inverted') out.push(arrowHead(push(ends.top), head === 'auto' ? 'solid' : head, L, W, color, sw));
    }
  } else if (dip === 'reverseHalf' || dip === 'normalHalf') {
    const p = at(pts, cum, total * Math.min(1, Math.max(0, st.profileHalfPos ?? 0.5)));
    const f = upFrame(p);
    const half = 2 * mm;
    const up = dip === 'reverseHalf' ? 1 : -1; // el colgante sube (inversa) o baja (normal)
    const g = gap + 0.25 * mm;
    for (const side of [1, -1]) {
      const cx = p.x + side * f.nx * g;
      const cy = p.y + side * f.ny * g;
      const dir = side * up;
      const tail = [cx - dir * f.ux * half, cy - dir * f.uy * half];
      const tip = [cx + dir * f.ux * half, cy + dir * f.uy * half];
      out.push(halfArrow(tail, tip, [side * f.nx, side * f.ny], mm, color, sw * 0.85));
    }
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
    profileHead: st.profileHead || 'auto',
    profileSize: st.profileSize || 1,
    profileGap: st.profileGap ?? 1,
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
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="M${pt(pts[0])}L${pt(pts[1])}" stroke="${color}" stroke-width="${r2(0.35 * k * 1.6)}" stroke-linecap="round" fill="none"/>${profileSvg(pts, { ...st, profileSize: 0.9 }, k, color)}</svg>`;
}
