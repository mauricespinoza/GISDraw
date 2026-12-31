/**
 * Persistencia local: el documento se guarda solo (IndexedDB) y los archivos
 * importados pesados —GeoTIFF de elevación o imágenes— se guardan aparte, por
 * id, para no reescribir megas en cada guardado del dibujo.
 */

import { packDoc, unpackDoc } from './docPack.js';

const DB = 'gisdrawer';
const VERSION = 1;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs');
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, mode, f) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = f(s);
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

export const saveDoc = (doc) => tx('docs', 'readwrite', (s) => s.put(packDoc(doc), 'current')).catch(() => null);
export const loadDoc = () => tx('docs', 'readonly', (s) => s.get('current')).then(unpackDoc).catch(() => null);
export const saveFile = (id, rec) => tx('files', 'readwrite', (s) => s.put(rec, id)).catch(() => null);
export const loadFile = (id) => tx('files', 'readonly', (s) => s.get(id)).catch(() => null);
export const deleteFile = (id) => tx('files', 'readwrite', (s) => s.delete(id)).catch(() => null);
/** Otros registros del almacén de documentos (proyectos recientes). */
export const putDocKey = (key, value) => tx('docs', 'readwrite', (s) => s.put(value, key)).catch(() => null);
export const getDocKey = (key) => tx('docs', 'readonly', (s) => s.get(key)).catch(() => null);
export const deleteDocKey = (key) => tx('docs', 'readwrite', (s) => s.delete(key)).catch(() => null);

let exportHook = null;
/**
 * Destino alterno de las exportaciones (Google Drive): `fn(blob, filename)` devuelve
 * `true` si se encarga ella sola del archivo (no se descarga) o `false` para descargarlo también.
 */
export const setExportHook = (fn) => {
  exportHook = fn;
};

/** Descarga un Blob o texto como archivo (o lo manda a Google Drive, si así se eligió exportar). */
export function download(data, filename, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  if (exportHook && exportHook(blob, filename) === true) return;
  saveLocal(blob, filename);
}

/** Descarga directa al dispositivo, sin pasar por el destino elegido. */
export function saveLocal(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * iPad / iPhone (también el iPad que se presenta como Mac). En iOS el selector
 * de archivos traduce `accept` a tipos del sistema: una extensión propia como
 * `.gisdrawer` no la conoce y deja esos archivos en gris; y Safari a veces
 * guarda las descargas con otra extensión (`.gisdrawer.txt`, `.json`).
 */
export function isAppleTouch() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** ¿El texto es un proyecto de GISDrawer (JSON con `app: "GISDrawer"` y capas)? */
export function looksLikeProject(text) {
  if (!/^\s*\{/.test(text) || !/"app"\s*:\s*"GISDrawer"/.test(text.slice(0, 400))) return false;
  try {
    return !!JSON.parse(text)?.layers;
  } catch {
    return false;
  }
}

/**
 * `accept` que se le pasa al selector. En iPad / iPhone, ninguno salvo para
 * imágenes: iOS no conoce extensiones como .ai, .gpkg o .qml, y con el filtro
 * esos archivos quedan en gris y no se pueden elegir.
 */
export const pickerAccept = (accept) => (isAppleTouch() && !/^image\//.test(accept) ? '' : accept);

const KNOWN_EXT = /\.(ai|pdf|svg|gpkg|geojson|json|fdproj|zip|gisdrawer|qml|qlr|xml|tiff?|asc|points|csv|png|jpe?g|webp|heic|gif|docx?|xlsx?|pptx?|mp4|mov|mp3)$/i;

/**
 * Sin filtro se puede tocar cualquier archivo: ¿este es claramente de otro
 * tipo? (Una extensión desconocida o ausente se deja pasar: el contenido decide.)
 */
export function wrongKind(name, accept) {
  const ext = KNOWN_EXT.exec(name || '')?.[0].toLowerCase();
  const exts = accept.split(',').filter((a) => a.startsWith('.'));
  return !!ext && exts.length > 0 && !exts.includes(ext);
}

/** Abre el selector de archivos y devuelve los File elegidos (ninguno si se cancela). */
export function pickFiles(accept, multiple = false) {
  return new Promise((resolve, reject) => {
    const input = document.getElementById('file-input');
    const filter = pickerAccept(accept);
    input.accept = filter;
    input.multiple = multiple;
    input.value = '';
    input.oncancel = () => resolve([]);
    input.onchange = () => {
      const files = [...input.files];
      const bad = filter === accept ? null : files.find((f) => wrongKind(f.name, accept));
      if (bad) reject(new Error(`«${bad.name}» no sirve aquí; elige un archivo ${accept.split(',').filter((a) => a.startsWith('.')).join(', ')}`));
      else resolve(files);
    };
    input.click();
  });
}
