/**
 * SVG en puntos para Illustrator: medidas reales, solo lo del encuadre, y sin
 * las construcciones de SVG que Illustrator dibuja distinto.
 *
 *   node test/aisvg.test.mjs
 */
import { drawnFont, dataUriSize, scaleMarkup, scalePathD, scaleTransform } from '../src/io/aiSvg.js';
import { importSvg, parseXml } from '../src/io/svgImport.js';
import { illustratorJsx } from '../src/io/illustrator.js';
import { composeLayout, defaultLayout } from '../src/layout/compose.js';
import { defaultStyle, defaultTextStyle, imageHrefs } from '../src/style.js';
import { addShapes, newDocument } from '../src/doc.js';
import { makeImage, makeNode, makePath, makeText } from '../src/vector.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

/* ---------------------------------------------------------- escala del marcado */
ok(scalePathD('M1 2L3 -4a5 5 0 1 0 10 0H2Z', 2) === 'M2 4L6 -8a10 10 0 1 0 20 0H4Z', 'path: banderas y giro del arco no se escalan');
ok(scaleTransform('translate(1 2) rotate(30 4 5) scale(3) matrix(1 0 0 1 6 7)', 2) === 'translate(2 4) rotate(30 8 10) scale(3) matrix(1 0 0 1 12 14)', 'transformaciones: solo traslaciones y centros');
{
  const big = 'A'.repeat(5e6);
  const s = scaleMarkup(`<g id="a"><image x="1" width="2" href="data:image/png;base64,${big}"/><text font-size="3" font-family="X">a 5 &lt; b</text></g><linearGradient x1="0" x2="1"/>`, 2, () => 'Y');
  ok(s.includes('<image x="2" width="4" xlink:href="data:') && s.includes('font-size="6" font-family="Y">a 5 &lt; b</text></g>') && s.endsWith('<linearGradient x1="0" x2="1"/>'), 'marcado: medidas, xlink, fuente, texto intacto y degradado por fracciones');
}
/* -------------------------------------------------------------------- fuentes */
const HEL = 'Helvetica, Arial, sans-serif';
ok(drawnFont(HEL, () => true) === 'Arial, Helvetica, sans-serif', 'Helvetica sale como Arial, su gemela en Windows y Mac');
ok(scaleMarkup('<text font-family="F" font-weight="700"><tspan font-style="italic">a</tspan></text>', 1, () => 'Arial, Helvetica') === '<text font-family="Arial-BoldMT, Arial, Helvetica" font-weight="700"><tspan font-style="italic" font-family="Arial-BoldItalicMT, Arial, Helvetica">a</tspan></text>', 'nombre PostScript de cada variante');
ok(drawnFont("'Gill Sans', 'Gill Sans MT', Calibri, sans-serif", (n) => n === 'Calibri').startsWith('Calibri, '), 'la primera instalada');
ok(drawnFont('Futura, serif', () => false).startsWith("'Times New Roman'"), 'ninguna instalada: la genérica');

/* ----------------------------------------------------------- región del lienzo */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAASwAAABkCAYAAAA8AQ3AAAAAAElFTkSuQmCCAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
ok(dataUriSize(PNG)?.w === 300 && dataUriSize(PNG)?.h === 100, 'tamaño del PNG');
imageHrefs.set('f1', { url: 'blob:x', data: PNG });
const st = (o) => ({ ...defaultStyle(), ...o });
const seg = (x0, y0, x1, y1, o) => makePath([makeNode(x0, y0), makeNode(x1, y1)], { style: st(o) });
const box = (x, y, w, h, o, holes) => makePath([makeNode(x, y), makeNode(x + w, y), makeNode(x + w, y + h), makeNode(x, y + h)], { closed: true, style: st(o), holes });
let doc = { ...newDocument(), refScale: 1000 }; // 1 m = 1 mm
const arrow = seg(10, 10, 40, 10, { stroke: '#000000', strokeWidth: 0.5, markerEnd: 'arrow', markerStart: 'arrow' });
const text = makeText(10, 50, 'Nueve', defaultTextStyle(), 9);
const poly = box(50, 50, 20, 10, { stroke: '#111111', strokeWidth: 1, fill: '#ffffff', fillType: 'linear' }, [[makeNode(55, 52), makeNode(60, 52), makeNode(60, 56)]]);
const image = makeImage('f1', [10, 70, 40, 80]);
const out1 = seg(200, 10, 300, 10, { stroke: '#ff0000' });
doc = addShapes(doc, doc.activeLayerId, [arrow, text, poly, image, out1]);
const region = (d, W = 100, H = 100, opts = {}) =>
  composeLayout(d, { ...defaultLayout(d), pageMm: [W, H], margin: 0, title: '', grid: 'none', north: false, scalebar: false, scalenum: false, legend: false, showInfo: false, frame: { x: 0, y: 0, w: W, h: H }, scale: 1000, center: [W / 2, H / 2], symbolScale: 'paper' }, [], '', { bare: true, transparent: true, illustrator: true, ...opts });
const r = region(doc);
ok(/width="283.465" height="283.465" viewBox="0 0 283.465 283.465"/.test(r.svg), '100 mm = 283,465 pt, 1 unidad = 1 pt');
ok(r.svg.includes('font-size="9"') && r.svg.includes('stroke-width="1.417"'), '9 pt son 9 pt y 0,5 mm son 1,417 pt');
ok(!r.svg.includes(out1.id) && r.svg.includes(arrow.id), 'lo de fuera del encuadre no va');
ok(!r.svg.includes('clip-path="url(#frame)"') && region(doc, 30, 100).svg.includes('clip-path="url(#frame)"'), 'máscara solo si algo cruza el borde');
ok(!/<marker|marker-(end|start)=|\shref=/.test(r.svg) && (r.svg.match(/M0 0L28\.\d+ 14\.\d+L0 28\.\d+Z/g) || []).length === 2, 'puntas de flecha como trazados');
ok(r.svg.includes('gradientUnits="userSpaceOnUse"') && !r.svg.includes('gradientTransform'), 'degradado con coordenadas propias');
{
  const w = +/<image width="([\d.]+)"/.exec(r.svg)[1];
  const h = +/<image width="[\d.]+" height="([\d.]+)"/.exec(r.svg)[1];
  ok(Math.abs(w / h - 3) < 1e-3, 'la imagen lleva su proporción');
}
{
  // el recorte del borde vale con las dos reglas: exterior y contorno giran al revés, y el hueco otra vez al revés
  const d = new RegExp(`id="L\\d+_c${poly.id}"[^>]*><path d="([^"]+)"`).exec(r.svg)[1];
  const areas = d.split('Z').filter(Boolean).map((ring) => {
    let x = 0;
    let y = 0;
    const p = [];
    for (const [, c, a] of ring.matchAll(/([MLHV])([^MLHV]*)/g)) {
      const n = a.trim().split(' ').map(Number);
      if (c === 'H') x = n[0];
      else if (c === 'V') y = n[0];
      else [x, y] = n;
      p.push([x, y]);
    }
    return Math.sign(p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0));
  });
  ok(areas.join() === '1,-1,1', `sentidos del recorte: ${areas}`);
}
ok(!!parseXml(r.svg), 'XML válido');
const huge = region(doc, 20000, 10000);
ok(huge.pt.W <= 16383 && Math.abs(huge.pt.W / huge.pt.H - 2) < 1e-3 && Math.abs(+/font-size="([\d.]+)"/.exec(huge.svg)[1] - 9 * huge.pt.reduced) < 1e-2, 'más grande que Illustrator: se reduce todo en proporción');
ok(illustratorJsx(r).includes('283.465 * U') && illustratorJsx(r).includes('var U = 1;'), 'script en puntos');
// la salida normal (PDF, imagen, vista previa) no cambia
ok(/<marker/.test(region(doc, 100, 100, { illustrator: false }).svg), 'sin `illustrator` sigue en mm con marcadores');

/* ------------------------------------------------------------- ida y vuelta */
{
  let d = { ...newDocument(), refScale: 1000 };
  const just = { ...makeText(10, 60, 'Un texto justificado que ocupa varias líneas del cuadro', defaultTextStyle(), 10), boxWidth: 40, align: 'justify', halo: true, haloColor: '#ffff00', haloWidth: 0.4 };
  d = addShapes(d, d.activeLayerId, [just, box(60, 60, 20, 10, { pattern: 'granite' })]);
  const { svg } = region(d);
  const same = importSvg(svg, { refScale: 1000 });
  ok(same.region?.refScale === 1000 && JSON.stringify(same.region.layers.at(-1).items[0]) === JSON.stringify(just), 'sin cambios: vuelven los objetos originales');
  ok(!!importSvg(svg.replace(/\n/g, '\r\n'), {}).region, 'los fines de línea no cuentan como cambio');
  // editado en otro programa: manda lo dibujado
  const ed = importSvg(svg.replace('</svg>', '<path d="M0 0L9 9"/></svg>'), { refScale: 1000 });
  const texts = [];
  const visit = (q) => (q.type === 'group' ? q.children.forEach(visit) : q.type === 'text' && texts.push(q));
  ed.shapes.forEach(visit);
  ok(!ed.region && texts.length === 1, `editado: un solo texto (${texts.length})`);
  const t = texts[0];
  ok(t.fontSize === 10 && t.text.replace(/\n/g, ' ') === just.text && t.halo && Math.abs(t.haloWidth - 0.4) < 0.01 && t.fontFamily === HEL, `editado: tamaño, espacios, halo y fuente (${t.fontSize} · ${t.text} · ${t.haloWidth} · ${t.fontFamily})`);
}
{
  const im = (body) => importSvg(`<svg viewBox="0 0 200 100" data-name="x"><defs><path id="p" d="M0 0L100 100"/></defs>${body}</svg>`, { refScale: 1000 }).shapes[0];
  ok(im('<text font-family="MyriadPro-Bold, \'Myriad Pro\'" font-size="12">a</text>').fontFamily.startsWith("'Myriad Pro',"), 'familia tras el nombre PostScript');
  ok(im('<text font-family="Georgia, serif" font-size="12">a</text>').fontFamily.startsWith('Georgia,'), 'manda la primera de la lista');
  ok(im('<text font-size="10"><tspan x="0" y="0">Fo</tspan><tspan x="11" y="0">rma</tspan></text>').text === 'Forma', 'kerning: sin espacio inventado');
  const tp = im('<text font-size="10"><textPath xlink:href="#p" startOffset="50%" text-anchor="middle">Río</textPath></text>');
  ok(tp?.text === 'Río' && tp.rotation === 45 && tp.fontSize === 10, 'texto sobre trazado: recto e inclinado');
}

console.log(`aisvg: ${pass} ok, ${fail} fallas`);
process.exit(fail ? 1 : 0);
