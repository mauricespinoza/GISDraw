/** node test/vectorgeoref.test.mjs — georreferenciar lo dibujado y exportar GeoPackage con estilo para QGIS */
import { createRequire } from 'module';
import { solveWorldGeoref, georefVectorLayers, imageLayerSol, shapesBounds, localScaleRotation, gcpsToPoints, pointsToGcps } from '../src/vectorGeoref.js';
import { makeVectorLayer, makeRasterLayer } from '../src/doc.js';
import { makePath, makeNode, makePoint, makeText, makeImage, makeGroup } from '../src/vector.js';

let pass = 0;
let fail = 0;
const ok = (c, m) => (c ? pass++ : (fail++, console.error('✗', m)));
const near = (a, b, t, m) => ok(Math.abs(a - b) <= t, `${m}: ${a} ≠ ${b}`);

// un dibujo en milímetros de papel (como uno importado de Illustrator), a escala 1:50 000,
// girado 2° y con su esquina inferior izquierda en (340 000, 6 290 000)
const ang = (2 * Math.PI) / 180;
const truth = ([x, y]) => [340000 + 50 * (x * Math.cos(ang) - y * Math.sin(ang)), 6290000 + 50 * (x * Math.sin(ang) + y * Math.cos(ang))];
const corners = [[0, 0], [200, 0], [200, 150], [0, 150], [90, 70]];
const gcps = corners.map((p) => ({ src: p, dst: truth(p), on: true }));

for (const kind of ['helmert', 'affine', 'poly2', 'tps']) {
  if (kind === 'poly2') continue; // necesita 6
  const s = solveWorldGeoref(gcps, kind);
  near(s.rms, 0, 1e-4, `${kind}: RMS nulo con puntos exactos`);
  const q = s.forward([37, 112]);
  const t = truth([37, 112]);
  near(q[0], t[0], 1e-3, `${kind}: directa x`);
  near(q[1], t[1], 1e-3, `${kind}: directa y`);
  const back = s.inverse(t);
  near(back[0], 37, 1e-3, `${kind}: inversa x`);
  near(back[1], 112, 1e-3, `${kind}: inversa y`);
}
let threw = false;
try {
  solveWorldGeoref(gcps.slice(0, 2), 'affine');
} catch {
  threw = true;
}
ok(threw, 'afín con 2 puntos avisa');

const h2 = solveWorldGeoref(gcps.slice(0, 2), 'helmert');
const sr = localScaleRotation(h2.forward, [100, 75]);
near(sr.scale, 50, 1e-6, 'Helmert con 2 puntos: escala 50 m/mm');
near(sr.rotation, 2, 1e-6, 'Helmert: giro 2°');

// documento: polígono con agujero y curvas, punto, texto, imagen y grupo
const poly = makePath([makeNode(10, 10, null, { x: 20, y: 5 }), makeNode(60, 10), makeNode(60, 60), makeNode(10, 60)], { closed: true, style: { fill: '#ff0000' } });
poly.holes = [[makeNode(20, 20), makeNode(30, 20), makeNode(30, 30)]];
const pt = makePoint(100, 100, {});
const tx = makeText(120, 40, 'Cerro', {});
const img = makeImage('F1', [150, 100, 190, 140]);
const grp = makeGroup([makePath([makeNode(0, 0), makeNode(5, 5)])]);
const L = makeVectorLayer('Dibujo', { items: [poly, pt, tx, img, grp] });
const other = makeVectorLayer('Otra', { items: [makePoint(1, 1, {})] });
const R = makeRasterLayer('image', 'Foto', { fileId: 'F2' });
const doc = { layers: [R, L, other] };
const sol = solveWorldGeoref(gcps, 'affine');
const out = georefVectorLayers(doc, [L.id], sol, gcps);
const L2 = out.layers[1];
const chk = (p, q, m) => {
  const t = truth([p.x, p.y]);
  near(q.x, t[0], 1e-3, `${m} x`);
  near(q.y, t[1], 1e-3, `${m} y`);
};
chk(poly.nodes[1], L2.items[0].nodes[1], 'nodo');
chk(poly.nodes[0].hOut, L2.items[0].nodes[0].hOut, 'manija');
chk(poly.holes[0][2], L2.items[0].holes[0][2], 'agujero');
chk(pt, L2.items[1], 'punto');
chk(tx, L2.items[2], 'texto');
chk(img.bl, L2.items[3].bl, 'imagen (esquina)');
chk(grp.children[0].nodes[1], L2.items[4].children[0].nodes[1], 'hijo de grupo');
ok(out.layers[2] === other, 'las capas no elegidas no cambian');
ok(out.layers[0] === R, 'las capas de imagen se remuestrean aparte');
ok(L2.georef?.kind === 'affine' && L2.georef.gcps.length === 5, 'la capa guarda sus puntos de control');
ok(L.items[0].nodes[1].x === 60, 'el documento original no se toca (inmutable)');
const b = shapesBounds(L2.items);
ok(b && b[0] > 339000 && b[3] > 6290000, 'caja del resultado en UTM');

// capa de imagen: píxel → UTM a través de su rectángulo
const rect = { x0: 0, y0: 0, x1: 200, y1: 150 };
const ps = imageLayerSol(rect, 400, 300, sol);
const t0 = ps.forward([0, 300]); // esquina inferior izquierda del mapa de bits
near(t0[0], 340000, 1e-3, 'imagen: esquina inferior izq. x');
near(t0[1], 6290000, 1e-3, 'imagen: esquina inferior izq. y');
const pb = ps.inverse(truth([100, 75]));
near(pb[0], 200, 1e-3, 'imagen: inversa col');
near(pb[1], 150, 1e-3, 'imagen: inversa fila');

// .points ida y vuelta
const back = pointsToGcps(gcpsToPoints(gcps, sol));
ok(back.length === 5 && Math.abs(back[2].src[1] - 150) < 1e-9 && Math.abs(back[2].dst[0] - truth([200, 150])[0]) < 1e-6, '.points ida y vuelta');

/* ---------------------------------------------- GeoPackage: el estilo que QGIS sí carga */
const require = createRequire(import.meta.url);
const vendor = new URL('../vendor/', import.meta.url).pathname;
const init = require(`${vendor}sql-wasm.js`);
globalThis.initSqlJs = () => init({ locateFile: (f) => vendor + f });
globalThis.document = { baseURI: 'file:///', head: { appendChild: (s) => setTimeout(() => s.onload(), 0) }, createElement: () => ({}) };
const { exportGeoPackage } = await import('../src/io/gpkg.js');
const bytes = await exportGeoPackage(out, { layerIds: [L2.id] });
const SQL = await globalThis.initSqlJs();
const db = new SQL.Database(bytes);
const rows = (q) => db.exec(q)[0]?.values || [];
const st = rows('SELECT f_table_catalog, f_table_schema, f_table_name, useAsDefault FROM layer_styles');
ok(st.length >= 1 && st.every((r) => r[0] === '' && r[1] === '' && r[3] === 1), "layer_styles con catálogo y esquema '' (si son NULL QGIS ignora el estilo)");
ok(rows("SELECT data_type FROM gpkg_contents WHERE table_name = 'layer_styles'")[0]?.[0] === 'attributes', 'layer_styles registrada en gpkg_contents');
ok(rows('SELECT srs_id FROM gpkg_spatial_ref_sys WHERE srs_id = 4326').length === 1, 'gpkg_spatial_ref_sys trae EPSG:4326 (lo exige la norma)');
const tables = rows("SELECT table_name, min_x FROM gpkg_contents WHERE data_type = 'features'");
ok(tables.length >= 2 && tables.every((t) => t[1] > 339000), 'tablas de features ya en UTM tras georreferenciar');
db.close();

console.log(`${pass} ok, ${fail} fallos`);
if (fail) process.exit(1);
