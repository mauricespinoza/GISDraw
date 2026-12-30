/**
 * Importar desde Google Drive.
 *
 * Dos caminos, según lo configurado (⚙ Opciones → Cuenta de Google y Drive):
 * - Selector de Google (Picker) con inicio de sesión: elige cualquier archivo
 *   de «Mi unidad», «Compartidos conmigo» o unidades compartidas. Necesita un
 *   ID de cliente OAuth (tipo «Aplicación web», con el origen de la app entre
 *   los orígenes autorizados) y una clave de API, ambos del mismo proyecto de
 *   Google Cloud con «Google Drive API» y «Google Picker API» activadas. Pide
 *   el permiso `drive.file`: la app solo ve los archivos que elijas.
 * - Enlace compartido («cualquier persona con el enlace»): basta la clave de
 *   API; se pega el enlace del archivo.
 *
 * En Safari y en el iPad / iPhone el selector no funciona (ver `pickerBlocked`):
 * ahí la app muestra su propia lista (`listDriveItems` y ui/driveDialog.js).
 *
 * El archivo bajado se entrega como `File`, y la app lo importa según su
 * extensión, igual que si viniera del disco.
 */

import { loadScript } from './loader.js';
import { isAppleTouch } from './store.js';

// drive.file: solo los archivos que la app crea o que se eligen en el selector; el resto, para saber quién inició sesión
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email profile';
const USER_KEY = 'gd.googleUser';
const API = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DOCS = 'application/vnd.google-apps.';

let token = null; // { value, expires }
let user = null; // { name, email, picture }

/** Id de archivo a partir de un enlace de Drive (o el id tal cual). */
export function parseDriveId(link) {
  const s = String(link || '').trim();
  const m = /\/d\/([\w-]{10,})/.exec(s) || /[?&]id=([\w-]{10,})/.exec(s);
  if (m) return m[1];
  return /^[\w-]{10,}$/.test(s) ? s : null;
}

/** Número de proyecto de Google Cloud (el prefijo numérico del ID de cliente). */
export const appIdOf = (clientId) => /^(\d+)-/.exec(clientId || '')?.[1] || null;

const CLIENT_ID_RE = /\d+-[a-z0-9]+\.apps\.googleusercontent\.com/i;

/**
 * ID de cliente OAuth limpio a partir de lo que se pegó: quita espacios y
 * comillas, y lo saca de un texto más largo (el JSON descargado de Google
 * Cloud, una URL, «client_id=…»). Si no encuentra uno, devuelve el texto
 * recortado tal cual (para poder avisar qué está mal).
 */
export function normalizeClientId(text) {
  const s = String(text || '').trim();
  const m = CLIENT_ID_RE.exec(s);
  return m ? m[0].toLowerCase() : s.replace(/^["'\s]+|["'\s]+$/g, '');
}

/**
 * Qué está mal en un ID de cliente, o null si tiene la forma correcta.
 * (Si tiene la forma correcta pero Google responde «Error 401: invalid_client»,
 * el cliente no existe: se borró, es de otro proyecto o le falta un carácter.)
 */
export function clientIdProblem(text) {
  const s = normalizeClientId(text);
  if (!s) return 'Falta el ID de cliente de Google (Cuenta de Google → Configuración)';
  if (/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(s)) return null;
  if (/^GOCSPX-/i.test(s)) return 'Pegaste el «secreto del cliente» (GOCSPX-…), no el ID de cliente. El ID termina en .apps.googleusercontent.com';
  if (/^AIza/.test(s)) return 'Pegaste la clave de API (AIza…) en el campo del ID de cliente. El ID termina en .apps.googleusercontent.com';
  return 'El ID de cliente de Google no tiene la forma correcta: debe ser como 123456789-abc….apps.googleusercontent.com (Cuenta de Google → Configuración)';
}

async function accessToken(rawClientId, { prompt = '', hint = '' } = {}) {
  const problem = clientIdProblem(rawClientId);
  if (problem) throw new Error(problem);
  const clientId = normalizeClientId(rawClientId);
  if (token && token.expires > Date.now() + 60_000) return token.value;
  await loadScript('https://accounts.google.com/gsi/client');
  const oauth = globalThis.google?.accounts?.oauth2;
  if (!oauth) throw new Error('No se pudo cargar el inicio de sesión de Google');
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      hint: hint || undefined,
      callback: (r) => {
        if (r.error) return reject(new Error(`Google no dio acceso: ${r.error_description || r.error}`));
        token = { value: r.access_token, expires: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        resolve(token.value);
      },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? 'Se cerró la ventana de Google' : `Inicio de sesión de Google: ${e?.message || e?.type || 'error'}`)),
    });
    client.requestAccessToken({ prompt });
  });
}

/** Usuario que inició sesión (o el último que lo hizo en este navegador, aunque el permiso haya vencido). */
export function googleUser() {
  if (user) return user;
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
}

/** ¿Hay un permiso vigente para usar Drive? */
export const isSignedIn = () => !!(token && token.expires > Date.now() + 60_000);

/**
 * Inicio de sesión de Google (ventana emergente de Google): pide el permiso
 * para Drive y trae el nombre, correo y foto de la cuenta.
 * @returns {Promise<{name: string, email: string, picture: string}>}
 */
export async function signIn(clientId, { account = false } = {}) {
  const problem = clientIdProblem(clientId);
  if (problem) throw new Error(problem);
  const last = googleUser();
  // «account»: dejar elegir otra cuenta; si no, se reutiliza la última sin volver a preguntar
  const tok = await accessToken(clientId, account ? { prompt: 'select_account' } : { hint: last?.email || '' });
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${tok}` } });
  const info = res.ok ? await res.json() : {};
  user = { name: info.name || info.email || 'Cuenta de Google', email: info.email || '', picture: info.picture || '' };
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    /* sin almacenamiento */
  }
  return user;
}

/** Cierra la sesión: revoca el permiso de esta sesión y olvida la cuenta. */
export function signOut() {
  const t = token?.value;
  token = null;
  user = null;
  try {
    localStorage.removeItem(USER_KEY);
  } catch {
    /* sin almacenamiento */
  }
  if (t) globalThis.google?.accounts?.oauth2?.revoke?.(t, () => null);
}

/** Token vigente, iniciando sesión si hace falta (hay que llamarlo desde un gesto del usuario). */
export async function ensureSignedIn(clientId) {
  if (!isSignedIn()) await signIn(clientId);
  return token.value;
}

/**
 * ¿El navegador bloquea el selector de Google? El selector es una página de
 * Google en un marco, y WebKit (Safari, y todo navegador o app instalada en
 * iPad / iPhone) no le deja leer las cookies de la sesión: muestra «No se
 * puede acceder a tu cuenta de Google».
 */
export function pickerBlocked() {
  if (isAppleTouch()) return true;
  const ua = globalThis.navigator?.userAgent || '';
  return /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(ua);
}

const FOLDER = 'application/vnd.google-apps.folder';
/** Carpetas donde la app deja las imágenes de cada proyecto (ver saveToDrive). */
const ASSETS_FOLDER_RE = / – imágenes \(GISDrawer\)$/;

/** ¿Es un proyecto? (Safari puede guardarlo como .gisdrawer.txt o .gisdrawer.json) */
export const isProjectName = (name) => /\.gisdrawer(\.(txt|json))?$/i.test(name || '');

/**
 * Separa la respuesta de Drive en archivos y carpetas; quita los documentos de
 * Google (no se pueden bajar) y las imágenes internas de los proyectos.
 */
export function sortDriveItems(items) {
  const folders = items.filter((x) => x.mimeType === FOLDER);
  const nameOf = new Map(folders.map((f) => [f.id, f.name]));
  const inAssets = (x) => ASSETS_FOLDER_RE.test(nameOf.get(x.parents?.[0]) || '');
  return {
    files: items
      .filter((x) => !x.mimeType?.startsWith(GOOGLE_DOCS) && !inAssets(x))
      .map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType, modified: x.modifiedTime || '', size: Number(x.size) || 0, folder: nameOf.get(x.parents?.[0]) || '' })),
    folders: folders.filter((f) => !ASSETS_FOLDER_RE.test(f.name)).map((f) => ({ id: f.id, name: f.name })),
  };
}

/**
 * Lo que la app puede ver en Drive con `drive.file`: lo que creó y lo que ya se
 * abrió con ella, en cualquier equipo. Lo más reciente primero.
 */
export async function listDriveItems() {
  if (!isSignedIn()) throw new Error('Inicia sesión con Google primero');
  const items = [];
  let page = '';
  do {
    const q = new URLSearchParams({
      q: 'trashed = false',
      orderBy: 'modifiedTime desc',
      pageSize: '1000',
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size,parents)',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (page) q.set('pageToken', page);
    const r = await (await driveFetch(`${API}?${q}`, { useToken: true })).json();
    items.push(...(r.files || []));
    page = r.nextPageToken || '';
  } while (page && items.length < 5000);
  return sortDriveItems(items);
}

/**
 * Muestra el selector con un botón propio para cerrarlo donde puede quedar
 * bloqueado: la página de error de Google no trae ninguno.
 */
function showPicker(picker, onClose) {
  picker.setVisible(true);
  if (!pickerBlocked()) return () => null;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn primary picker-close';
  b.textContent = 'Cerrar el selector de Google';
  const remove = () => b.remove();
  b.onclick = () => {
    remove();
    picker.setVisible(false);
    onClose();
  };
  document.body.append(b);
  return remove;
}

async function loadPicker() {
  await loadScript('https://apis.google.com/js/api.js');
  if (!globalThis.gapi) throw new Error('No se pudo cargar el selector de Google');
  await new Promise((resolve, reject) => globalThis.gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('No se pudo cargar el selector de Google')) }));
}

/**
 * Abre el selector de Google Drive.
 * @returns {Promise<{id: string, name: string, mimeType: string}[]>} vacío si se cancela.
 */
export async function pickDriveFiles({ clientId, apiKey, multiple = true }) {
  const problem = clientIdProblem(clientId);
  if (problem) throw new Error(problem);
  const [tok] = await Promise.all([accessToken(clientId), loadPicker()]);
  const P = globalThis.google.picker;
  return new Promise((done) => {
    let hideClose = () => null;
    const resolve = (v) => {
      hideClose();
      done(v);
    };
    const view = new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(P.DocsViewMode.LIST);
    const shared = new P.DocsView(P.ViewId.DOCS).setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(false);
    let b = new P.PickerBuilder()
      .addView(view)
      .addView(shared)
      .setOAuthToken(tok)
      .setLocale('es')
      .setTitle('Importar desde Google Drive')
      .enableFeature(P.Feature.SUPPORT_DRIVES)
      .setCallback((data) => {
        const action = data[P.Response.ACTION];
        if (action === P.Action.PICKED) resolve((data[P.Response.DOCUMENTS] || []).map((d) => ({ id: d[P.Document.ID], name: d[P.Document.NAME], mimeType: d[P.Document.MIME_TYPE] })));
        else if (action === P.Action.CANCEL) resolve([]);
      });
    if (apiKey) b = b.setDeveloperKey(apiKey);
    const appId = appIdOf(clientId);
    if (appId) b = b.setAppId(appId);
    if (multiple) b = b.enableFeature(P.Feature.MULTISELECT_ENABLED);
    hideClose = showPicker(b.build(), () => done([]));
  });
}

async function driveFetch(url, { apiKey, useToken }) {
  const headers = {};
  let u = url;
  if (useToken && token) headers.Authorization = `Bearer ${token.value}`;
  else if (apiKey) u += `${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`;
  else throw new Error('Falta la clave de API de Google (⚙ Opciones → Cuenta de Google y Drive)');
  const res = await fetch(u, { headers });
  if (!res.ok) {
    let msg = '';
    try {
      msg = (await res.json())?.error?.message || '';
    } catch {
      /* sin detalle */
    }
    if (res.status === 404) throw new Error('Google Drive: archivo no encontrado (¿está compartido con «cualquier persona con el enlace»?)');
    if (res.status === 403) throw new Error(`Google Drive: sin permiso para leer el archivo${msg ? ` (${msg})` : ''}`);
    throw new Error(`Google Drive: error ${res.status}${msg ? ` (${msg})` : ''}`);
  }
  return res;
}

/**
 * Baja un archivo de Drive como `File`. Con sesión iniciada usa el token;
 * si no, la clave de API (solo archivos compartidos por enlace).
 */
export async function downloadDriveFile({ id, name = null, mimeType = null }, { apiKey = '', onProgress = null } = {}) {
  let useToken = !!(token && token.expires > Date.now());
  if (!name || !mimeType) {
    const read = async () => (await driveFetch(`${API}/${encodeURIComponent(id)}?fields=name,mimeType,size&supportsAllDrives=true`, { apiKey, useToken })).json();
    const meta = await read().catch((err) => {
      // con drive.file la sesión no ve un archivo que la app nunca abrió, aunque esté compartido por enlace: ahí sirve la clave
      if (!useToken || !apiKey) throw err;
      useToken = false;
      return read();
    });
    name = meta.name;
    mimeType = meta.mimeType;
  }
  if (mimeType?.startsWith(GOOGLE_DOCS)) throw new Error(`«${name}» es un documento de Google (no un archivo): descárgalo o expórtalo primero a un formato que la app lea`);
  const res = await driveFetch(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { apiKey, useToken });
  const total = Number(res.headers.get('content-length')) || 0;
  let blob;
  if (onProgress && res.body && total) {
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(got / total);
    }
    blob = new Blob(chunks, { type: mimeType || '' });
  } else blob = await res.blob();
  const file = new File([blob], name || id, { type: mimeType || '' });
  file.driveId = id; // para guardar de vuelta en el mismo archivo
  return file;
}

/**
 * Sube un archivo a Drive (crea uno nuevo o, con `fileId`, reemplaza el contenido de ese).
 * @returns {Promise<{id: string, name: string, webViewLink: string}>}
 */
export async function uploadDriveFile({ name, mimeType = 'application/octet-stream', data, fileId = null, parentId = null }) {
  if (!isSignedIn()) throw new Error('Inicia sesión con Google primero');
  const boundary = `gd${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const meta = { name, mimeType };
  if (parentId && !fileId) meta.parents = [parentId];
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    data,
    `\r\n--${boundary}--`,
  ]);
  const base = 'https://www.googleapis.com/upload/drive/v3/files';
  const q = 'uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink';
  const res = await fetch(fileId ? `${base}/${encodeURIComponent(fileId)}?${q}` : `${base}?${q}`, {
    method: fileId ? 'PATCH' : 'POST',
    headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!res.ok) {
    let msg = '';
    try {
      msg = (await res.json())?.error?.message || '';
    } catch {
      /* sin detalle */
    }
    const err = new Error(res.status === 404 ? 'Google Drive: el archivo ya no existe o esta app no tiene acceso a él' : `Google Drive: error ${res.status}${msg ? ` (${msg})` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * Selector de Google para elegir una carpeta de Drive (también en unidades
 * compartidas). `startIn`: id de la carpeta donde abrir (la última usada).
 * @returns {Promise<{id: string, name: string}|null>}
 */
export async function pickDriveFolder({ clientId, apiKey, startIn = null }) {
  if (!clientId) throw new Error('Falta el ID de cliente de Google (Cuenta de Google → Configuración)');
  const [tok] = await Promise.all([ensureSignedIn(clientId), loadPicker()]);
  const P = globalThis.google.picker;
  return new Promise((done) => {
    let hideClose = () => null;
    const resolve = (v) => {
      hideClose();
      done(v);
    };
    const view = new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder');
    if (startIn) view.setParent(startIn);
    const mine = new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder').setParent('root');
    const shared = new P.DocsView(P.ViewId.FOLDERS).setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder');
    let b = new P.PickerBuilder()
      .addView(view)
      .addView(mine)
      .addView(shared)
      .enableFeature(P.Feature.SUPPORT_DRIVES)
      .setOAuthToken(tok)
      .setLocale('es')
      .setTitle('Elige la carpeta de Drive donde guardar')
      .setCallback((data) => {
        const action = data[P.Response.ACTION];
        if (action === P.Action.PICKED) {
          const d = (data[P.Response.DOCUMENTS] || [])[0];
          resolve(d ? { id: d[P.Document.ID], name: d[P.Document.NAME] } : null);
        } else if (action === P.Action.CANCEL) resolve(null);
      });
    if (apiKey) b = b.setDeveloperKey(apiKey);
    const appId = appIdOf(clientId);
    if (appId) b = b.setAppId(appId);
    hideClose = showPicker(b.build(), () => done(null));
  });
}

/** Crea una carpeta en Drive (dentro de `parentId`, o en «Mi unidad»). @returns {Promise<{id: string, name: string}>} */
export async function createDriveFolder(name, parentId = null) {
  if (!isSignedIn()) throw new Error('Inicia sesión con Google primero');
  const meta = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parentId) meta.parents = [parentId];
  const res = await fetch(`${API}?supportsAllDrives=true&fields=id,name`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  if (!res.ok) throw new Error(`Google Drive: no se pudo crear la carpeta (error ${res.status})`);
  return res.json();
}

/** Carpeta donde está un archivo de Drive (o null si no se puede saber). */
export async function driveParentOf(fileId) {
  if (!isSignedIn()) return null;
  const res = await fetch(`${API}/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token.value}` } });
  if (!res.ok) return null;
  return (await res.json()).parents?.[0] || null;
}
