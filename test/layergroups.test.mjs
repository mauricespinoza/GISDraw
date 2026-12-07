/**
 * Grupos de capas: crear, mantener contiguos, mover dentro/fuera, mover el
 * bloque entero, desagrupar y que la capa nueva entre al grupo de la activa.
 *
 *   node test/layergroups.test.mjs
 */
import { newDocument, makeVectorLayer, addLayer, removeLayer, groupLayers, ungroupLayers, moveLayerTo, moveGroupNextTo, setLayerGroup, normalizeGroups, normalizeDoc, updateGroup, findGroup } from '../src/doc.js';

let pass = 0;
let fail = 0;
const ok = (c, m) => (c ? pass++ : (fail++, console.error('✗', m)));
const names = (d) => d.layers.map((l) => l.name).join(',');

let doc = newDocument(); // [base, Dibujo]
const A = makeVectorLayer('A');
const B = makeVectorLayer('B');
const C = makeVectorLayer('C');
doc = addLayer(doc, A, doc.layers[1].id);
doc = addLayer(doc, B, A.id);
doc = addLayer(doc, C, B.id);
ok(names(doc).endsWith('Dibujo,A,B,C'), 'orden inicial ' + names(doc));

// agrupar Dibujo y B (no contiguas): se juntan junto a la de más arriba (B)
const dib = doc.layers[1].id;
let r = groupLayers(doc, [dib, B.id], 'G1');
doc = r.doc;
const g = r.id;
ok(names(doc).endsWith('A,Dibujo,B,C'), 'grupo contiguo ' + names(doc));
ok(findGroup(doc, g)?.name === 'G1', 'grupo creado');
ok(doc.layers.filter((l) => l.group === g).length === 2, 'dos miembros');

// capa nueva sobre la activa del grupo: entra al grupo
const N = makeVectorLayer('N');
doc = addLayer(doc, N, dib);
ok(doc.layers.find((l) => l.id === N.id).group === g, 'nueva capa hereda el grupo');
ok(doc.activeLayerId === N.id, 'nueva capa activa');
ok(names(doc).endsWith('A,Dibujo,N,B,C'), 'nueva dentro del bloque ' + names(doc));

// mover C dentro del grupo (junto a Dibujo)
doc = moveLayerTo(doc, C.id, dib, false, g);
ok(names(doc).endsWith('A,C,Dibujo,N,B'), 'C dentro ' + names(doc));
ok(doc.layers.find((l) => l.id === C.id).group === g, 'C en el grupo');

// sacar C del grupo hacia arriba de todo
doc = moveLayerTo(doc, C.id, B.id, true, null);
ok(names(doc).endsWith('A,Dibujo,N,B,C') && !('group' in doc.layers.find((l) => l.id === C.id)), 'C fuera ' + names(doc));

// mover el bloque bajo A
doc = moveGroupNextTo(doc, g, A.id, false);
ok(names(doc).endsWith('Dibujo,N,B,A,C'), 'bloque bajo A ' + names(doc));
ok(doc.layers[0].kind === 'basemap', 'mapa base sigue abajo');

// color y plegado
doc = updateGroup(doc, g, { color: '#fde047', collapsed: true });
ok(findGroup(doc, g).color === '#fde047' && findGroup(doc, g).collapsed, 'color de grupo');

// sacar todos → el grupo vacío desaparece
let d2 = setLayerGroup(doc, dib, null);
d2 = setLayerGroup(d2, N.id, null);
d2 = setLayerGroup(d2, B.id, null);
ok(!findGroup(d2, g), 'grupo vacío se borra');

// borrar capas del grupo
let d3 = removeLayer(removeLayer(removeLayer(doc, dib), N.id), B.id);
ok(!(d3.layerGroups || []).length, 'grupo sin capas se borra al eliminar');

// desagrupar
const d4 = ungroupLayers(doc, g);
ok(!d4.layers.some((l) => l.group) && !d4.layerGroups.length, 'desagrupar');

// normalizar es idempotente y un proyecto viejo sin grupos queda igual
ok(normalizeGroups(doc) === doc, 'normalize idempotente');
const old = newDocument();
const n = normalizeDoc(old);
ok(Array.isArray(n.layerGroups) && n.layers.length === old.layers.length, 'proyecto viejo');

// referencia a un grupo inexistente se limpia
const bad = { ...doc, layers: doc.layers.map((l) => (l.id === A.id ? { ...l, group: 'Gx' } : l)) };
ok(!('group' in normalizeGroups(bad).layers.find((l) => l.id === A.id)), 'grupo huérfano');

console.log(`${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
