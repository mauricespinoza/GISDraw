/**
 * ID de cliente de Google: limpieza de lo pegado y aviso de errores comunes
 * (secreto del cliente, clave de API, forma incorrecta). node test/gdrive.test.mjs
 */
import assert from 'node:assert/strict';
import { clientIdProblem, normalizeClientId } from '../src/io/gdrive.js';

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
console.log('✓ gdrive');
