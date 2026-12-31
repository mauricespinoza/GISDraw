/** Rechazo de la palma con el lápiz: qué toques mueven la vista y cuáles no. */
import assert from 'node:assert/strict';

let now = 1000;
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
globalThis.window = { addEventListener() {} };

const { Editor } = await import('../src/editor.js');
const { View } = await import('../src/view.js');

function setup(tool = 'pencil', settings = {}) {
  now += 60000;
  const on = {};
  const host = {
    addEventListener: (t, f) => (on[t] ||= []).push(f),
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    style: {},
    dataset: {},
  };
  const undone = { n: 0 };
  const doc = { refScale: 10000, layers: [{ id: 'l', kind: 'vector', visible: true, items: [] }], activeLayerId: 'l' };
  const history = { doc, begin() {}, preview() {}, commit() {}, silent() {}, undo: () => (undone.n++, true), redo: () => true };
  const view = new View(1000, 700);
  const ed = new Editor({ history, view, host, settings: { fingerDraws: false, gestureTaps: 'single', ...settings }, getCurrentStyle: () => ({}) });
  ed.tool = tool;
  ed.toolUp = () => { ed.drag = null; };
  const menu = { n: 0 };
  ed.onContextMenu = () => menu.n++;
  const fire = (kind) => (type, id, x, y, o = {}) => {
    now += 16;
    for (const f of on[`pointer${type}`] || []) f({ type: `pointer${type}`, pointerType: kind, pointerId: id, clientX: x, clientY: y, button: 0, width: 1, height: 1, preventDefault() {}, ...o });
  };
  const at = () => [view.cx, view.cy, view.mpp, view.rot];
  return { ed, view, pen: fire('pen'), touch: fire('touch'), at, undone, menu, wait: (ms) => (now += ms) };
}

const slide = (touch, id, x, y, dx = 60, dy = 40) => {
  for (let i = 1; i <= 6; i++) touch('move', id, x + (dx * i) / 6, y + (dy * i) / 6);
};

{ // uno o varios contactos durante el trazo: ni se mueve la vista ni se corta el trazo
  const { ed, pen, touch, at } = setup();
  const v0 = at();
  pen('down', 1, 300, 300);
  const stroke = ed.drag;
  touch('down', 2, 400, 450);
  touch('down', 3, 460, 500);
  slide(touch, 2, 400, 450);
  slide(touch, 3, 460, 500, -30, 80);
  pen('move', 1, 340, 320);
  assert.deepEqual(at(), v0);
  assert.equal(ed.drag, stroke);
  assert.equal(ed.fingerHeld({ pointerType: 'pen' }), false, 'dos contactos no son Mayús');
  // el lápiz se levanta y la palma sigue apoyada
  pen('up', 1, 340, 320);
  slide(touch, 2, 460, 490);
  ed.pointers.size && touch('down', 4, 500, 500);
  slide(touch, 4, 500, 500);
  assert.deepEqual(at(), v0);
}
{ // la palma baja antes que el lápiz y alcanza a mover la vista: vuelve a su lugar
  const { ed, pen, touch, at } = setup();
  const v0 = at();
  touch('down', 2, 400, 450);
  touch('down', 3, 460, 500);
  slide(touch, 3, 460, 500, 90, 90);
  assert.notDeepEqual(at(), v0);
  pen('down', 1, 300, 300);
  assert.deepEqual(at(), v0);
  assert.equal(ed.drag.mode, 'pencil');
  slide(touch, 2, 400, 450);
  assert.deepEqual(at(), v0);
}
{ // un gesto largo a propósito no se deshace al bajar el lápiz
  const { pen, touch, at, wait } = setup();
  touch('down', 2, 400, 450);
  slide(touch, 2, 400, 450);
  wait(2000);
  const v1 = at();
  pen('down', 1, 300, 300);
  assert.deepEqual(at(), v1);
}
{ // recién levantado el lápiz: la mano que se reacomoda no mueve, no cambia de herramienta, no deshace
  const { ed, pen, touch, at, undone } = setup();
  const v0 = at();
  pen('down', 1, 300, 300);
  pen('up', 1, 300, 300);
  touch('down', 2, 400, 450);
  touch('down', 3, 440, 450);
  touch('up', 2, 400, 450);
  touch('up', 3, 440, 450);
  assert.equal(undone.n, 0);
  touch('down', 4, 400, 450);
  touch('up', 4, 400, 450);
  assert.equal(ed.tool, 'pencil');
  assert.deepEqual(at(), v0);
}
{ // sin el lápiz, los dedos mueven y hacen zoom; poco después de usarlo piden un movimiento claro
  const { view, pen, touch, at, wait } = setup();
  pen('down', 1, 300, 300);
  pen('up', 1, 300, 300);
  wait(700);
  const v0 = at();
  touch('down', 2, 400, 450);
  slide(touch, 2, 400, 450, 9, 5);
  assert.deepEqual(at(), v0, 'la palma que se acomoda');
  slide(touch, 2, 409, 455, 80, 0);
  assert.notDeepEqual(at(), v0);
  touch('up', 2, 489, 455);
  const mpp = view.mpp;
  touch('down', 5, 400, 400);
  touch('down', 6, 500, 400);
  slide(touch, 6, 500, 400, 150, 0);
  assert.ok(view.mpp < mpp, 'zoom');
  touch('up', 5, 400, 400);
  touch('up', 6, 650, 400);
  // girar con dos dedos sin separarlos
  touch('down', 7, 400, 400);
  touch('down', 8, 600, 400);
  for (let i = 1; i <= 10; i++) {
    const a = (i * 4 * Math.PI) / 180;
    touch('move', 7, 500 - 100 * Math.cos(a), 400 - 100 * Math.sin(a));
    touch('move', 8, 500 + 100 * Math.cos(a), 400 + 100 * Math.sin(a));
  }
  assert.ok(Math.abs(view.rot) > 15, `giro ${view.rot}`);
}
{ // nunca se usó lápiz: el gesto responde desde el primer píxel, como antes
  const { touch, at } = setup();
  const v0 = at();
  touch('down', 2, 400, 450);
  touch('move', 2, 403, 450);
  assert.notDeepEqual(at(), v0);
}
{ // iPadOS anula el toque al reconocer la palma: la vista vuelve
  const { pen, touch, at, wait } = setup();
  pen('down', 1, 300, 300);
  pen('up', 1, 300, 300);
  wait(700);
  const v0 = at();
  touch('down', 2, 400, 450);
  slide(touch, 2, 400, 450);
  touch('cancel', 2, 460, 490);
  assert.deepEqual(at(), v0);
}
{ // contacto que crece hasta el tamaño de una palma
  const { pen, touch, at, wait } = setup();
  pen('down', 1, 300, 300);
  pen('up', 1, 300, 300);
  wait(700);
  const v0 = at();
  touch('down', 2, 400, 450, { width: 40, height: 40 });
  slide(touch, 2, 400, 450);
  touch('move', 2, 470, 490, { width: 140, height: 90 });
  slide(touch, 2, 470, 490);
  assert.deepEqual(at(), v0);
}
{ // el lápiz en hover no arrastra el mapa que mueve un dedo
  const { pen, touch, at } = setup();
  touch('down', 2, 400, 450);
  slide(touch, 2, 400, 450);
  const v1 = at();
  pen('move', 1, 900, 100);
  assert.deepEqual(at(), v1);
}
const pinch = (touch, a, b, d = 80) => {
  touch('down', a, 400, 400, { isPrimary: true });
  touch('down', b, 500, 400);
  for (let i = 1; i <= 10; i++) {
    touch('move', a, 400 - (d * i) / 20, 400);
    touch('move', b, 500 + (d * i) / 20, 400);
  }
};
{ // pellizco a propósito con el lápiz recién levantado, o en la mano y en hover
  for (const hover of [false, true]) {
    const { view, pen, touch, wait } = setup();
    pen('down', 1, 300, 300);
    pen('up', 1, 300, 300);
    if (hover) { wait(3000); pen('move', 1, 700, 200, { buttons: 0 }); }
    const mpp = view.mpp;
    pinch(touch, 2, 3);
    assert.ok(view.mpp < mpp * 0.75, `zoom ${view.mpp / mpp}`);
  }
}
{ // se perdió el aviso de que se levantó el lápiz, y el de un toque: no bloquean el zoom
  const { view, pen, touch } = setup();
  pen('down', 1, 300, 300, { buttons: 1 });
  touch('down', 9, 600, 600);
  pen('move', 1, 700, 200, { buttons: 0 });
  const mpp = view.mpp;
  pinch(touch, 2, 3);
  assert.ok(view.mpp < mpp * 0.75);
}
{ // pulgar ancho
  const { view, pen, touch, wait } = setup();
  pen('down', 1, 300, 300);
  pen('up', 1, 300, 300);
  wait(700);
  const mpp = view.mpp;
  pinch((t, id, x, y, o) => touch(t, id, x, y, { width: 95, height: 95, ...o }), 2, 3);
  assert.ok(view.mpp < mpp * 0.75);
}
{ // la palma apoyada mientras se dibujaba no hace zoom ni al levantar el lápiz
  const { pen, touch, at } = setup();
  const v0 = at();
  pen('down', 1, 300, 300);
  pinch(touch, 2, 3);
  pen('up', 1, 300, 300);
  slide(touch, 3, 540, 400, 90, 60);
  assert.deepEqual(at(), v0);
}
{ // un dedo apoyado mientras el lápiz arrastra = Mayús (v89)
  const { ed, pen, touch } = setup('line');
  pen('down', 1, 300, 300);
  touch('down', 2, 800, 600, { width: 40, height: 40 });
  assert.equal(ed.fingerHeld({ pointerType: 'pen' }), true);
  touch('up', 2, 800, 600);
  assert.equal(ed.fingerHeld({ pointerType: 'pen' }), false);
  assert.ok(ed.drag);
}
console.log('palm: ok');
