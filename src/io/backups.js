/**
 * Respaldo de versiones previas: antes de que un guardado sobrescriba un
 * archivo (en el disco o en Google Drive) se copia lo que había, y se
 * conservan las últimas 3 copias por proyecto en el navegador (IndexedDB).
 * Si un guardado sale mal, «Archivo → Versiones anteriores guardadas…» abre
 * cualquiera de ellas como un proyecto nuevo (sin pisar el archivo actual).
 */

import { deleteDocKey, getDocKey, putDocKey } from './store.js';

export const MAX_BACKUPS = 3; // por proyecto
const MAX_TOTAL = 30; // entre todos los proyectos, para no llenar el almacenamiento
const INDEX = 'backup-index';
const keyOf = (id) => `backup:${id}`;

/** Lista (la más reciente primero): [{ id, projectId, name, savedAt, size, source }]. */
export async function listBackups(projectId = null) {
  const list = await getDocKey(INDEX);
  const all = Array.isArray(list) ? list : [];
  return projectId ? all.filter((b) => b.projectId === projectId) : all;
}

async function sameBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/**
 * Guarda `buffer` (lo que había en el archivo antes de sobrescribirlo) como respaldo del
 * proyecto `projectId`. Si es idéntico al último respaldo no se repite.
 */
export async function backupPrevious({ projectId, name, buffer, source = 'archivo' }) {
  if (!projectId || !buffer?.byteLength) return null;
  const list = await listBackups();
  const mine = list.filter((b) => b.projectId === projectId);
  if (mine[0]) {
    const last = await getDocKey(keyOf(mine[0].id));
    if (last && (await sameBytes(last, buffer))) return null;
  }
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await putDocKey(keyOf(id), buffer);
  const entry = { id, projectId, name: name || 'proyecto.gisdrawer', savedAt: new Date().toISOString(), size: buffer.byteLength, source };
  let next = [entry, ...list];
  const drop = [];
  let n = 0;
  for (const b of next) if (b.projectId === projectId && ++n > MAX_BACKUPS) drop.push(b);
  next = next.filter((b) => !drop.includes(b));
  while (next.length > MAX_TOTAL) drop.push(next.pop()); // el tope global quita los más viejos
  await putDocKey(INDEX, next);
  for (const b of drop) await deleteDocKey(keyOf(b.id));
  return entry;
}

/** Bytes de un respaldo (ArrayBuffer) o null. */
export const loadBackup = (id) => getDocKey(keyOf(id));

export async function forgetBackup(id) {
  const list = (await listBackups()).filter((b) => b.id !== id);
  await putDocKey(INDEX, list);
  await deleteDocKey(keyOf(id));
  return list;
}
