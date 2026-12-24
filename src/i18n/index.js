/** El idioma de GISDrawer: se escribe en español y se traduce al inglés. */
import { createI18n, preferredLang } from './i18n.js';

const i18n =
  typeof document === 'undefined'
    ? null // pruebas en Node
    : createI18n({
        source: 'es',
        load: () => import('./en.js').then((m) => m.default),
        // el dibujo, la lámina y los textos del usuario no se tocan
        skip: '#stage, #page, .lp-content, .rt-edit, #attribution, .brand',
      });

/** Para texto que no pasa por el DOM (lámina, nombres nuevos); el del DOM se traduce solo. */
export const t = (s) => (i18n ? i18n.t(s) : s);

export const lang = () => i18n?.lang || 'es';
export const setLang = (l, opts) => i18n.setLang(l, opts);

/** Conecta el botón ES / EN y aplica el idioma preferido. */
export function initLang(button, onError) {
  const mark = () => {
    button.textContent = i18n.lang.toUpperCase();
    button.dataset.tip = button.ariaLabel = i18n.lang === 'es' ? 'Switch to English' : 'Cambiar a español';
  };
  button.addEventListener('click', () => setLang(i18n.lang === 'es' ? 'en' : 'es').catch(onError));
  document.addEventListener('langchange', mark);
  mark();
  return setLang(preferredLang(), { save: false }).catch(onError);
}
