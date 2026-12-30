/**
 * Abrir y guardar en Google Drive sin el selector de Google.
 *
 * El selector (Picker) es una página de Google dentro de un marco, y Safari /
 * iPadOS bloquea ahí las cookies: aparece «No se puede acceder a tu cuenta de
 * Google» y ni siquiera se puede cerrar. Estos cuadros piden la lista a la API
 * de Drive con el permiso que la app ya tiene (`drive.file`), que no usa
 * cookies. Con ese permiso solo se ven los archivos y carpetas que la app creó
 * o que ya se abrieron con ella (en cualquier equipo); para el resto queda la
 * app Archivos del iPad.
 */

import { h } from './dom.js';
import { askText, shell } from './dialog.js';
import { isProjectName } from '../io/gdrive.js';

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const size = (n) => (!n ? '' : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} kB` : `${(n / 1048576).toFixed(1)} MB`);

function itemButton(name, detail, onclick) {
  return h('button', { class: 'drv-item', type: 'button', onclick }, h('b', { 'data-no-i18n': true }, name), detail ? h('span', { class: 'hint', 'data-no-i18n': true }, detail) : null);
}

/**
 * Elegir un archivo de la lista.
 * `all`: partir mostrando todos los archivos; `link`: ofrecer pegar un enlace.
 * @returns {Promise<{file?: object, local?: boolean, picker?: boolean, link?: boolean}|null>}
 *   `file`: el elegido; `picker`: probar el selector de Google; null: cancelar.
 *   `onLocal` se llama dentro del toque (iOS exige un gesto para abrir Archivos).
 */
export function chooseDriveFile(files, { onLocal, all: showAll = false, link = false }) {
  return new Promise((resolve) => {
    let handle = null;
    const finish = (v) => {
      resolve(v);
      handle.cancel();
    };
    const projects = files.filter((f) => isProjectName(f.name));
    let all = showAll || !projects.length;
    const search = h('input', { type: 'search', placeholder: 'Buscar por nombre', autocomplete: 'off', spellcheck: false });
    const list = h('div', { class: 'drv-list' });
    const tabs = h('div', { class: 'grow-btns' });
    const render = () => {
      const q = fold(search.value.trim());
      const shown = (all ? files : projects).filter((f) => fold(f.name).includes(q));
      list.replaceChildren(
        ...(shown.length
          ? shown.map((f) => itemButton(f.name, [f.folder, when(f.modified), size(f.size)].filter(Boolean).join(' · '), () => finish({ file: f })))
          : [h('p', { class: 'hint' }, files.length ? 'Nada con ese nombre.' : 'GISDrawer todavía no ha guardado ni abierto archivos en esta cuenta.')]),
      );
      const tab = (label, v) => h('button', { class: `btn${all === v ? ' primary' : ''}`, type: 'button', 'aria-pressed': String(all === v), onclick: () => ((all = v), render()) }, label);
      tabs.replaceChildren(...(projects.length && projects.length < files.length ? [tab('Proyectos', false), tab('Todos los archivos', true)] : []));
    };
    search.addEventListener('input', render);
    render();
    handle = shell({
      title: 'Abrir desde Google Drive',
      wide: true,
      autofocus: false,
      okLabel: null,
      body: [
        files.length > 6 ? search : null,
        tabs,
        list,
        h('p', { class: 'hint' }, 'Aquí están los archivos que GISDrawer guardó o abrió antes. ¿Falta uno? Ábrelo con la app Archivos: Google Drive aparece en su barra lateral si tienes instalada la app de Drive.'),
        h(
          'div',
          { class: 'grow-btns' },
          h('button', { class: 'btn', type: 'button', onclick: () => (onLocal(), finish({ local: true })) }, 'Buscar en Archivos…'),
          link ? h('button', { class: 'btn', type: 'button', onclick: () => finish({ link: true }) }, 'Pegar un enlace de Drive…') : null,
          h('button', { class: 'btn', type: 'button', onclick: () => finish({ picker: true }) }, 'Probar el selector de Google'),
        ),
      ],
      onCancel: () => resolve(null),
    });
  });
}

/**
 * Elegir la carpeta donde guardar.
 * @param {{id: string, name: string}[]} folders
 * @param {(name: string) => Promise<{id: string, name: string}>} create
 * @returns {Promise<{folder?: {id: string, name: string}, picker?: boolean}|null>}
 */
export async function chooseDriveFolder(folders, create) {
  const picked = await new Promise((resolve) => {
    let handle = null;
    const finish = (v) => {
      resolve(v);
      handle.cancel();
    };
    handle = shell({
      title: 'Elige la carpeta de Drive donde guardar',
      wide: true,
      autofocus: false,
      okLabel: null,
      body: [
        h(
          'div',
          { class: 'drv-list' },
          h('button', { class: 'drv-item', type: 'button', onclick: () => finish({ folder: { id: 'root', name: 'Mi unidad' } }) }, h('b', {}, 'Mi unidad')),
          ...folders.map((f) => itemButton(f.name, '', () => finish({ folder: { id: f.id, name: f.name } }))),
        ),
        h('p', { class: 'hint' }, 'Aquí están las carpetas que GISDrawer creó o usó antes.'),
        h(
          'div',
          { class: 'grow-btns' },
          h('button', { class: 'btn', type: 'button', onclick: () => finish({ create: true }) }, 'Carpeta nueva…'),
          h('button', { class: 'btn', type: 'button', onclick: () => finish({ picker: true }) }, 'Probar el selector de Google'),
        ),
      ],
      onCancel: () => resolve(null),
    });
  });
  if (!picked?.create) return picked;
  const name = await askText('Carpeta nueva', 'GISDrawer', { label: 'Nombre de la carpeta en «Mi unidad»', ok: 'Crear', validate: (v) => (v ? '' : 'Escribe un nombre.') });
  return name ? { folder: await create(name) } : null;
}
