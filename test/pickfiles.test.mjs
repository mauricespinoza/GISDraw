/** Selector de archivos: sin filtro en iPad / iPhone y aviso si el archivo es de otro tipo. node test/pickfiles.test.mjs */
import assert from 'node:assert/strict';
import { pickFiles, pickerAccept, wrongKind } from '../src/io/store.js';

const nav = (platform, maxTouchPoints) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Macintosh', platform, maxTouchPoints }, configurable: true });
const AI = '.svg,.ai,.pdf,application/pdf';

nav('Win32', 0);
assert.equal(pickerAccept(AI), AI);
nav('MacIntel', 5); // iPad
assert.equal(pickerAccept(AI), '');
assert.equal(pickerAccept('.gpkg'), '');
assert.equal(pickerAccept('image/png,.png'), 'image/png,.png');

assert.equal(wrongKind('mapa.AI', AI), false);
assert.equal(wrongKind('mapa', AI), false);
assert.equal(wrongKind('mapa.v2 final', AI), false);
assert.equal(wrongKind('foto.jpg', AI), true);
assert.equal(wrongKind('x.json', ''), false);

const input = { click() {} };
globalThis.document = { getElementById: () => input };
let p = pickFiles(AI);
assert.equal(input.accept, '');
input.files = [{ name: 'mapa.ai' }];
input.onchange();
assert.equal((await p)[0].name, 'mapa.ai');
p = pickFiles(AI);
input.files = [{ name: 'foto.jpg' }];
input.onchange();
await assert.rejects(p, /foto\.jpg.*\.svg, \.ai, \.pdf/);
p = pickFiles(AI);
input.oncancel();
assert.deepEqual(await p, []);
console.log('✓ pickfiles');
