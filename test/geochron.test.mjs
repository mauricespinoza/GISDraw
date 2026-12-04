/**
 * Etiquetas de geocronología: texto «edad ± error», caja junto al punto,
 * línea guía hacia el borde más cercano y caja movida a mano.
 *
 *   node test/geochron.test.mjs
 */

import { makePoint } from '../src/vector.js';
import { newDocument, addShapes, makeVectorLayer, addLayer, defaultLabels } from '../src/doc.js';
import { labelText, hasLabelSource, geochronText, geochronBox, leaderLine, renderLabels, setLabelOffset } from '../src/labels.js';
import { labelExpression, labelingXml } from '../src/io/qml.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

const cfg = { ...defaultLabels(), enabled: true, style: 'geochron', ageField: 'edad', errField: 'err' };
const p = { ...makePoint(100, 200, { fill: '#00e5ff', stroke: '#1d1dd6' }), attrs: { edad: 6.7, err: 0.4 } };

// texto
ok(geochronText(p, cfg) === '6.7 ± 0.4', 'edad ± error');
ok(labelText(p, cfg) === '6.7 ± 0.4', 'labelText usa el tipo geocronología');
ok(geochronText({ attrs: { edad: 12.4, err: 2.4 } }, { ...cfg, ageDec: '1', errDec: '1' }) === '12.4 ± 2.4', 'decimales');
ok(geochronText({ attrs: { edad: 17.5, err: 2 } }, { ...cfg, ageDec: '1', errDec: '1' }) === '17.5 ± 2.0', 'decimales completan ceros');
ok(geochronText({ attrs: { edad: 9.9, err: '' } }, cfg) === '9.9', 'sin error: solo la edad');
ok(geochronText({ attrs: { edad: '', err: 1 } }, cfg) === '', 'sin edad no hay etiqueta');
ok(geochronText({ attrs: { edad: 6.8, err: 0.2 } }, { ...cfg, ageUnit: 'Ma' }) === '6.8 ± 0.2 Ma', 'unidad');
ok(hasLabelSource(cfg) && !hasLabelSource({ ...cfg, ageField: '' }), 'fuente: el campo edad');

// caja y línea guía
const a = { x: 50, y: 50, r: 4 };
const b = geochronBox(a, 40, 10, cfg, 'x', 2);
ok(b.x0 > a.x + a.r && Math.abs(b.cy - a.y) < 1e-9 && !b.manual, 'por defecto a la derecha del punto, centrada');
const bm = geochronBox(a, 40, 10, { ...cfg, offsets: { x: [10, -20] } }, 'x', 2);
ok(bm.manual && bm.cx === 70 && bm.cy === 10, 'caja movida: centro = punto + desplazamiento en mm');
const ln = leaderLine(a, bm);
ok(ln && Math.abs(ln[3] - bm.y1) < 1e-9 && ln[2] >= bm.x0 && ln[2] <= bm.x1, 'la línea llega al borde inferior de la caja');
ok(Math.abs(Math.hypot(ln[0] - a.x, ln[1] - a.y) - a.r) < 1e-9, 'la línea sale del borde del símbolo');
ok(leaderLine(a, { x0: 40, y0: 40, x1: 60, y1: 60 }) === null, 'sin línea si la caja tapa el punto');
const far = geochronBox(a, 40, 10, { ...cfg, offsets: { x: [-40, 0] } }, 'x', 2);
const ln2 = leaderLine(a, far);
ok(Math.abs(ln2[2] - far.x1) < 1e-9 && Math.abs(ln2[3] - a.y) < 1e-9, 'caja a la izquierda: la línea apunta a su borde derecho');

// render
let doc = newDocument();
const layer = makeVectorLayer('Edades');
doc = addLayer(doc, layer);
doc = addShapes(doc, layer.id, [p]);
const withCfg = (d, c) => ({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? { ...l, labels: c } : l)) });
doc = withCfg(doc, cfg);
const ctx = () => ({ P: (x, y) => [x, 1000 - y], mmToPx: 4, ptToPx: 1.4, viewW: 2000, viewH: 2000, mpp: 1, scale: 1000, uid: 't_', labelHits: [] });
const L = () => doc.layers.find((l) => l.id === layer.id);
let c1 = ctx();
let svg = renderLabels([L()], c1);
ok(svg.includes('6.7 ± 0.4') && svg.includes('<rect') && svg.includes('<line'), 'dibuja caja, texto y línea');
ok(c1.labelHits.length === 1 && c1.labelHits[0].shapeId === p.id, 'registra la caja para arrastrarla');
ok(svg.indexOf('<line') < svg.indexOf('<rect'), 'la línea va por debajo de la caja');
doc = withCfg(doc, { ...cfg, colorFromSymbol: true });
ok(renderLabels([L()], ctx()).includes('fill="#00e5ff">6.7'), 'color del símbolo');
doc = withCfg(doc, { ...cfg, leader: false, box: false });
svg = renderLabels([L()], ctx());
ok(!svg.includes('<line') && !svg.includes('<rect'), 'sin línea ni caja');

// mover la caja: se guarda por objeto y la línea la sigue
doc = withCfg(doc, cfg);
doc = setLabelOffset(doc, layer.id, p.id, [0, -15]);
ok(L().labels.offsets[p.id][1] === -15 && L().labels.style === 'geochron', 'desplazamiento guardado sin perder la configuración');
c1 = ctx();
svg = renderLabels([L()], c1);
const h = c1.labelHits[0];
ok(Math.abs(h.box.cy - (800 - 60)) < 1e-9 && Math.abs(h.box.cx - 100) < 1e-9, 'la caja va donde se dejó');
const y2 = Number(/<line[^>]* y2="([\d.]+)"/.exec(svg)[1]);
ok(Math.abs(y2 - h.box.y1) < 0.01, 'la línea apunta a la caja movida');
doc = setLabelOffset(doc, layer.id, p.id, null);
ok(!(p.id in L().labels.offsets), 'devolver a su lugar');

// QGIS
const le = labelExpression({ ...cfg, ageDec: '1' });
ok(le.expr.includes("' ± '") && le.expr.includes('format_number("edad", 1)'), 'expresión de QGIS');
ok(labelingXml(cfg, 'point').includes('<background shapeDraw="1"'), 'caja de fondo en el QML');

console.log(`${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
