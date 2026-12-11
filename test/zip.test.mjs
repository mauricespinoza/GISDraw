/**
 * ZIP para mandar exportaciones por WhatsApp o correo (src/io/zip.js).
 *
 *   node test/zip.test.mjs
 */

import { inflateRawSync, crc32 as zcrc } from 'node:zlib';
import { crc32, fileSizeLabel, makeZip } from '../src/io/zip.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

/** Lector mínimo: recorre el directorio central y descomprime cada entrada. */
function readZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocd = buf.length - 22;
  if (dv.getUint32(eocd, true) !== 0x06054b50) throw new Error('sin fin de directorio central');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('entrada central inválida');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen));
    if (dv.getUint32(off, true) !== 0x04034b50) throw new Error('encabezado local inválido');
    const lnlen = dv.getUint16(off + 26, true);
    const start = off + 30 + lnlen + dv.getUint16(off + 28, true);
    const body = buf.subarray(start, start + csize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    out.push({ name, flags, method, crc, usize, data });
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}

const text = '// script\n' + 'var parts = [{svg:"<svg>…</svg>"}];\n'.repeat(2000);
const bytes = new Uint8Array(300).map((_, i) => (i * 37) & 255);
ok(crc32(new TextEncoder().encode('hola')) === zcrc('hola'), 'CRC-32 igual al de zlib');

for (const compress of [true, false]) {
  const zip = await makeZip(
    [
      { name: 'Triángulo_illustrator.jsx', data: text },
      { name: 'datos.bin', data: bytes },
    ],
    { compress, date: new Date(2026, 11, 11, 13, 40, 10) },
  );
  ok(zip[0] === 0x50 && zip[1] === 0x4b && zip[2] === 3 && zip[3] === 4, `${compress}: empieza con PK\\3\\4 (WhatsApp lo reconoce como .zip)`);
  const e = readZip(zip);
  ok(e.length === 2, `${compress}: dos entradas`);
  ok(e[0].name === 'Triángulo_illustrator.jsx' && e[0].flags & 0x800, `${compress}: nombre UTF-8 con su bandera`);
  ok(new TextDecoder().decode(e[0].data) === text, `${compress}: el script sale intacto`);
  ok(e[0].crc === zcrc(Buffer.from(text)) && e[0].usize === Buffer.byteLength(text), `${compress}: CRC y tamaño del script`);
  ok(Buffer.compare(Buffer.from(e[1].data), Buffer.from(bytes)) === 0, `${compress}: binario intacto`);
  if (compress) ok(e[0].method === 8 && zip.length < Buffer.byteLength(text) / 5, 'con compresión el texto repetitivo se achica mucho');
  else ok(e[0].method === 0 && e[1].method === 0, 'sin compresión: guardado');
}

ok(fileSizeLabel(10) === '1 KB' && fileSizeLabel(850 * 1024) === '850 KB', 'tamaño en KB');
ok(/^3[,.]4 MB$/.test(fileSizeLabel(3.4 * 1024 * 1024)), 'tamaño en MB con un decimal');

console.log(`${pass} OK${fail ? `, ${fail} fallidas` : ''}`);
if (fail) process.exit(1);
