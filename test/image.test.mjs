/**
 * Imágenes pegadas como objetos de una capa vectorial: geometría (tres
 * esquinas), transformaciones, selección, SVG y archivos del proyecto.
 *
 *   node test/image.test.mjs
 */

import { makeImage, imageCorners, imageCrop, cropImage, relinkImage, cropBounds, fullBounds, relinkBounds, translateShape, rotateShape, scaleShape, shapeBBox } from '../src/vector.js';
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

// recorte: lo visible no se mueve y el archivo queda entero
const cr = cropImage(img, { l: 0.25, b: 0.5 });
b = shapeBBox(cr);
ok(near(b.x, 50) && near(b.w, 150) && near(b.y, 50) && near(b.h, 50), 'recortar 25 % izq. y 50 % abajo achica el marco en su lugar');
ok(imageCrop(cr).l === 0.25 && imageCrop(cr).b === 0.5, 'el recorte queda guardado');
const cr2 = cropImage(cr, { l: 0 });
b = shapeBBox(cr2);
ok(near(b.x, 0) && near(b.w, 200) && near(b.h, 50), 'cambiar un lado conserva los demás');
const un = cropImage(cr, { l: 0, t: 0, r: 0, b: 0 });
ok(!un.crop && near(shapeBBox(un).w, 200) && near(shapeBBox(un).h, 100), 'quitar el recorte devuelve la imagen entera');
const rc = cropImage(rotateShape(img, { x: 0, y: 0 }, 90), { r: 0.5 });
const ru = rotateShape(cropImage(img, { r: 0.5 }), { x: 0, y: 0 }, 90);
ok(imageCorners(rc).every((p, i) => near(p[0], imageCorners(ru)[i][0]) && near(p[1], imageCorners(ru)[i][1])), 'el recorte sigue los ejes de la imagen girada');
ok(near(1 - imageCrop(cropImage(img, { l: 0.9, r: 0.9 })).l - imageCrop(cropImage(img, { l: 0.9, r: 0.9 })).r, 0.02), 'siempre queda algo visible');
const svgC = shapeToSvg(cr, { P, defs: [], uid: 'u' });
ok(svgC.includes('clip-path="url(#uici') && svgC.includes('width="1.333333"') && svgC.includes('height="2"'), 'SVG: imagen entera agrandada y recortada al marco');
const defs = [];
shapeToSvg(cr, { P, defs, uid: 'u' });
ok(defs.length === 1 && defs[0].includes('<clipPath'), 'el clipPath va a defs');

// archivo nuevo (versión editada): mismo lugar y ancho; el alto sigue la proporción
const rl = relinkImage(img, 'F2', 400, 400, { link: { name: 'a.png', modified: 2 } });
b = shapeBBox(rl);
ok(rl.fileId === 'F2' && rl.link.name === 'a.png', 'apunta al archivo nuevo y guarda el vínculo');
ok(near(b.x, 0) && near(b.w, 200) && near(b.h, 200) && near(b.y + b.h, 100), 'proporción nueva: crece hacia abajo, arriba fijo');
const same = relinkImage(img, 'F3', 800, 400);
ok(near(shapeBBox(same).h, 100), 'misma proporción: mismo marco');
const rlc = relinkImage(cr, 'F4', 200, 100);
ok(near(shapeBBox(rlc).h, 50) && imageCrop(rlc).l === 0.25, 'con recorte: lo respeta');

// capas de imagen raster: límites visibles + recorte
const nearB = (a, e) => a.every((v, i) => near(v, e[i]));
let cb = cropBounds([0, 0, 200, 100], null, { l: 0.25, t: 0.5 });
ok(nearB(cb.bounds, [50, 0, 200, 50]) && cb.crop.l === 0.25 && cb.crop.t === 0.5, 'capa: recortar izq. y arriba (norte) achica lo visible en su lugar');
ok(nearB(fullBounds(cb.bounds, cb.crop), [0, 0, 200, 100]), 'capa: los límites del archivo entero se recuperan');
const cb2 = cropBounds(cb.bounds, cb.crop, { l: 0, t: 0, r: 0, b: 0 });
ok(nearB(cb2.bounds, [0, 0, 200, 100]) && cb2.crop === null, 'capa: quitar el recorte vuelve a la imagen entera');
ok(nearB(relinkBounds([0, 0, 200, 100], null, 400, 400), [0, -100, 200, 100]), 'capa: archivo nuevo más alto crece hacia abajo, arriba fijo');
ok(nearB(relinkBounds(cb.bounds, cb.crop, 200, 100), cb.bounds), 'capa: misma proporción con recorte: mismo marco');

console.log(`${pass} comprobaciones OK${fail ? `, ${fail} FALLOS` : ''}`);
if (fail) process.exit(1);
