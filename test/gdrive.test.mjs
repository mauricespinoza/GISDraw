/**
 * ID de cliente de Google: limpieza de lo pegado y aviso de errores comunes
 * (secreto del cliente, clave de API, forma incorrecta). node test/gdrive.test.mjs
 */
import assert from 'node:assert/strict';
import { clientIdProblem, isProjectName, normalizeClientId, pickerBlocked, sortDriveItems } from '../src/io/gdrive.js';

const ok = '123456789012-abcdef0123456789abcdef.apps.googleusercontent.com';
assert.equal(normalizeClientId(`  "${ok}"  `), ok);
assert.equal(normalizeClientId(`{"web":{"client_id":"${ok}","project_id":"x"}}`), ok);
assert.equal(normalizeClientId(`https://accounts.google.com/x?client_id=${ok}&scope=a`), ok);
assert.equal(normalizeClientId(ok.toUpperCase().replace('.APPS.GOOGLEUSERCONTENT.COM', '.apps.googleusercontent.com')), ok);
assert.equal(clientIdProblem(ok), null);
assert.equal(clientIdProblem(` '${ok}'\n`), null);
assert.match(clientIdProblem(''), /Falta/);
assert.match(clientIdProblem('GOCSPX-abc123'), /secreto/);
assert.match(clientIdProblem('AIzaSyABC'), /clave de API/);
assert.match(clientIdProblem('123456789012-abcdef'), /forma correcta/);
assert.match(clientIdProblem('abcdef.apps.googleusercontent.com'), /forma correcta/);

// dónde se usa la lista propia en vez del selector de Google
const nav = (userAgent, platform = '', maxTouchPoints = 0) => {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent, platform, maxTouchPoints }, configurable: true });
  return pickerBlocked();
};
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/';
assert.equal(nav(`${mac}605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`, 'MacIntel', 5), true, 'iPad como Mac');
assert.equal(nav(`${mac}605.1.15 (KHTML, like Gecko)`, 'MacIntel', 5), true, 'iPad, app instalada');
assert.equal(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1', 'iPhone', 5), true, 'Chrome en iPhone');
assert.equal(nav(`${mac}605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`, 'MacIntel', 0), true, 'Safari en Mac');
assert.equal(nav(`${mac}537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`, 'MacIntel', 0), false, 'Chrome en Mac');
assert.equal(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Win32', 0), false, 'Firefox');

// la lista: sin documentos de Google ni las imágenes internas de los proyectos
const dir = 'application/vnd.google-apps.folder';
const r = sortDriveItems([
  { id: 'p', name: 'Mapa.gisdrawer', mimeType: 'application/json', size: '2048', parents: ['c'] },
  { id: 'i', name: 'foto.png', mimeType: 'image/png', parents: ['a'] },
  { id: 'g', name: 'Notas', mimeType: 'application/vnd.google-apps.document' },
  { id: 's', name: 'suelta.svg', mimeType: 'image/svg+xml' },
  { id: 'a', name: 'Mapa – imágenes (GISDrawer)', mimeType: dir },
  { id: 'c', name: 'Terreno', mimeType: dir },
]);
assert.deepEqual(r.files.map((f) => [f.id, f.folder, f.size]), [['p', 'Terreno', 2048], ['s', '', 0]]);
assert.deepEqual(r.folders, [{ id: 'c', name: 'Terreno' }]);
assert.ok(isProjectName('a.gisdrawer') && isProjectName('a.GISDRAWER.txt') && !isProjectName('a.svg'));
console.log('✓ gdrive');
