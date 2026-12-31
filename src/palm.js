/**
 * Rechazo de la palma: distinguir la mano que se apoya para escribir con el
 * lápiz de los dedos que mueven el mapa a propósito.
 *
 * El navegador no avisa cuál es cuál (los dos llegan como `touch`), así que se
 * decide por el lápiz: todo toque que baja con el lápiz en la pantalla, cerca de
 * ella (hover) o recién levantado es la palma, y también el que cubre un área
 * mucho mayor que un dedo, si el equipo informa el tamaño. La duda se resuelve a
 * favor de los dedos cuando dos contactos se separan o se juntan (editor.js).
 */

const PEN_GRACE_MS = 500; // tras el último evento del lápiz, un toque nuevo todavía es la mano que escribe
const PEN_LOST_MS = 4000; // un lápiz «apoyado» sin eventos en este tiempo se perdió: no bloquea los dedos
const PEN_SESSION_MS = 30000; // lápiz usado hace poco: los gestos con dedos piden un movimiento claro
const PALM_PX = 120; // ancho de contacto que ya no es un dedo

export class PalmGuard {
  constructor() {
    this.penAt = -1e9;
    this.penId = null; // lápiz apoyado en la pantalla
  }

  /** Hay que pasarle cada evento de puntero; solo mira los del lápiz. */
  track(e) {
    if (e.pointerType !== 'pen') return;
    this.penAt = performance.now();
    if (e.type === 'pointerdown') this.penId = e.pointerId;
    // se mueve sin tocar (hover): si no llegó el aviso de que se levantó, vale este
    else if (e.type === 'pointermove' && e.buttons === 0) this.penId = null;
    else if (e.type === 'pointerup' || e.type === 'pointercancel') this.penId = null;
  }

  /** ¿El lápiz está tocando la pantalla? */
  get penDown() {
    return this.penId != null && this.penSince() < PEN_LOST_MS;
  }

  penSince() {
    return performance.now() - this.penAt;
  }

  /** ¿Se está trabajando con el lápiz? */
  get session() {
    return this.penSince() < PEN_SESSION_MS;
  }

  /** ¿El contacto es demasiado grande para ser un dedo? */
  isBig(e) {
    return this.session && Math.max(e.width || 0, e.height || 0) >= PALM_PX;
  }

  /** ¿El lápiz está en la pantalla, cerca de ella o recién levantado? Un toque que baja ahora es de la mano que lo sostiene. */
  nearPen() {
    return this.penDown || this.penSince() < PEN_GRACE_MS;
  }
}
