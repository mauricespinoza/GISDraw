/**
 * Imágenes pegadas como objetos de una capa vectorial: geometría (tres
 * esquinas), transformaciones, selección, SVG y archivos del proyecto.
 *
 *   node test/image.test.mjs
 */

import { makeImage, imageCorners, translateShape, rotateShape, scaleShape, shapeBBox } from '../src/vector.js';
import { shapeToSvg, imageHrefs, embedImageHrefs } from '../src/style.js';
import { shapeTouchesBox } from '../src/hit.js';
import { newDocument, addShapes, removeShapes } from '../src/doc.js';
import { referencedFiles } from '../src/io/project.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

const img = makeImage('F1', [0, 0, 200, 100], { name: 'Recorte 1' });
ok(img.type === 'image' && img.fileId === 'F1', 'objeto de tipo imagen con su archivo');
let b = shapeBBox(img);
ok(near(b.x, 0) && near(b.y, 0) && near(b.w, 200) && near(b.h, 100), 'caja = límites pegados');

const moved = translateShape(img, 10, -5);
b = shapeBBox(moved);
ok(near(b.x, 10) && near(b.y, -5), 'mover desplaza las esquinas');

const big = scaleShape(img, { x: 0, y: 0 }, 2, 3);
b = shapeBBox(big);
ok(near(b.w, 400) && near(b.h, 300), 'escalar estira las esquinas');

const rot = rotateShape(img, { x: 0, y: 0 }, 90);
const q = imageCorners(rot);
ok(near(q[0][0], -100) && near(q[0][1], 0), 'rotar 90°: la esquina superior izquierda gira');

ok(shapeTouchesBox(img, { x: 150, y: 50, w: 10, h: 10 }, { mpp: 1, mmToM: 1, ptToM: 1 }), 'un marco dentro de la imagen la toca');
ok(!shapeTouchesBox(img, { x: 300, y: 50, w: 10, h: 10 }, { mpp: 1, mmToM: 1, ptToM: 1 }), 'un marco afuera no la toca');

imageHrefs.set('F1', { url: 'blob:x/1', data: 'data:image/png;base64,AAA' });
const P = (x, y) => [x, -y];
const screen = shapeToSvg(img, { P, defs: [] });
ok(screen.includes('href="blob:x/1"') && screen.includes('matrix('), 'en pantalla: <image> con blob y matriz');
ok(shapeToSvg(img, { P, defs: [], embedImages: true }).includes('data:image/png'), 'al exportar: data URL');
ok(embedImageHrefs(screen).includes('data:image/png'), 'el SVG de la vista se exporta con la imagen incrustada');

let doc = newDocument();
const layer = doc.layers.find((l) => l.kind === 'vector');
doc = addShapes(doc, layer.id, [img]);
ok(doc.layers.length === newDocument().layers.length, 'pegar no agrega capas');
ok(referencedFiles(doc).has('F1'), 'el proyecto guarda el archivo de la imagen');
doc = removeShapes(doc, [img.id]);
ok(!referencedFiles(doc).has('F1'), 'al borrarla deja de referenciarse');

console.log(`${pass} comprobaciones OK${fail ? `, ${fail} FALLOS` : ''}`);
if (fail) process.exit(1);
