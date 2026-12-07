/**
 * Decodificador JPEG (base y progresivo, Huffman) a MUESTRAS CRUDAS.
 *
 * El navegador sabe mostrar un JPEG, pero no deja ver sus muestras: convierte
 * a RGB por su cuenta y, con 4 componentes, SIEMPRE supone el CMYK invertido
 * de Photoshop. En un PDF / .ai eso no siempre es así: el significado de las
 * muestras lo dan el espacio de color del PDF (CMYK, tinta plana, DeviceN,
 * paleta…) y su arreglo /Decode. Un CMYK sin invertir leído por el navegador
 * sale casi negro (los colores claros llevan poca tinta y se leen como mucha).
 * Aquí se obtienen las muestras tal cual (como pdf.js con `isSourcePDF`) para
 * pasarlas por el mismo camino que las imágenes sin comprimir.
 *
 * Sin dependencias ni DOM (corre en el hilo de importación y en Node).
 */

const ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44,
  51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

/** Tabla Huffman: búsqueda directa de 9 bits y, para códigos más largos, maxcode por largo. */
function buildHuffman(counts, symbols) {
  const lookup = new Int32Array(512).fill(-1); // (largo << 8) | símbolo
  const maxcode = new Int32Array(18).fill(-1);
  const valptr = new Int32Array(17);
  const mincode = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    valptr[len] = k;
    mincode[len] = code;
    const n = counts[len - 1];
    for (let i = 0; i < n; i++, k++, code++) {
      if (len <= 9) {
        const shift = 9 - len;
        const base = code << shift;
        for (let j = 0; j < 1 << shift; j++) lookup[base + j] = (len << 8) | symbols[k];
      }
    }
    maxcode[len] = n ? code - 1 : -1;
    code <<= 1;
  }
  maxcode[17] = 0x7fffffff;
  return { lookup, maxcode, valptr, mincode, symbols };
}

class BitReader {
  constructor(data, pos) {
    this.d = data;
    this.p = pos;
    this.acc = 0; // bits pendientes, alineados a la izquierda en 32 bits
    this.n = 0;
    this.marker = false; // se llegó a un marcador: el resto se rellena con ceros
  }

  fill() {
    while (this.n <= 24) {
      let b = 0;
      if (!this.marker && this.p < this.d.length) {
        b = this.d[this.p];
        if (b === 0xff) {
          const nx = this.d[this.p + 1];
          if (nx === 0) this.p += 2;
          else {
            this.marker = true; // no se consume: lo lee quien siga
            b = 0;
          }
        } else this.p++;
      }
      this.acc |= b << (24 - this.n);
      this.n += 8;
    }
  }

  bits(k) {
    if (!k) return 0;
    if (this.n < k) this.fill();
    const v = this.acc >>> (32 - k);
    this.acc <<= k;
    this.n -= k;
    return v;
  }

  bit() {
    return this.bits(1);
  }

  peek9() {
    if (this.n < 9) this.fill();
    return this.acc >>> 23;
  }

  skip(k) {
    this.acc <<= k;
    this.n -= k;
  }

  decode(h) {
    const e = h.lookup[this.peek9()];
    if (e >= 0) {
      this.skip(e >> 8);
      return e & 0xff;
    }
    let code = this.bits(9);
    let len = 9;
    while (code > h.maxcode[len]) {
      code = (code << 1) | this.bit();
      len++;
      if (len > 16) throw new Error('JPEG: código Huffman inválido');
    }
    return h.symbols[h.valptr[len] + code - h.mincode[len]];
  }

  receiveExtend(s) {
    if (!s) return 0;
    if (s > 16) throw new Error('JPEG: magnitud inválida');
    const v = this.bits(s);
    return v < 1 << (s - 1) ? v - (1 << s) + 1 : v;
  }

  /** Restablece al cruzar un marcador RSTn. */
  restart() {
    this.acc = 0;
    this.n = 0;
    this.marker = false;
    // busca el marcador RST
    while (this.p < this.d.length - 1 && !(this.d[this.p] === 0xff && this.d[this.p + 1] >= 0xd0 && this.d[this.p + 1] <= 0xd7)) this.p++;
    if (this.p < this.d.length - 1) this.p += 2;
  }
}

/* ------------------------------------------------------------ IDCT 8×8 */

const COS = new Float64Array(64); // COS[x*8+u] = C(u)/2 · cos((2x+1)uπ/16)
for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) COS[x * 8 + u] = (u ? 1 : Math.SQRT1_2) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);

const tmp = new Float64Array(64);
/** Coeficientes (orden natural, ya descuantizados) → 64 muestras 0..255. */
function idct(coef, out, outOff, stride) {
  // filas (u → x) por cada v
  for (let v = 0; v < 8; v++) {
    const r = v * 8;
    let zero = true;
    for (let u = 1; u < 8; u++) if (coef[r + u]) { zero = false; break; }
    if (zero) {
      const dc = coef[r] * Math.SQRT1_2 * 0.5;
      for (let x = 0; x < 8; x++) tmp[r + x] = dc;
      continue;
    }
    for (let x = 0; x < 8; x++) {
      let s = 0;
      const c = x * 8;
      for (let u = 0; u < 8; u++) s += COS[c + u] * coef[r + u];
      tmp[r + x] = s;
    }
  }
  // columnas (v → y)
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) {
      let s = 0;
      const c = y * 8;
      for (let v = 0; v < 8; v++) s += COS[c + v] * tmp[v * 8 + x];
      const val = Math.round(s + 128);
      out[outOff + y * stride + x] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
}

/* ------------------------------------------------------------ decodificar */

/**
 * @param {Uint8Array} data bytes del JPEG
 * @returns {{ w: number, h: number, n: number, data: Uint8Array, adobe: object|null }}
 *   muestras intercaladas por píxel (n componentes), ya pasadas de YCbCr / YCCK a
 *   RGB / CMYK cuando el archivo lo indica (como libjpeg), sin ninguna inversión.
 */
export function decodeJpeg(data) {
  const u16 = (p) => (data[p] << 8) | data[p + 1];
  const qt = [];
  const dcT = [];
  const acT = [];
  let frame = null;
  let adobe = null;
  let jfif = false;
  let restartInterval = 0;
  let p = 0;
  while (p < data.length && !(data[p] === 0xff && data[p + 1] === 0xd8)) p++; // basura antes de SOI
  if (p >= data.length) throw new Error('JPEG: falta SOI');
  p += 2;
  let done = false;
  while (!done && p < data.length) {
    if (data[p] !== 0xff) {
      p++;
      continue;
    }
    const m = data[p + 1];
    p += 2;
    if (m === 0xff) {
      p--;
      continue;
    }
    if (m === 0xd9) break;
    if (m >= 0xd0 && m <= 0xd7) continue;
    const len = u16(p);
    const seg = p + 2;
    const end = p + len;
    switch (m) {
      case 0xe0:
        if (data[seg] === 0x4a && data[seg + 1] === 0x46 && data[seg + 2] === 0x49 && data[seg + 3] === 0x46) jfif = true;
        break;
      case 0xee:
        // «Adobe» + versión(2) + flags0(2) + flags1(2) + transform(1)
        if (data[seg] === 0x41 && data[seg + 1] === 0x64 && data[seg + 2] === 0x6f && data[seg + 3] === 0x62 && data[seg + 4] === 0x65) adobe = { transform: data[seg + 11] };
        break;
      case 0xdb: {
        let q = seg;
        while (q < end) {
          const pq = data[q] >> 4;
          const id = data[q] & 15;
          q++;
          const t = new Int32Array(64);
          for (let i = 0; i < 64; i++) {
            t[ZIGZAG[i]] = pq ? u16(q) : data[q];
            q += pq ? 2 : 1;
          }
          qt[id] = t;
        }
        break;
      }
      case 0xc4: {
        let q = seg;
        while (q < end) {
          const tc = data[q] >> 4;
          const id = data[q] & 15;
          const counts = data.subarray(q + 1, q + 17);
          let total = 0;
          for (let i = 0; i < 16; i++) total += counts[i];
          const syms = data.subarray(q + 17, q + 17 + total);
          (tc ? acT : dcT)[id] = buildHuffman(counts, syms);
          q += 17 + total;
        }
        break;
      }
      case 0xdd:
        restartInterval = u16(seg);
        break;
      case 0xc0:
      case 0xc1:
      case 0xc2: {
        const h = u16(seg + 1);
        const w = u16(seg + 3);
        const nc = data[seg + 5];
        const comps = [];
        for (let i = 0; i < nc; i++) {
          const o = seg + 6 + i * 3;
          comps.push({ id: data[o], hs: data[o + 1] >> 4 || 1, vs: data[o + 1] & 15 || 1, tq: data[o + 2] });
        }
        frame = { w, h, comps, progressive: m === 0xc2 };
        prepareFrame(frame);
        break;
      }
      case 0xc3: case 0xc5: case 0xc6: case 0xc7: case 0xc9: case 0xca: case 0xcb: case 0xcd: case 0xce: case 0xcf:
        throw new Error('JPEG: variante no soportada (sin pérdida, jerárquico o aritmético)');
      case 0xda: {
        if (!frame) throw new Error('JPEG: escaneo sin cuadro');
        const ns = data[seg];
        const sc = [];
        for (let i = 0; i < ns; i++) {
          const cid = data[seg + 1 + i * 2];
          const tb = data[seg + 2 + i * 2];
          const c = frame.comps.find((x) => x.id === cid);
          if (!c) throw new Error('JPEG: componente desconocida');
          c.dcT = dcT[tb >> 4];
          c.acT = acT[tb & 15];
          sc.push(c);
        }
        const o = seg + 1 + ns * 2;
        const Ss = data[o];
        const Se = data[o + 1];
        const Ah = data[o + 2] >> 4;
        const Al = data[o + 2] & 15;
        p = decodeScan(data, end, frame, sc, restartInterval, Ss, Se, Ah, Al);
        continue;
      }
      default:
    }
    p = end;
  }
  if (!frame) throw new Error('JPEG: sin cuadro');
  for (const c of frame.comps) if (!qt[c.tq]) throw new Error('JPEG: falta la tabla de cuantización');
  return { ...output(frame, qt, adobe, jfif), adobe };
}

function prepareFrame(f) {
  f.hmax = Math.max(...f.comps.map((c) => c.hs));
  f.vmax = Math.max(...f.comps.map((c) => c.vs));
  f.mcusX = Math.ceil(f.w / (8 * f.hmax));
  f.mcusY = Math.ceil(f.h / (8 * f.vmax));
  for (const c of f.comps) {
    c.bw = Math.ceil((Math.ceil((f.w * c.hs) / f.hmax)) / 8); // bloques útiles por fila
    c.bh = Math.ceil((Math.ceil((f.h * c.vs) / f.vmax)) / 8);
    c.bpl = f.mcusX * c.hs; // bloques por fila con relleno de MCU
    c.bpc = f.mcusY * c.vs;
    c.coef = new Int16Array(c.bpl * c.bpc * 64);
    c.pred = 0;
  }
  f.eobrun = 0;
}

/** Decodifica un escaneo; devuelve la posición después de sus datos. */
function decodeScan(data, start, f, sc, ri, Ss, Se, Ah, Al) {
  const br = new BitReader(data, start);
  for (const c of sc) c.pred = 0;
  f.eobrun = 0;
  let blockFn;
  if (!f.progressive) blockFn = baseline;
  else if (Ss === 0) blockFn = Ah ? dcRefine : dcFirst;
  else blockFn = Ah ? acRefine : acFirst;
  const single = sc.length === 1;
  const total = single ? sc[0].bw * sc[0].bh : f.mcusX * f.mcusY;
  let n = 0;
  while (n < total) {
    const todo = ri ? Math.min(ri, total - n) : total;
    for (let i = 0; i < todo; i++, n++) {
      if (single) {
        const c = sc[0];
        const row = (n / c.bw) | 0;
        const col = n % c.bw;
        blockFn(br, c, (row * c.bpl + col) * 64, Ss, Se, Al, f);
      } else {
        const my = (n / f.mcusX) | 0;
        const mx = n % f.mcusX;
        for (const c of sc) {
          for (let v = 0; v < c.vs; v++) {
            for (let h = 0; h < c.hs; h++) {
              const row = my * c.vs + v;
              const col = mx * c.hs + h;
              blockFn(br, c, (row * c.bpl + col) * 64, Ss, Se, Al, f);
            }
          }
        }
      }
    }
    if (n < total) {
      br.restart();
      for (const c of sc) c.pred = 0;
      f.eobrun = 0;
    }
  }
  // al siguiente marcador
  let q = br.p;
  while (q < data.length - 1 && !(data[q] === 0xff && data[q + 1] !== 0 && !(data[q + 1] >= 0xd0 && data[q + 1] <= 0xd7))) q++;
  return q;
}

function baseline(br, c, off) {
  const coef = c.coef;
  const t = br.decode(c.dcT);
  c.pred += br.receiveExtend(t);
  coef[off] = c.pred;
  for (let k = 1; k < 64; ) {
    const rs = br.decode(c.acT);
    const s = rs & 15;
    const r = rs >> 4;
    if (!s) {
      if (r !== 15) break;
      k += 16;
      continue;
    }
    k += r;
    if (k > 63) break;
    coef[off + ZIGZAG[k]] = br.receiveExtend(s);
    k++;
  }
}

function dcFirst(br, c, off, Ss, Se, Al) {
  const t = br.decode(c.dcT);
  c.pred += br.receiveExtend(t);
  c.coef[off] = c.pred << Al;
}

function dcRefine(br, c, off, Ss, Se, Al) {
  if (br.bit()) c.coef[off] |= 1 << Al;
}

function acFirst(br, c, off, Ss, Se, Al, f) {
  if (f.eobrun > 0) {
    f.eobrun--;
    return;
  }
  const coef = c.coef;
  for (let k = Ss; k <= Se; ) {
    const rs = br.decode(c.acT);
    const s = rs & 15;
    const r = rs >> 4;
    if (!s) {
      if (r < 15) {
        f.eobrun = (1 << r) - 1 + br.bits(r);
        break;
      }
      k += 16;
      continue;
    }
    k += r;
    if (k > 63) break;
    coef[off + ZIGZAG[k]] = br.receiveExtend(s) * (1 << Al);
    k++;
  }
}

function acRefine(br, c, off, Ss, Se, Al, f) {
  const coef = c.coef;
  const p1 = 1 << Al;
  const m1 = -1 << Al;
  let k = Ss;
  const refine = (z) => {
    if (br.bit() && (coef[z] & p1) === 0) coef[z] += coef[z] >= 0 ? p1 : m1;
  };
  if (f.eobrun <= 0) {
    for (; k <= Se; ) {
      const rs = br.decode(c.acT);
      const s = rs & 15;
      let r = rs >> 4;
      let val = 0;
      if (!s) {
        if (r < 15) {
          f.eobrun = (1 << r) + br.bits(r);
          break;
        }
        // ZRL: 16 ceros (los no nulos en el camino solo se refinan)
      } else {
        val = br.bit() ? p1 : m1;
      }
      while (k <= Se) {
        const z = off + ZIGZAG[k];
        if (coef[z] !== 0) refine(z);
        else {
          if (r === 0) {
            if (val) coef[z] = val;
            k++;
            break;
          }
          r--;
        }
        k++;
      }
    }
  }
  if (f.eobrun > 0) {
    for (; k <= Se; k++) {
      const z = off + ZIGZAG[k];
      if (coef[z] !== 0) refine(z);
    }
    f.eobrun--;
  }
}

/** Coeficientes → planos → muestras intercaladas, con submuestreo y transformación de color. */
function output(f, qt, adobe, jfif) {
  const { w, h, comps } = f;
  const blk = new Float64Array(64);
  const planes = comps.map((c) => {
    const pw = c.bpl * 8;
    const plane = new Uint8Array(pw * c.bpc * 8);
    const q = qt[c.tq];
    for (let by = 0; by < c.bpc; by++) {
      for (let bx = 0; bx < c.bpl; bx++) {
        const off = (by * c.bpl + bx) * 64;
        for (let i = 0; i < 64; i++) blk[i] = c.coef[off + i] * q[i];
        idct(blk, plane, by * 8 * pw + bx * 8, pw);
      }
    }
    c.coef = null;
    return { plane, pw, sx: c.hs / f.hmax, sy: c.vs / f.vmax };
  });
  const n = comps.length;
  const out = new Uint8Array(w * h * n);
  for (let ci = 0; ci < n; ci++) {
    const { plane, pw, sx, sy } = planes[ci];
    const xs = new Int32Array(w);
    for (let x = 0; x < w; x++) xs[x] = Math.floor(x * sx);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y * sy) * pw;
      for (let x = 0, k = y * w * n + ci; x < w; x++, k += n) out[k] = plane[row + xs[x]];
    }
  }
  // transformación de color (como libjpeg / pdf.js)
  let transform = false;
  if (n === 3) {
    const ids = comps.map((c) => c.id);
    transform = adobe ? adobe.transform !== 0 : !(ids[0] === 82 && ids[1] === 71 && ids[2] === 66); // 'R','G','B' sin transformar
    if (!adobe && !jfif && ids[0] === 82) transform = false;
  } else if (n === 4) transform = !!adobe && adobe.transform === 2;
  if (transform) {
    const c255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
    for (let i = 0; i < out.length; i += n) {
      const Y = out[i];
      const cb = out[i + 1] - 128;
      const cr = out[i + 2] - 128;
      const R = c255(Y + 1.402 * cr);
      const G = c255(Y - 0.344136 * cb - 0.714136 * cr);
      const B = c255(Y + 1.772 * cb);
      if (n === 3) {
        out[i] = R;
        out[i + 1] = G;
        out[i + 2] = B;
      } else {
        // YCCK → CMYK: libjpeg da C = 255 − R, etc.; K queda igual
        out[i] = 255 - R;
        out[i + 1] = 255 - G;
        out[i + 2] = 255 - B;
      }
    }
  }
  return { w, h, n, data: out };
}

/** Lo básico del encabezado sin decodificar: { w, h, n, adobe } o null. */
export function jpegInfo(data) {
  let p = 2;
  let adobe = null;
  while (p < data.length - 9) {
    if (data[p] !== 0xff) {
      p++;
      continue;
    }
    const m = data[p + 1];
    const len = (data[p + 2] << 8) | data[p + 3];
    if (m === 0xee && data[p + 4] === 0x41) adobe = { transform: data[p + 15] };
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (data[p + 5] << 8) | data[p + 6], w: (data[p + 7] << 8) | data[p + 8], n: data[p + 9], adobe };
    if (m === 0xda) return null;
    p += 2 + len;
  }
  return null;
}
