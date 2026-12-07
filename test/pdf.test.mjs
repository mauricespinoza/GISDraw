/**
 * Importación de Illustrator (.ai) / PDF vectorial.
 *
 *   node test/pdf.test.mjs
 */

import { deflateSync } from 'node:zlib';
import { inflate, pdfToSvg, importPdf, isPdfBytes } from '../src/io/pdfImport.js';
import { packLayers, unpackLayers } from '../src/io/transport.js';
import { importSvg, parsePathD } from '../src/io/svgImport.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗', msg);
  }
}

/** PDF mínimo: objetos sueltos (o dentro de un flujo de objetos) y tabla xref. */
function buildPdf(objs, { root = 1, objStm = false, header = '%PDF-1.6\n%\xe2\xe3\xcf\xd3\n' } = {}) {
  const parts = [Buffer.from(header, 'latin1')];
  let len = parts[0].length;
  const push = (b) => {
    parts.push(b);
    len += b.length;
  };
  const loose = [];
  const packed = [];
  objs.forEach((o, i) => ((objStm && typeof o === 'string' && i + 1 !== root) ? packed : loose).push([i + 1, o]));
  if (packed.length) {
    let head = '';
    let body = '';
    for (const [n, o] of packed) {
      head += `${n} ${body.length} `;
      body += `${o}\n`;
    }
    const data = deflateSync(Buffer.from(head + body, 'latin1'));
    loose.push([objs.length + 1, { dict: `/Type /ObjStm /N ${packed.length} /First ${head.length} /Filter /FlateDecode`, data }]);
  }
  for (const [n, o] of loose) {
    if (typeof o === 'string') push(Buffer.from(`${n} 0 obj\n${o}\nendobj\n`, 'latin1'));
    else {
      push(Buffer.from(`${n} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`, 'latin1'));
      push(o.data);
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    }
  }
  push(Buffer.from(`trailer\n<< /Root ${root} 0 R /Size ${objs.length + 2} >>\n%%EOF\n`, 'latin1'));
  return new Uint8Array(Buffer.concat(parts));
}
const flate = (s) => ({ dict: '/Filter /FlateDecode', data: deflateSync(Buffer.from(s, 'latin1')) });

/* --------------------------------------------------------------- inflate */
{
  const src = Buffer.from('Mapa geológico '.repeat(500) + Array.from({ length: 3000 }, (_, i) => String.fromCharCode(i % 251)).join(''), 'latin1');
  for (const level of [0, 1, 9]) {
    const out = inflate(new Uint8Array(deflateSync(src, { level })));
    ok(Buffer.from(out).equals(src), `inflate nivel ${level}`);
  }
  // basura al final: devuelve igual lo descomprimido
  const junk = Buffer.concat([deflateSync(src), Buffer.from('\r\nbasura')]);
  ok(Buffer.from(inflate(new Uint8Array(junk))).equals(src), 'inflate tolera basura al final');
}

/* ---------------------------------------- un .ai como lo guarda Illustrator */
// capas como contenido opcional, fuente Type0 Identity-H con ToUnicode y kerning en TJ,
// tinta plana con función de tipo 4, CMYK, recorte, degradado y flujo de objetos
const toUni = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
3 beginbfchar <0001> <0046> <0002> <00F3> <0003> <0020> endbfchar
1 beginbfrange <0010> <0012> <0061> endbfrange
endcmap CMapName currentdict /CMap defineresource pop end end`;
const content = `%!PS
q 0 0 595 842 re W n
/OC /MC0 BDC
0.8 0.1 0.6 0 k
10 10 m 150 10 l 150 120 l 10 120 l h 40 40 m 40 80 l 80 80 l 80 40 l h f*
/CS0 cs 1 scn /GS0 gs 200 20 m 230 100 260 100 290 20 c f
/Pattern cs /P0 scn 250 150 100 40 re f
q 160 130 60 60 re W n 0 g 140 120 120 120 re f Q
EMC
/OC /MC1 BDC
1 0 0 RG 2 w [6 3] 0 d 1 J 20 200 m 380 180 l S
BT /T1_0 1 Tf 12 0 0 12 100 700 Tm [(\\000\\001)-20(\\000\\002\\000\\020)]TJ (\\000\\003\\000\\021\\000\\022)Tj 0 -1.2 Td (\\000\\020)Tj ET
EMC
/OC /MC2 BDC 0 0 1 rg 300 250 30 30 re f EMC
Q`;
const objs = [
  '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R 7 0 R] /D << /OFF [7 0 R] >> >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Properties << /MC0 5 0 R /MC1 6 0 R /MC2 7 0 R >> /ColorSpace << /CS0 [/Separation /PANTONE#20300#20C /DeviceRGB 8 0 R] >> /ExtGState << /GS0 << /ca 0.5 >> >> /Pattern << /P0 << /PatternType 2 /Matrix [1 0 0 1 250 50] /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >> >> >> /Font << /T1_0 9 0 R >> >> >>',
  flate(content),
  '<< /Type /OCG /Name (Geolog\\355a) >>',
  '<< /Type /OCG /Name <FEFF0045007300740072007500630074007500720061007300> >>',
  '<< /Type /OCG /Name (Oculta) >>',
  { dict: '/FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1]', data: Buffer.from('{dup 0.2 mul exch dup 0.8 mul exch 0 mul}') },
  '<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+MyriadPro-Bold /Encoding /Identity-H /DescendantFonts [10 0 R] /ToUnicode 11 0 R >>',
  '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /ABCDEF+MyriadPro-Bold /DW 500 /W [1 [600 550] 16 18 520] /FontDescriptor 12 0 R >>',
  flate(toUni),
  '<< /Type /FontDescriptor /FontName /ABCDEF+MyriadPro-Bold /Flags 32 >>',
];
const ai = buildPdf(objs, { objStm: true });
{
  ok(isPdfBytes(ai), 'reconoce el .ai como PDF');
  const r = pdfToSvg(ai, { name: 'mapa' });
  ok(r.layers.join('|') === 'Geología|Estructuras|Oculta', `capas: ${r.layers.join('|')}`);
  ok(r.hiddenLayers.join() === 'Oculta', 'capa oculta');
  ok(r.svg.includes('fill="#33e666"') && r.svg.includes('fill-rule="evenodd"'), 'CMYK y par-impar');
  ok(r.svg.includes('290 822Z" fill="#33cc00"') && r.svg.includes('fill-opacity="0.5"'), 'tinta plana (función tipo 4) y transparencia');
  ok(/<linearGradient[^>]*><stop offset="0" stop-color="#ff0000"\/><stop offset="1" stop-color="#0000ff"\/>/.test(r.svg), 'degradado');
  ok(/<clipPath id="c\d+"><path d="M160 712L220 712L220 652L160 652Z"\/>/.test(r.svg), 'recorte (sin el de la página)');
  ok(r.svg.includes('stroke-dasharray="6 3"') && r.svg.includes('stroke-linecap="round"'), 'segmentado');
  const texts = [...r.svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, '|'));
  ok(texts.length === 1, `un texto: ${texts.length}`);
  ok(texts[0] === '|F||óa|| bc||a|', `texto con kerning y dos líneas: ${texts[0]}`);
  ok(/font-family="Myriad Pro" font-weight="700"/.test(r.svg), 'fuente y negrita');

  const res = importPdf(ai, { refScale: 25000, name: 'mapa' });
  const names = res.layers.map((l) => l.name);
  ok(names.includes('Geología') && names.includes('Estructuras') && names.includes('Oculta'), `capas importadas: ${names}`);
  const geo = res.layers.find((l) => l.name === 'Geología');
  ok(geo.shapes.length === 4, `objetos de Geología: ${geo.shapes.length}`);
  const est = res.layers.find((l) => l.name === 'Estructuras');
  const t = est.shapes.find((s) => s.type === 'text');
  ok(t && t.text === 'Fóa bc\na' && Math.abs(t.fontSize - 12) < 0.01 && t.fontWeight === 700, `texto importado: ${JSON.stringify(t && [t.text, t.fontSize, t.fontWeight])}`);
  const line = est.shapes.find((s) => s.type === 'path');
  // 2 pt de trazo → mm de papel a la escala de referencia
  ok(line && Math.abs(line.style.strokeWidth - 2 * 25.4 / 72) < 0.01, `grosor de trazo: ${line?.style.strokeWidth}`);
}


/* --------------- mapa de Illustrator: relieve como máscara, raster recortado, JPEG CMYK, candados */
const JPEG_CMYK_TINTA = Buffer.from('/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwACAQEBAQECAQEBAgICAgIEAwICAgIFBAQDBAYFBgYGBQYGBgcJCAYHCQcGBggLCAkKCgoKCgYICwwLCgwJCgoK/8AAFAgAEAAQBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD8y6/GevF6/n/oooooooooooor/9k=', 'base64');
const JPEG_CMYK_ADOBE = Buffer.from('/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwACAQEBAQECAQEBAgICAgIEAwICAgIFBAQDBAYFBgYGBQYGBgcJCAYHCQcGBggLCAkKCgoKCgYICwwLCgwJCgoK/8AAFAgAEAAQBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD9MK/ZSvZK/fyiiiiiiiiiiiiv/9k=', 'base64');
{
  const raw = (bytes, dict) => ({ dict: `/Filter /FlateDecode ${dict}`, data: deflateSync(Buffer.from(bytes)) });
  // relieve sombreado 4×4 en gris (claro arriba, oscuro abajo)
  const shade = raw([255, 255, 255, 255, 200, 200, 200, 200, 100, 100, 100, 100, 0, 0, 0, 0], '/Type /XObject /Subtype /Image /Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceGray');
  // grupo de la máscara: la imagen del relieve sobre la página
  const maskGroup = { dict: `/Type /XObject /Subtype /Form /BBox [0 0 595 842] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /XObject << /Im0 9 0 R >> >>`, data: Buffer.from('q 400 0 0 300 50 400 cm /Im0 Do Q') };
  const content = `q 50 400 400 300 re W n
/OC /L0 BDC 0.2 0.1 0.4 0 k 0 380 300 340 re f 1 0.3 0 0 k 300 380 200 340 re f EMC
/OC /L1 BDC q /GSm gs 0 0 0 1 k 50 400 400 300 re f Q EMC
/OC /L2 BDC q 100 450 100 100 re W n /GSmul gs q 200 0 0 200 20 420 cm /JC Do Q Q q 250 450 100 100 re W n q 100 0 0 100 250 450 cm /JA Do Q Q EMC
Q
/OC /L3 BDC 0 0 1 RG 3 w 60 410 m 440 690 l S EMC`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R 7 0 R 8 0 R] /D << /Locked [8 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Properties << /L0 5 0 R /L1 6 0 R /L2 7 0 R /L3 8 0 R >> /ExtGState << /GSm << /SMask << /S /Luminosity /G 10 0 R >> /BM /Multiply >> /GSmul << /BM /Multiply >> >> /XObject << /JC 11 0 R /JA 12 0 R >> >> >>',
    flate(content),
    '<< /Type /OCG /Name (Unidades) >>',
    '<< /Type /OCG /Name (Relieve) >>',
    '<< /Type /OCG /Name (Raster) >>',
    '<< /Type /OCG /Name (Fallas) >>',
    shade,
    maskGroup,
    { dict: `/Type /XObject /Subtype /Image /Width 16 /Height 16 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Filter /DCTDecode`, data: JPEG_CMYK_TINTA },
    { dict: `/Type /XObject /Subtype /Image /Width 16 /Height 16 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Decode [1 0 1 0 1 0 1 0] /Filter /DCTDecode`, data: JPEG_CMYK_ADOBE },
  ];
  const pdf = buildPdf(objs);
  const r = pdfToSvg(pdf, { name: 'Mapa' });
  // el rectángulo negro con la máscara NO llega como polígono negro: es una composición rasterizada
  ok(!/fill="#000000"/.test(r.svg), 'sin relleno negro en el SVG');
  const comp = r.images.find((im) => im.composite);
  ok(comp && comp.layer === 'Relieve' && comp.blend === 'multiply', `composición del relieve: ${comp && [comp.layer, comp.blend]}`);
  ok(comp && comp.composite.items.length === 1 && comp.composite.items[0].kind === 'fill' && comp.composite.items[0].css === '#000000', 'contenido de la composición: el rectángulo negro');
  ok(comp && comp.composite.mask.items.length === 1 && comp.composite.mask.items[0].kind === 'image' && comp.composite.mask.items[0].px.w === 4, 'máscara: la imagen del relieve');
  ok(comp && comp.composite.items[0].clips.length === 1, 'la composición conserva el recorte del marco');
  // recuadro de la composición: el del marco (50..450 × 142..442 en la página SVG)
  ok(comp && Math.abs(comp.box[0] - 50) < 0.01 && Math.abs(comp.box[2] - 450) < 0.01 && Math.abs(comp.box[1] - 142) < 0.01 && Math.abs(comp.box[3] - 442) < 0.01, `recuadro: ${comp?.box}`);
  // imágenes JPEG CMYK: colores claros (pastel), no casi negros
  const plain = r.images.filter((im) => !im.composite);
  ok(plain.length === 2, `dos imágenes sueltas: ${plain.length}`);
  for (const im of plain) {
    const px = im.px;
    ok(px.rgba && !px.jpeg, 'JPEG CMYK decodificado aquí, no por el navegador');
    const [R, G, B] = px.rgba;
    // C 20 % M 10 % Y 40 % → ≈ (204, 229, 153)
    ok(Math.abs(R - 204) < 6 && Math.abs(G - 229) < 6 && Math.abs(B - 153) < 6, `color del JPEG CMYK: ${[R, G, B]}`);
  }
  const mul = plain.find((im) => im.blend === 'multiply');
  ok(mul && mul.clips.length === 2 && Math.abs(mul.box[0] - 100) < 0.01 && Math.abs(mul.box[2] - 200) < 0.01, `imagen recortada por su máscara de recorte: ${mul?.box}`);
  // apilado: Unidades, relieve, Raster (imágenes), Fallas
  const order = r.stack.map((e) => (e.image != null ? `img:${r.images[e.image].layer}` : e.name));
  ok(order.join('|') === 'Unidades|img:Relieve|img:Raster|img:Raster|Fallas', `apilado: ${order.join('|')}`);
  ok(r.lockedLayers.join() === 'Fallas', `capas con candado: ${r.lockedLayers}`);

  const res = importPdf(pdf, { refScale: 25000, name: 'Mapa' });
  ok(res.lockedLayers.join() === 'Fallas' && res.stack.length === 5, 'importPdf entrega apilado y candados');
  const byId = new Map(res.layers.map((l) => [l.svgId, l]));
  ok(res.stack.filter((e) => e.svgId).every((e) => byId.get(e.svgId)?.shapes.length), 'cada capa del apilado tiene sus formas');
  const uni = res.layers.find((l) => l.name === 'Unidades');
  ok(uni && uni.shapes[0].type === 'group' && uni.shapes[0].clip, 'polígonos de unidades dentro del recorte del marco');
}


/* --------------------- SVG exportado por Illustrator: clases CSS, imagen incrustada y vinculada */
{
  const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" id="Capa_1" data-name="Capa 1" viewBox="0 0 400 300">
<defs><style>.cls-1{fill:#e0c890;}.cls-2{fill:none;stroke:#1d3fbb;stroke-width:2px;}.cls-3{mix-blend-mode:multiply;}</style></defs>
<g id="Relieve" data-name="Relieve"><image class="cls-3" width="100" height="75" transform="scale(4)" xlink:href="${png1}"/></g>
<g id="Unidades" data-name="Unidades"><polygon class="cls-1" points="10 10 200 10 200 200 10 200"/>
<image width="50" height="50" transform="translate(220 20)" xlink:href="../Rasters/hillshade_maule.tif"/></g>
<g id="Fallas" data-name="Fallas"><line class="cls-2" x1="0" y1="0" x2="400" y2="300"/></g>
</svg>`;
  const r = importSvg(svg, { refScale: 25000 });
  const uni = r.layers.find((l) => l.name === 'Unidades');
  ok(uni && uni.shapes[0].style.fill === '#e0c890', `relleno por clase CSS: ${uni?.shapes[0].style.fill}`);
  ok(r.images.length === 1 && r.images[0].blend === 'multiply' && r.images[0].href.startsWith('data:image/png'), 'imagen incrustada con su modo de fusión');
  ok(r.images[0].layer === -1 && r.images[0].after === -1, 'la capa «Relieve» solo tiene la imagen y es la primera: va abajo de todo');
  const [a, b, c] = r.images[0].corners;
  ok(Math.abs(b[0] - a[0] - 400 * (25.4 / 72) * 25) < 1 && Math.abs(a[1] - c[1] - 300 * (25.4 / 72) * 25) < 1, `tamaño de la imagen en el terreno: ${b[0] - a[0]}`);
  ok(r.linked.join() === 'hillshade_maule.tif' && r.warnings.some((w) => w.includes('hillshade_maule.tif')), `aviso de imagen vinculada: ${r.warnings.join(' / ')}`);
}


/* ------ grupo de transparencia con opacidad 0 % (Illustrator): adentro fija 100 %, pero no se ve */
{
  const content = `0 0 1 rg 10 10 50 50 re f
q /GSz gs /Fm0 Do Q
q /GSm gs /Fm0 Do Q`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /ExtGState << /GSz << /ca 0 /CA 0 >> /GSm << /ca 0.5 /CA 0.5 >> >> /XObject << /Fm0 5 0 R >> >> >>',
    flate(content),
    { dict: '/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency >> /Resources << /ExtGState << /GS0 << /ca 1 /CA 1 >> >> >>', data: Buffer.from('0 0 0 rg /GS0 gs 0 0 200 200 re f*') },
  ];
  const r = pdfToSvg(buildPdf(objs), { name: 'x' });
  const blacks = [...r.svg.matchAll(/<path[^>]*fill="#000000"[^>]*>/g)].map((m) => m[0]);
  ok(blacks.length === 1, `el grupo al 0 % no se importa (negros: ${blacks.length})`);
  ok(blacks[0] && blacks[0].includes('fill-opacity="0.5"'), `el grupo al 50 % conserva su opacidad aunque adentro diga 100 %: ${blacks[0]}`);
}

/* ------------------------------------------------- imágenes incrustadas */
{
  const raw = (bytes) => ({ dict: '/Filter /FlateDecode', data: deflateSync(Buffer.from(bytes)) });
  const img = raw([0, 1, 2, 3]); // índices de paleta, 2×2
  img.dict += ' /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 3 <FF000000FF000000FFFFFFFF>] /SMask 6 0 R';
  const smask = raw([255, 128, 0, 255]);
  smask.dict += ' /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray';
  const jpg = { dict: '/Type /XObject /Subtype /Image /Width 4 /Height 3 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Filter /DCTDecode', data: Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]) };
  const pdf = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [7 0 R] >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R /Im1 8 0 R >> /Properties << /MC0 7 0 R >> >> >>',
    flate('/OC /MC0 BDC q 100 0 0 50 20 30 cm /Im0 Do Q q 100 0 0 50 20 130 cm /Im0 Do Q q -40 0 0 30 190 10 cm /Im1 Do Q EMC 0 0 1 RG 10 10 m 190 190 l S'),
    img,
    smask,
    '<< /Type /OCG /Name (Fotos) >>',
    jpg,
  ]);
  const r = pdfToSvg(pdf);
  ok(r.images.length === 3 && r.images.every((im) => im.layer === 'Fotos'), `imágenes en su capa: ${r.images.map((i) => i.layer)}`);
  ok(r.layers.includes('Fotos'), 'una capa con solo imágenes figura entre las capas');
  const [a, b2, c] = r.images;
  ok(a.box.join() === '20,120,120,170', `recuadro en la página: ${a.box}`);
  ok(a.px === b2.px, 'la misma imagen colocada dos veces se lee una vez');
  const px = [...a.px.rgba];
  ok(px.slice(0, 8).join() === '255,0,0,255,0,255,0,128' && px.slice(8).join() === '0,0,255,0,255,255,255,255', `paleta y máscara suave: ${px}`);
  // fila 0 de la imagen arriba: el píxel (0,0) va a la esquina superior izquierda del recuadro
  ok(Math.abs(a.T[0] - 50) < 1e-9 && Math.abs(a.T[3] - 25) < 1e-9 && Math.abs(a.T[5]) < 1e-9, `matriz de píxel a página: ${a.T}`);
  ok(c.px.jpeg && c.px.jpeg[0] === 0xff && c.px.w === 4, 'JPEG se entrega tal cual');
  ok(c.T[0] < 0 && Math.abs(c.T[4] - 40) < 1e-9, `imagen volteada en horizontal: ${c.T}`);
  const res = importPdf(pdf, { refScale: 1000, center: [0, 0] });
  // 1 pt a 1:1000 = 0,3528 m; las imágenes cuentan para centrar el conjunto
  const [x0, y0, x1, y1] = res.images[0].bounds;
  ok(Math.abs(x1 - x0 - 100 * 0.35278) < 0.01 && Math.abs(y1 - y0 - 50 * 0.35278) < 0.01 && y1 > y0, `imagen en el terreno: ${res.images[0].bounds}`);
  ok(Math.abs(res.images[1].bounds[1] - res.images[0].bounds[3] - 50 * 0.35278) < 0.01, 'la segunda copia queda 50 pt más arriba');
}

/* ------------------------------------------- filtros, números y rutas rápidas */
{
  // ASCII85 + Flate (lo que escribe, por ejemplo, reportlab), con la «z» de cuatro ceros
  const a85 = (bytes) => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 4) {
      const chunk = bytes.slice(i, i + 4);
      const n = chunk.length;
      let v = 0;
      for (let k = 0; k < 4; k++) v = v * 256 + (chunk[k] ?? 0);
      if (n === 4 && v === 0) {
        out += 'z';
        continue;
      }
      let c = '';
      for (let k = 0; k < 5; k++, v = Math.floor(v / 85)) c = String.fromCharCode(33 + (v % 85)) + c;
      out += c.slice(0, n + 1);
    }
    return `${out}~>`;
  };
  const content = 'q 1 0 0 rg 10 10 m 60.5 10 l 60.5 -.5 l h f Q  0 0 1 RG .5 w 0 0 m 5 5 l S';
  const body = Buffer.concat([deflateSync(Buffer.from(content)), Buffer.alloc(8)]);
  const enc = { dict: '/Filter [/ASCII85Decode /FlateDecode]', data: Buffer.from(a85(body), 'latin1') };
  const pdf = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << >> >>',
    enc,
  ]);
  const r = pdfToSvg(pdf);
  ok(r.svg.includes('fill="#ff0000"') && r.svg.includes('M10 90L60.5 90L60.5 100.5Z'), `ASCII85 + Flate, números con punto inicial: ${r.svg.slice(200, 420)}`);
  ok(r.svg.includes('stroke="#0000ff"') && r.svg.includes('stroke-width="0.5"'), 'trazo con ".5 w"');

  // rutas SVG: exponentes, signos pegados, decimales sin cero y banderas de arco pegadas
  const sub = parsePathD('M10-5.5e1L.5.5 1e-1,2')[0];
  ok(sub.nodes.length === 3 && sub.nodes[0].y === -55 && sub.nodes[1].x === 0.5 && sub.nodes[1].y === 0.5 && Math.abs(sub.nodes[2].x - 0.1) < 1e-12 && sub.nodes[2].y === 2, `números compactos: ${JSON.stringify(sub.nodes.map((n) => [n.x, n.y]))}`);
  const arc = parsePathD('M0 0a5 5 0 01 10 0')[0];
  ok(arc.nodes.length >= 3 && Math.abs(arc.nodes[arc.nodes.length - 1].x - 10) < 1e-9, 'arco con banderas pegadas');
  const moved = parsePathD('M1 2 c1 1 2 2 3 3', [2, 0, 0, 3, 10, 20])[0];
  ok(moved.nodes[0].x === 12 && moved.nodes[0].y === 26 && moved.nodes[1].hIn.x === 10 + 2 * 3 && moved.nodes[0].hOut.y === 20 + 3 * 3, 'parsePathD con matriz');

  // estilos compartidos entre trazos hermanos: cada forma conserva el suyo (sin compartir objetos)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>.a{fill:#f00}</style><g id="L"><path class="a" d="M0 0L1 1L2 0z"/><path class="a" d="M0 5L1 6L2 5z"/><path d="M0 9L1 9" stroke="#00f"/></g></svg>';
  const res = importSvg(svg, { refScale: 1000 });
  const [p1, p2, p3] = res.layers[0].shapes;
  ok(p1.style !== p2.style && p1.style.gradient !== p2.style.gradient && p1.style.fill === '#ff0000' && p2.style.fill === '#ff0000', 'estilos iguales pero objetos distintos');
  ok(p3.style.stroke === '#0000ff' && p3.style.fill !== '#ff0000', 'otro trazo, otro estilo');
  p1.style.fill = '#00ff00';
  ok(p2.style.fill === '#ff0000', 'cambiar uno no cambia al hermano');
}

/* ------------------------------------- formas entre hilos (empaquetadas) */
{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="Capa_1" data-name="Capa 1"><path d="M0 0C10 0 10 10 20 10L30 30 0 30z M5 5L10 5L10 10z" fill="#336699" stroke="#000" stroke-width="2"/><path d="M1 1L2 2" stroke="#f00" stroke-dasharray="3 1"/><g id="G"><path d="M3 3L9 3L9 9z" fill="#fa0"/><path d="M4 4L8 4L8 8z" fill="#af0"/></g><text x="5" y="5" font-size="9">Hola</text></g></svg>';
  const r = importSvg(svg, { refScale: 25000 });
  const { layers, transfer } = packLayers(r.layers);
  ok(transfer.length > 0 && layers[0].shapes.every((s) => s.type !== 'path' || ArrayBuffer.isView(s.nodes)), 'los nodos viajan como arreglos de números');
  ok(layers[0].shapes[0].style && Object.keys(layers[0].shapes[0].style).length < 12, 'el estilo viaja como diferencia con el de por defecto');
  const back = unpackLayers(layers);
  ok(JSON.stringify(back, (k, v) => (k === 'id' ? undefined : v)) === JSON.stringify(r.layers, (k, v) => (k === 'id' ? undefined : v)), 'ida y vuelta idéntica');
  ok(back[0].shapes.length === r.layers[0].shapes.length && back[0].shapes[0].id === r.layers[0].shapes[0].id, 'conserva los identificadores');
}

/* ------------------- degradado con transparencia (máscara suave) y textos alineados */
{
  // Illustrator: un relleno plano bajo una máscara de luminosidad en degradado (opaco → transparente),
  // un trazo en degradado con transparencia, un texto centrado de dos renglones y una etiqueta suelta debajo
  const content = `q /GS1 gs 1 0 1 rg 0 0 100 50 re f Q
q /GS1 gs /Pattern CS /P0 SCN 4 w 0 100 m 100 100 l S Q
BT /F1 10 Tf 1 0 0 1 278 700 Tm (Pliocene) Tj 1 0 0 1 267 688 Tm (\\(ca. 5-4 Ma\\)) Tj 1 0 0 1 100 676 Tm (APMB) Tj ET
BT /F1 10 Tf 1 0 0 1 400 500 Tm (abc) Tj 1 0 0 1 383.5 488 Tm (abcdef) Tj ET`;
  const sh = '<< /ShadingType 2 /ColorSpace /DeviceGray /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >> /Extend [true true] >>';
  const pdf = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /ExtGState << /GS1 << /SMask << /S /Luminosity /G 6 0 R >> >> >> /Pattern << /P0 << /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 1] /C1 [1 0 1] /N 1 >> >> >> >> >> >>`,
    flate(content),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    { dict: `/Type /XObject /Subtype /Form /BBox [0 0 595 842] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Shading << /Sh0 ${sh} >> >>`, data: Buffer.from('/Sh0 sh') },
  ]);
  const r = pdfToSvg(pdf);
  ok(/stop-color="#ff00ff" stop-opacity="0"/.test(r.svg) && !r.warnings.some((w) => /máscaras/.test(w)), `máscara de opacidad → paradas transparentes: ${r.warnings}`);
  const res = importPdf(pdf, { refScale: 1000 });
  const all = res.layers.flatMap((l) => l.shapes);
  const rect = all.find((q) => q.type === 'path' && q.closed);
  const g = rect?.style.gradient;
  ok(rect?.style.fillType === 'linear' && g.stops[0][2] === 1 && g.stops[g.stops.length - 1][2] === 0 && Math.abs(g.angle) < 0.01, `relleno magenta que se desvanece: ${JSON.stringify(rect?.style.gradient)}`);
  ok(g.stops.every((q) => q[1] === '#ff00ff'), 'el color no cambia, solo la opacidad');
  const line = all.find((q) => q.type === 'path' && !q.closed);
  ok(line && line.style.stroke === '#ff00ff' && line.style.strokeOpacity > 0.3 && line.style.strokeOpacity < 0.7, `trazo en degradado: color y opacidad media (${line?.style.stroke} ${line?.style.strokeOpacity})`);
  const texts = all.filter((q) => q.type === 'text');
  const pl = texts.find((q) => q.text.startsWith('Pliocene'));
  ok(pl && pl.text === 'Pliocene\n(ca. 5-4 Ma)' && pl.align === 'center' && pl.anchor === 'middle', `texto centrado: ${JSON.stringify(pl && [pl.text, pl.align])}`);
  ok(pl && Math.abs(pl.lineHeight - 1.2) < 0.01, `interlineado: ${pl?.lineHeight}`);
  // el ancla es el centro del renglón: 300 pt desde el borde, a 1:1000 (0,3528 m por pt) respecto del centro del conjunto
  const ap = texts.find((q) => q.text === 'APMB');
  ok(ap && ap.align === 'left', 'la etiqueta de abajo y a un lado queda aparte');
  ok(pl && ap && Math.abs((pl.x - ap.x) / (25.4 / 72) - 200) < 0.5, `posición del centro: ${pl && (pl.x - ap.x) / (25.4 / 72)}`);
  const rt = texts.find((q) => q.text === 'abc\nabcdef');
  ok(rt && rt.align === 'right', `texto alineado a la derecha: ${rt?.align}`);
}

/* --------------------------------- SVG de Illustrator: degradado en espacio de usuario */
{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs><linearGradient id="g" x1="50" y1="0" x2="100" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect width="200" height="100" fill="url(#g)"/><text transform="translate(100 50)" font-size="10"><tspan x="-20" y="0">Pliocene</tspan><tspan x="-30" y="12">(ca. 5-4 Ma)</tspan></text><text x="5" y="90" text-anchor="end">Fin</text></svg>';
  const r = importSvg(svg, { refScale: 1000 });
  const [rect, t, t2] = r.layers[0].shapes;
  ok(JSON.stringify(rect.style.gradient.stops) === JSON.stringify([[0, '#ff0000', 1], [0.25, '#ff0000', 1], [0.5, '#0000ff', 1], [1, '#0000ff', 1]]), `degradado en una parte del recuadro: ${JSON.stringify(rect.style.gradient)}`);
  ok(t.align === 'center' && t.text === 'Pliocene\n(ca. 5-4 Ma)' && Math.abs(t.lineHeight - 1.2) < 0.01, `renglones centrados de Illustrator: ${t.align} ${t.lineHeight}`);
  ok(t2.align === 'right' && t2.anchor === 'end', 'text-anchor="end" → alineado a la derecha');
}

/* ------------------- degradado pintado con `sh` dentro de un recorte abierto */
{
  // Illustrator rellena un polígono con degradado como «recorte + sh»; el recorte llega sin cerrar y
  // GISDrawer no rellena trazados abiertos: el contorno tiene que salir cerrado
  const pdf = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Shading << /Sh0 << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 0 100] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [1 0 1] /N 1 >> >> >> >> >>',
    flate('q 20 20 m 120 20 l 100 90 l 30 80 l W n /Sh0 sh Q'),
  ]);
  const r = pdfToSvg(pdf);
  ok(/<path d="[^"]*Z" fill="url\(#g\d+\)"/.test(r.svg), `contorno del degradado cerrado: ${r.svg.slice(-300)}`);
  const sh = importPdf(pdf, { refScale: 1000 }).layers.flatMap((l) => l.shapes).find((q) => q.type === 'path');
  ok(sh && sh.closed && sh.style.fillType === 'linear', `polígono con degradado importado y cerrado: ${sh && [sh.closed, sh.style.fillType]}`);
}

/* ------------------------------------------------- casos que no se leen */
{
  const legacy = new Uint8Array(Buffer.from('%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator(TM) 8.0\n'));
  let err = '';
  try {
    pdfToSvg(legacy);
  } catch (e) {
    err = e.message;
  }
  ok(/formato antiguo/.test(err), `.ai antiguo: ${err}`);
  const noPdf = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    flate('BT /F1 12 Tf 10 100 Td (This is an Adobe Illustrator File that was saved without PDF Content.) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
  err = '';
  try {
    pdfToSvg(noPdf);
  } catch (e) {
    err = e.message;
  }
  ok(/compatible con PDF/.test(err), `.ai sin contenido PDF: ${err}`);
}

console.log(`${pass} ok, ${fail} fallos`);
if (fail) process.exit(1);
