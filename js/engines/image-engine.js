/* ========== งานภาพ: บีบอัดและสแกนเอกสาร ==========
 * ใช้ได้ทั้งบนหน้าหลักและใน Web Worker ไม่พึ่งไลบรารีภายนอก
 * - jpeg():   ตัวเข้ารหัส JPEG แบบ progressive ตาราง Huffman คำนวณจากภาพจริง
 * - jbig2():  ภาพขาวดำ 1 บิตแบบไม่เสียรายละเอียด (generic region ไม่มีการแทนตัวอักษรที่คล้ายกัน)
 * - layers(): แยกหน้าเอกสารเป็น "ตัวหนังสือคม" กับ "พื้นหลังเบา" (แบบ MRC)
 * - findPage() / warp() / clean(): หาขอบกระดาษ ดัดให้ตรง ลบเงา
 * ภาพดิบ = { data, w, h, n } n = จำนวนช่องต่อจุด (1, 3 หรือ 4) */
const createPageImage = () => {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------- JPEG ----------
  const ZZ = new Uint8Array([
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56,
    57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
  ]);
  // N. Robidoux's table: keeps low and middle detail better than the one in the JPEG annex at the same size
  const QBASE = [
    16, 16, 16, 18, 25, 37, 56, 85, 16, 17, 20, 27, 34, 40, 53, 75, 16, 20, 24, 31, 43, 62, 91, 135, 18, 27, 31, 40, 53, 74, 106, 156, 25,
    34, 43, 53, 69, 94, 131, 189, 37, 40, 62, 74, 94, 124, 169, 238, 56, 53, 91, 106, 131, 169, 226, 311, 85, 75, 135, 156, 189, 238, 311,
    418,
  ];
  function quantTable(quality) {
    const s = quality < 50 ? 5000 / quality : 200 - 2 * quality;
    return QBASE.map((v) => clamp(Math.floor((v * s + 50) / 100), 1, 255));
  }
  // Coefficients of one plane, in zig-zag order, 64 per block. Block counts are those of the padded (whole MCU) plane.
  function planeBlocks(p, w, h, bw, bh, q) {
    const out = new Int16Array(bw * bh * 64),
      aan = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379],
      div = new Float64Array(64),
      t = new Float64Array(64);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) div[r * 8 + c] = 1 / (q[r * 8 + c] * aan[r] * aan[c] * 8);
    const pass = (o, s) => {
      // Arai, Agui & Nakajima
      const a0 = t[o] + t[o + 7 * s],
        a7 = t[o] - t[o + 7 * s],
        a1 = t[o + s] + t[o + 6 * s],
        a6 = t[o + s] - t[o + 6 * s],
        a2 = t[o + 2 * s] + t[o + 5 * s],
        a5 = t[o + 2 * s] - t[o + 5 * s],
        a3 = t[o + 3 * s] + t[o + 4 * s],
        a4 = t[o + 3 * s] - t[o + 4 * s];
      let b0 = a0 + a3,
        b3 = a0 - a3,
        b1 = a1 + a2,
        b2 = a1 - a2;
      t[o] = b0 + b1;
      t[o + 4 * s] = b0 - b1;
      const z1 = (b2 + b3) * 0.707106781;
      t[o + 2 * s] = b3 + z1;
      t[o + 6 * s] = b3 - z1;
      b0 = a4 + a5;
      b1 = a5 + a6;
      b2 = a6 + a7;
      const z5 = (b0 - b2) * 0.382683433,
        z2 = 0.5411961 * b0 + z5,
        z4 = 1.306562965 * b2 + z5,
        z3 = b1 * 0.707106781,
        z11 = a7 + z3,
        z13 = a7 - z3;
      t[o + 5 * s] = z13 + z2;
      t[o + 3 * s] = z13 - z2;
      t[o + s] = z11 + z4;
      t[o + 7 * s] = z11 - z4;
    };
    let k = 0;
    for (let by = 0; by < bh; by++)
      for (let bx = 0; bx < bw; bx++, k += 64) {
        for (let y = 0; y < 8; y++) {
          const row = Math.min(h - 1, by * 8 + y) * w;
          for (let x = 0; x < 8; x++) t[y * 8 + x] = p[row + Math.min(w - 1, bx * 8 + x)] - 128;
        }
        for (let y = 0; y < 8; y++) pass(y * 8, 1);
        for (let x = 0; x < 8; x++) pass(x, 8);
        let last = 0;
        for (let z = 0; z < 64; z++) {
          const i = ZZ[z],
            v = t[i] * div[i],
            a = v < 0 ? -v : v;
          // rounding leans towards zero for the higher frequencies: hardly visible, a good deal smaller
          const m = z === 0 ? (a + 0.5) | 0 : z < 6 ? (a + 0.46) | 0 : (a + 0.4) | 0;
          if (m) {
            out[k + z] = v < 0 ? -m : m;
            if (z) last = z;
          }
        }
        // a lone last 1 far out costs many bits and shows as ringing
        while (last > 9) {
          const v = out[k + last];
          if (v !== 1 && v !== -1) break;
          let gap = 0;
          for (let z = last - 1; z > 0 && !out[k + z]; z--) gap++;
          if (gap < 6) break;
          out[k + last] = 0;
          last -= gap + 1;
        }
      }
    return out;
  }
  function huffman(freq) {
    // JPEG annex K.2: code lengths of at most 16 bits
    const f = new Float64Array(257),
      size = new Int32Array(257),
      other = new Int32Array(257).fill(-1);
    for (let i = 0; i < 256; i++) f[i] = freq[i];
    f[256] = 1;
    for (;;) {
      let a = -1,
        b = -1;
      for (let i = 0; i <= 256; i++) if (f[i] && (a < 0 || f[i] <= f[a])) a = i;
      for (let i = 0; i <= 256; i++) if (f[i] && i !== a && (b < 0 || f[i] <= f[b])) b = i;
      if (b < 0) break;
      f[a] += f[b];
      f[b] = 0;
      for (size[a]++; other[a] >= 0;) {
        a = other[a];
        size[a]++;
      }
      other[a] = b;
      for (size[b]++; other[b] >= 0;) {
        b = other[b];
        size[b]++;
      }
    }
    const bits = new Int32Array(300);
    for (let i = 0; i <= 256; i++) if (size[i]) bits[size[i]]++;
    for (let i = 299; i > 16; i--)
      while (bits[i] > 0) {
        let j = i - 2;
        while (!bits[j]) j--;
        bits[i] -= 2;
        bits[i - 1]++;
        bits[j + 1] += 2;
        bits[j]--;
      }
    let top = 16;
    while (!bits[top]) top--;
    bits[top]--;
    const vals = [];
    for (let i = 1; i < 300; i++) for (let j = 0; j < 256; j++) if (size[j] === i) vals.push(j);
    const code = new Uint32Array(256),
      len = new Uint8Array(256);
    for (let l = 1, k = 0, c = 0; l <= 16; l++, c <<= 1)
      for (let i = 0; i < bits[l]; i++, k++, c++) {
        code[vals[k]] = c;
        len[vals[k]] = l;
      }
    return { bits: Array.from(bits.slice(1, 17)), vals, code, len };
  }
  class Bytes {
    constructor(n) {
      this.b = new Uint8Array(n || 65536);
      this.n = 0;
      this.acc = 0;
      this.cnt = 0;
    }
    room(k) {
      if (this.n + k > this.b.length) {
        const c = new Uint8Array(Math.max(this.b.length * 2, this.n + k));
        c.set(this.b);
        this.b = c;
      }
    }
    put(...v) {
      this.room(v.length);
      for (const x of v) this.b[this.n++] = x;
    }
    u16(v) {
      this.put((v >> 8) & 255, v & 255);
    }
    u32(v) {
      this.put(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    }
    add(a) {
      this.room(a.length);
      this.b.set(a, this.n);
      this.n += a.length;
    }
    bits(v, len) {
      // entropy-coded JPEG data, with 0xFF stuffing
      this.acc = (this.acc << len) | v;
      this.cnt += len;
      if (this.n + 8 > this.b.length) this.room(8);
      while (this.cnt >= 8) {
        const x = (this.acc >>> (this.cnt - 8)) & 255;
        this.b[this.n++] = x;
        if (x === 255) this.b[this.n++] = 0;
        this.cnt -= 8;
      }
      this.acc &= (1 << this.cnt) - 1;
    }
    flushBits() {
      if (this.cnt) this.bits((1 << (8 - this.cnt)) - 1, 8 - this.cnt);
      this.acc = this.cnt = 0;
    }
    done() {
      return this.b.slice(0, this.n);
    }
  }
  const bitLen = (v) => 32 - Math.clz32(v);
  // comps: [{ id, blocks, bw, bh, cw, ch, hs, vs, tq }]
  const JFIF = [255, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  function writeJpeg(w, h, comps, tables, head = JFIF) {
    const o = new Bytes(Math.max(4096, (w * h) >> 3)),
      H = Math.max(...comps.map((c) => c.hs)),
      V = Math.max(...comps.map((c) => c.vs));
    o.put(255, 0xd8);
    o.add(head);
    tables.forEach((q, i) => {
      o.put(255, 0xdb);
      o.u16(67);
      o.put(i);
      for (let z = 0; z < 64; z++) o.put(q[ZZ[z]]);
    });
    o.put(255, 0xc2);
    o.u16(8 + 3 * comps.length);
    o.put(8);
    o.u16(h);
    o.u16(w);
    o.put(comps.length);
    for (const c of comps) o.put(c.id, (c.hs << 4) | c.vs, c.tq);
    let sym = new Uint8Array(1 << 16),
      ext = new Int32Array(1 << 16),
      num = new Uint8Array(1 << 16),
      tab = new Uint8Array(1 << 16),
      n = 0;
    const token = (s, v, l, t) => {
      if (n === sym.length) {
        const g = (A, a) => {
          const b = new A(a.length * 2);
          b.set(a);
          return b;
        };
        sym = g(Uint8Array, sym);
        ext = g(Int32Array, ext);
        num = g(Uint8Array, num);
        tab = g(Uint8Array, tab);
      }
      sym[n] = s;
      ext[n] = v;
      num[n] = l;
      tab[n++] = t;
    };
    const scan = (list, ss, se, cls) => {
      const freq = [new Uint32Array(256), new Uint32Array(256)],
        used = [false, false];
      for (let i = 0; i < n; i++) {
        freq[tab[i]][sym[i]]++;
        used[tab[i]] = true;
      }
      const ht = freq.map((f, i) => (used[i] ? huffman(f) : null));
      ht.forEach((t, i) => {
        if (!t) return;
        o.put(255, 0xc4);
        o.u16(19 + t.vals.length);
        o.put((cls << 4) | i, ...t.bits, ...t.vals);
      });
      o.put(255, 0xda);
      o.u16(6 + 2 * list.length);
      o.put(list.length);
      for (const c of list) o.put(c.id, cls ? 0 : (c.tq ? 1 : 0) << 4);
      o.put(ss, se, 0);
      for (let i = 0; i < n; i++) {
        const t = ht[tab[i]];
        o.bits(t.code[sym[i]], t.len[sym[i]]);
        if (num[i]) o.bits(ext[i], num[i]);
      }
      o.flushBits();
      n = 0;
    };
    // DC of every component, then the AC bands one component at a time (blank blocks collapse into runs)
    const pred = comps.map(() => 0),
      mx = Math.ceil(w / (8 * H)),
      my = Math.ceil(h / (8 * V));
    for (let y = 0; y < my; y++)
      for (let x = 0; x < mx; x++)
        comps.forEach((c, ci) => {
          for (let v = 0; v < c.vs; v++)
            for (let u = 0; u < c.hs; u++) {
              const dc = c.blocks[((y * c.vs + v) * c.bw + x * c.hs + u) * 64],
                d = dc - pred[ci];
              pred[ci] = dc;
              const l = bitLen(Math.abs(d));
              token(l, d < 0 ? d + (1 << l) - 1 : d, l, c.tq ? 1 : 0);
            }
        });
    scan(comps, 0, 0, 0);
    for (const c of comps)
      for (const [ss, se] of c.tq
        ? [[1, 63]]
        : [
            [1, 5],
            [6, 63],
          ]) {
        const nx = Math.ceil(c.cw / 8),
          ny = Math.ceil(c.ch / 8),
          B = c.blocks;
        let run = 0;
        const flush = () => {
          if (!run) return;
          const l = bitLen(run) - 1;
          token(l << 4, run - (1 << l), l, 0);
          run = 0;
        };
        for (let y = 0; y < ny; y++)
          for (let x = 0; x < nx; x++) {
            const k = (y * c.bw + x) * 64;
            let r = 0;
            for (let z = ss; z <= se; z++) {
              const v = B[k + z];
              if (!v) {
                r++;
                continue;
              }
              flush();
              while (r > 15) {
                token(0xf0, 0, 0, 0);
                r -= 16;
              }
              const l = bitLen(v < 0 ? -v : v);
              token((r << 4) | l, v < 0 ? v + (1 << l) - 1 : v, l, 0);
              r = 0;
            }
            if (r && ++run === 0x7fff) flush();
          }
        flush();
        scan([c], ss, se, 1);
      }
    o.put(255, 0xd9);
    return o.done();
  }
  // im: raw image. gray: write one channel only. full: no chroma subsampling.
  // Logos, stamps and charts have thin strokes of strong colour, which halving the colour planes would wash out. Photos hardly ever do.
  function vivid(im) {
    const { data, w, h, n } = im;
    let hit = 0,
      all = 0;
    if (n < 3) return false;
    for (let y = 0; y + 1 < h; y += 2)
      for (let x = 0; x + 1 < w; x += 2) {
        const p = (y * w + x) * n,
          q = p + w * n,
          u = (i) => data[i] - data[i + 1],
          v = (i) => data[i + 2] - data[i + 1],
          a = u(p),
          b = u(p + n),
          c = u(q),
          d = u(q + n),
          e = v(p),
          f = v(p + n),
          g = v(q),
          i = v(q + n);
        all++;
        if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > 56 || Math.max(e, f, g, i) - Math.min(e, f, g, i) > 56) hit++;
      }
    return hit > 0.012 * all;
  }
  function jpeg(im, quality, { gray = im.n === 1, full = quality >= 86 || (!gray && vivid(im)) } = {}) {
    const { data, w, h, n } = im,
      N = w * h,
      q = quantTable(quality),
      Y = new Uint8ClampedArray(N);
    if (n === 1) Y.set(data);
    else for (let i = 0, p = 0; i < N; i++, p += n) Y[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    const s = gray || full ? 1 : 2,
      mcu = 8 * s,
      bw = Math.ceil(w / mcu) * s,
      bh = Math.ceil(h / mcu) * s,
      comps = [{ id: 1, blocks: planeBlocks(Y, w, h, bw, bh, q), bw, bh, cw: w, ch: h, hs: s, vs: s, tq: 0 }];
    if (gray) return writeJpeg(w, h, comps, [q]);
    const cw = Math.ceil(w / s),
      ch = Math.ceil(h / s),
      cb = new Uint8ClampedArray(cw * ch),
      cr = new Uint8ClampedArray(cw * ch);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) {
        let r = 0,
          g = 0,
          b = 0,
          m = 0;
        for (let v = 0; v < s; v++) {
          const yy = y * s + v;
          if (yy >= h) break;
          for (let u = 0; u < s; u++) {
            const xx = x * s + u;
            if (xx >= w) break;
            const p = (yy * w + xx) * n;
            r += data[p];
            g += data[p + 1];
            b += data[p + 2];
            m++;
          }
        }
        const i = y * cw + x;
        r /= m;
        g /= m;
        b /= m;
        cb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        cr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
    const qc = quantTable(Math.max(20, quality - (full ? 0 : 4))),
      cbw = Math.ceil(w / mcu),
      cbh = Math.ceil(h / mcu);
    [cb, cr].forEach((p, i) =>
      comps.push({ id: i + 2, blocks: planeBlocks(p, cw, ch, cbw, cbh, qc), bw: cbw, bh: cbh, cw, ch, hs: 1, vs: 1, tq: 1 }),
    );
    return writeJpeg(w, h, comps, [q, qc]);
  }

  // ---------- JBIG2 (1 บิต ไม่เสียรายละเอียด) ----------
  const QE = [
    [0x5601, 1, 1, 1],
    [0x3401, 2, 6, 0],
    [0x1801, 3, 9, 0],
    [0x0ac1, 4, 12, 0],
    [0x0521, 5, 29, 0],
    [0x0221, 38, 33, 0],
    [0x5601, 7, 6, 1],
    [0x5401, 8, 14, 0],
    [0x4801, 9, 14, 0],
    [0x3801, 10, 14, 0],
    [0x3001, 11, 17, 0],
    [0x2401, 12, 18, 0],
    [0x1c01, 13, 20, 0],
    [0x1601, 29, 21, 0],
    [0x5601, 15, 14, 1],
    [0x5401, 16, 14, 0],
    [0x5101, 17, 15, 0],
    [0x4801, 18, 16, 0],
    [0x3801, 19, 17, 0],
    [0x3401, 20, 18, 0],
    [0x3001, 21, 19, 0],
    [0x2801, 22, 19, 0],
    [0x2401, 23, 20, 0],
    [0x2201, 24, 21, 0],
    [0x1c01, 25, 22, 0],
    [0x1801, 26, 23, 0],
    [0x1601, 27, 24, 0],
    [0x1401, 28, 25, 0],
    [0x1201, 29, 26, 0],
    [0x1101, 30, 27, 0],
    [0x0ac1, 31, 28, 0],
    [0x09c1, 32, 29, 0],
    [0x08a1, 33, 30, 0],
    [0x0521, 34, 31, 0],
    [0x0441, 35, 32, 0],
    [0x02a1, 36, 33, 0],
    [0x0221, 37, 34, 0],
    [0x0141, 38, 35, 0],
    [0x0111, 39, 36, 0],
    [0x0085, 40, 37, 0],
    [0x0049, 41, 38, 0],
    [0x0025, 42, 39, 0],
    [0x0015, 43, 40, 0],
    [0x0009, 44, 41, 0],
    [0x0005, 45, 42, 0],
    [0x0001, 45, 43, 0],
    [0x5601, 46, 46, 0],
  ];
  const Qe = Uint16Array.from(QE, (q) => q[0]),
    NM = Uint8Array.from(QE, (q) => q[1]),
    NL = Uint8Array.from(QE, (q) => q[2]),
    SW = Uint8Array.from(QE, (q) => q[3]);
  function arithmetic() {
    // MQ coder, annex E
    let A = 0x8000,
      C = 0,
      CT = 12,
      B = 0,
      first = true;
    const out = new Bytes(1 << 15),
      I = new Uint8Array(65536),
      M = new Uint8Array(65536);
    const byte = () => {
      const emit = () => {
        if (first) first = false;
        else {
          out.room(1);
          out.b[out.n++] = B;
        }
      };
      if (B === 0xff && !first) {
        emit();
        B = C >>> 20;
        C &= 0xfffff;
        CT = 7;
        return;
      }
      if (C >= 0x8000000) {
        B++;
        if (B === 0xff) {
          C &= 0x7ffffff;
          emit();
          B = C >>> 20;
          C &= 0xfffff;
          CT = 7;
          return;
        }
      }
      emit();
      B = (C >>> 19) & 0xff;
      C &= 0x7ffff;
      CT = 8;
    };
    return {
      code(cx, d) {
        const i = I[cx],
          q = Qe[i];
        A -= q;
        if (d === M[cx]) {
          if (A & 0x8000) {
            C += q;
            return;
          }
          if (A < q) A = q;
          else C += q;
          I[cx] = NM[i];
        } else {
          if (A < q) C += q;
          else A = q;
          if (SW[i]) M[cx] ^= 1;
          I[cx] = NL[i];
        }
        do {
          A <<= 1;
          C = C * 2;
          if (--CT === 0) byte();
        } while (!(A & 0x8000));
      },
      done() {
        const t = C + A;
        C = C - (C % 65536) + 65535;
        if (C >= t) C -= 0x8000;
        C = C * Math.pow(2, CT);
        byte();
        C = C * Math.pow(2, CT);
        byte();
        out.put(B);
        if (B !== 0xff) out.put(0xff);
        out.put(0xac);
        return out.done();
      },
    };
  }
  // bits: one byte per pixel, 1 = black
  function jbig2(bits, w, h) {
    const mq = arithmetic(),
      P = w + 8,
      row = [new Uint8Array(P + 8), new Uint8Array(P + 8), new Uint8Array(P + 8)];
    let a = row[0],
      b = row[1],
      c = row[2],
      ltp = 0; // rows y-2, y-1, y with 4 blank pixels on either side
    for (let y = 0; y < h; y++) {
      c.fill(0);
      c.set(bits.subarray(y * w, (y + 1) * w), 4);
      let same = 1;
      for (let x = 4; x < w + 4; x++)
        if (c[x] !== b[x]) {
          same = 0;
          break;
        }
      mq.code(0x9b25, same ^ ltp);
      ltp = same;
      if (!same) {
        let r2 = (a[4] << 1) | a[5],
          r1 = (b[4] << 2) | (b[5] << 1) | b[6],
          r0 = 0;
        for (let x = 4; x < w + 4; x++) {
          r2 = ((r2 << 1) | a[x + 2]) & 31;
          r1 = ((r1 << 1) | b[x + 3]) & 127;
          const d = c[x];
          mq.code((r2 << 11) | (r1 << 4) | r0, d);
          r0 = ((r0 << 1) | d) & 15;
        }
      }
      const t = a;
      a = b;
      b = c;
      c = t;
    }
    const data = mq.done(),
      o = new Bytes(data.length + 80),
      seg = (no, type, len) => {
        o.u32(no);
        o.put(type, 0, 1);
        o.u32(len);
      };
    seg(0, 48, 19);
    o.u32(w);
    o.u32(h);
    o.u32(0);
    o.u32(0);
    o.put(1, 0, 0);
    seg(1, 38, 26 + data.length);
    o.u32(w);
    o.u32(h);
    o.u32(0);
    o.u32(0);
    o.put(0, 8, 3, 255, 253, 255, 2, 254, 254, 254);
    o.add(data);
    return o.done();
  }

  // ---------- เครื่องมือภาพทั่วไป ----------
  const plans = (w, h, W, H) => {
    const plan = (from, to) => {
      // weights per output sample
      const k = from / to,
        wide = Math.max(1, k),
        at = [],
        first = new Int32Array(to),
        size = new Int32Array(to),
        off = new Int32Array(to);
      for (let i = 0, m = 0; i < to; i++) {
        const c = (i + 0.5) * k - 0.5,
          r = k > 1 ? 0.5 * wide + 0.5 : 2,
          a = Math.ceil(c - r + 1e-6),
          b = Math.floor(c + r - 1e-6),
          ws = [];
        for (let j = a; j <= b; j++) {
          let v;
          if (k > 1) v = Math.min(j + 0.5, c + wide / 2) - Math.max(j - 0.5, c - wide / 2);
          else {
            const t = Math.abs(j - c);
            v = t < 1 ? 1.5 * t * t * t - 2.5 * t * t + 1 : t < 2 ? -0.5 * t * t * t + 2.5 * t * t - 4 * t + 2 : 0;
          }
          ws.push(k > 1 ? Math.max(0, v) : v);
        }
        const s = ws.reduce((x, y) => x + y, 0);
        first[i] = a;
        size[i] = ws.length;
        off[i] = m;
        m += ws.length;
        ws.forEach((v) => at.push(v / s));
      }
      return { first, size, off, at: Float32Array.from(at) };
    };
    return { px: plan(w, W), py: plan(h, H) };
  };
  // Area average when shrinking, bicubic when enlarging.
  // alpha (0-255 per pixel): only what can be seen counts, and what cannot takes the colour of what is next to it.
  function resize(im, W, H, alpha) {
    const { data, w, h, n } = im;
    if (W === w && H === h && !alpha) return im;
    if (alpha) return seen(im, W, H, alpha);
    const { px, py } = plans(w, h, W, H),
      mid = new Float32Array(W * h * n),
      out = new Uint8ClampedArray(W * H * n);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < W; x++) {
        const f = px.first[x],
          s = px.size[x],
          o = px.off[x],
          q = (y * W + x) * n;
        for (let c = 0; c < n; c++) {
          let v = 0;
          for (let j = 0; j < s; j++) v += data[(y * w + (f + j < 0 ? 0 : f + j >= w ? w - 1 : f + j)) * n + c] * px.at[o + j];
          mid[q + c] = v;
        }
      }
    const line = new Float32Array(W * n);
    for (let y = 0; y < H; y++) {
      const f = py.first[y],
        s = py.size[y],
        o = py.off[y];
      line.fill(0);
      for (let j = 0; j < s; j++) {
        const r = clamp(f + j, 0, h - 1) * W * n,
          k = py.at[o + j];
        for (let x = 0; x < line.length; x++) line[x] += mid[r + x] * k;
      }
      out.set(line, y * W * n);
    }
    return { data: out, w: W, h: H, n };
  }
  function seen(im, W, H, alpha) {
    // colours of an n-channel picture, weighted by how solid each pixel is; the holes are filled
    const { data, w, h, n } = im,
      c3 = Math.min(3, n),
      N = c3 + 1,
      { px, py } = plans(w, h, W, H),
      mid = new Float32Array(W * h * N),
      sum = new Float32Array(W * H * c3),
      k = new Float32Array(W * H),
      row = new Float32Array(W * N);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < W; x++) {
        const f = px.first[x],
          s = px.size[x],
          o = px.off[x],
          q = (y * W + x) * N;
        for (let j = 0; j < s; j++) {
          const i = y * w + clamp(f + j, 0, w - 1),
            a = alpha[i] * px.at[o + j];
          if (!a) continue;
          for (let c = 0; c < c3; c++) mid[q + c] += data[i * n + c] * a;
          mid[q + c3] += a;
        }
      }
    for (let y = 0; y < H; y++) {
      const f = py.first[y],
        s = py.size[y],
        o = py.off[y];
      row.fill(0);
      for (let j = 0; j < s; j++) {
        const r = clamp(f + j, 0, h - 1) * W * N,
          a = py.at[o + j];
        for (let x = 0; x < row.length; x++) row[x] += mid[r + x] * a;
      }
      for (let x = 0; x < W; x++) {
        const a = row[x * N + c3],
          i = y * W + x;
        if (a > 0.7) {
          k[i] = 1;
          for (let c = 0; c < c3; c++) sum[i * c3 + c] = row[x * N + c] / a;
        }
      }
    }
    fillGaps(sum, k, W, H, c3);
    return { data: Uint8ClampedArray.from(sum), w: W, h: H, n: c3 };
  }
  function luma(im) {
    const { data, w, h, n } = im,
      N = w * h,
      Y = new Uint8ClampedArray(N);
    if (n === 1) {
      Y.set(data);
      return Y;
    }
    for (let i = 0, p = 0; i < N; i++, p += n) Y[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    return Y;
  }
  // mean over a (2r+1) square, for Float32 grids
  function box(a, w, h, r) {
    const t = new Float32Array(w * h),
      o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0;
      const R = y * w;
      for (let x = -r; x <= r; x++) s += a[R + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        t[R + x] = s;
        s += a[R + Math.min(w - 1, x + r + 1)] - a[R + Math.max(0, x - r)];
      }
    }
    const k = 1 / ((2 * r + 1) * (2 * r + 1));
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        o[y * w + x] = s * k;
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
    return o;
  }
  // Fills the cells whose weight is 0 from their neighbours, near ones first. a: Float32 grid with n channels.
  function fillGaps(a, weight, w, h, n) {
    const levels = [{ a, k: weight, w, h }];
    while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
      const p = levels[levels.length - 1],
        W = (p.w + 1) >> 1,
        H = (p.h + 1) >> 1,
        A = new Float32Array(W * H * n),
        K = new Float32Array(W * H);
      for (let y = 0; y < p.h; y++)
        for (let x = 0; x < p.w; x++) {
          const i = y * p.w + x,
            j = (y >> 1) * W + (x >> 1),
            k = p.k[i];
          if (!k) continue;
          K[j] += k;
          for (let c = 0; c < n; c++) A[j * n + c] += p.a[i * n + c] * k;
        }
      for (let j = 0; j < W * H; j++)
        if (K[j]) {
          for (let c = 0; c < n; c++) A[j * n + c] /= K[j];
          K[j] = Math.min(1, K[j]);
        }
      levels.push({ a: A, k: K, w: W, h: H });
    }
    for (let l = levels.length - 2; l >= 0; l--) {
      const p = levels[l],
        q = levels[l + 1];
      for (let y = 0; y < p.h; y++)
        for (let x = 0; x < p.w; x++) {
          const i = y * p.w + x;
          if (p.k[i]) continue;
          const fx = clamp((x + 0.5) / 2 - 0.5, 0, q.w - 1),
            fy = clamp((y + 0.5) / 2 - 0.5, 0, q.h - 1),
            x0 = fx | 0,
            y0 = fy | 0,
            x1 = Math.min(q.w - 1, x0 + 1),
            y1 = Math.min(q.h - 1, y0 + 1),
            ax = fx - x0,
            ay = fy - y0;
          for (let c = 0; c < n; c++)
            p.a[i * n + c] =
              (q.a[(y0 * q.w + x0) * n + c] * (1 - ax) + q.a[(y0 * q.w + x1) * n + c] * ax) * (1 - ay) +
              (q.a[(y1 * q.w + x0) * n + c] * (1 - ax) + q.a[(y1 * q.w + x1) * n + c] * ax) * ay;
        }
    }
    return a;
  }

  // ---------- แยกชั้น: ตัวหนังสือคม + พื้นหลังเบา ----------
  // Value of the k-th share (0..1) of the samples in every cell of a luma plane.
  function cellLevels(Y, w, h, cell, shares) {
    const gw = Math.ceil(w / cell),
      gh = Math.ceil(h / cell),
      out = shares.map(() => new Float32Array(gw * gh)),
      hist = new Uint32Array(256),
      step = cell > 20 ? 2 : 1;
    for (let gy = 0; gy < gh; gy++)
      for (let gx = 0; gx < gw; gx++) {
        hist.fill(0);
        let n = 0;
        for (let y = gy * cell, y1 = Math.min(h, y + cell); y < y1; y += step)
          for (let x = gx * cell, x1 = Math.min(w, x + cell); x < x1; x += step) {
            hist[Y[y * w + x]]++;
            n++;
          }
        shares.forEach((s, k) => {
          let m = 0,
            v = 0;
          const want = s * n;
          while (v < 255 && (m += hist[v]) < want) v++;
          out[k][gy * gw + gx] = v;
        });
      }
    return { gw, gh, at: out };
  }
  function spread(a, w, h, r, op) {
    // max or min over a square
    const o = new Float32Array(a.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = a[y * w + x];
        for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++)
          for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) v = op(v, a[j * w + i]);
        o[y * w + x] = v;
      }
    return o;
  }
  // Calls each(y, row) with the grid interpolated to every pixel of row y.
  function gridRows(g, gw, gh, cell, w, h, each) {
    const row = new Float32Array(w),
      a = new Float32Array(gw);
    for (let y = 0; y < h; y++) {
      const fy = clamp((y + 0.5) / cell - 0.5, 0, gh - 1),
        y0 = fy | 0,
        y1 = Math.min(gh - 1, y0 + 1),
        k = fy - y0;
      for (let i = 0; i < gw; i++) a[i] = g[y0 * gw + i] * (1 - k) + g[y1 * gw + i] * k;
      for (let x = 0; x < w; x++) {
        const fx = clamp((x + 0.5) / cell - 0.5, 0, gw - 1),
          x0 = fx | 0,
          q = fx - x0;
        row[x] = q ? a[x0] * (1 - q) + a[x0 + 1] * q : a[x0];
      }
      each(y, row);
    }
  }
  function noiseOf(Y, w, h) {
    // spread of the grain in flat places
    const hist = new Uint32Array(256);
    let n = 0;
    for (let y = 2; y < h - 2; y += 7)
      for (let x = 2; x < w - 2; x += 5) {
        const i = y * w + x,
          d = Math.abs(2 * Y[i] - Y[i - 1] - Y[i + 1]);
        hist[Math.min(255, d)]++;
        n++;
      }
    let m = 0,
      v = 0;
    while (v < 255 && (m += hist[v]) < 0.4 * n) v++;
    return v / 1.28; // 40th percentile of |2a-b-c|, sigma*sqrt(6)*0.524
  }
  function dropSpecks(bits, w, h, least) {
    const seen = new Uint8Array(w * h),
      stack = [];
    for (let s = 0; s < bits.length; s++) {
      if (!bits[s] || seen[s]) continue;
      stack.length = 0;
      stack.push(s);
      seen[s] = 1;
      const part = [s];
      while (stack.length) {
        const p = stack.pop(),
          x = p % w,
          y = (p / w) | 0;
        for (let j = y ? -1 : 0; j <= (y < h - 1 ? 1 : 0); j++)
          for (let i = x ? -1 : 0; i <= (x < w - 1 ? 1 : 0); i++) {
            const q = p + j * w + i;
            if (bits[q] && !seen[q]) {
              seen[q] = 1;
              stack.push(q);
              if (part.length < least) part.push(q);
            }
          }
      }
      if (part.length < least) for (const p of part) bits[p] = 0;
    }
  }
  // Opens up the small loops and gaps of soft print before it is cut into ink and paper.
  function crisp(Y, w, h, md, amount) {
    const r = Math.max(1, Math.round(md / 100)),
      b = box(box(Float32Array.from(Y), w, h, r), w, h, r),
      out = new Uint8ClampedArray(Y.length);
    for (let i = 0; i < out.length; i++) out[i] = Y[i] + amount * (Y[i] - b[i]);
    return out;
  }
  // Full stops, commas and tone marks lose most of their depth in a soft picture and fall under the main cut, which would
  // turn 48.50 into 4850. They are found by how far they stand out from what is right around them, however pale.
  // Returns 1 for the pixels of such marks. big: 0, or how deep (share of the local contrast) longer marks must be to count too.
  function faintMarks(Y, w, h, md, bits, g, floor, big) {
    const len = Math.max(5, Math.round(md / 20)),
      C = new Uint8Array(Y.length),
      out = new Uint8Array(w * h);
    C.set(Y);
    // closing with a square: brightest over the window, then darkest of those
    for (const vertical of [0, 1])
      for (let l = 1, s; l < len; l += s) {
        s = Math.min(l, len - l);
        if (vertical) {
          const e = (h - s) * w,
            d = s * w;
          for (let i = 0; i < e; i++) if (C[i + d] > C[i]) C[i] = C[i + d];
        } else for (let y = 0; y < h; y++) for (let i = y * w, e = i + w - s; i < e; i++) if (C[i + s] > C[i]) C[i] = C[i + s];
      }
    for (const vertical of [0, 1])
      for (let l = 1, s; l < len; l += s) {
        s = Math.min(l, len - l);
        if (vertical) {
          const d = s * w;
          for (let i = h * w - 1; i >= d; i--) if (C[i - d] < C[i]) C[i] = C[i - d];
        } else for (let y = 0; y < h; y++) for (let e = y * w + s, i = y * w + w - 1; i >= e; i--) if (C[i - s] < C[i]) C[i] = C[i - s];
      }
    for (let i = 0; i < C.length; i++) C[i] = C[i] > Y[i] ? C[i] - Y[i] : 0;
    const r = Math.max(1, Math.round(md / 75)),
      cut = g.contrast.map((v) => (v > 40 ? Math.max(floor, 0.17 * v) : 255));
    gridRows(cut, g.gw, g.gh, g.cell, w, h, (y, row) => {
      if (y < r || y >= h - r) return;
      const R = y * w;
      next: for (let x = r; x < w - r; x++) {
        const v = C[R + x];
        if (v < 8 || v < row[x] || bits[R + x]) continue;
        const v2 = v * 2; // at least half as deep as the deepest spot close by
        for (let d = 1; d <= r; d++)
          if (C[R + x - d] > v2 || C[R + x + d] > v2 || C[R + x - d * w] > v2 || C[R + x + d * w] > v2) continue next;
        for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (C[R + x + j * w + i] > v2) continue next;
        out[R + x] = 1;
      }
    });
    const most = 0.06 * md,
      least = Math.max(4, 9 * (md / 300) * (md / 300)),
      st = [],
      part = [];
    for (let s = 0; s < out.length; s++) {
      if (out[s] !== 1) continue;
      st.length = part.length = 0;
      st.push(s);
      out[s] = 2;
      let x0 = w,
        x1 = 0,
        y0 = h,
        y1 = 0,
        deep = 0;
      while (st.length) {
        const p = st.pop(),
          x = p % w,
          y = (p / w) | 0;
        part.push(p);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (C[p] > deep) deep = C[p];
        for (let j = -w; j <= w; j += w)
          for (let i = -1; i <= 1; i++)
            if (out[p + j + i] === 1) {
              out[p + j + i] = 2;
              st.push(p + j + i);
            }
      }
      const large = Math.max(x1 - x0, y1 - y0) >= most;
      if (
        part.length < least ||
        (large && !(big && deep >= big * g.contrast[Math.min(g.gh - 1, (y0 / g.cell) | 0) * g.gw + Math.min(g.gw - 1, (x0 / g.cell) | 0)]))
      )
        for (const p of part) out[p] = 0;
    }
    for (let i = 0; i < out.length; i++) if (out[i]) out[i] = 1;
    return out;
  }
  // ---------- แยกหน้า: หมึกคม + พื้นหลังเบา ----------
  // Highest or lowest value of a byte plane within r pixels to every side, by doubling the window; downwards four pixels at a time.
  function reach(a, w, h, r, big) {
    const L = 2 * r + 1,
      S = (w + 2 * r + 3) & ~3,
      t = new Uint8Array(S * (h + 2 * r)),
      q = new Uint32Array(t.buffer),
      H = 0x80808080 | 0,
      M = 0x7f7f7f7f,
      n = S >> 2;
    if (!big) t.fill(255);
    for (let y = 0; y < h; y++) {
      const R = (y + r) * S;
      t.set(a.subarray(y * w, y * w + w), R + r);
      for (let l = 1, d; l < L; l += d) {
        d = Math.min(l, L - l);
        const e = R + w + 2 * r - d;
        if (big)
          for (let i = R; i < e; i++) {
            const u = t[i],
              k = t[i + d] - u;
            t[i] = u + (k & ~(k >> 31));
          }
        else
          for (let i = R; i < e; i++) {
            const u = t[i],
              k = t[i + d] - u;
            t[i] = u + (k & (k >> 31));
          }
      }
    }
    for (let l = 1, d; l < L; l += d) {
      d = Math.min(l, L - l);
      const D = d * n;
      for (let i = 0, e = q.length - D; i < e; i++) {
        const u = q[i] | 0,
          v = q[i + D] | 0;
        if (u === v) continue;
        const k = (((((u & ~v) | (~(u ^ v) & ((u | H) - (v & M)))) & H) >>> 7) * 255) | 0;
        q[i] = big ? (u & k) | (v & ~k) : (v & k) | (u & ~k); // k: the bytes in which u is the larger
      }
    }
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) o.set(t.subarray(y * S, y * S + w), y * w);
    return o;
  }
  function soften(a, w, h) {
    // 3 x 3 mean of a byte plane
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const u = Math.max(0, y - 1) * w,
        m = y * w,
        d = Math.min(h - 1, y + 1) * w;
      let p = a[u] + a[m] + a[d],
        q = p;
      for (let x = 0; x < w; x++) {
        const e = Math.min(w - 1, x + 1),
          r = a[u + e] + a[m + e] + a[d + e];
        o[m + x] = ((p + q + r) * 7282 + 32768) >> 16;
        p = q;
        q = r;
      }
    }
    return o;
  }
  /* The marked pixels of a plane as runs, joined into connected parts (diagonal neighbours included).
   * { n runs, at: first run of each row, a, b: from and to of a run, id: its part, parts, area, x0, y0, x1, y1 of each part } ids start at 0 */
  function runsOf(a, w, h) {
    let n = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0, i = y * w, p = 0; x < w; x++, i++) {
        if (a[i] && !p) n++;
        p = a[i];
      }
    const at = new Int32Array(h + 1),
      A = new Int32Array(n),
      B = new Int32Array(n),
      up = new Int32Array(n),
      root = (i) => {
        while (up[i] !== i) {
          up[i] = up[up[i]];
          i = up[i];
        }
        return i;
      };
    let r = 0;
    for (let y = 0; y < h; y++) {
      at[y] = r;
      const R = y * w;
      let p = y ? at[y - 1] : 0;
      const e = at[y];
      for (let x = 0; x < w; x++) {
        if (!a[R + x]) continue;
        const s = x;
        while (x < w && a[R + x]) x++;
        A[r] = s;
        B[r] = x;
        up[r] = r;
        if (y) {
          while (p < e && B[p] < s) p++;
          for (let q = p; q < e && A[q] <= x; q++) {
            const u = root(q),
              v = root(r);
            if (u < v) up[v] = u;
            else if (v < u) up[u] = v;
          }
        }
        r++;
      }
    }
    at[h] = r;
    const id = new Int32Array(n);
    let parts = 0;
    for (let i = 0; i < n; i++) id[i] = up[i] === i ? parts++ : id[root(i)];
    const area = new Uint32Array(parts),
      x0 = new Int32Array(parts).fill(w),
      y0 = new Int32Array(parts).fill(h),
      x1 = new Int32Array(parts),
      y1 = new Int32Array(parts);
    for (let y = 0; y < h; y++)
      for (let i = at[y]; i < at[y + 1]; i++) {
        const c = id[i];
        area[c] += B[i] - A[i];
        if (A[i] < x0[c]) x0[c] = A[i];
        if (B[i] - 1 > x1[c]) x1[c] = B[i] - 1;
        if (y < y0[c]) y0[c] = y;
        if (y > y1[c]) y1[c] = y;
      }
    return { n, at, a: A, b: B, id, parts, area, x0, y0, x1, y1 };
  }
  // Row y of a small picture (im: its size and scale, a: its m planes interleaved) drawn w wide, smoothly.
  function stretch(im, a, m, w, y, row) {
    const f = clamp((y + 0.5) * im.fy - 0.5, 0, im.h - 1),
      y0 = f | 0,
      A = y0 * im.w * m,
      B = Math.min(im.h - 1, y0 + 1) * im.w * m,
      t = f - y0;
    for (let x = 0, j = 0; x < w; x++) {
      const f = clamp((x + 0.5) * im.fx - 0.5, 0, im.w - 1),
        u = f | 0,
        z = f - u,
        U = u * m,
        V = Math.min(im.w - 1, u + 1) * m;
      for (let q = 0; q < m; q++)
        row[j++] = (a[A + U + q] * (1 - z) + a[A + V + q] * z) * (1 - t) + (a[B + U + q] * (1 - z) + a[B + V + q] * z) * t;
    }
  }
  // How soft the scan is: spread of an edge in pixels, from how fast the darkness rises at the sides of strokes.
  function blurOf(D, w, h) {
    const hist = new Uint32Array(64);
    let n = 0;
    for (let y = 1; y < h - 1; y += 3)
      for (let x = 2, i = y * w + 2; x < w - 9; x++, i++) {
        if (D[i] > 12 || D[i + 1] <= D[i]) continue;
        let j = i + 1;
        while (j < i + 8 && D[j + 1] > D[j]) j++;
        const top = D[j];
        if (top < 70 || D[i] > 0.12 * top || D[j + 1] < 0.9 * top) continue;
        const at = (v) => {
          let q = i;
          while (D[q + 1] < v) q++;
          return q + (v - D[q]) / (D[q + 1] - D[q]);
        };
        hist[Math.min(63, Math.round((at(0.75 * top) - at(0.25 * top)) * 16))]++;
        n++;
        x += j - 1 - i;
        i = j - 1;
      }
    if (n < 60) return 0.6;
    let m = 0,
      v = 0;
    while (v < 63 && (m += hist[v]) < 0.4 * n) v++;
    return clamp(v / 16 / 1.35, 0.42, 1.15);
  }
  // The texture of bare paper: how dark its marks usually get, from the quieter tiles of the page.
  function grainOf(D, w, h, cell) {
    const all = [];
    for (let y = 0; y + cell <= h; y += cell)
      for (let x = 0; x + cell <= w; x += cell) {
        let v = 0,
          u = 0;
        for (let j = 0; j < cell; j++)
          for (let i = (y + j) * w + x, e = i + cell; i < e; i++)
            if (D[i] > u) {
              if (D[i] > v) {
                u = v;
                v = D[i];
              } else u = D[i];
            }
        all.push(u);
      }
    const low = all.filter((v) => v < 48).sort((a, b) => a - b);
    return low.length > 0.04 * all.length ? low[(low.length * 0.75) | 0] : 0;
  }
  // How light the sheet itself is, also under wide dark areas: grown from the lightest places over gentle shading only.
  function sheetLevel(P, w, h, mm) {
    const cell = Math.max(4, Math.round(4 * mm)),
      {
        gw,
        gh,
        at: [top],
      } = cellLevels(P, w, h, cell, [0.85]),
      ok = new Float32Array(gw * gh),
      todo = [];
    for (let i = 0; i < top.length; i++)
      if (top[i] >= 238) {
        ok[i] = 1;
        todo.push(i);
      }
    while (todo.length) {
      const i = todo.pop(),
        x = i % gw,
        y = (i / gw) | 0;
      for (const [a, b] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        const j = b * gw + a;
        if (a < 0 || b < 0 || a >= gw || b >= gh || ok[j] || top[j] < 0.93 * top[i] || top[j] < 80) continue;
        ok[j] = 1;
        todo.push(j);
      }
    }
    const Q = Uint8Array.from(P);
    if (!ok.some((v) => v)) return Q;
    const g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = ok[i] ? top[i] : 0;
    fillGaps(g, ok, gw, gh, 1);
    gridRows(g, gw, gh, cell, w, h, (y, row) => {
      for (let x = 0, i = y * w; x < w; x++, i++) if (row[x] > Q[i]) Q[i] = row[x];
    });
    return Q;
  }
  /* Wide dark areas: thick letters, bars, coloured panels. Where one is a flat colour with nothing darker on it, the paper
   * level P is lifted to that of the sheet around it, so it is cut out like any other ink. A panel with print on it is
   * returned as a fill to be painted under the print: { on: which pixels, deep, rgb, D: how dark each pixel is }. On such a panel G and P are
   * told against its own colour, for black print is hardly darker than a strong yellow when both are told against white. */
  function solids(im, L, G, P, Q, w, h, mm) {
    const { data, n } = im,
      S = new Uint8Array(w * h),
      fills = [];
    let some = 0;
    for (let i = 0; i < S.length; i++)
      if (Q[i] - P[i] > 24) {
        S[i] = 1;
        some++;
      }
    if (some < 4 * mm * mm) return fills;
    fills.wide = S;
    const inner = reach(S, w, h, Math.max(2, Math.round(0.35 * mm)), false),
      R = runsOf(S, w, h),
      big = Array.from(R.area, (a) => a >= 3 * mm * mm),
      m = Array.from(big, (b) =>
        b
          ? { i: 0, hist: new Uint32Array(256), lum: new Uint32Array(256), f: 0, r: 0, g: 0, b: 0, d: 0, kind: 0, steps: 0 }
          : { kind: 0, d: 0 },
      ),
      every = (f) => {
        for (let y = 0; y < h; y++) for (let r = R.at[y]; r < R.at[y + 1]; r++) f(R.id[r], y * w + R.a[r], y * w + R.b[r]);
      },
      each = (f) =>
        every((c, a, b) => {
          if (big[c]) f(c, a, b);
        });
    every((c, a, b) => {
      const e = m[c];
      if (!big[c]) {
        for (let i = a; i < b; i++) e.d += Q[i] - G[i];
        return;
      }
      for (let i = a; i < b; i++)
        if (inner[i]) {
          e.i++;
          e.hist[G[i]]++;
          e.lum[L[i]]++;
          if (Math.abs(G[i] - G[i - 1]) + Math.abs(G[i] - G[i - w]) > 9) e.steps++;
        }
    });
    m.forEach((e, c) => {
      // flat: one tone holds most of it, whatever light letters or dark print stand in it
      if (!big[c]) {
        if (e.d > 60 * R.area[c]) e.kind = 1;
        return;
      } // a stroke just too wide to be seen as one
      if (e.i < 0.25 * R.area[c]) return;
      let s = 0,
        u = 0,
        top = 0;
      for (let v = 0; v < 256; v++) {
        s += e.hist[v] - (v > 14 ? e.hist[v - 15] : 0);
        if (s > top) {
          top = s;
          u = v - 7;
        }
      }
      // or a thick letter, its black grainy or smoothly shaded
      if (top < 0.6 * e.i) {
        if (R.area[c] > 100 * mm * mm) return;
        let t = 0,
          near = 0;
        for (u = 0; u < 255 && (t += e.hist[u]) < e.i / 2;) u++;
        for (let v = Math.max(0, u - 20); v <= Math.min(255, u + 20); v++) near += e.hist[v];
        if ((u < 110 && near > 0.75 * e.i) || (R.area[c] < 40 * mm * mm && e.steps < 0.1 * e.i)) {
          e.u = u;
          e.kind = 1;
        }
        return;
      }
      let ink = 0;
      for (let v = 0; v < u - 30; v++) ink += e.hist[v];
      e.u = Math.max(0, u);
      let most = 0,
        black = 0;
      s = 0;
      for (let v = 0; v < 256; v++) {
        s += e.lum[v] - (v > 14 ? e.lum[v - 15] : 0);
        if (s > most) {
          most = s;
          e.v = v - 7;
        }
      }
      for (let v = 0; v < e.v - 45; v++) black += e.lum[v];
      e.kind =
        ((ink > 0.004 * e.i && u > 70) || (black > 0.004 * e.i && e.v > 90 && most > 0.6 * e.i)) &&
        (R.area[c] > 60 * mm * mm || e.steps > 0.1 * e.i)
          ? 2
          : 1;
    });
    each((c, a, b) => {
      const e = m[c];
      if (e.kind)
        for (let i = a; i < b; i++)
          if (inner[i] && Math.abs(G[i] - e.u) < 9 && (e.kind === 1 || Math.abs(L[i] - e.v) < 14)) {
            const p = i * n;
            e.f++;
            e.d += Q[i] - G[i];
            e.r += data[p];
            e.g += data[p + (n > 1 ? 1 : 0)];
            e.b += data[p + (n > 1 ? 2 : 0)];
          }
    });
    m.forEach((e, c) => {
      if (e.kind && big[c]) {
        e.deep = e.d / Math.max(1, e.f);
        if (e.deep < 20) e.kind = 0;
      }
    });
    const near = Math.max(3, Math.round(1.3 * mm)),
      lift = new Uint8Array(w * h);
    let any = 0;
    every((c, a, b) => {
      if (m[c].kind === 1) {
        lift.fill(1, a, b);
        any++;
      }
    });
    if (any) {
      const z = reach(lift, w, h, near, true),
        keep = new Uint8Array(w * h);
      each((c, a, b) => {
        if (m[c].kind === 2) keep.fill(1, a, b);
      });
      const k = reach(keep, w, h, near, true);
      for (let i = 0; i < z.length; i++) if (z[i] && !k[i]) P[i] = Q[i];
    }
    m.forEach((e, c) => {
      if (e.kind !== 2) return;
      const rgb = [e.r, e.g, e.b].map((v) => v / e.f),
        a = R.area[c];
      let f = fills.find((f) => f.rgb.every((v, i) => Math.abs(v - rgb[i]) < 12));
      if (!f) {
        if (fills.length >= 4) return;
        fills.push((f = { rgb, a: 0, deep: 0, on: new Uint8Array(w * h) }));
      }
      f.deep = (f.deep * f.a + e.deep * a) / (f.a + a);
      f.a += a;
      e.fill = f;
    });
    if (fills.length) {
      each((c, a, b) => {
        if (m[c].fill) m[c].fill.on.fill(1, a, b);
      });
      fills.forEach((f) => {
        const z = reach(f.on, w, h, near, true),
          d = new Uint8Array(w * h);
        for (let i = 0; i < z.length; i++) {
          const v = z[i] ? Math.min(f.deep, Q[i] - G[i]) : 0;
          d[i] = v > 0 ? v : 0;
          f.on[i] = z[i] && 2 * v > f.deep ? 1 : 0;
        }
        f.D = d;
      });
      if (n > 1)
        fills.forEach((f) => {
          const c = f.rgb,
            use = c.map((v) => (v > 90 ? 255 / v : 0)),
            fl = 255 / Math.max(1, (77 * c[0] + 150 * c[1] + 29 * c[2]) / 256);
          if (!use.some((v) => v)) return;
          let x0 = w,
            y0 = h,
            x1 = 0,
            y1 = 0;
          for (let y = 0, i = 0; y < h; y++)
            for (let x = 0; x < w; x++, i++)
              if (f.on[i]) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                y1 = y;
              }
          const cw = x1 - x0 + 1,
            ch = y1 - y0 + 1,
            r = Math.max(3, Math.round(1.2 * mm)),
            a = new Uint8Array(cw * ch).fill(255);
          if (cw < 1 || ch < 1) return;
          f.own = true;
          for (let y = 0, j = 0; y < ch; y++)
            for (let x = 0, i = (y0 + y) * w + x0; x < cw; x++, i++, j++)
              if (f.on[i]) {
                const p = i * n,
                  m = Math.min(use[0] ? data[p] * use[0] : 255, use[1] ? data[p + 1] * use[1] : 255, use[2] ? data[p + 2] * use[2] : 255);
                a[j] = Math.min(255, 51 + 0.8 * m, L[i] * fl);
              }
          const b = reach(reach(soften(a, cw, ch), cw, ch, r, true), cw, ch, r, false);
          for (let y = 0, j = 0; y < ch; y++)
            for (let x = 0, i = (y0 + y) * w + x0; x < cw; x++, i++, j++)
              if (f.on[i]) {
                G[i] = a[j];
                P[i] = b[j];
              }
        });
    }
    return fills;
  }
  function fillShape(f, w, h, W, H, k, MM) {
    // a panel at the fineness of the mask, with smooth edges
    const d = k === 1 ? f.D : resize({ data: f.D, w, h, n: 1 }, W, H).data,
      a = new Float32Array(W * H),
      b = new Uint8Array(W * H);
    for (let i = 0; i < a.length; i++) a[i] = 2 * d[i] > f.deep ? 1 : 0;
    const s = box(a, W, H, Math.max(1, Math.round(0.12 * MM)));
    for (let i = 0; i < b.length; i++) b[i] = s[i] > 0.5 ? 1 : 0;
    dropSpecks(b, W, H, Math.round(MM * MM));
    return b;
  }
  /* A few flat colours for all the pieces of ink. dots: [{ a: area, m, x, y, r, g, b, even: how much lighter the light would make it }], each gets .ink
   * A piece is judged together with pieces like it nearby, so the letters of a word and the length of a line keep one colour. */
  function palette(dots, MM, W, H, o) {
    const least = 1.2 * MM * MM,
      light = (d) => 0.299 * d.r + 0.587 * d.g + 0.114 * d.b,
      far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
      cell = 3 * MM,
      gw = Math.ceil(W / cell),
      gh = Math.ceil(H / cell),
      grid = Array.from({ length: gw * gh }, () => []);
    dots.forEach((d) => {
      const e = d.even;
      d.own = d.f = [light(d) * e * 0.75, (d.r - d.g) * e, (d.b - d.g) * e];
      d.m = Math.min(d.a, 0.5 * MM * MM);
      d.X = Math.min(gw - 1, (d.x / cell) | 0);
      d.Y = Math.min(gh - 1, (d.y / cell) | 0);
      grid[d.Y * gw + d.X].push(d);
    });
    const around = (d, f) => {
      for (let y = Math.max(0, d.Y - 1); y <= Math.min(gh - 1, d.Y + 1); y++)
        for (let x = Math.max(0, d.X - 1); x <= Math.min(gw - 1, d.X + 1); x++) {
          const g = grid[y * gw + x];
          for (let i = 0; i < g.length; i++) f(g[i]);
        }
    };
    for (let t = 0; t < 2; t++) {
      for (const d of dots) {
        let m = 0,
          a = 0,
          b = 0,
          c = 0;
        const [p, q, r] = d.f;
        around(d, (e) => {
          const f = e.f,
            u = f[0] - p,
            v = f[1] - q,
            w = f[2] - r;
          if (u * u + v * v + w * w < 1444) {
            m += e.m;
            a += f[0] * e.m;
            b += f[1] * e.m;
            c += f[2] * e.m;
          }
        });
        d.next = m ? [a / m, b / m, c / m] : d.f;
      }
      dots.forEach((d) => {
        d.f = d.next;
      });
    }
    const bins = new Map();
    for (const d of dots) {
      const key = d.f.map((v) => Math.round(v / 14)).join();
      let b = bins.get(key);
      if (!b) bins.set(key, (b = { m: 0, f: [0, 0, 0] }));
      b.m += d.a;
      for (let q = 0; q < 3; q++) b.f[q] += d.f[q] * d.a;
    }
    const apart = o.tones || 26,
      list = [...bins.values()].map((b) => ({ m: b.m, f: b.f.map((v) => v / b.m) })).sort((p, q) => q.m - p.m),
      total = list.reduce((s, b) => s + b.m, 0),
      c = [];
    for (const b of list) {
      if (c.length >= 7) break;
      if (b.m < Math.max(least, 0.001 * total) && c.length) continue;
      if (c.every((e) => far(e.f, b.f) > apart)) c.push({ f: b.f });
    }
    if (!c.length) c.push({ f: [30, 0, 0] });
    const total3 = () => {
      c.forEach((e) => {
        e.m = 0;
        e.s = [0, 0, 0];
        e.rgb = [0, 0, 0];
      });
      for (const d of dots) {
        if (d.ink < 0) continue;
        const e = c[d.ink];
        e.m += d.a;
        for (let q = 0; q < 3; q++) e.s[q] += d.f[q] * d.a;
        e.rgb[0] += d.r * d.a;
        e.rgb[1] += d.g * d.a;
        e.rgb[2] += d.b * d.a;
      }
      c.forEach((e) => {
        if (e.m) {
          e.f = e.s.map((v) => v / e.m);
          e.rgb = e.rgb.map((v) => v / e.m);
        }
      });
    };
    for (let t = 0; t < 8; t++) {
      for (const d of dots) {
        let b = 0,
          bd = Infinity;
        for (let i = 0; i < c.length; i++) {
          const v = far(c[i].f, d.f);
          if (v < bd) {
            bd = v;
            b = i;
          }
        }
        d.ink = b;
      }
      total3();
      if (t > 1 && t < 7) {
        let p = -1,
          bd = apart * 0.85;
        c.forEach((a, i) =>
          c.forEach((b, j) => {
            if (j > i && far(a.f, b.f) < bd) {
              bd = far(a.f, b.f);
              p = j;
            }
          }),
        );
        if (p < 0 && c.length > 1) p = c.findIndex((e) => e.m < least / 2);
        if (p >= 0) c.splice(p, 1);
        else if (t > 3) break;
      }
    }
    // an ink much darker than a piece would leave it dotted: such a piece takes a paler ink, or stays in the background (ink -1); a tiny mark is pale only from blur
    const fits = (d, i) =>
      191 - d.own[0] >= (d.tiny ? 0.18 : 0.42) * (191 - c[i].f[0]) ||
      (Math.hypot(c[i].f[1] - d.own[1], c[i].f[2] - d.own[2]) > 60 && 191 - d.own[0] >= 0.25 * (191 - c[i].f[0]));
    const kin = c.map((a) => c.map((b) => (Math.hypot(a.f[1] - b.f[1], a.f[2] - b.f[2]) < 16 ? 1 : 0.15))),
      v = c.map(() => 0);
    for (let t = 0; t < 3; t++)
      for (const d of dots) {
        // letters of a word share one ink
        v.fill(0);
        let all = 0;
        around(d, (e) => {
          if (e === d || e.ink < 0) return;
          all += e.m;
          for (let i = 0; i < v.length; i++) if (e.ink !== i) v[i] += e.m * kin[i][e.ink];
        });
        const pull = 320 * Math.min(1, (2 * MM * MM) / (all || 1));
        let b = -1,
          bv = Infinity;
        for (let i = 0; i < c.length; i++) {
          if (!fits(d, i)) continue;
          const q = d.m * far(c[i].f, d.own) ** 2 + pull * v[i];
          if (q < bv) {
            bv = q;
            b = i;
          }
        }
        d.ink = b;
      }
    for (let again = c.length > 1; again;) {
      // two tones of one ink mixed in the same lines are one ink
      again = false;
      const own = c.map(() => 0),
        lost = c.map(() => c.map(() => 0));
      for (const d of dots) {
        if (d.ink < 0) continue;
        own[d.ink] += d.m;
        v.fill(0);
        around(d, (e) => {
          if (e !== d && e.ink >= 0) v[e.ink] += e.m;
        });
        const b = v.indexOf(Math.max(...v));
        if (b !== d.ink && v[b] > 0) lost[d.ink][b] += d.m;
      }
      for (const j of c.map((_, i) => i).sort((a, b) => own[a] - own[b])) {
        const i = lost[j].indexOf(Math.max(...lost[j]));
        if (i !== j && own[j] && kin[j][i] === 1 && Math.abs(c[i].f[0] - c[j].f[0]) < 58 && lost[j][i] > 0.35 * own[j]) {
          dots.forEach((d) => {
            if (d.ink === j) d.ink = i;
          });
          again = true;
          break;
        }
      }
    }
    total3();
    return c.map((e, i) => {
      // the darker pieces tell a black ink best: thin strokes only look paler because the scan blurs them
      if (!e.m || Math.max(...e.rgb) - Math.min(...e.rgb) > 45) return { rgb: e.rgb, area: e.m };
      const own = dots.filter((d) => d.ink === i).sort((a, b) => light(a) - light(b));
      let m = 0,
        v = light(own[0]);
      for (const d of own) {
        v = light(d);
        if ((m += d.a) > 0.3 * e.m) break;
      }
      const by = clamp(v - light({ r: e.rgb[0], g: e.rgb[1], b: e.rgb[2] }), -30, 0);
      return { rgb: e.rgb.map((c) => Math.max(0, c + by)), area: e.m };
    });
  }
  /* Moves the edges of the ink, pixel by pixel, to where the shapes look most like the scan when they are seen as finely
   * as it was scanned: thin strokes keep their weight, small openings stay open. A move also has to pay for the bits it
   * costs in the packed mask (measured with the coder's own contexts), so ragged edges come out clean.
   * Returns { res: what is painted minus how dark the scan is, for every scanned pixel, mend } */
  function fit(lab, inks, P, D, hi, deep, w, h, W, H, k, sd, mu, rough) {
    const T = 5,
      phi = (v) => {
        const z = Math.abs(v) / Math.SQRT2,
          t = 1 / (1 + 0.3275911 * z),
          e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
        return 0.5 * (1 + (v < 0 ? -e : e));
      };
    const plan = (from, to) => {
      const at = new Int32Array(to),
        v = new Float32Array(to * T),
        all = new Float32Array(from),
        sq = new Float32Array(to);
      for (let i = 0; i < to; i++) {
        const a = i / k - 0.5,
          b = (i + 1) / k - 0.5;
        at[i] = clamp(Math.round((a + b) / 2) - 2, 0, from - T);
        for (let j = 0; j < T; j++) {
          const s = at[i] + j,
            z = phi((b - s) / sd) - phi((a - s) / sd);
          v[i * T + j] = z;
          all[s] += z;
        }
      }
      for (let i = 0; i < to; i++)
        for (let j = 0; j < T; j++) {
          v[i * T + j] /= all[at[i] + j] || 1;
          sq[i] += v[i * T + j] ** 2;
        }
      return { at, v, sq };
    };
    const X = plan(w, W),
      Y = plan(h, H),
      Xv = X.v,
      Yv = Y.v,
      res = new Float32Array(w * h),
      maps = inks.map((c) => c.map && c.gs),
      g = inks.map((c) => c.g),
      cx = new Int32Array(W),
      cy = new Int32Array(H),
      rim = rough / (k * k);
    for (let x = 0; x < W; x++) cx[x] = Math.min(w - 1, ((x + 0.5) / k) | 0);
    for (let y = 0; y < H; y++) cy[y] = Math.min(h - 1, ((y + 0.5) / k) | 0) * w;
    for (let i = 0; i < res.length; i++) res[i] = -D[i];
    const put = (x, y, v) => {
      const ax = X.at[x],
        ay = Y.at[y],
        a = x * T,
        b = y * T;
      for (let j = 0; j < T; j++) {
        const f = Yv[b + j] * v,
          R = (ay + j) * w + ax;
        res[R] += Xv[a] * f;
        res[R + 1] += Xv[a + 1] * f;
        res[R + 2] += Xv[a + 2] * f;
        res[R + 3] += Xv[a + 3] * f;
        res[R + 4] += Xv[a + 4] * f;
      }
    };
    const depth = (l, x, y) => {
      const i = cy[y] + cx[x],
        m = maps[l - 1];
      return Math.max(12, P[i] - (m ? m[i] : g[l - 1]));
    };
    // what the coder sees around each pixel, and what each surprise costs
    const N = W * H,
      ctx = new Uint16Array(N),
      at = [],
      bit = [];
    {
      let b = 0;
      const see = (dx, dy) => {
        at.push(dy * W + dx);
        bit.push(1 << b++);
      };
      for (let d = 1; d <= 4; d++) see(d, 0);
      for (let d = -3; d <= 3; d++) see(d, 1);
      for (let d = -2; d <= 2; d++) see(d, 2);
    }
    let list = [],
      queued = new Uint8Array(N);
    const queue = (x, y) => {
      const q = y * W + x;
      if (x > 3 && y > 1 && x < W - 5 && y < H - 3 && !queued[q]) {
        queued[q] = 1;
        list.push(q);
      }
    };
    for (let y = 0, q = 0; y < H; y++)
      for (let x = 0; x < W; x++, q++) {
        const c = lab[q];
        if (c) {
          put(x, y, depth(c, x, y));
          for (let i = 0; i < 16; i++) {
            const j = q + at[i];
            if (j < N) ctx[j] ^= bit[i];
          }
          if (!lab[q - 1] || !lab[q + 1] || !lab[q - W] || !lab[q + W]) queue(x, y);
        } else if (lab[q + 1] || lab[q + W] || (q && lab[q - 1]) || (y && lab[q - W])) queue(x, y);
      }
    const n0 = new Uint32Array(65536),
      n1 = new Uint32Array(65536),
      c0 = new Float32Array(65536),
      c1 = new Float32Array(65536);
    for (let q = 0; q < N; q++)
      if (lab[q]) n1[ctx[q]]++;
      else n0[ctx[q]]++;
    for (let t = 0; t < 5 && list.length; t++) {
      for (let i = 0; i < 65536; i++) {
        const a = n0[i] + 0.4,
          b = n1[i] + 0.4,
          t = Math.log2(a + b);
        c0[i] = t - Math.log2(a);
        c1[i] = t - Math.log2(b);
      }
      const now = list,
        moved = [];
      list = [];
      for (let p = 0; p < now.length; p++) {
        const q = now[p],
          c = lab[q],
          l = lab[q - 1],
          r = lab[q + 1],
          u = lab[q - W],
          d = lab[q + W];
        queued[q] = 0;
        if (c ? l && r && u && d : !(l || r || u || d)) continue;
        const y = (q / W) | 0,
          x = q - y * W,
          v = c || u || l || r || d,
          z = depth(v, x, y),
          ax = X.at[x],
          ay = Y.at[y],
          a = x * T,
          b = y * T;
        let dot = 0;
        for (let j = 0; j < T; j++) {
          const R = (ay + j) * w + ax;
          dot +=
            Yv[b + j] *
            (Xv[a] * res[R] + Xv[a + 1] * res[R + 1] + Xv[a + 2] * res[R + 2] + Xv[a + 3] * res[R + 3] + Xv[a + 4] * res[R + 4]);
        }
        const s = c ? -1 : 1,
          e = z / Math.max(hi[cy[y] + cx[x]], 0.4 * z),
          k0 = ctx[q]; // faint strokes beside dark ones count as much as the dark ones
        let cost =
          ((2 * s * dot) / z + X.sq[x] * Y.sq[y]) * (e > 1 ? e * e : 1) +
          rim * s * (4 - 2 * ((l ? 1 : 0) + (r ? 1 : 0) + (u ? 1 : 0) + (d ? 1 : 0)));
        if (cost > 14 * mu) continue;
        let m = c ? c0[k0] - c1[k0] : c1[k0] - c0[k0];
        for (let i = 0; i < 16; i++) {
          const j = q + at[i],
            f = ctx[j],
            g = f ^ bit[i];
          m += lab[j] ? c1[g] - c1[f] : c0[g] - c0[f];
        }
        if (cost + mu * m >= 0) continue;
        put(x, y, s * z);
        if (c) {
          n1[k0]--;
          n0[k0]++;
        } else {
          n0[k0]--;
          n1[k0]++;
        }
        lab[q] = c ? 0 : v;
        moved.push(q);
        for (let i = 0; i < 16; i++) {
          const j = q + at[i],
            f = ctx[j],
            g = f ^ bit[i],
            e = lab[j] ? n1 : n0;
          e[f]--;
          e[g]++;
          ctx[j] = g;
        }
      }
      if (moved.length < 0.00002 * N) break;
      for (const q of moved) {
        const y = (q / W) | 0,
          x = q - y * W;
        for (let j = -2; j <= 2; j++)
          for (let i = -2; i <= 2; i++) {
            const e = q + j * W + i;
            if (
              e > W &&
              e < N - W &&
              (lab[e] ? !(lab[e - 1] && lab[e + 1] && lab[e - W] && lab[e + W]) : lab[e - 1] || lab[e + 1] || lab[e - W] || lab[e + W])
            )
              queue(x + i, y + j);
          }
      }
    }
    /* The promise behind it all: no spot of about a quarter of a millimetre may be off by more than t of the ink's depth there.
     * A decimal point or the tick of a letter that the steps above lost is put back, a small opening they closed is opened again.
     * z: how many scanned pixels wide a spot is, skip: pixels to leave alone. Returns the spots that ink cannot mend (a soft shadow, say). */
    const mend = (t, z, floor, skip) => {
      const left = new Uint8Array(w * h),
        row = new Float32Array(w),
        moved = [];
      const nearest = (x, y, d) => {
        // the ink of the closest mark, or else the one that is as dark as the spot
        for (let r = 1; r <= 14; r++)
          for (let i = -r; i <= r; i++)
            for (const [a, b] of [
              [x + i, y - r],
              [x + i, y + r],
              [x - r, y + i],
              [x + r, y + i],
            ])
              if (a >= 0 && b >= 0 && a < W && b < H && lab[b * W + a]) return lab[b * W + a];
        let b = 1,
          bv = Infinity;
        inks.forEach((c, i) => {
          const v = Math.abs(depth(i + 1, x, y) - 1.4 * d);
          if (c.area && v < bv) {
            bv = v;
            b = i + 1;
          }
        });
        return b;
      };
      const side = (x, y) => {
        // on the long straight side of a broad shape half a pixel too much or too little is better than a ragged side
        if (x < 9 || y < 9 || x > W - 10 || y > H - 10) return false;
        const c = y * W + x;
        for (const [a, b] of [
          [1, W],
          [W, 1],
        ]) {
          let ok = true,
            run = 0,
            most = 0,
            bare = false;
          for (let v = -6; v <= 6 && ok; v++) {
            const q = c + v * b,
              on = !!lab[q];
            for (let u = -8; u <= 8; u++)
              if (!!lab[q + u * a] !== on) {
                ok = false;
                break;
              }
            run = on ? run + 1 : 0;
            most = Math.max(most, run);
            bare = bare || !on;
          }
          if (ok && bare && most > 4) return true;
        }
        return false;
      };
      const off = (i, d) => {
        let m = 0;
        for (let v = 0; v < z; v++) for (let u = 0, j = i + v * w; u < z; u++, j++) m += res[j] + (D[j] > d ? D[j] - d : 0);
        return m;
      }; // darker than the ink itself does not count
      for (let pass = 0; pass < 2; pass++)
        for (let y = 1; y < h - z; y++) {
          row.fill(0);
          for (let v = 0; v < z; v++) for (let x = 0, j = (y + v) * w; x < w; x++, j++) row[x] += res[j];
          for (let x = 1, i = y * w + 1; x < w - z; x++, i++) {
            let m = 0;
            for (let u = 0; u < z; u++) m += row[x + u];
            const lim = z * z * t * Math.max(floor, deep[i]);
            if ((m < lim && m > -lim) || (skip && skip[i])) continue;
            const miss = m < 0,
              x0 = Math.max(4, Math.ceil(x * k - 0.5)),
              x1 = Math.min(W - 6, Math.ceil((x + z) * k - 0.5) - 1),
              y0 = Math.max(2, Math.ceil(y * k - 0.5)),
              y1 = Math.min(H - 4, Math.ceil((y + z) * k - 0.5) - 1),
              X0 = (x0 + x1) >> 1,
              Y0 = (y0 + y1) >> 1;
            if (Math.abs(m) < 1.8 * lim && side(X0, Y0)) continue;
            let ink = 0;
            for (let v = y0; v <= y1 && !ink; v++) for (let u = x0; u <= x1 && !ink; u++) ink = lab[v * W + u];
            const touch = ink;
            let d = 0;
            for (let v = 0; v < z; v++) for (let u = 0; u < z; u++) d = Math.max(d, D[i + v * w + u]);
            if (!ink) ink = nearest(X0, Y0, d);
            const deepest = depth(ink, X0, Y0);
            if (miss) {
              m = off(i, deepest);
              if (m > -lim) continue;
            }
            if (miss && d < 0.45 * deepest) {
              // pale: a tiny mark blurred by the scan is ink all the same, a wide pale area is not
              let ring = 0;
              for (let j = -3; j <= z + 2; j++)
                for (const p of [(y - 3) * w + x + j, (y + z + 2) * w + x + j, (y + j) * w + x - 3, (y + j) * w + x + z + 2])
                  if (p >= 0 && p < D.length && D[p] > ring) ring = D[p];
              if (touch) continue;
              if (d < 0.22 * deepest || ring > 0.45 * d) {
                for (let v = 0; v < z; v++) left.fill(1, i + v * w, i + v * w + z);
                continue;
              }
            }
            for (let n = 0; n < 16 && (miss ? m < -0.7 * lim : m > 0.7 * lim); n++) {
              let bq = -1,
                bv = -1e-4;
              for (let v = y0; v <= y1; v++)
                for (let u = x0; u <= x1; u++) {
                  const q = v * W + u;
                  if (miss ? lab[q] : !lab[q]) continue;
                  const e = depth(miss ? ink : lab[q], u, v),
                    a = u * T,
                    b = v * T;
                  let dot = 0;
                  for (let j = 0; j < T; j++) {
                    const R = (Y.at[v] + j) * w + X.at[u];
                    dot +=
                      Yv[b + j] *
                      (Xv[a] * res[R] + Xv[a + 1] * res[R + 1] + Xv[a + 2] * res[R + 2] + Xv[a + 3] * res[R + 3] + Xv[a + 4] * res[R + 4]);
                  }
                  const s = miss ? 1 : -1,
                    n4 = (lab[q - 1] ? 1 : 0) + (lab[q + 1] ? 1 : 0) + (lab[q - W] ? 1 : 0) + (lab[q + W] ? 1 : 0),
                    c = (2 * s * dot) / e + X.sq[u] * Y.sq[v] - 0.25 * rim * s * n4;
                  if (c < bv) {
                    bv = c;
                    bq = q;
                  }
                }
              if (bq < 0) break;
              const v = (bq / W) | 0,
                u = bq - v * W;
              put(u, v, (miss ? 1 : -1) * depth(miss ? ink : lab[bq], u, v));
              lab[bq] = miss ? ink : 0;
              moved.push(bq);
              m = off(i, deepest);
            }
            row.fill(0);
            for (let v = 0; v < z; v++) for (let x = 0, j = (y + v) * w; x < w; x++, j++) row[x] += res[j];
          }
        }
      return { left, moved };
    };
    return { res, mend, paint: (x, y) => put(x, y, depth(lab[y * W + x], x, y)) };
  }
  /* The side of a bar or a line that falls halfway into a row of pixels comes out as a row of teeth, for that is the closest grey. A straight side
   * looks better: along such a row each pixel goes with most of its neighbours, so teeth go and the steps of a slanting line stay. */
  function straighten(lab, W, H) {
    const go = (from, n, a, b, m) => {
      // n pixels along (step a) in each of m lines (step b)
      const v = new Uint8Array(n),
        next = new Uint8Array(n);
      for (let l = 4; l < m - 4; l++)
        for (let x = 0, q = from + l * b; x < n; x++, q += a) {
          const up = lab[q - b],
            down = lab[q + b];
          if (!up === !down) continue;
          const s = down ? b : -b,
            x0 = x;
          let thick = 0; // the ink lies on the side of s
          for (let p = q; x < n && lab[p + s] && !lab[p - s] && !lab[p - 2 * s]; x++, p += a) {
            v[x] = lab[p] ? 1 : 0;
            if (lab[p + 2 * s] && lab[p + 3 * s] && lab[p + 4 * s]) thick++;
          }
          const len = x - x0;
          if (len < 16 || (len < 48 && thick < 0.8 * len)) {
            if (len) {
              x--;
              q += (len - 1) * a;
            }
            continue;
          }
          let sum = 0,
            teeth = 0;
          const r = clamp(len >> 2, 9, 60);
          for (let i = x0 + 1; i < x; i++) if (v[i] !== v[i - 1]) teeth++;
          if (teeth > 1) {
            for (let i = x0; i < Math.min(x, x0 + r); i++) sum += v[i];
            for (let i = x0, c = Math.min(len, r); i < x; i++) {
              if (i + r < x) {
                sum += v[i + r];
                c++;
              }
              if (i - r - 1 >= x0) {
                sum -= v[i - r - 1];
                c--;
              }
              next[i] = 2 * sum > c ? 1 : 2 * sum < c ? 0 : v[i];
            }
            for (let i = x0, p = q; i < x; i++, p += a) if (next[i] !== v[i]) lab[p] = next[i] ? lab[p + s] : 0;
          }
          x--;
          q += (len - 1) * a;
        }
    };
    go(0, W, 1, W, H);
    go(0, H, W, 1, W);
  }
  /* Regions that flat inks on paper cannot tell, as pictures: many poorly told cells close together, with the shaded cells
   * around them. miss: how far each cell is off, dim: how much darker than the sheet its ground is, full: how much ink it has.
   * [{ x0, y0, x1, y1 (cells), on: the cells that belong to it, cells: how many }] */
  function pictures(miss, dim, full, gw, gh, care) {
    const usual = Array.from(miss)
        .filter((v, i) => full[i] > 0.04)
        .sort((a, b) => a - b),
      hot = clamp(1.7 * (usual[(usual.length * 0.6) | 0] || 0), 6.5 * care, 13 * care),
      a = new Float32Array(gw * gh),
      out = [];
    for (let i = 0; i < a.length; i++) if (miss[i] > hot) a[i] = miss[i] > 2 * hot ? 1.5 : 1;
    if (!a.some((v) => v)) return out;
    const dense = box(a, gw, gh, 3),
      on = new Uint8Array(gw * gh),
      core = new Uint8Array(gw * gh);
    for (let i = 0; i < on.length; i++) {
      if (dense[i] > 0.2) core[i] = on[i] = 1;
      else if (dim[i] > 12) on[i] = 1;
    }
    const R = runsOf(on, gw, gh),
      c2 = new Uint32Array(R.parts),
      sure = new Float32Array(R.parts),
      each = (f) => {
        for (let y = 0; y < gh; y++)
          for (let r = R.at[y]; r < R.at[y + 1]; r++) for (let x = R.a[r]; x < R.b[r]; x++) f(R.id[r], y * gw + x);
      };
    each((c, i) => {
      if (core[i]) c2[c]++;
      if (miss[i] > 13 * care) sure[c] += 1 / 0.07;
      else if (dim[i] > 12) sure[c] += 1 / 0.25;
    });
    for (let c = 0; c < R.parts; c++) {
      if (c2[c] < 40 || c2[c] < 0.04 * R.area[c] || sure[c] < R.area[c]) continue;
      const p = new Uint8Array(gw * gh),
        seen = new Uint8Array(gw * gh),
        st = [];
      each((e, i) => {
        if (e === c) p[i] = 1;
      });
      const rim = reach(p, gw, gh, 1, true);
      for (let i = 0; i < p.length; i++) if (!p[i] && rim[i] && (dim[i] > 3 || miss[i] > 5)) p[i] = 1;
      for (let x = 0; x < gw; x++) st.push(x, (gh - 1) * gw + x);
      for (let y = 0; y < gh; y++) st.push(y * gw, y * gw + gw - 1); // what it encloses belongs to it
      while (st.length) {
        const i = st.pop();
        if (seen[i] || p[i]) continue;
        seen[i] = 1;
        const x = i % gw,
          y = (i / gw) | 0;
        if (x) st.push(i - 1);
        if (x < gw - 1) st.push(i + 1);
        if (y) st.push(i - gw);
        if (y < gh - 1) st.push(i + gw);
      }
      const e = { x0: gw, y0: gh, x1: 0, y1: 0, on: p, cells: 0 };
      for (let i = 0; i < p.length; i++) {
        if (!seen[i]) p[i] = 1;
        if (!p[i]) continue;
        e.cells++;
        const x = i % gw,
          y = (i / gw) | 0;
        e.x0 = Math.min(e.x0, x);
        e.x1 = Math.max(e.x1, x);
        e.y0 = Math.min(e.y0, y);
        e.y1 = Math.max(e.y1, y);
      }
      if (e.cells > 140) out.push(e);
    }
    return out;
  }
  /* On wide dark areas (wide: which pixels) a flat colour can hide what stands on it in another one: a pale belly, a wide eye, yellow
   * words on blue. painted(y, row) gives the colours the layers would show. Where those are clearly wrong the scan itself is shown, as
   * small pictures like those of pictures(), with the ground next to it that is a little off too, so that no edge shows where they end. */
  function strays(im, wide, painted, mm, cell, gw, gh) {
    const { data, w, h, n } = im,
      q = Math.max(2, Math.round(0.5 * mm)),
      qw = Math.ceil(w / q),
      off = new Int32Array(qw * Math.ceil(h / q) * 4),
      on = new Uint8Array(gw * gh),
      todo = [],
      row = new Float32Array(w * 3);
    for (let y = 0; y < h; y++) {
      const S = ((y / q) | 0) * qw,
        I = y * w;
      if (!wide.subarray(I, I + w).includes(1)) continue;
      painted(y, row);
      for (let x = 0; x < w; x++) {
        if (!wide[I + x]) continue;
        const e = (S + ((x / q) | 0)) * 4;
        for (let t = 0; t < 3; t++) off[e + t] += data[(I + x) * n + (n > 1 ? t : 0)] - row[x * 3 + t];
        off[e + 3]++;
      }
    }
    for (let y = 1, s = qw; s < off.length / 4; y++)
      for (let x = 0; x < qw; x++, s++) {
        if (!x) continue;
        // a millimetre at a time: an outline drawn a little beside its place is no loss, it adds here what it takes away there
        const near = [s, s - 1, s - qw, s - qw - 1],
          sum = [0, 1, 2, 3].map((t) => near.reduce((a, e) => a + off[e * 4 + t], 0)),
          v = sum[3] > 2.4 * q * q ? Math.max(Math.abs(sum[0]), Math.abs(sum[1]), Math.abs(sum[2])) / sum[3] : 0;
        if (v < 14) continue;
        const j = Math.min(gh - 1, ((y * q) / cell) | 0) * gw + Math.min(gw - 1, ((x * q) / cell) | 0);
        if (v < 40) on[j] = on[j] || 1;
        else if (on[j] < 2) {
          on[j] = 2;
          todo.push(j);
        }
      }
    if (!todo.length) return [];
    while (todo.length) {
      const i = todo.pop(),
        x = i % gw,
        y = (i / gw) | 0;
      for (let b = Math.max(0, y - 1); b <= Math.min(gh - 1, y + 1); b++)
        for (let a = Math.max(0, x - 1); a <= Math.min(gw - 1, x + 1); a++)
          if (on[b * gw + a] === 1) {
            on[b * gw + a] = 2;
            todo.push(b * gw + a);
          }
    }
    const R = runsOf(
        on.map((v) => (v > 1 ? 1 : 0)),
        gw,
        gh,
      ),
      join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])],
      size = (b) => (b[2] - b[0] + 1) * (b[3] - b[1] + 1),
      groups = Array.from({ length: R.parts }, (_, c) => ({ box: [R.x0[c], R.y0[c], R.x1[c], R.y1[c]], of: [c] }));
    while (groups.length > 1) {
      // close ones share a picture, and there are never many of them
      let best = Infinity,
        p = 0,
        t = 1;
      for (let i = 0; i < groups.length && best > -Infinity; i++)
        for (let j = i + 1; j < groups.length; j++) {
          const v = groups.length > 100 ? -Infinity : size(join(groups[i].box, groups[j].box)) - size(groups[i].box) - size(groups[j].box);
          if (v < best) {
            best = v;
            p = i;
            t = j;
          }
        }
      if (groups.length <= 8 && best > 30) break;
      const [g] = groups.splice(t, 1);
      groups[p] = { box: join(groups[p].box, g.box), of: groups[p].of.concat(g.of) };
    }
    return groups.map(({ box: [x0, y0, x1, y1], of }) => {
      const p = new Uint8Array(gw * gh);
      let cells = 0;
      for (let y = y0; y <= y1; y++)
        for (let r = R.at[y]; r < R.at[y + 1]; r++)
          if (of.includes(R.id[r])) {
            p.fill(1, y * gw + R.a[r], y * gw + R.b[r]);
            cells += R.b[r] - R.a[r];
          }
      return { x0, y0, x1, y1, on: p, cells };
    });
  }
  // Takes the faint grain and ghosts out of a background: places that vary less than about t levels become their own average.
  function calm(bg, t) {
    const { a, w, h } = bg,
      n = w * h,
      r = Math.max(2, Math.round(0.004 * Math.max(w, h))),
      plane = (q) => {
        const p = new Float32Array(n);
        for (let i = 0, j = q; i < n; i++, j += 3) p[i] = a[j];
        return p;
      },
      c = [plane(0), plane(1), plane(2)],
      m = c.map((p) => box(p, w, h, r)),
      v = new Float32Array(n);
    for (let q = 0; q < 3; q++) {
      const p = c[q],
        s = new Float32Array(n);
      for (let i = 0; i < n; i++) s[i] = p[i] * p[i];
      const b = box(s, w, h, r),
        u = m[q];
      for (let i = 0; i < n; i++) {
        const e = b[i] - u[i] * u[i];
        if (e > v[i]) v[i] = e;
      }
    }
    for (let i = 0; i < n; i++) {
      const e = v[i],
        k = e > 0 ? (e * e) / (e * e + t * t * t * t) : 0;
      for (let q = 0; q < 3; q++) a[i * 3 + q] = m[q][i] + k * (c[q][i] - m[q][i]);
    }
  }
  // A background of soft shading only needs few pixels: halved for as long as hardly any spot moves by more than t levels.
  function coarser(bg, t) {
    for (let n = 0; n < 2 && Math.min(bg.w, bg.h) > 160; n++) {
      const { a, w, h } = bg,
        W = Math.round(w / 2),
        H = Math.round(h / 2),
        b = new Float32Array(W * H * 3),
        m = new Float32Array(W * H),
        row = new Float32Array(w * 3);
      for (let y = 0; y < h; y++) {
        const R = Math.min(H - 1, ((y * H) / h) | 0) * W;
        for (let x = 0; x < w; x++) {
          const j = R + Math.min(W - 1, ((x * W) / w) | 0),
            i = (y * w + x) * 3;
          m[j]++;
          b[j * 3] += a[i];
          b[j * 3 + 1] += a[i + 1];
          b[j * 3 + 2] += a[i + 2];
        }
      }
      for (let j = 0; j < m.length; j++) {
        b[j * 3] /= m[j];
        b[j * 3 + 1] /= m[j];
        b[j * 3 + 2] /= m[j];
      }
      const small = { a: b, w: W, h: H, fx: W / w, fy: H / h };
      let off = 0;
      const most = 0.0003 * w * h;
      for (let y = 0; y < h && off <= most; y++) {
        stretch(small, b, 3, w, y, row);
        for (let x = 0, j = 0, i = y * w * 3; x < w; x++, i += 3, j += 3)
          if (Math.abs(row[j] - a[i]) > t || Math.abs(row[j + 1] - a[i + 1]) > t || Math.abs(row[j + 2] - a[i + 2]) > t) off++;
      }
      if (off > most) break;
      bg = small;
    }
    return bg;
  }
  /* Splits a page into a light background and a few inks, each a crisp one-bit shape in one flat colour.
   * im: raw image, dpi: how fine it is on the page, o: { mask, bg, photo } resolutions, q: quality of the background,
   * pq: quality of the pictures, off: how far a small spot may be from the scan, even: levels a plain background may move, smooth: how much a clean outline is worth, calm: grain taken out of the background, care: below 1 keeps more
   * of what inks cannot tell, gray, most: pixels in the mask at most.
   * Returns null when the page does not split well, else { w, h, photo: share of the page that is pictures, parts } with the parts
   * in the order they are painted, places (at) counted in pixels of the w x h page:
   *   { kind: 'fill', color }  { kind: 'jpeg', bytes, w, h, gray, at }  { kind: 'mask', bytes, w, h, color, at, map: null or a small JPEG with the colour } */
  function layers(im, dpi, o) {
    const T0 = Date.now(),
      note = [],
      lap = (s) => {
        if (o.time) note.push(s + ':' + (Date.now() - T0));
      },
      care = o.care || 1;
    let k = o.mask / dpi;
    if (k > 0.8 && k < 1.25) k = 1;
    if (k < 1) {
      im = resize(im, Math.round(im.w * k), Math.round(im.h * k));
      dpi *= k;
      k = 1;
    }
    k = Math.min(k, 2.2, Math.max(1, Math.sqrt((o.most || 9e6) / (im.w * im.h))));
    const { data, w, h, n } = im,
      N = w * h,
      W = Math.round(w * k),
      H = Math.round(h * k),
      fine = dpi >= 150 ? dpi : clamp(Math.max(w, h) / 14, dpi, 300),
      mm = fine / 25.4,
      MM = mm * k; // pixels in a millimetre; a page said to be coarse may just be a scan placed too large
    if (W < 200 || H < 200) return null;
    const L = luma(im),
      sigma = noiseOf(L, w, h),
      g1 = n > 1 ? 1 : 0,
      b1 = n > 1 ? 2 : 0;
    // the paper: the commonest light tone
    const hist = new Uint32Array(256);
    for (let i = 0; i < N; i += 3) hist[L[i]]++;
    let light = 0,
      best = 0;
    for (let v = 255; v > 90; v--) {
      const s = hist[v] + (hist[v - 1] || 0) + (hist[v + 1] || 0);
      if (s > best) {
        best = s;
        light = v;
      }
    }
    const sheet = [0, 0, 0];
    {
      let m = 0;
      for (let i = 0; i < N; i += 7)
        if (Math.abs(L[i] - light) <= 3) {
          m++;
          sheet[0] += data[i * n];
          sheet[1] += data[i * n + g1];
          sheet[2] += data[i * n + b1];
        }
      for (let c = 0; c < 3; c++) sheet[c] = m ? sheet[c] / m : 255;
    }
    // G: grey picture in which coloured ink is nearly as deep as black ink
    const G = new Uint8ClampedArray(N),
      [gr, gg, gb] = sheet.map((v) => 255 / Math.max(60, v)),
      gl = 255 / Math.max(60, light);
    if (n === 1) for (let i = 0; i < N; i++) G[i] = L[i] * gl;
    else
      for (let i = 0, p = 0; i < N; i++, p += n) {
        const a = data[p] * gr,
          b = data[p + 1] * gg,
          c = data[p + 2] * gb,
          m = a < b ? (a < c ? a : c) : b < c ? b : c,
          v = 51 + 0.8 * m,
          l = L[i] * gl;
        G[i] = v < l ? v : l;
      }
    const tone = (r, g, b) => {
      const l = ((r * 77 + g * 150 + b * 29) / 256) * gl;
      return Math.min(255, l, n > 1 ? 51 + 0.8 * Math.min(r * gr, g * gg, b * gb) : 255);
    };
    // P: the paper under the print, everything thinner than 2.4 mm wiped out; D: how dark the print is on it
    const r1 = Math.max(3, Math.round(1.2 * mm)),
      P = reach(reach(soften(G, w, h), w, h, r1, true), w, h, r1, false),
      Q = sheetLevel(P, w, h, mm),
      fills = solids(im, L, G, P, Q, w, h, mm),
      D = new Uint8ClampedArray(N);
    for (let i = 0; i < N; i++) D[i] = P[i] - G[i];
    const soft = blurOf(D, w, h),
      dust = Math.max(18, 5 * sigma, sigma < 0.2 ? 0 : 1.5 * Math.min(1, sigma / 1.2) * grainOf(D, w, h, Math.max(4, Math.round(2 * mm))));
    lap('paper');

    // ---------- the shapes: darker than halfway between the darkest and the lightest spot close by ----------
    const sx = new Int32Array(W),
      sy = new Int32Array(H);
    for (let x = 0; x < W; x++) sx[x] = Math.min(w - 1, ((x + 0.5) / k) | 0);
    for (let y = 0; y < H; y++) sy[y] = Math.min(h - 1, ((y + 0.5) / k) | 0) * w;
    const hi = reach(D, w, h, Math.max(1, Math.round(0.22 * mm)), true),
      deep = reach(hi, w, h, Math.max(2, Math.round(0.9 * mm)), true),
      lab = new Uint8Array(W * H);
    {
      const lo = reach(D, w, h, Math.max(1, Math.round(0.22 * mm)), false),
        Du = k === 1 ? D : resize({ data: D, w, h, n: 1 }, W, H).data;
      for (let y = 0, i = 0; y < H; y++) {
        const R = sy[y];
        for (let x = 0; x < W; x++, i++) {
          const j = R + sx[x],
            a = hi[j];
          if (a < dust) continue;
          const b = lo[j],
            v = Du[i];
          if (a - b > 0.3 * deep[j] ? 2 * v > a + b : 2 * v > deep[j]) lab[i] = 1;
        }
      }
    }
    const R = runsOf(lab, W, H),
      least = Math.max(2, Math.round((sigma < 1.2 ? 0.022 : 0.04) * MM * MM)),
      each = (f) => {
        for (let y = 0, p = 0; y < H; y++)
          for (let r = R.at[y]; r < R.at[y + 1]; r++) {
            const c = R.id[r],
              a = R.a[r],
              b = R.b[r];
            if (R.area[c] >= least) f(c, y, a, b, p);
            p += b - a;
          }
      };
    let inked = 0;
    for (let r = 0; r < R.n; r++) inked += R.b[r] - R.a[r];
    lap('cut');

    // ---------- the inks ----------
    // Letters are judged as a whole, larger shapes (a table with all that touches it) in tiles of a millimetre.
    const tile = Math.max(6, Math.round(MM)),
      base = new Int32Array(R.parts),
      cols = new Int32Array(R.parts),
      dot = new Set();
    let segs = 0;
    for (let c = 0; c < R.parts; c++) {
      if (R.area[c] < least) continue;
      base[c] = segs;
      const cw = R.x1[c] - R.x0[c],
        ch = R.y1[c] - R.y0[c];
      if (Math.max(cw, ch) > 6 * tile) {
        cols[c] = ((cw / tile) | 0) + 1;
        segs += cols[c] * (((ch / tile) | 0) + 1);
      } else {
        if (Math.max(cw, ch) < 0.45 * MM) dot.add(segs);
        segs++;
      }
    }
    // the colour of each piece, taken where it is darkest; a piece of two colours (print over a stamp, a letter with a shadow) is split
    const seg = new Int32Array(inked),
      wt = new Float32Array(segs),
      m1 = new Float32Array(segs * 3),
      m2 = new Float32Array(segs * 3),
      f3 = [0, 0, 0],
      three = (p) => {
        const r = data[p],
          g = data[p + g1],
          b = data[p + b1];
        f3[0] = (77 * r + 150 * g + 29 * b) / 256;
        f3[1] = r - g;
        f3[2] = b - g;
      };
    each((c, y, a, b, p) => {
      const row = cols[c] ? base[c] + (((y - R.y0[c]) / tile) | 0) * cols[c] : base[c],
        S = sy[y];
      for (let x = a; x < b; x++, p++) {
        const s = cols[c] ? row + (((x - R.x0[c]) / tile) | 0) : row,
          j = S + sx[x];
        seg[p] = 2 * s;
        if (5 * D[j] < 4 * hi[j]) continue;
        three(j * n);
        wt[s]++;
        for (let q = 0; q < 3; q++) {
          const v = f3[q];
          m1[s * 3 + q] += v;
          m2[s * 3 + q] += v * v;
        }
      }
    });
    const axis = new Int8Array(segs).fill(-1);
    let split = false;
    for (let s = 0; s < segs; s++) {
      const m = wt[s];
      if (m < 0.12 * MM * MM) continue;
      let bv = 0;
      for (let q = 0; q < 3; q++) {
        const u = (m1[s * 3 + q] /= m),
          v = m2[s * 3 + q] / m - u * u;
        if (v > (q ? 400 : 900) && v > bv) {
          bv = v;
          axis[s] = q;
          split = true;
        }
      }
    }
    const mix = split ? new Float32Array(inked * 3) : null,
      area = new Uint32Array(segs * 2),
      num = new Float32Array(segs * 2),
      sum = new Float32Array(segs * 6),
      mx = new Float64Array(segs * 2),
      my = new Float64Array(segs * 2);
    each((c, y, a, b, p) => {
      const S = sy[y];
      for (let x = a; x < b; x++, p++) {
        let t = seg[p];
        const j = S + sx[x],
          ax = axis[t >> 1];
        if (ax >= 0) {
          // by the darkest neighbour, so the pale rim of a dark stroke stays with the stroke
          let bp = j,
            bd = -1;
          const X = sx[x];
          for (let u = Math.max(0, S - w); u <= Math.min(N - w, S + w); u += w)
            for (let e = Math.max(0, X - 1); e <= Math.min(w - 1, X + 1); e++)
              if (D[u + e] > bd) {
                bd = D[u + e];
                bp = u + e;
              }
          three(bp * n);
          if (f3[ax] > m1[(t >> 1) * 3 + ax]) seg[p] = ++t;
          if (mix) mix.set(f3, p * 3);
        }
        area[t]++;
        mx[t] += x;
        my[t] += y;
        if (5 * D[j] < 4 * hi[j]) continue;
        const q = j * n;
        num[t]++;
        sum[t * 3] += data[q];
        sum[t * 3 + 1] += data[q + g1];
        sum[t * 3 + 2] += data[q + b1];
      }
    });
    const dots = [];
    for (let t = 0; t < segs * 2; t++)
      if (num[t]) {
        const m = num[t],
          x = mx[t] / area[t],
          y = my[t] / area[t];
        dots.push({
          s: t,
          a: area[t],
          tiny: dot.has(t >> 1),
          x,
          y,
          r: sum[t * 3] / m,
          g: sum[t * 3 + 1] / m,
          b: sum[t * 3 + 2] / m,
          even: 255 / Math.max(50, Q[sy[Math.min(H - 1, y | 0)] + sx[Math.min(W - 1, x | 0)]]),
        });
      }
    const inks = palette(dots, MM, W, H, o),
      of = new Uint8Array(segs * 2);
    dots.forEach((d) => {
      of[d.s] = d.ink + 1;
    });
    for (let t = 0; t < of.length; t++) if (!num[t] && area[t]) of[t] = of[t ^ 1] || 1;
    const hue = inks.map((c) => {
        const [r, g, b] = c.rgb;
        return [(77 * r + 150 * g + 29 * b) / 256, r - g, b - g];
      }),
      apart = (p, l) => {
        const c = hue[l - 1],
          a = 0.75 * (mix[p * 3] - c[0]),
          b = mix[p * 3 + 1] - c[1],
          d = mix[p * 3 + 2] - c[2];
        return a * a + b * b + d * d;
      };
    lab.fill(0);
    each((c, y, a, b, p) => {
      for (let x = a, i = y * W + a; x < b; x++, i++, p++) {
        const t = seg[p];
        let l = of[t];
        if (l && axis[t >> 1] >= 0 && of[t ^ 1] && of[t ^ 1] !== l && apart(p, of[t ^ 1]) < apart(p, l)) l = of[t ^ 1];
        lab[i] = l;
      }
    });
    if (split)
      for (let t = 0; t < 2; t++) {
        const old = lab.slice();
        each((c, y, a, b, p) => {
          if (y < 3 || y > H - 4) return;
          for (let x = a, i = y * W + a; x < b; x++, i++, p++) {
            if (axis[seg[p] >> 1] < 0 || x < 3 || x > W - 4) continue;
            const v = [0, 0, 0, 0, 0, 0, 0, 0, 0];
            for (let j = -3; j <= 3; j++) for (let e = -3; e <= 3; e++) v[old[i + j * W + e]]++;
            let m = old[i];
            for (let l = 1; l < 9; l++) if (v[l] > v[m]) m = l;
            lab[i] = m;
          }
        });
      } // there a pixel goes with most of its neighbours
    inks.forEach((c, i) => {
      // under uneven light one ink is not one colour: a small picture of its colour then
      c.g = tone(...c.rgb);
      if (c.area < 40 * MM * MM) return;
      const own = dots.filter((d) => d.ink === i),
        l = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b,
        cw = Math.max(1, Math.ceil(W / (5 * MM))),
        ch = Math.max(1, Math.ceil(H / (5 * MM))),
        a = new Float32Array(cw * ch * 3),
        m = new Float32Array(cw * ch),
        at = (d) => Math.min(ch - 1, ((d.y / H) * ch) | 0) * cw + Math.min(cw - 1, ((d.x / W) * cw) | 0),
        mean = l(...own.reduce((s, d) => [s[0] + d.r * d.a, s[1] + d.g * d.a, s[2] + d.b * d.a], [0, 0, 0]).map((v) => v / c.area));
      own.forEach((d) => {
        const j = at(d);
        m[j] += d.a;
        a[j * 3] += d.r * d.a;
        a[j * 3 + 1] += d.g * d.a;
        a[j * 3 + 2] += d.b * d.a;
      });
      for (let j = 0; j < m.length; j++)
        if (m[j]) {
          for (let q = 0; q < 3; q++) a[j * 3 + q] /= m[j];
          m[j] = 1;
        }
      fillGaps(a, m, cw, ch, 3);
      const b = new Float32Array(a.length);
      for (let q = 0; q < 3; q++)
        box(
          a.filter((_, j) => j % 3 === q),
          cw,
          ch,
          1,
        ).forEach((v, j) => {
          b[j * 3 + q] = v;
        });
      let v0 = 0,
        v1 = 0;
      own.forEach((d) => {
        const j = at(d) * 3,
          v = l(d.r, d.g, d.b);
        v0 += d.a * (v - mean) ** 2;
        v1 += d.a * (v - l(b[j], b[j + 1], b[j + 2])) ** 2;
      });
      v0 /= c.area;
      v1 /= c.area;
      if (v0 < 169 || v1 > 0.6 * v0) return;
      const down = 0.5 * Math.sqrt(v1),
        g = new Float32Array(cw * ch),
        row = new Float32Array(w);
      c.map = { a: b.map((v) => Math.max(0, v - down)), w: cw, h: ch, fx: cw / w, fy: ch / h };
      for (let j = 0; j < g.length; j++) g[j] = tone(c.map.a[j * 3], c.map.a[j * 3 + 1], c.map.a[j * 3 + 2]);
      c.gs = new Uint8Array(N);
      for (let y = 0; y < h; y++) {
        stretch(c.map, g, 1, w, y, row);
        c.gs.set(row, y * w);
      }
    });
    // ---------- letters and logos with a shading of their own: their colour is a small picture, their outline stays as crisp as any ink ----------
    {
      const on = new Uint8Array(N);
      for (let y = 0, i = 0; y < H; y++) {
        const S = sy[y];
        for (let x = 0; x < W; x++, i++) if (lab[i]) on[S + sx[x]] = lab[i];
      }
      const core = reach(on, w, h, Math.max(1, Math.round(0.2 * mm)), false),
        q = Math.max(2, Math.round(0.5 * mm)),
        qw = Math.ceil(w / q),
        E = new Float32Array(qw * Math.ceil(h / q) * 4),
        S = new Float32Array(R.parts * 8),
        step = Math.max(1, Math.round(0.25 * mm));
      const wrong = (j, x, y, l) => {
        const c = inks[l - 1],
          m = c.map,
          a = m ? m.a : c.rgb,
          o = m ? (Math.min(m.h - 1, (y * m.fy) | 0) * m.w + Math.min(m.w - 1, (x * m.fx) | 0)) * 3 : 0,
          r = data[j * n] - a[o],
          g = data[j * n + g1] - a[o + 1],
          b = data[j * n + b1] - a[o + 2];
        f3[0] = (0.75 * (77 * r + 150 * g + 29 * b)) / 256;
        f3[1] = r - g;
        f3[2] = b - g;
      };
      for (let y = 0, j = 0; y < h; y++)
        for (let x = 0; x < w; x++, j++)
          if (core[j]) {
            const e = (((y / q) | 0) * qw + ((x / q) | 0)) * 4;
            wrong(j, x, y, on[j]);
            E[e] += f3[0];
            E[e + 1] += f3[1];
            E[e + 2] += f3[2];
            E[e + 3]++;
          }
      const seam = (j, d, l) => {
        // two inks meet where the scan has no edge
        const a = inks[on[j] - 1].rgb,
          b = inks[l - 1].rgb,
          u = j - d * step,
          v = j + d * (step + 1);
        if (u < 0 || v >= N || !core[u] || !core[v]) return 0;
        const model = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        return Math.hypot(data[u * n] - data[v * n], data[u * n + g1] - data[v * n + g1], data[u * n + b1] - data[v * n + b1]) < 0.5 * model
          ? 1
          : 0;
      };
      each((c, y, a, b) => {
        const J = sy[y],
          Y = J / w;
        for (let x = a; x < b; x++) {
          const X = sx[x],
            j = J + X;
          if (!core[j]) continue;
          const e = (((Y / q) | 0) * qw + ((X / q) | 0)) * 4,
            m = E[e + 3],
            o = c * 8;
          S[o + 3]++;
          S[o + 6] += data[j * n] - data[j * n + g1];
          S[o + 7] += data[j * n + b1] - data[j * n + g1];
          for (let t = 0; t < 3; t++) {
            const v = E[e + t] / m;
            S[o + t] += v;
            S[o + 4] += v * v;
          }
          const r = on[j + 1],
            d = on[j + w];
          if (r && r !== on[j]) S[o + 5] += seam(j, 1, r);
          if (d && d !== on[j]) S[o + 5] += seam(j, w, d);
        }
      });
      const found = [];
      for (let c = 0; c < R.parts; c++) {
        const o = c * 8,
          m = S[o + 3];
        if (m < 0.8 * MM * MM) continue;
        const u = [S[o] / m, S[o + 1] / m, S[o + 2] / m],
          spread = Math.sqrt(Math.max(0, S[o + 4] / m - u[0] * u[0] - u[1] * u[1] - u[2] * u[2])),
          bw = R.x1[c] - R.x0[c],
          bh = R.y1[c] - R.y0[c];
        if (bw * bh > 400 * MM * MM && m < (bw * bh > 0.35 * W * H ? 0.2 : 0.03) * bw * bh) continue; // a table is lines, not a shape
        found.push({
          c,
          spread,
          off: Math.hypot(u[1], u[2]),
          seam: S[o + 5] / MM,
          hue: Math.hypot(S[o + 6], S[o + 7]) / m,
          box: [R.x0[c], R.y0[c], R.x1[c], R.y1[c]],
        });
      }
      const far = o.shade || 12,
        hued = found.filter((f) => f.hue > 36 && (f.spread > far || f.off > 2 * far)),
        rich = found.filter((f) => f.seam > 1.5 || hued.includes(f)); // black print may be uneven, and so may a whole page: that is no shading
      if (o.time)
        note.push(
          'rich ' +
            rich
              .map((f) => `${f.spread.toFixed(1)}/${f.seam.toFixed(1)}/${f.off.toFixed(0)}/${f.hue.toFixed(0)}`)
              .slice(0, 40)
              .join(' '),
        );
      if (rich.length) {
        const s = Math.min(1, o.photo / dpi),
          mw = Math.max(1, Math.round(w * s)),
          mh = Math.max(1, Math.round(h * s)),
          a = new Float32Array(mw * mh * 3),
          k1 = new Float32Array(mw * mh),
          pick = new Uint8Array(R.parts),
          gap = 8 * MM,
          groups = [];
        for (const f of rich) {
          pick[f.c] = 1;
          let b = f.box;
          for (let i = groups.length - 1; i >= 0; i--) {
            const g = groups[i].box;
            if (b[0] < g[2] + gap && g[0] < b[2] + gap && b[1] < g[3] + gap && g[1] < b[3] + gap) {
              b = [Math.min(b[0], g[0]), Math.min(b[1], g[1]), Math.max(b[2], g[2]), Math.max(b[3], g[3])];
              groups.splice(i, 1);
            }
          }
          groups.push({ box: b });
        }
        for (let more = true; more;) {
          // the paler letters of the same word
          more = false;
          for (const f of found)
            if (!pick[f.c] && f.hue > 30 && (f.spread > far / 2 || f.off > far)) {
              const g = groups.find(
                ({ box: g }) => f.box[0] < g[2] + 2 * MM && g[0] < f.box[2] + 2 * MM && f.box[1] < g[3] && g[1] < f.box[3],
              );
              if (g) {
                g.box = [
                  Math.min(g.box[0], f.box[0]),
                  Math.min(g.box[1], f.box[1]),
                  Math.max(g.box[2], f.box[2]),
                  Math.max(g.box[3], f.box[3]),
                ];
                pick[f.c] = 1;
                rich.push(f);
                more = true;
              }
            }
        }
        while (groups.length > 4) {
          let p = 0,
            t = 1,
            best = Infinity;
          for (let i = 0; i < groups.length; i++)
            for (let j = i + 1; j < groups.length; j++) {
              const g = groups[i].box,
                e = groups[j].box,
                v = (Math.max(g[2], e[2]) - Math.min(g[0], e[0])) * (Math.max(g[3], e[3]) - Math.min(g[1], e[1]));
              if (v < best) {
                best = v;
                p = i;
                t = j;
              }
            }
          const g = groups[p].box,
            e = groups[t].box;
          groups[p].box = [Math.min(g[0], e[0]), Math.min(g[1], e[1]), Math.max(g[2], e[2]), Math.max(g[3], e[3])];
          groups.splice(t, 1);
        }
        // pieces scattered over a page are the wear of an old print, not a logo
        const inside = (b, g, by) => b[0] >= g[0] - by && b[1] >= g[1] - by && b[2] <= g[2] + by && b[3] <= g[3] + by;
        for (let i = groups.length - 1; i >= 0; i--) {
          const g = groups[i].box,
            all = (g[2] - g[0]) * (g[3] - g[1]),
            own = rich.filter((f) => inside(f.box, g, 0));
          if (all > 0.04 * W * H && own.reduce((s, f) => s + R.area[f.c], 0) < 0.12 * all) {
            own.forEach((f) => {
              pick[f.c] = 0;
              f.c = -1;
            });
            groups.splice(i, 1);
          }
        }
        for (let c = 0; c < R.parts; c++)
          if (!pick[c] && R.area[c] >= least && groups.some((g) => inside([R.x0[c], R.y0[c], R.x1[c], R.y1[c]], g.box, MM))) {
            pick[c] = 1;
            rich.push({ c, box: [R.x0[c], R.y0[c], R.x1[c], R.y1[c]] });
          } // the rest of the word or the sign
        each((c, y, x0, x1) => {
          if (!pick[c]) return;
          const J = sy[y],
            my1 = Math.min(mh - 1, ((J / w) * s) | 0) * mw;
          for (let x = x0; x < x1; x++) {
            const j = J + sx[x];
            if (!core[j] && 5 * D[j] < 4 * hi[j]) continue; // the pale rim towards the paper; inside, a pale spot is a colour of its own
            const e = my1 + Math.min(mw - 1, (sx[x] * s) | 0);
            k1[e]++;
            a[e * 3] += data[j * n];
            a[e * 3 + 1] += data[j * n + g1];
            a[e * 3 + 2] += data[j * n + b1];
          }
        });
        for (let e = 0; e < k1.length; e++)
          if (k1[e]) {
            for (let t = 0; t < 3; t++) a[e * 3 + t] /= k1[e];
            k1[e] = 1;
          }
        const map = { a: fillGaps(a, k1, mw, mh, 3), w: mw, h: mh, fx: mw / w, fy: mh / h, fine: true },
          g = new Float32Array(mw * mh),
          gs = new Uint8Array(N),
          row = new Float32Array(w);
        for (let e = 0; e < g.length; e++) g[e] = tone(a[e * 3], a[e * 3 + 1], a[e * 3 + 2]);
        for (let y = 0; y < h; y++) {
          stretch(map, g, 1, w, y, row);
          gs.set(row, y * w);
        }
        const first = inks.length;
        if (groups.length) groups.forEach(() => inks.push({ rgb: [0, 0, 0], g: 0, area: 0, map, gs }));
        const of = new Uint8Array(R.parts);
        for (const f of rich) if (f.c >= 0) of[f.c] = first + 1 + groups.findIndex((g) => inside(f.box, g.box, MM));
        each((c, y, x0, x1) => {
          if (of[c]) lab.fill(of[c], y * W + x0, y * W + x1);
        });
      }
    }
    lap('inks');
    const { res, mend, paint } = fit(
      lab,
      inks,
      P,
      D,
      hi,
      deep,
      w,
      h,
      W,
      H,
      k,
      soft,
      o.smooth * clamp((fine / 200) ** 2, 0.5, 1.5),
      o.rim || 0.045,
    );
    if (fills.wide) {
      /* A coloured shape with darker print on it: close to the print only the print was dark enough to be cut out. What lies between the two
       * is as dark as the shape, so it is the shape and not paper. From the wide shapes on, through the letters into their openings. */
      const r = Math.max(2, Math.round(0.6 * mm)),
        on = new Uint8Array(N);
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (lab[i]) on[sy[y] + sx[x]] = 1;
      const core = reach(on, w, h, r, false),
        Z = runsOf(reach(core, w, h, r, true), w, h),
        todo = [],
        been = new Uint8Array(W * H);
      for (let y = 1, i = W; y < H - 1; y++, i += W) {
        const v = sy[y] / w;
        for (let z = Z.at[v]; z < Z.at[v + 1]; z++)
          if (Z.area[Z.id[z]] > 10 * mm * mm)
            for (let x = Math.max(1, Math.ceil(Z.a[z] * k)), e = Math.min(W - 1, Z.b[z] * k); x < e; x++) {
              const q = i + x;
              if (lab[q] && !(lab[q - 1] && lab[q + 1] && lab[q - W] && lab[q + W])) todo.push(q, Z.id[z], lab[q]);
            }
      }
      while (todo.length) {
        const l = todo.pop(),
          c = todo.pop(),
          i = todo.pop(),
          { rgb, gs, g } = inks[l - 1];
        for (const e of [i - 1, i + 1, i - W, i + W]) {
          const v = (e / W) | 0,
            X = sx[e - v * W],
            j = sy[v] + X,
            Y = sy[v] / w,
            p = j * n;
          if (X <= Z.x0[c] || X >= Z.x1[c] || Y <= Z.y0[c] || Y >= Z.y1[c] || been[e] || lab[e] === l) continue;
          if (!lab[e]) {
            if (D[j] < Math.max(dust, 0.75 * (P[j] - (gs ? gs[j] : g)))) continue;
            if (!gs && (data[p] > rgb[0] + 20 || data[p + g1] > rgb[1] + 20 || data[p + b1] > rgb[2] + 20)) continue;
            lab[e] = l;
            paint(e - v * W, v);
          } else if (core[j]) continue;
          been[e] = 1;
          todo.push(e, c, l);
        }
      }
    }
    lap('fit');

    // ---------- the background: everything that is not ink, the holes under the letters filled from around them ----------
    const cover = new Float32Array(N),
      own = new Uint8Array(N),
      used = new Uint8Array(N),
      flat = new Uint8Array(N),
      one = 1 / (k * k),
      rn = Math.max(1, Math.round(0.2 * mm)),
      rf = Math.max(2, Math.round(0.7 * mm));
    let near, far;
    const wear = () => {
      cover.fill(0);
      own.fill(0);
      used.fill(0);
      for (let y = 0, i = 0; y < H; y++) {
        const S = sy[y];
        for (let x = 0; x < W; x++, i++)
          if (lab[i]) {
            const j = S + sx[x];
            used[j] = 1;
            own[j] = lab[i];
            cover[j] += one;
          }
      }
      fills.forEach((f, q) => {
        f.g = tone(...f.rgb);
        for (let i = 0; i < N; i++)
          if (f.on[i]) {
            used[i] = 1;
            flat[i] = q + 1;
          }
      });
      near = reach(used, w, h, rn, true);
      far = reach(used, w, h, rf, true);
    };
    wear();
    /* free: where pictures lie, what is there is no ground (its letters would run into the gaps beside them)
     * show: what the pictures themselves have to show, a little more than that, so no light line runs along the cut in the inks above */
    const ground = (dots, free, show) => {
      const s = Math.min(1, dots / dpi),
        bw = Math.max(8, Math.round(w * s)),
        bh = Math.max(8, Math.round(h * s)),
        a = new Float32Array(bw * bh * 3),
        kw = new Float32Array(bw * bh),
        inn = show && new Float32Array(bw * bh * 4),
        fx = bw / w,
        fy = bh / h,
        whole = 1 / (fx * fy);
      for (let y = 0, i = 0; y < h; y++) {
        const S = Math.min(bh - 1, (y * fy) | 0) * bw;
        for (let x = 0; x < w; x++, i++) {
          const j = S + Math.min(bw - 1, (x * fx) | 0),
            p = i * n;
          if (show && show[i]) {
            inn[j * 4] += data[p];
            inn[j * 4 + 1] += data[p + g1];
            inn[j * 4 + 2] += data[p + b1];
            inn[j * 4 + 3]++;
            continue;
          }
          if (near[i] || (far[i] && D[i] > 4) || (free && free[i])) continue;
          kw[j]++;
          a[j * 3] += data[p];
          a[j * 3 + 1] += data[p + g1];
          a[j * 3 + 2] += data[p + b1];
        }
      }
      const seen = show && kw.slice();
      for (let i = 0; i < kw.length; i++) {
        const m = kw[i] < 0.2 * whole ? 0 : 1 / kw[i];
        for (let q = 0; q < 3; q++) a[i * 3 + q] *= m;
        kw[i] = m ? 1 : 0;
      }
      fillGaps(a, kw, bw, bh, 3);
      for (let i = 0; show && i < seen.length; i++) {
        const c = inn[i * 4 + 3];
        if (c) for (let q = 0; q < 3; q++) a[i * 3 + q] = (a[i * 3 + q] * seen[i] + inn[i * 4 + q]) / (seen[i] + c);
      }
      return { a, w: bw, h: bh, fx, fy };
    };
    // how far the rebuilt page is from the scan, in the grey picture, two pixels to one
    const hw = Math.ceil(w / 2),
      hh = Math.ceil(h / 2),
      cell = 2 * Math.max(2, Math.round(mm)),
      gw = Math.ceil(w / cell),
      gh = Math.ceil(h / cell);
    const errors = (bg, gate) => {
      const g = new Float32Array(bg.w * bg.h),
        e = new Float32Array(hw * hh),
        row = new Float32Array(w);
      for (let i = 0; i < g.length; i++) g[i] = tone(bg.a[i * 3], bg.a[i * 3 + 1], bg.a[i * 3 + 2]);
      for (let y = 0; y < h; y++) {
        let i = y * w;
        if (gate) {
          const C = ((y / cell) | 0) * gw;
          let go = false;
          for (let x = 0; x < gw && !go; x++) go = gate[C + x] > 0;
          if (!go) continue;
        }
        stretch(bg, g, 1, w, y, row);
        const E = (y >> 1) * hw;
        for (let x = 0; x < w; x++, i++) {
          const c = cover[i];
          e[E + (x >> 1)] +=
            ((flat[i] ? (fills[flat[i] - 1].own ? 255 : fills[flat[i] - 1].g) : row[x]) - P[i]) * (c < 1 ? 1 - c : 0) - res[i];
        }
      }
      for (let i = 0; i < e.length; i++) e[i] /= 4;
      return e;
    };
    const cells = (a, aw, ah) => {
      const m = new Float32Array(gw * gh),
        c = new Uint32Array(gw * gh),
        s = aw === w ? cell : cell / 2;
      for (let y = 0, i = 0; y < ah; y++) {
        const S = ((y / s) | 0) * gw;
        for (let x = 0; x < aw; x++, i++) {
          const j = S + ((x / s) | 0),
            v = a[i];
          m[j] += v < 0 ? -v : v;
          c[j]++;
        }
      }
      for (let j = 0; j < m.length; j++) m[j] /= c[j] || 1;
      return m;
    };
    const wide = (e) => cells(box(e, hw, hh, Math.max(1, Math.round(0.2 * mm))), hw, hh);
    const rest = (bg, miss, lost) => {
      // what neither ink nor clean paper tells (a shadow, a pale stroke beside a dark one) goes into the background
      const lim = 7 * care,
        z0 = cells(lost, w, h),
        gate = miss.map((v, j) => (v > lim ? v : z0[j] ? 1 : 0));
      if (!gate.some((v) => v > 0)) return;
      const e = errors(bg, gate);
      const a = new Float32Array(bg.a.length),
        m = new Float32Array(bg.w * bg.h),
        row = new Float32Array(w * 3),
        z = box(e, hw, hh, 1),
        pale = new Uint8Array(hw * hh);
      for (let j = 0; j < pale.length; j++) if (e[j] > 12) pale[j] = 1;
      const thick = o.thick === 0 ? pale : new Uint8Array(hw * hh);
      if (o.thick !== 0)
        for (let y = 0; y < hh - 1; y++)
          for (let x = 0, j = y * hw; x < hw - 1; x++, j++)
            if (pale[j] && pale[j + 1] && pale[j + hw] && pale[j + hw + 1]) thick[j] = thick[j + 1] = thick[j + hw] = thick[j + hw + 1] = 1; // not the last row of a line that ink could not follow
      for (let y = 0; y < h; y++) {
        const C = ((y / cell) | 0) * gw;
        let go = false;
        for (let x = 0; x < gw && !go; x++) go = gate[C + x] > 0;
        if (!go) continue;
        stretch(bg, bg.a, 3, w, y, row);
        const S = Math.min(bg.h - 1, (y * bg.fy) | 0) * bg.w;
        for (let x = 0, i = y * w; x < w; x++, i++) {
          const gt = gate[C + ((x / cell) | 0)];
          if (!gt) continue;
          const c = Math.min(1, cover[i]);
          if (c > 0.7 || flat[i]) continue;
          const j = S + Math.min(bg.w - 1, (x * bg.fx) | 0),
            v = z[(y >> 1) * hw + (x >> 1)];
          m[j]++;
          if (v < 9 || (!near[i] && !far[i]) || (gt === 1 && !lost[i]) || (!lost[i] && !thick[(y >> 1) * hw + (x >> 1)])) continue;
          const p = i * n,
            r = row[x * 3],
            g = row[x * 3 + 1],
            b = row[x * 3 + 2],
            u = Math.min(1, (Math.min(1, (v - 9) / 9) * v) / Math.max(8, tone(r, g, b) - G[i]) / (1 - c));
          a[j * 3] += (data[p] - r) * u;
          a[j * 3 + 1] += (data[p + g1] - g) * u;
          a[j * 3 + 2] += (data[p + b1] - b) * u;
        }
      }
      for (let j = 0; j < m.length; j++)
        if (m[j]) for (let q = 0; q < 3; q++) bg.a[j * 3 + q] = clamp(bg.a[j * 3 + q] + a[j * 3 + q] / m[j], 0, 255);
    };
    let bg = ground(o.bg);
    if (n > 1 && !o.gray) {
      // the hue of each ink: all the light it takes away, soft edges included, in places where it is alone
      const S = inks.map(() => [0, 0, 0, 0]),
        row = new Float32Array(w * 3),
        one = new Uint8Array(hw * hh);
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0, j = (y >> 1) * hw; x < w; x++, i++) {
          const l = flat[i] ? 255 : own[i],
            q = j + (x >> 1);
          if (l && one[q] !== l) one[q] = one[q] ? 255 : l;
        }
      const top = reach(one, hw, hh, Math.max(1, Math.round(0.24 * mm)), true),
        low = reach(
          one.map((v) => (v ? 256 - v : 0)),
          hw,
          hh,
          Math.max(1, Math.round(0.24 * mm)),
          true,
        ); // the largest and the smallest ink close by
      for (let y = 0; y < h; y++) {
        const J = (y >> 1) * hw;
        let go = false;
        for (let x = 0; x < hw && !go; x++) go = top[J + x] > 0 && top[J + x] === 256 - low[J + x];
        if (!go) continue;
        stretch(bg, bg.a, 3, w, y, row);
        for (let x = 0, i = y * w; x < w; x++, i++) {
          const j = J + (x >> 1),
            c = top[j];
          if (!c || c === 255 || c !== 256 - low[j]) continue;
          const s = S[c - 1],
            p = i * n;
          s[3] += cover[i];
          s[0] += row[x * 3] - data[p];
          s[1] += row[x * 3 + 1] - data[p + 1];
          s[2] += row[x * 3 + 2] - data[p + 2];
        }
      }
      inks.forEach((c, i) => {
        // its depth stays as the shapes were fitted with
        const s = S[i];
        if (c.map || s[3] < 2 * mm * mm) return;
        const at = (f) => [0, 1, 2].map((q) => clamp(sheet[q] - (f * s[q]) / s[3], 0, 255));
        let lo = 0.4,
          up = 1.6;
        for (let t = 0; t < 12; t++) {
          const f = (lo + up) / 2;
          if (tone(...at(f)) > c.g) lo = f;
          else up = f;
        }
        const v = at(lo);
        if (Math.abs(tone(...v) - c.g) < 6) c.rgb = v;
      });
    }
    const e = errors(bg),
      miss = wide(e);
    lap('ground');

    // ---------- pictures: where flat inks on paper cannot tell the scan ----------
    const under = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (!flat[i] && cover[i] <= 0.5) under[i] = Q[i] - P[i];
    const shots = pictures(miss, cells(under, w, h), cells(cover, w, h), gw, gh, care);
    if (fills.wide) {
      const { wide } = fills,
        told = new Uint8Array(gw * gh);
      shots.forEach((s) => s.on.forEach((v, j) => v && (told[j] = 1)));
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0, C = ((y / cell) | 0) * gw; x < w; x++, i++) if (wide[i] && told[C + ((x / cell) | 0)]) wide[i] = 0;
      const painted = (y, row) => {
        stretch(bg, bg.a, 3, w, y, row);
        for (let x = 0, i = y * w; x < w; x++, i++) {
          if (flat[i]) row.set(fills[flat[i] - 1].rgb, x * 3);
          if (!own[i]) continue;
          const { map: m, rgb } = inks[own[i] - 1],
            a = m ? m.a : rgb,
            e = m ? (Math.min(m.h - 1, (y * m.fy) | 0) * m.w + Math.min(m.w - 1, (x * m.fx) | 0)) * 3 : 0;
          for (let q = 0; q < 3; q++) row[x * 3 + q] += (a[e + q] - row[x * 3 + q]) * cover[i]; // right on average, not for each pixel
        }
      };
      shots.push(...strays(im, wide, painted, mm, cell, gw, gh));
    }
    let free = null,
      show = null,
      share = 0;
    if (shots.length) {
      shots.forEach((s) => {
        share += s.cells / (gw * gh);
      });
      if (share > 0.85) return null;
      free = new Uint8Array(N);
      shots.forEach((s) => {
        for (let y = s.y0; y <= s.y1; y++)
          for (let x = s.x0; x <= s.x1; x++)
            if (s.on[y * gw + x])
              for (let v = y * cell; v < Math.min(h, (y + 1) * cell); v++)
                free.fill(1, v * w + x * cell, v * w + Math.min(w, (x + 1) * cell));
      });
      const inn = new Uint32Array(R.parts);
      each((c, y, a, b) => {
        for (let x = a; x < b; x++) if (free[sy[y] + sx[x]]) inn[c]++;
      });
      const go = new Uint8Array(N),
        stay = new Uint8Array(N),
        small = 20 * MM * MM;
      each((c, y, a, b) => {
        if (!inn[c] || R.area[c] > small) return;
        const t = 2 * inn[c] > R.area[c] ? go : stay;
        for (let x = a; x < b; x++) t[sy[y] + sx[x]] = 1;
      }); // letters go in or stay out whole
      const z = reach(go, w, h, Math.max(2, Math.round(0.4 * mm)), true),
        keep = reach(stay, w, h, 1, true);
      for (let i = 0; i < N; i++) if (z[i]) free[i] = 1;
      for (let y = 0, i = 0; y < H; y++) {
        const S = sy[y];
        for (let x = 0; x < W; x++, i++) if (lab[i] && free[S + sx[x]] && !keep[S + sx[x]]) lab[i] = 0;
      }
      show = reach(free, w, h, Math.max(1, Math.round(0.35 * mm)), true);
      shots.forEach((s) => {
        const m = Math.round(6 * mm),
          x0 = Math.max(0, s.x0 * cell - m),
          y0 = Math.max(0, s.y0 * cell - m),
          x1 = Math.min(w, (s.x1 + 1) * cell + m),
          y1 = Math.min(h, (s.y1 + 1) * cell + m),
          b = [w, h, 0, 0];
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++)
            if (show[y * w + x]) {
              if (x < b[0]) b[0] = x;
              if (x >= b[2]) b[2] = x + 1;
              if (y < b[1]) b[1] = y;
              if (y >= b[3]) b[3] = y + 1;
            }
        s.px = b;
      });
      fills.forEach((f) => {
        for (let i = 0; i < N; i++)
          if (free[i]) {
            f.on[i] = 0;
            f.D[i] = 0;
            flat[i] = 0;
          }
      });
      for (let i = 0; i < N; i++) if (free[i]) res[i] = -D[i];
      wear();
    }
    {
      let a = 0,
        d = 0;
      for (let i = 0; i < N; i++)
        if (cover[i] > 0.5) {
          a++;
          d += hi[i];
        }
      if (a > 6 * mm * mm && d / a < 2.4 * dust) return null;
    } // print hardly darker than the grain of the paper stays a picture
    const { left: lost, moved } = mend(o.off || 0.3, Math.max(1, Math.round(fine / 100)), 2 * dust, free);
    for (const q of moved) {
      const y = (q / W) | 0,
        x = q - y * W,
        i = sy[y] + sx[x],
        X = sx[x],
        Y = sy[y] / w,
        v = lab[q];
      cover[i] += v ? one : -one;
      if (cover[i] < 1e-4) {
        cover[i] = 0;
        used[i] = own[i] = 0;
      }
      if (!v) continue;
      own[i] = v;
      if (used[i]) continue;
      used[i] = 1;
      for (let j = Math.max(0, Y - rf); j <= Math.min(h - 1, Y + rf); j++)
        far.fill(1, j * w + Math.max(0, X - rf), j * w + Math.min(w, X + rf + 1));
      for (let j = Math.max(0, Y - rn); j <= Math.min(h - 1, Y + rn); j++)
        near.fill(1, j * w + Math.max(0, X - rn), j * w + Math.min(w, X + rn + 1));
    }
    straighten(lab, W, H);
    lap('mend');

    // ---------- packing ----------
    const parts = [],
      pack = (a, w, h, at, q) => {
        const u = Uint8ClampedArray.from(a);
        let c = 0,
          t = 0;
        if (n > 1 && !o.gray)
          for (let i = 0; i < u.length; i += 3) {
            const v = Math.max(u[i], u[i + 1], u[i + 2]) - Math.min(u[i], u[i + 1], u[i + 2]);
            if (v > 9) c++;
            if (v > 5) t++;
          }
        const gray = !!o.gray || n === 1 || (!o.space && c < 0.0008 * w * h && t < 0.02 * w * h);
        parts.push({ kind: 'jpeg', w, h, gray, at, bytes: jpeg({ data: u, w, h, n: 3 }, q, { gray }) });
      };
    let sharp = null;
    if (free) {
      // under a picture the background only has to be cheap; the picture itself is finer
      sharp = ground(o.photo, free, show);
      bg = ground(o.bg, free);
      for (let j = 0; j < miss.length; j++) if (shots.some((s) => s.on[j])) miss[j] = 0;
      rest(bg, miss, lost);
    } else rest(bg, miss, lost);
    if (o.calm) calm(bg, o.calm);
    const mean = [0, 0, 0];
    for (let i = 0; i < bg.a.length; i++) mean[i % 3] += bg.a[i];
    const paper = mean.map((v) => (v * 3) / bg.a.length);
    let off = 0;
    for (let i = 0; i < bg.a.length; i++) off = Math.max(off, Math.abs(bg.a[i] - paper[i % 3]));
    const color = (c) => {
      const v = c.map((v) => Math.round(clamp(v, 0, 255)));
      return o.gray ? new Array(3).fill(Math.round((77 * v[0] + 150 * v[1] + 29 * v[2]) / 256)) : v;
    };
    if (off < 3) parts.push({ kind: 'fill', color: color(paper) });
    else {
      bg = coarser(bg, o.even || 4);
      pack(bg.a, bg.w, bg.h, [0, 0, W, H], o.q);
    }
    shots.forEach((s) => {
      const x0 = Math.floor(s.px[0] * sharp.fx),
        y0 = Math.floor(s.px[1] * sharp.fy),
        x1 = Math.min(sharp.w, Math.ceil(s.px[2] * sharp.fx)),
        y1 = Math.min(sharp.h, Math.ceil(s.px[3] * sharp.fy)),
        pw = x1 - x0,
        d = new Float32Array(pw * (y1 - y0) * 3);
      for (let y = y0; y < y1; y++) d.set(sharp.a.subarray((y * sharp.w + x0) * 3, (y * sharp.w + x1) * 3), (y - y0) * pw * 3);
      pack(d, pw, y1 - y0, [(x0 / sharp.w) * W, (y0 / sharp.h) * H, (x1 / sharp.w) * W, (y1 / sharp.h) * H], o.pq || o.q);
    });
    const boxes = (a) => {
      const b = Array.from({ length: inks.length + 2 }, () => [W, H, 0, 0]);
      for (let y = 0, i = 0; y < H; y++)
        for (let x = 0; x < W; x++, i++) {
          const l = a[i];
          if (!l) continue;
          const e = b[l];
          if (x < e[0]) e[0] = x;
          if (x >= e[2]) e[2] = x + 1;
          if (y < e[1]) e[1] = y;
          e[3] = y + 1;
        }
      return b;
    };
    const shape = (a, l, c, map, [x0, y0, x1, y1]) => {
      // a small stamp gets a small mask; the others all cover the page, so no reader can round them apart
      if (x1 <= x0) return;
      if ((x1 - x0) * (y1 - y0) > 0.35 * W * H) {
        x0 = y0 = 0;
        x1 = W;
        y1 = H;
      }
      const bw = x1 - x0,
        bh = y1 - y0,
        b = new Uint8Array(bw * bh);
      for (let y = 0, j = 0; y < bh; y++) for (let x = 0, i = (y0 + y) * W + x0; x < bw; x++, i++, j++) if (a[i] === l) b[j] = 1;
      const p = { kind: 'mask', w: bw, h: bh, at: [x0, y0, x1, y1], color: color(c), bytes: jbig2(b, bw, bh), map: null };
      if (o.keep) p.bits = b;
      if (map) {
        const cw = map.fine ? Math.max(8, Math.round((bw / W) * map.w)) : Math.max(1, Math.ceil(bw / (5 * MM))),
          ch = map.fine ? Math.max(8, Math.round((bh / H) * map.h)) : Math.max(1, Math.ceil(bh / (5 * MM))),
          u = new Uint8ClampedArray(cw * ch * 3);
        for (let y = 0; y < ch; y++)
          for (let x = 0; x < cw; x++)
            for (let q = 0; q < 3; q++) {
              const fx = clamp(((x0 + ((x + 0.5) / cw) * bw) / W) * map.w - 0.5, 0, map.w - 1),
                fy = clamp(((y0 + ((y + 0.5) / ch) * bh) / H) * map.h - 0.5, 0, map.h - 1),
                u0 = fx | 0,
                v0 = fy | 0,
                u1 = Math.min(map.w - 1, u0 + 1),
                v1 = Math.min(map.h - 1, v0 + 1),
                a = fx - u0,
                b = fy - v0;
              u[(y * cw + x) * 3 + q] =
                (map.a[(v0 * map.w + u0) * 3 + q] * (1 - a) + map.a[(v0 * map.w + u1) * 3 + q] * a) * (1 - b) +
                (map.a[(v1 * map.w + u0) * 3 + q] * (1 - a) + map.a[(v1 * map.w + u1) * 3 + q] * a) * b;
            }
        const gray = !!o.gray || n === 1;
        p.map = { w: cw, h: ch, gray, bytes: jpeg({ data: u, w: cw, h: ch, n: 3 }, map.fine ? Math.max(70, o.pq || o.q) : 88, { gray }) };
      }
      parts.push(p);
    };
    fills.forEach((f) => {
      const a = fillShape(f, w, h, W, H, k, MM);
      shape(a, 1, f.rgb, null, boxes(a)[1]);
    });
    {
      const b = boxes(lab);
      inks.forEach((c, i) => shape(lab, i + 1, c.rgb, c.map, b[i + 1]));
    }
    lap('pack');
    return { w: W, h: H, parts, photo: share, note: o.time ? note.join(' ') + ` b${soft.toFixed(2)} d${dust.toFixed(0)}` : '' };
  }
  // ---------- หาขอบกระดาษในภาพถ่าย ----------
  const cross = (ax, ay, bx, by) => ax * by - ay * bx;
  function meet(l, m) {
    // two lines x*c + y*s = r
    const d = l.c * m.s - m.c * l.s;
    return Math.abs(d) < 1e-6 ? null : [(l.r * m.s - m.r * l.s) / d, (l.c * m.r - m.c * l.r) / d];
  }
  function morph(a, w, h, r, op) {
    // max or min over a square of 2r + 1, by doubling the window
    const big = op === Math.max,
      L = 2 * r + 1,
      pad = big ? -1e9 : 1e9,
      W = w + 2 * r,
      t = new Float32Array(w * (h + 2 * r)).fill(pad),
      b = new Float32Array(W),
      o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      b.fill(pad);
      b.set(a.subarray(y * w, y * w + w), r);
      for (let l = 1, d; l < L; l += d) {
        d = Math.min(l, L - l);
        const e = W - d;
        if (big) {
          for (let x = 0; x < e; x++) if (b[x + d] > b[x]) b[x] = b[x + d];
        } else for (let x = 0; x < e; x++) if (b[x + d] < b[x]) b[x] = b[x + d];
      }
      t.set(b.subarray(0, w), (y + r) * w);
    }
    for (let l = 1, d; l < L; l += d) {
      d = Math.min(l, L - l);
      const D = d * w,
        e = t.length - D;
      if (big) {
        for (let i = 0; i < e; i++) if (t[i + D] > t[i]) t[i] = t[i + D];
      } else for (let i = 0; i < e; i++) if (t[i + D] < t[i]) t[i] = t[i + D];
    }
    o.set(t.subarray(0, w * h));
    return o;
  }
  /* Returns { best, near }: each { quad: 4 corners 0..1 (clockwise), sure: 0..1 } or null. told: roughly where the sheet is, if known;
   * near is the best frame close to that.
   * Straight edges are collected, then the four that best frame an evenly lit sheet are taken: each side needs an edge
   * along its length and a different surface on its outer side (a table printed on the page has paper on both). */
  function linePage(im, told) {
    const S = 420,
      k = Math.min(1, S / Math.max(im.w, im.h)),
      sm = resize(im, Math.max(40, Math.round(im.w * k)), Math.max(40, Math.round(im.h * k))),
      { w, h, n } = sm,
      N = w * h,
      ch = [0, 1, 2].map((c) => {
        const a = new Float32Array(N);
        for (let i = 0; i < N; i++) a[i] = sm.data[i * n + (n > 1 ? c : 0)];
        return a;
      });
    // letters are thin and dark on the sheet: closing wipes them out and leaves the outline of the sheet
    const cl = ch.map((a) => box(morph(morph(a, w, h, 4, Math.max), w, h, 4, Math.min), w, h, 1)),
      mag = new Float32Array(N),
      gx = new Float32Array(N),
      gy = new Float32Array(N);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        for (const a of cl) {
          const p = a[i - w - 1],
            q = a[i - w],
            r = a[i - w + 1],
            s = a[i - 1],
            t = a[i + 1],
            u = a[i + w - 1],
            v = a[i + w],
            z = a[i + w + 1];
          const X = (r + 2 * t + z - p - 2 * s - u) / 8,
            Y = (u + 2 * v + z - p - 2 * q - r) / 8,
            m = Math.hypot(X, Y);
          if (m > mag[i]) {
            mag[i] = m;
            gx[i] = X;
            gy[i] = Y;
          }
        }
      }
    const sorted = Float32Array.from(mag).sort(),
      strong = Math.max(2.2, Math.min(7, sorted[Math.floor(N * 0.93)])),
      full = strong * 2.2;
    // Hough vote, each edge point only for the directions its gradient allows
    const TH = 180,
      diag = Math.ceil(Math.hypot(w, h)),
      R = 2 * diag + 1,
      acc = new Float32Array(TH * R),
      cs = [],
      sn = [];
    for (let t = 0; t < TH; t++) {
      cs[t] = Math.cos((t * Math.PI) / TH);
      sn[t] = Math.sin((t * Math.PI) / TH);
    }
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x,
          m = mag[i];
        if (m < strong * 0.6) continue;
        const nx = gx[i] / m,
          ny = gy[i] / m,
          qx = Math.round(nx),
          qy = Math.round(ny); // thin the edge
        if (mag[i + qy * w + qx] > m || mag[i - qy * w - qx] > m) continue;
        const a = Math.round(((Math.atan2(ny, nx) * TH) / Math.PI + TH) % TH),
          v = Math.min(1, m / full);
        for (let d = -5; d <= 5; d++) {
          const t = (a + d + TH) % TH;
          acc[t * R + Math.round(x * cs[t] + y * sn[t]) + diag] += v * (1 - Math.abs(d) * 0.06);
        }
      }
    const lines = [],
      tall = Math.max(12, 0.1 * Math.min(w, h)),
      sum = new Float32Array(TH * R);
    for (let t = 0; t < TH; t++) for (let r = 1; r < R - 1; r++) sum[t * R + r] = acc[t * R + r - 1] + acc[t * R + r] + acc[t * R + r + 1];
    for (let c = 0; c < 26; c++) {
      let b = 0,
        bv = tall;
      for (let i = 0; i < sum.length; i++)
        if (sum[i] > bv) {
          bv = sum[i];
          b = i;
        }
      if (!b) break;
      const t = (b / R) | 0,
        r = (b % R) - diag;
      lines.push({ c: cs[t], s: sn[t], r, t, v: bv });
      // clear the lines that are the same one again
      const cx = w / 2,
        cy = h / 2,
        off = r - cx * cs[t] - cy * sn[t];
      for (let d = -7; d <= 7; d++) {
        let u = t + d,
          sg = 1;
        if (u < 0) {
          u += TH;
          sg = -1;
        } else if (u >= TH) {
          u -= TH;
          sg = -1;
        }
        const mid = sg * off + cx * cs[u] + cy * sn[u] + diag;
        for (let q = -7; q <= 7; q++) {
          const p = Math.round(mid + q);
          if (p >= 0 && p < R) sum[u * R + p] = 0;
        }
      }
    }
    [
      [1, 0, 0],
      [1, 0, w - 1],
      [0, 1, 0],
      [0, 1, h - 1],
    ].forEach(([c, s, r]) => lines.push({ c, s, r, t: c ? 0 : 90, edge: true }));
    const L = lines.length,
      apart = (a, b) => {
        const d = Math.abs(a.t - b.t) % TH;
        return Math.min(d, TH - d);
      },
      pairs = [];
    for (let a = 0; a < L; a++)
      for (let b = a + 1; b < L; b++)
        if (
          apart(lines[a], lines[b]) <= 38 &&
          !(lines[a].edge && lines[b].edge && lines[a].t === lines[b].t && lines[a].r === lines[b].r)
        ) {
          const m = [w / 2, h / 2],
            da = m[0] * lines[a].c + m[1] * lines[a].s - lines[a].r,
            foot = [m[0] - da * lines[a].c, m[1] - da * lines[a].s];
          if (Math.abs(foot[0] * lines[b].c + foot[1] * lines[b].s - lines[b].r) > 0.18 * Math.min(w, h)) pairs.push([a, b]);
        }
    const at = (a, x, y) => a[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)],
      inside = (x, y, m) => x >= m && y >= m && x < w - m && y < h - m;
    // how well one side (p to q, sheet on its left-hand normal nx, ny) is backed by the picture
    const memo = new Map();
    const side = (p, q, id) => {
      const key = id + '|' + (p[0] >> 2) + ',' + (p[1] >> 2) + '|' + (q[0] >> 2) + ',' + (q[1] >> 2);
      if (memo.has(key)) return memo.get(key);
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        len = Math.hypot(dx, dy),
        nx = -dy / len,
        ny = dx / len,
        m = 28;
      let edge = 0,
        seen = 0,
        out = 0,
        diff = 0,
        ins = 0;
      for (let i = 0; i < m; i++) {
        const t = 0.04 + (0.92 * (i + 0.5)) / m,
          x = p[0] + dx * t,
          y = p[1] + dy * t;
        if (!inside(x, y, 3)) {
          out++;
          continue;
        }
        seen++;
        let best = 0;
        for (let o = -2; o <= 2; o++) {
          const X = Math.round(x + nx * o),
            Y = Math.round(y + ny * o),
            j = Y * w + X,
            g = mag[j];
          if (g > best && Math.abs(gx[j] * nx + gy[j] * ny) > 0.86 * g) best = g;
        }
        edge += Math.min(1, best / full);
        let d = 0,
          br = 0;
        for (const a of cl) {
          const u = at(a, x + nx * 6, y + ny * 6),
            v = at(a, x - nx * 6, y - ny * 6);
          d = Math.max(d, Math.abs(u - v));
          br += (u - v) / 3;
        }
        diff += Math.min(1, d / 26);
        ins += clamp(br / 30, -1, 1);
      }
      const r =
        seen < 6 ? { edge: 0.55, diff: 0.45, ins: 0.2, out: 1 } : { edge: edge / seen, diff: diff / seen, ins: ins / seen, out: out / m };
      memo.set(key, r);
      return r;
    };
    let best = null,
      near = null;
    const hint = told && told.map((p) => [p[0] * w, p[1] * h]);
    for (let i = 0; i < pairs.length; i++)
      for (let j = i + 1; j < pairs.length; j++) {
        const [a, b] = pairs[i],
          [c, d] = pairs[j];
        if (a === c || a === d || b === c || b === d) continue;
        if (Math.min(apart(lines[a], lines[c]), apart(lines[a], lines[d]), apart(lines[b], lines[c]), apart(lines[b], lines[d])) < 48)
          continue;
        let q = [meet(lines[a], lines[c]), meet(lines[c], lines[b]), meet(lines[b], lines[d]), meet(lines[d], lines[a])],
          ids = [c, b, d, a];
        if (q.some((p) => !p || p[0] < -0.14 * w || p[1] < -0.14 * h || p[0] > 1.14 * w || p[1] > 1.14 * h)) continue;
        let area = 0;
        for (let z = 0; z < 4; z++) area += cross(q[z][0], q[z][1], q[(z + 1) & 3][0], q[(z + 1) & 3][1]) / 2;
        if (area < 0) {
          q = [q[0], q[3], q[2], q[1]];
          ids = [a, d, b, c];
          area = -area;
        }
        if (area < 0.09 * N) continue;
        let ok = true;
        for (let z = 0; z < 4 && ok; z++) {
          const o = q[(z + 3) & 3],
            p = q[z],
            r = q[(z + 1) & 3],
            u = [o[0] - p[0], o[1] - p[1]],
            v = [r[0] - p[0], r[1] - p[1]],
            cosv = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v));
          if (Math.abs(cosv) > 0.62 || cross(v[0], v[1], u[0], u[1]) <= 0) ok = false;
        }
        if (!ok) continue;
        const len = (z) => Math.hypot(q[(z + 1) & 3][0] - q[z][0], q[(z + 1) & 3][1] - q[z][1]),
          ls = [0, 1, 2, 3].map(len),
          ratio = (ls[0] + ls[2]) / (ls[1] + ls[3]);
        if (
          ratio > 3.6 ||
          ratio < 1 / 3.6 ||
          Math.min(ls[0], ls[2]) < 0.45 * Math.max(ls[0], ls[2]) ||
          Math.min(ls[1], ls[3]) < 0.45 * Math.max(ls[1], ls[3])
        )
          continue;
        const s = [0, 1, 2, 3].map((z) => side(q[z], q[(z + 1) & 3], ids[z])),
          all = (f) => s.map(f),
          mean4 = (v) => (v[0] + v[1] + v[2] + v[3]) / 4;
        const e = all((v) => v.edge),
          df = all((v) => v.diff),
          br = mean4(all((v) => v.ins)),
          edge = 0.6 * mean4(e) + 0.4 * Math.min(...e),
          diff = 0.6 * mean4(df) + 0.4 * Math.min(...df),
          cut = s.filter((v) => v.out > 0.5).length;
        if (cut > 2) continue;
        const score = (0.62 * edge + 0.38 * diff + 0.1 * br - 0.05 * cut) * Math.pow(Math.min(1, area / N), 0.22);
        const it = { score, q, ids, edge, diff, br, cut, area: area / N };
        if (!best || score > best.score) best = it;
        if (hint) {
          let d = 1e9;
          for (let f = 0; f < 4; f++)
            d = Math.min(d, Math.max(...hint.map((p, z) => Math.hypot(p[0] - q[(z + f) & 3][0], p[1] - q[(z + f) & 3][1]))));
          if (d < 0.13 * Math.max(w, h)) {
            it.value = score - (1.2 * d) / Math.max(w, h);
            if (!near || it.value > near.value) near = it;
          }
        }
      }
    if (!best) return {};
    // A printed band near the edge of the sheet makes a stronger line than the edge itself: if both neighbouring sides
    // carry on past the line, up to another line, the sheet ends there.
    for (let turn = 0; turn < 4; turn++) {
      let grown = null;
      for (let z = 0; z < 4; z++) {
        const { q, ids } = best,
          P = lines[ids[(z + 3) & 3]],
          X = lines[ids[(z + 1) & 3]],
          cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4,
          cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4,
          own = lines[ids[z]],
          a = q[z],
          b = q[(z + 1) & 3];
        for (let l = 0; l < L; l++) {
          const N2 = lines[l];
          if (l === ids[z] || N2.edge || apart(N2, own) > 14) continue;
          const u = meet(P, N2),
            v = meet(N2, X);
          if (!u || !v || !inside(...u, -3) || !inside(...v, -3)) continue;
          const away = (p, m) => (p[0] - m[0]) * (m[0] - cx) + (p[1] - m[1]) * (m[1] - cy) > 0,
            d1 = Math.hypot(u[0] - a[0], u[1] - a[1]),
            d2 = Math.hypot(v[0] - b[0], v[1] - b[1]);
          if (!away(u, a) || !away(v, b) || Math.min(d1, d2) < 5 || Math.max(d1, d2) > 0.35 * Math.max(w, h)) continue;
          const s0 = side(u, v, 'g' + l),
            s1 = side(u, a, 'p' + z + l),
            s2 = side(b, v, 'n' + z + l);
          if (s0.out < 0.5 && s0.edge > 0.55 && s0.diff > 0.35 && s1.edge > 0.55 && s2.edge > 0.55 && s1.diff > 0.35 && s2.diff > 0.35) {
            const g = s0.edge + s1.edge + s2.edge;
            if (!grown || g > grown.g) grown = { g, z, l, u, v };
          }
        }
      }
      if (!grown) break;
      best.q = best.q.slice();
      best.ids = best.ids.slice();
      best.q[grown.z] = grown.u;
      best.q[(grown.z + 1) & 3] = grown.v;
      best.ids[grown.z] = grown.l;
    }
    const give = (b) =>
      b
        ? {
            quad: b.q.map((p) => [(p[0] + 0.5) / w, (p[1] + 0.5) / h]),
            sure: clamp((b.edge - 0.42) / 0.3, 0, 1) * clamp((b.diff - 0.25) / 0.3, 0, 1) * (b.cut ? 0.8 : 1),
          }
        : null;
    return { best: give(best), near: give(near) };
  }
  // Moves each side onto the real edge at a finer scale.
  function refine(im, quad) {
    const k = Math.min(1, 1500 / Math.max(im.w, im.h)),
      sm = resize(im, Math.round(im.w * k), Math.round(im.h * k)),
      Y = box(Float32Array.from(luma(sm)), sm.w, sm.h, 1),
      { w, h } = sm,
      q = quad.map((p) => [p[0] * w, p[1] * h]),
      reach = Math.round(Math.max(w, h) / 85),
      lines = [];
    for (let z = 0; z < 4; z++) {
      const p = q[z],
        r = q[(z + 1) & 3],
        dx = r[0] - p[0],
        dy = r[1] - p[1],
        len = Math.hypot(dx, dy),
        nx = -dy / len,
        ny = dx / len,
        pts = [],
        own = { c: nx, s: ny, r: p[0] * nx + p[1] * ny };
      for (let i = 0; i < 70; i++) {
        const t = 0.03 + (0.94 * i) / 69,
          x = p[0] + dx * t,
          y = p[1] + dy * t;
        let b = 0,
          bo = 0;
        const v = (o) => {
          const X = Math.round(x + nx * o),
            Yy = Math.round(y + ny * o);
          return X < 0 || Yy < 0 || X >= w || Yy >= h ? NaN : Y[Yy * w + X];
        };
        for (let o = -reach; o <= reach; o++) {
          const d = (v(o + 2) + v(o + 1) - v(o - 1) - v(o - 2)) * (1 - (0.35 * Math.abs(o)) / reach);
          if (Math.abs(d) > b) {
            b = Math.abs(d);
            bo = o;
          }
        }
        if (b > 9) pts.push([x + nx * bo, y + ny * bo, b]);
      }
      let line = own;
      if (pts.length > 16) {
        // best of many two-point lines, then least squares on the points it explains
        let top = 0,
          set = null;
        for (let i = 0; i < 160; i++) {
          const a = pts[(i * 7919) % pts.length],
            b = pts[(i * 104729 + 31) % pts.length],
            ex = b[0] - a[0],
            ey = b[1] - a[1],
            l = Math.hypot(ex, ey);
          if (l < 0.25 * len) continue;
          const c = -ey / l,
            s = ex / l,
            rr = a[0] * c + a[1] * s;
          if (Math.abs(c * nx + s * ny) < 0.996) continue;
          const near = pts.filter((u) => Math.abs(u[0] * c + u[1] * s - rr) < 1.6);
          if (near.length > top) {
            top = near.length;
            set = near;
          }
        }
        if (set && top > 0.35 * pts.length) {
          const mx = set.reduce((s, u) => s + u[0], 0) / top,
            my = set.reduce((s, u) => s + u[1], 0) / top;
          let xx = 0,
            xy = 0,
            yy = 0;
          for (const u of set) {
            xx += (u[0] - mx) ** 2;
            xy += (u[0] - mx) * (u[1] - my);
            yy += (u[1] - my) ** 2;
          }
          const a = 0.5 * Math.atan2(2 * xy, xx - yy),
            c = -Math.sin(a),
            s = Math.cos(a);
          line = { c, s, r: mx * c + my * s };
        }
      }
      lines.push(line);
    }
    return [0, 1, 2, 3].map((z) => {
      const p = meet(lines[(z + 3) & 3], lines[z]),
        o = q[z];
      return p && Math.hypot(p[0] - o[0], p[1] - o[1]) < 4 * reach
        ? [clamp(p[0] / w, 0, 1), clamp(p[1] / h, 0, 1)]
        : [clamp(o[0] / w, 0, 1), clamp(o[1] / h, 0, 1)];
    });
  }

  // ---------- ดัดภาพให้ตรง ----------
  function homography(q) {
    // unit square -> quad (pixels)
    const [a, b, c, d] = q,
      sx = a[0] - b[0] + c[0] - d[0],
      sy = a[1] - b[1] + c[1] - d[1],
      x1 = b[0] - c[0],
      x2 = d[0] - c[0],
      y1 = b[1] - c[1],
      y2 = d[1] - c[1],
      den = x1 * y2 - x2 * y1,
      g = (sx * y2 - x2 * sy) / den,
      h = (x1 * sy - sx * y1) / den;
    return [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1], g, h];
  }
  // Width : height of the sheet itself, worked out from the perspective (Zhang & He) for a given lens (f, in long sides of the picture).
  function ratioAt(q, W, H, f) {
    const p = q.map((v) => [v[0] * W - W / 2, v[1] * H - H / 2]),
      m1 = p[0],
      m2 = p[1],
      m4 = p[2],
      m3 = p[3],
      cr = (a, b) => a[0] * b[1] - a[1] * b[0],
      tri = (a, b, c) => cr(a, b) + cr(b, c) + cr(c, a);
    const k2 = tri(m1, m4, m3) / tri(m2, m4, m3),
      k3 = tri(m1, m4, m2) / tri(m3, m4, m2),
      n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1],
      n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1],
      f2 = (f * Math.max(W, H)) ** 2;
    return Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2));
  }
  // The lens is not known, so the shape has some play. If A4 is within it, the sheet is A4; otherwise the usual phone lens decides.
  function sheetRatio(q, W, H, curves) {
    if (curves) {
      const s = sideShifts(q, curves, W, H).stretch,
        r = sheetRatio(q, W, H) * s; // a bent sheet looks shorter than it is, so the common sizes get more room
      const near = [1 / Math.SQRT2, Math.SQRT2, 8.5 / 11, 11 / 8.5]
        .map((a) => [Math.abs(Math.log(r / a)), a])
        .sort((a, b) => a[0] - b[0])[0];
      return near[0] < 0.17 ? near[1] : r;
    }
    const len = (a, b) => Math.hypot((q[a][0] - q[b][0]) * W, (q[a][1] - q[b][1]) * H),
      plain = (len(0, 1) + len(3, 2)) / (len(0, 3) + len(1, 2)),
      v = [0.65, 0.72, 0.8, 0.95, 1.15, 1.4].map((f) => ratioAt(q, W, H, f)).filter((r) => r > 0.15 && r < 6);
    if (!v.length) return plain;
    const lo = Math.min(...v) * 0.965,
      hi = Math.max(...v) * 1.035;
    for (const a of [1 / Math.SQRT2, Math.SQRT2]) if (a > lo && a < hi) return a;
    const r = ratioAt(q, W, H, 0.85);
    return r > 0.15 && r < 6 ? r : plain;
  }
  // The four curved sides as seen on the sheet laid out flat (0..1 both ways): how far each point of a side is from the straight one.
  // Returns { at(k, t): [du, dv] for side k = top, right, bottom, left (all read left to right or top to bottom), stretch } or null.
  function sideShifts(quad, curves, w, h) {
    if (!curves) return null;
    const m = homography(quad.map((p) => [p[0] * w, p[1] * h])),
      [a, b, c, d, e, f, g, k] = m,
      inv = [e - f * k, c * k - b, b * f - c * e, f * g - d, a - c * g, c * d - a * f, d * k - e * g, b * g - a * k, a * e - b * d];
    const flat = curves.map((s) =>
      s.map((p) => {
        const x = p[0] * w,
          y = p[1] * h,
          q = inv[6] * x + inv[7] * y + inv[8];
        return [(inv[0] * x + inv[1] * y + inv[2]) / q, (inv[3] * x + inv[4] * y + inv[5]) / q];
      }),
    );
    flat[2].reverse();
    flat[3].reverse();
    const run = flat.map((s) => {
        const l = [0];
        for (let i = 1; i < s.length; i++) l.push(l[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
        return l;
      }),
      base = [(t) => [t, 0], (t) => [1, t], (t) => [t, 1], (t) => [0, t]];
    return {
      stretch: Math.sqrt((run[0][run[0].length - 1] * run[2][run[2].length - 1]) / (run[1][run[1].length - 1] * run[3][run[3].length - 1])),
      line(z, n) {
        // the shifts at n evenly spaced places
        const s = flat[z],
          l = run[z],
          L = l[l.length - 1],
          du = new Float32Array(n),
          dv = new Float32Array(n);
        for (let i = 0, j = 0; i < n; i++) {
          const t = (i + 0.5) / n,
            at = t * L;
          while (j < l.length - 2 && l[j + 1] < at) j++;
          const q = (at - l[j]) / (l[j + 1] - l[j] || 1),
            o = base[z](t);
          du[i] = s[j][0] + (s[j + 1][0] - s[j][0]) * q - o[0];
          dv[i] = s[j][1] + (s[j + 1][1] - s[j][1]) * q - o[1];
        }
        return [du, dv];
      },
    };
  }
  // Straightens the quad into a W x H picture; shrinking uses several samples per pixel. With curved sides the sheet in between is bent flat.
  function warp(im, quad, W, H, curves) {
    const { data, w, h, n } = im,
      m = homography(quad.map((p) => [p[0] * w, p[1] * h])),
      sh = sideShifts(quad, curves, w, h),
      T = sh && [sh.line(0, W), sh.line(1, H), sh.line(2, W), sh.line(3, H)],
      out = new Uint8ClampedArray(W * H * 3);
    const side = (a, b) => Math.hypot((quad[a][0] - quad[b][0]) * w, (quad[a][1] - quad[b][1]) * h),
      over = Math.max(side(0, 1), side(3, 2)) / W,
      s = over > 1.35 ? Math.min(3, Math.ceil(over)) : 1,
      ss = s * s;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let r = 0,
          g = 0,
          b = 0,
          du = 0,
          dv = 0;
        if (T) {
          const p = (x + 0.5) / W,
            q = (y + 0.5) / H;
          du = (1 - q) * T[0][0][x] + q * T[2][0][x] + (1 - p) * T[3][0][y] + p * T[1][0][y];
          dv = (1 - q) * T[0][1][x] + q * T[2][1][x] + (1 - p) * T[3][1][y] + p * T[1][1][y];
        }
        for (let j = 0; j < s; j++)
          for (let i = 0; i < s; i++) {
            const u = (x + (i + 0.5) / s) / W + du,
              v = (y + (j + 0.5) / s) / H + dv,
              d = m[6] * u + m[7] * v + 1;
            let X = (m[0] * u + m[1] * v + m[2]) / d - 0.5,
              Yy = (m[3] * u + m[4] * v + m[5]) / d - 0.5;
            X = X < 0 ? 0 : X > w - 1.001 ? w - 1.001 : X;
            Yy = Yy < 0 ? 0 : Yy > h - 1.001 ? h - 1.001 : Yy;
            const x0 = X | 0,
              y0 = Yy | 0,
              fx = X - x0,
              fy = Yy - y0,
              p = (y0 * w + x0) * n,
              q = p + w * n,
              A = (1 - fx) * (1 - fy),
              B = fx * (1 - fy),
              C = (1 - fx) * fy,
              D = fx * fy;
            r += data[p] * A + data[p + n] * B + data[q] * C + data[q + n] * D;
            if (n > 1) {
              g += data[p + 1] * A + data[p + n + 1] * B + data[q + 1] * C + data[q + n + 1] * D;
              b += data[p + 2] * A + data[p + n + 2] * B + data[q + 2] * C + data[q + n + 2] * D;
            }
          }
        const o = (y * W + x) * 3;
        out[o] = r / ss;
        out[o + 1] = (n > 1 ? g : r) / ss;
        out[o + 2] = (n > 1 ? b : r) / ss;
      }
    return { data: out, w: W, h: H, n: 3 };
  }

  // ---------- ดึงตัวหนังสือ เส้นตาราง และจุดไข่ปลาให้เห็นชัด ----------
  const slide = (a, w, h, len, down, big) => {
    // highest or lowest value over len samples from here on, along the rows or down the columns; in place
    const n = w * h;
    for (let l = 1, d; l < len; l += d) {
      d = Math.min(l, len - l);
      const s = down ? d * w : d;
      for (let y = 0, i = 0; y < (down ? 1 : h); y++) {
        const e = down ? n - s : (y + 1) * w - s;
        i = down ? 0 : y * w;
        if (big)
          for (; i < e; i++) {
            if (a[i + s] > a[i]) a[i] = a[i + s];
          }
        else for (; i < e; i++) if (a[i + s] < a[i]) a[i] = a[i + s];
      }
    }
    return a;
  };
  const shift = (a, w, h, by, down) => {
    if (down) a.copyWithin(by * w, 0, (h - by) * w);
    else for (let y = 0; y < h; y++) a.copyWithin(y * w + by, y * w, (y + 1) * w - by);
    return a;
  };
  const open = (a, w, h, len, down) => {
    // what stays dark over len samples in a row
    slide(a, w, h, len, down, false);
    if (down) a.fill(0, Math.max(0, h - len + 1) * w);
    else for (let y = 0; y < h; y++) a.fill(0, (y + 1) * w - Math.min(w, len - 1), (y + 1) * w);
    shift(a, w, h, len - 1, down);
    if (down) a.fill(0, 0, (len - 1) * w);
    else for (let y = 0; y < h; y++) a.fill(0, y * w, y * w + len - 1);
    return slide(a, w, h, len, down, true);
  };
  function mean(a, w, h, r, down) {
    // running mean over 2r + 1 samples, 16 steps to a level
    const o = new Uint16Array(w * h),
      k = 16 / (2 * r + 1);
    if (down) {
      const s = new Int32Array(w);
      for (let y = -r; y < h; y++) {
        const add = y + r < h ? (y + r) * w : -1,
          sub = y - r - 1 >= 0 ? (y - r - 1) * w : -1;
        if (add >= 0) for (let x = 0; x < w; x++) s[x] += a[add + x];
        if (sub >= 0) for (let x = 0; x < w; x++) s[x] -= a[sub + x];
        if (y >= 0) {
          const R = y * w;
          for (let x = 0; x < w; x++) o[R + x] = s[x] * k;
        }
      }
    } else
      for (let y = 0; y < h; y++) {
        const R = y * w;
        let s = 0;
        for (let x = 0; x < Math.min(w, r); x++) s += a[R + x];
        for (let x = 0; x < w; x++) {
          if (x + r < w) s += a[R + x + r];
          if (x - r - 1 >= 0) s -= a[R + x - r - 1];
          o[R + x] = s * k;
        }
      }
    return o;
  }
  /* Long straight lines and rows of dots, found along their length: that tells them from the grain of the paper even where they are so pale that no
   * single spot of them stands out. T: how much darker than the paper each pixel is. Works on every second pixel.
   * Returns { w, h, at }: 0, or how dark the line is there; + 256 for one that runs down, + 512 for a row of dots */
  function ruled(T, w, h, mm) {
    const W = w >> 1,
      H = h >> 1,
      t = new Uint8Array(W * H),
      at = new Uint16Array(W * H),
      m = mm / 2,
      a = Math.max(2, Math.round(1.1 * m)),
      k = Math.max(2, Math.round(0.6 * m)),
      long = Math.max(12, Math.round(8 * m));
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0, p = 2 * y * w; x < W; x++, i++, p += 2) {
        const u = T[p] > T[p + 1] ? T[p] : T[p + 1],
          v = T[p + w] > T[p + w + 1] ? T[p + w] : T[p + w + 1];
        t[i] = u > v ? u : v;
      }
    for (const down of [false, true]) {
      const M = mean(t, W, H, a, down),
        R = new Uint16Array(W * H),
        side = down ? k : k * W,
        pre = down ? 1 : W;
      for (let i = side + pre; i < R.length - side - pre; i++) {
        const c = Math.max(M[i], M[i - pre], M[i + pre]),
          p = M[i - side],
          q = M[i + side],
          hi = p > q ? p : q,
          lo = p > q ? q : p;
        R[i] = c > 16 && hi < 0.6 * c && lo < 0.25 * c ? c - hi : 0;
      } // darker than what lies on either side, and one side is clear: a line of letters has neither
      const L = open(R, W, H, long, down),
        S = open(mean(t, W, H, 1, down), W, H, Math.max(6, Math.round(2.4 * m)), down),
        top = [];
      for (let y = 0; y + 14 <= H; y += 14)
        for (let x = 0; x + 14 <= W; x += 14) {
          let v = 0;
          for (let j = 0; j < 14; j += 2) for (let e = 0; e < 14; e += 2) v = Math.max(v, L[(y + j) * W + x + e]);
          top.push(v);
        }
      top.sort((p, q) => p - q);
      const least = Math.max(44, 2.2 * (top[(top.length * 0.4) | 0] || 0) + 16);
      for (let i = pre; i < L.length - pre; i++)
        if (L[i] > least) {
          const c = Math.max(M[i], M[i - pre], M[i + pre]),
            v = c >> 4,
            dots = Math.max(S[i], S[i - pre], S[i + pre]) < 0.5 * c;
          if ((at[i] & 255) < v && !(dots && L[i] < 0.6 * c)) at[i] = v | (down ? 256 : 0) | (dots ? 512 : 0);
        }
    }
    return { w: W, h: H, at };
  }
  /* What stands out darker than the paper around it is print. A stroke is judged by how dark it gets at its deepest and is lifted as a whole to where it can
   * be read: soft small type turns black, pale lines, dots and small marks stay in sight, and the grain of the paper goes.
   * N: grey picture with white paper. sheet: which places are bare paper. full: every stroke to black (for black and white). Returns the darkness each pixel should have. */
  function bring(N, w, h, dpi, ink, full, sheet) {
    const mm = dpi / 25.4,
      r = Math.max(3, Math.round(1.25 * mm)),
      C = reach(reach(N, w, h, r, true), w, h, r, false),
      T = new Uint8Array(w * h),
      out = new Uint8ClampedArray(w * h);
    for (let i = 0; i < T.length; i++) T[i] = C[i] - N[i];
    const soft = soften(T, w, h),
      cell = Math.max(8, Math.round(2.5 * mm)),
      nw = Math.max(1, Math.floor(w / cell)),
      nh = Math.max(1, Math.floor(h / cell)),
      tops = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        let v = 0;
        for (let j = 0; j < cell; j += 2)
          for (let i = (y * cell + j) * w + x * cell, e = Math.min(i + cell, (y * cell + j + 1) * w); i < e; i += 2)
            if (soft[i] > v) v = soft[i];
        tops[y * nw + x] = v;
      }
    // the grain of the bare paper round about; it is coarser where less light fell
    const all = tops.slice().sort(),
      usual = Math.min(26, all[(all.length * 0.3) | 0] || 0),
      bare = Math.max(24, 2.2 * usual);
    let least = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const v = [];
        for (let b = Math.max(0, y - 5); b <= Math.min(nh - 1, y + 5); b++)
          for (let a = Math.max(0, x - 5); a <= Math.min(nw - 1, x + 5); a++) {
            const t = tops[b * nw + a];
            if (t <= bare) v.push(t);
          }
        v.sort((a, b) => a - b);
        least[y * nw + x] = Math.max(12, 1.35 * (v.length > 9 ? v[(v.length * 0.9) | 0] : usual * 1.3) + 5);
      }
    // a coloured panel, a finger or a picture has a grain of its own
    const off = new Uint8Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++)
        off[y * nw + x] = sheet.paper[
          Math.min(sheet.gh - 1, (((y + 0.5) * cell) / sheet.cell) | 0) * sheet.gw +
            Math.min(sheet.gw - 1, (((x + 0.5) * cell) / sheet.cell) | 0)
        ]
          ? 0
          : 1;
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        if (!off[y * nw + x]) continue;
        const v = [];
        for (let b = Math.max(0, y - 2); b <= Math.min(nh - 1, y + 2); b++)
          for (let a = Math.max(0, x - 2); a <= Math.min(nw - 1, x + 2); a++) if (off[b * nw + a]) v.push(tops[b * nw + a]);
        v.sort((a, b) => a - b);
        if (v.length > 7) least[y * nw + x] = Math.max(least[y * nw + x], 1.6 * v[(v.length * 0.2) | 0] + 5);
      }
    const loud = spread(tops, nw, nh, 1, Math.max);
    for (let i = 0; i < least.length; i++) least[i] = Math.max(least[i], 0.15 * loud[i]); // the photo file leaves ripples around strong print
    least = box(least, nw, nh, 1);
    const near = Math.max(1, Math.round(0.28 * mm)),
      P = reach(soft, w, h, near, true),
      U = reach(T, w, h, near, false),
      lines = ruled(T, w, h, mm);
    // pictures (texture from side to side, where print leaves gaps) and dark panels keep their own tones
    const cover = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        let n = 0,
          m = 0;
        const no = least[y * nw + x];
        for (let j = 0; j < cell; j += 3)
          for (let i = (y * cell + j) * w + x * cell, e = i + cell; i < e; i += 3) {
            m++;
            if (soft[i] > no) n++;
          }
        cover[y * nw + x] = n / m;
      }
    const busy = box(cover, nw, nh, 3);
    const pc = Math.max(8, Math.round(4 * mm)),
      pw = Math.ceil(w / pc),
      ph = Math.ceil(h / pc),
      dim = new Float32Array(pw * ph);
    for (let y = 0; y < h; y += 3)
      for (let x = 0, R = ((y / pc) | 0) * pw; x < w; x += 3) if (C[y * w + x] < 205) dim[R + ((x / pc) | 0)] += 9 / (pc * pc);
    const shot = box(dim, pw, ph, 1);
    const up = 1 - 0.45 * ink,
      want = (v) => {
        const p = v / 255,
          t = full ? 0.98 : p < 0.08 ? 0.36 + p : clamp(0.44 + 1.05 * (p - 0.08) + 0.75 * Math.sqrt(Math.max(0, p - 0.08)), 0, 0.97);
        return 255 * Math.pow(t, up);
      };
    const goal = new Float32Array(256),
      rule = new Float32Array(256),
      edge = new Float32Array(257);
    for (let v = 1; v < 256; v++) {
      goal[v] = Math.max(v, want(v));
      rule[v] = Math.max(v, want(v), full ? 0 : 255 * Math.pow(0.5, up));
    }
    for (let v = 0; v <= 256; v++) {
      const q = v / 256,
        e = clamp((q - 0.12) / 0.76, 0, 1);
      edge[v] = 0.4 * q + 0.6 * e * e * (3 - 2 * e);
    } // steeper sides, in the same place
    const a = Math.max(3, Math.round(1.1 * mm)),
      z = Math.max(1, Math.round(0.3 * mm)),
      ka = 1 / (2 * a + 1),
      kz = 1.6 / (2 * z + 1),
      va = new Int32Array(w),
      vz = new Int32Array(w),
      at = lines.at,
      lw = lines.w;
    for (let y = 0; y < h; y++) {
      const R = y * w,
        Q = Math.min(lines.h - 1, y >> 1) * lw,
        S = ((y / pc) | 0) * pw,
        B = Math.min(nh - 1, (y / cell) | 0) * nw;
      if (!y)
        for (let j = 0; j < Math.min(h, a); j++) {
          const o = j * w;
          for (let x = 0; x < w; x++) {
            va[x] += T[o + x];
            if (j < z) vz[x] += T[o + x];
          }
        }
      if (y + a < h) {
        const o = (y + a) * w;
        for (let x = 0; x < w; x++) va[x] += T[o + x];
      }
      if (y - a - 1 >= 0) {
        const o = (y - a - 1) * w;
        for (let x = 0; x < w; x++) va[x] -= T[o + x];
      }
      if (y + z < h) {
        const o = (y + z) * w;
        for (let x = 0; x < w; x++) vz[x] += T[o + x];
      }
      if (y - z - 1 >= 0) {
        const o = (y - z - 1) * w;
        for (let x = 0; x < w; x++) vz[x] -= T[o + x];
      }
      let ha = 0,
        hz = 0;
      for (let x = 0; x < Math.min(w, a); x++) {
        ha += T[R + x];
        if (x < z) hz += T[R + x];
      }
      for (let x = 0; x < w; x++) {
        const i = R + x;
        if (x + a < w) ha += T[i + a];
        if (x - a - 1 >= 0) ha -= T[i - a - 1];
        if (x + z < w) hz += T[i + z];
        if (x - z - 1 >= 0) hz -= T[i - z - 1];
        const t = T[i],
          f = at[Q + Math.min(lw - 1, x >> 1)];
        if (!t && !f) continue;
        const p = P[i],
          pic = shot[S + ((x / pc) | 0)] > 0.3,
          no = least[B + Math.min(nw - 1, (x / cell) | 0)],
          real = clamp((p - 0.9 * no) / (0.4 * no), 0, 1);
        let d = 0;
        if (busy[B + Math.min(nw - 1, (x / cell) | 0)] > 0.47) continue;
        if (pic) d = p ? Math.min(1.2, goal[p] / p) * real * t : 0;
        else {
          if (real) {
            const q = U[i],
              o = q * clamp((0.72 - q / p) * 4, 0, 1) * 0.8;
            d = goal[p] * real * edge[t >= p ? 256 : t <= o ? 0 : (((t - o) * 256) / (p - o)) | 0];
          } // o: a gap between close strokes, or the eye of a letter, that the blur has filled in
          if (f) {
            // a row of dots stays dots; a line so pale that the grain breaks it up is drawn from its average along the way
            const v = Math.max(4, f & 255),
              m = v > p ? v : p;
            if (f & 512 || v > 48) d = Math.max(d, rule[m] * edge[t >= m ? 256 : ((t * 256) / m) | 0]);
            else {
              const s = f & 256 ? Math.min(va[x] * ka, vz[x] * kz) : Math.min(ha * ka, hz * kz);
              d = Math.max(d, rule[v] * Math.min(1, s / v));
            }
          }
        }
        out[i] = d;
      }
    }
    // a small pale speck on its own is dirt; next to print or in a row of dots it stays
    const on = new Uint8Array(w * h);
    for (let i = 0; i < on.length; i++) on[i] = out[i] > 40 ? 1 : 0;
    const R = runsOf(on, w, h),
      tip = new Uint8Array(R.parts),
      much = Math.max(3, Math.round(1.1 * mm)),
      some = new Uint8Array(nw * nh),
      at2 = (x, y) => Math.min(nh - 1, (y / cell) | 0) * nw + Math.min(nw - 1, (x / cell) | 0),
      weak = new Uint8Array(R.parts);
    for (let y = 0; y < h; y++)
      for (let r = R.at[y]; r < R.at[y + 1]; r++) {
        const c = R.id[r];
        for (let i = y * w + R.a[r], e = y * w + R.b[r]; i < e; i++) if (P[i] > tip[c]) tip[c] = P[i];
      }
    for (let c = 0; c < R.parts; c++) {
      const x = (R.x0[c] + R.x1[c]) >> 1,
        y = (R.y0[c] + R.y1[c]) >> 1,
        i = at2(x, y);
      if (
        Math.max(R.x1[c] - R.x0[c], R.y1[c] - R.y0[c]) < much &&
        tip[c] < 3 * least[i] &&
        !at[Math.min(lines.h - 1, y >> 1) * lw + Math.min(lw - 1, x >> 1)]
      )
        weak[c] = 1;
      else if (R.area[c] > 0.12 * mm * mm)
        for (let b = Math.max(0, R.y0[c] - 0.8 * mm), y1 = Math.min(h - 1, R.y1[c] + 0.8 * mm); ; b += cell) {
          for (let a = Math.max(0, R.x0[c] - 1.5 * mm), x1 = Math.min(w - 1, R.x1[c] + 1.5 * mm); ; a += cell) {
            some[at2(Math.min(a, x1), Math.min(b, y1))] = 1;
            if (a >= x1) break;
          }
          if (b >= y1) break;
        }
    }
    for (let y = 0; y < h; y++)
      for (let r = R.at[y]; r < R.at[y + 1]; r++) {
        const c = R.id[r];
        if (weak[c] && !some[at2((R.x0[c] + R.x1[c]) >> 1, (R.y0[c] + R.y1[c]) >> 1)]) out.fill(0, y * w + R.a[r], y * w + R.b[r]);
      }
    return { dark: out };
  }

  // ---------- ลบเงา ทำกระดาษให้ขาว ----------
  /* look: 'color' keeps the ink colours, 'gray', 'bw'. ink: -1..1 lighter or darker print.
   * The light falling on the paper is measured everywhere, bridged across print and pictures, and divided out. */
  function clean(im, look, ink) {
    const { data, w, h, n } = im,
      cell = Math.max(6, Math.round(Math.max(w, h) / 105)),
      gw = Math.ceil(w / cell),
      gh = Math.ceil(h / cell),
      Y = luma(im),
      lv = cellLevels(Y, w, h, cell, [0.75, 0.12]),
      top = lv.at[0],
      low = lv.at[1],
      G = new Float32Array(gw * gh * 3),
      K = new Float32Array(gw * gh);
    const wide = box(spread(top, gw, gh, 4, Math.max), gw, gh, 3),
      ring = spread(top, gw, gh, 1, Math.max);
    for (let gy = 0; gy < gh; gy++)
      for (let gx = 0; gx < gw; gx++) {
        const i = gy * gw + gx,
          t = top[i];
        // paper: about as bright as its surroundings and not patterned through and through
        if (t < 0.62 * wide[i] || t < 0.86 * ring[i] || t < 28) continue;
        let r = 0,
          g = 0,
          b = 0,
          m = 0;
        const from = t - Math.max(4, 0.05 * t),
          to = t + Math.max(6, 0.08 * t);
        for (let y = gy * cell, y1 = Math.min(h, y + cell); y < y1; y += 2)
          for (let x = gx * cell, x1 = Math.min(w, x + cell); x < x1; x += 2) {
            const v = Y[y * w + x];
            if (v < from || v > to) continue;
            const p = (y * w + x) * n;
            r += data[p];
            g += data[p + (n > 1 ? 1 : 0)];
            b += data[p + (n > 1 ? 2 : 0)];
            m++;
          }
        if (m < 3) continue;
        G[i * 3] = r / m;
        G[i * 3 + 1] = g / m;
        G[i * 3 + 2] = b / m;
        K[i] = 1;
      }
    // coloured patches (a printed header, a picture) are not paper: compare with the colour of most of the sheet
    const mid = (c) => {
        const v = [];
        for (let i = 0; i < K.length; i++) if (K[i]) v.push(G[i * 3 + c] / (G[i * 3] + G[i * 3 + 1] + G[i * 3 + 2] + 1));
        v.sort((a, b) => a - b);
        return v.length ? v[v.length >> 1] : 1 / 3;
      },
      tone = [mid(0), mid(1), mid(2)];
    for (let i = 0; i < K.length; i++)
      if (K[i]) {
        const s = G[i * 3] + G[i * 3 + 1] + G[i * 3 + 2] + 1;
        if (Math.abs(G[i * 3] / s - tone[0]) + Math.abs(G[i * 3 + 1] / s - tone[1]) + Math.abs(G[i * 3 + 2] / s - tone[2]) > 0.075) {
          K[i] = 0;
          G[i * 3] = G[i * 3 + 1] = G[i * 3 + 2] = 0;
        }
      }
    const paper = Float32Array.from(K);
    fillGaps(G, K, gw, gh, 3);
    const light = [0, 1, 2].map((c) => {
      const a = new Float32Array(gw * gh);
      for (let i = 0; i < a.length; i++) a[i] = Math.max(12, G[i * 3 + c]);
      return box(a, gw, gh, 1);
    });
    // how dark the print is after that, to stretch it to real black
    const hist = new Uint32Array(256);
    let cnt = 0;
    for (let y = 0; y < h; y += 3)
      for (let x = 0; x < w; x += 3) {
        const c = Math.min(gh - 1, (y / cell) | 0) * gw + Math.min(gw - 1, (x / cell) | 0);
        if (!paper[c]) continue;
        const g = light[1][c],
          v = Math.min(255, (Y[y * w + x] / g) * 255) | 0;
        hist[v]++;
        if (v < 170) cnt++;
      }
    let dark = 90;
    if (cnt > 30) {
      let m = 0,
        v = 0;
      while (v < 255 && (m += hist[v]) < 0.18 * cnt) v++;
      dark = clamp(v, 25, 130);
    }
    const white = 0.93 - 0.05 * Math.max(0, -ink),
      black = clamp((dark / 255) * (0.72 + 0.25 * ink), 0, 0.46),
      gamma = 1.12 + 0.55 * ink,
      lut = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const t = clamp((i / 800 - black) / (white - black), 0, 1);
      lut[i] = 255 * Math.pow(t, gamma) * (t < 1 ? 1 : 1);
    }
    const ch = look === 'color' ? 3 : 1,
      out = new Uint8ClampedArray(w * h * ch),
      rows = [0, 1, 2].map(() => new Float32Array(w)),
      a = new Float32Array(gw),
      N = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const fy = clamp((y + 0.5) / cell - 0.5, 0, gh - 1),
        y0 = fy | 0,
        y1 = Math.min(gh - 1, y0 + 1),
        k = fy - y0;
      light.forEach((g, c) => {
        for (let i = 0; i < gw; i++) a[i] = g[y0 * gw + i] * (1 - k) + g[y1 * gw + i] * k;
        const row = rows[c];
        for (let x = 0; x < w; x++) {
          const fx = clamp((x + 0.5) / cell - 0.5, 0, gw - 1),
            x0 = fx | 0,
            q = fx - x0;
          row[x] = 1 / (q ? a[x0] * (1 - q) + a[x0 + 1] * q : a[x0]);
        }
      });
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * n,
          r = data[p] * rows[0][x],
          g = data[p + (n > 1 ? 1 : 0)] * rows[1][x],
          b = data[p + (n > 1 ? 2 : 0)] * rows[2][x],
          l = 0.299 * r + 0.587 * g + 0.114 * b,
          v = lut[l > 1.27 ? 1016 : (l * 800) | 0];
        N[y * w + x] = l * 259;
        if (ch === 1) {
          out[y * w + x] = v;
          continue;
        }
        // strongly coloured places keep their own tone instead of being pressed towards black; paper loses its last tint
        const hiC = Math.max(r, g, b),
          own = clamp((hiC > 0.02 ? (hiC - Math.min(r, g, b)) / hiC : 0) * 2.2 - 0.35, 0, 1),
          vv = v + (Math.min(255, (l / white) * 255) - v) * own;
        const o = (y * w + x) * 3,
          s = l > 0.02 ? vv / l : 0,
          sat = 1.1,
          f = v >= 254 && l > 0.97 ? 0 : 1;
        out[o] = vv + (r * s - vv) * sat * f;
        out[o + 1] = vv + (g * s - vv) * sat * f;
        out[o + 2] = vv + (b * s - vv) * sat * f;
      }
    }
    // print, lines and dots that the general stretch leaves pale
    const { dark: deep } = bring(crisp(N, w, h, Math.max(w, h) / 11.7, 1), w, h, Math.max(w, h) / 11.7, ink, look === 'bw', {
      paper,
      gw,
      gh,
      cell,
    });
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i++) {
        const d = deep[i];
        if (!d) continue;
        if (ch === 1) {
          if (255 - d < out[i]) out[i] = 255 - d;
          continue;
        }
        const o = i * 3,
          r = out[o],
          g = out[o + 1],
          b = out[o + 2],
          v = 0.299 * r + 0.587 * g + 0.114 * b,
          was = 255 - v;
        if (d <= was + 1) continue;
        // coloured ink gets stronger, never another colour
        const lo = Math.min(r, g, b),
          hi = Math.max(r, g, b),
          own = was > 14 ? clamp(((hi - lo) / (255 - lo) - 0.17) * 5, 0, 1) * clamp((was - 14) / 20, 0, 1) : 0,
          k = was > 6 ? d / was : 0,
          c = Math.min(k, 255 / (255 - lo), Math.max(1, 200 / was));
        if (own || (k && k < 3)) {
          const q = k + (c - k) * own;
          out[o] = 255 - (255 - r) * q;
          out[o + 1] = 255 - (255 - g) * q;
          out[o + 2] = 255 - (255 - b) * q;
        } else out[o] = out[o + 1] = out[o + 2] = 255 - d;
      }
    // a sliver of the desk often remains along the cut
    const rim = Math.max(2, Math.round(Math.min(w, h) * 0.0035));
    for (let y = 0; y < h; y++) {
      const all = y < rim || y >= h - rim,
        R = y * w * ch;
      if (all) out.fill(255, R, R + w * ch);
      else {
        out.fill(255, R, R + rim * ch);
        out.fill(255, R + (w - rim) * ch, R + w * ch);
      }
    }
    return { data: out, w, h, n: ch };
  }
  // 1 = ink. The cut follows the local contrast, so faint print survives next to bold print.
  function threshold(im, ink) {
    const { w, h } = im,
      Y = crisp(luma(im), w, h, Math.max(w, h) / 11.7, 1.6),
      cell = Math.max(8, Math.round(Math.max(w, h) / 120)),
      lv = cellLevels(Y, w, h, cell, [0.04]),
      gw = lv.gw,
      gh = lv.gh,
      low = box(spread(lv.at[0], gw, gh, 1, Math.min), gw, gh, 1),
      bits = new Uint8Array(w * h),
      cut = low.map((v) => clamp(v + (0.52 + 0.14 * ink) * (255 - v), 60, 232));
    gridRows(cut, gw, gh, cell, w, h, (y, row) => {
      for (let x = 0; x < w; x++) if (Y[y * w + x] < row[x]) bits[y * w + x] = 1;
    });
    dropSpecks(bits, w, h, Math.max(3, Math.round(6 * (Math.max(w, h) / 3500) ** 2)));
    const weak = faintMarks(Y, w, h, Math.max(w, h) / 11.7, bits, { gw, gh, cell, contrast: low.map((v) => 255 - v) }, 20, 0.24);
    for (let i = 0; i < bits.length; i++) if (weak[i]) bits[i] = 1;
    return bits;
  }
  // Tilt of the lines of print, in degrees, or 0 when there is no clear answer. For pictures whose edges were not found.
  function textAngle(im) {
    const k = Math.min(1, 900 / Math.max(im.w, im.h)),
      sm = resize(im, Math.round(im.w * k), Math.round(im.h * k)),
      c = clean(sm, 'gray', 0),
      { w, h } = c,
      bits = threshold(c, 0),
      pts = [];
    for (let y = 8; y < h - 8; y++)
      for (let x = 8; x < w - 8; x++) if (bits[y * w + x] && !bits[(y + 1) * w + x]) pts.push(x - w / 2, y - h / 2); // lower edges of the strokes: baselines
    if (pts.length < 500) return 0;
    const D = Math.ceil(Math.hypot(w, h)) + 4,
      bins = new Float32Array(D),
      score = (a) => {
        const s = Math.sin((a * Math.PI) / 180),
          q = Math.cos((a * Math.PI) / 180);
        bins.fill(0);
        for (let i = 0; i < pts.length; i += 2) {
          const v = pts[i + 1] * q - pts[i] * s + D / 2,
            f = v | 0;
          bins[f] += 1 - (v - f);
          bins[f + 1] += v - f;
        }
        let t = 0;
        for (let i = 1; i < D; i++) t += (bins[i] - bins[i - 1]) ** 2;
        return t;
      };
    let best = 0,
      bs = -1,
      sum = 0,
      n = 0;
    for (let a = -12; a <= 12; a += 0.5) {
      const v = score(a);
      sum += v;
      n++;
      if (v > bs) {
        bs = v;
        best = a;
      }
    }
    if (bs < (1.7 * sum) / n) return 0;
    const from = best;
    for (let a = from - 0.45; a <= from + 0.451; a += 0.05) {
      const v = score(a);
      if (v > bs) {
        bs = v;
        best = a;
      }
    }
    return Math.abs(best) < 0.2 || Math.abs(best) > 11.4 ? 0 : best;
  }
  // ---------- ไล่ตามขอบกระดาษจริง: ขอบโค้งหรือมีรอยพับก็ตามได้ ----------
  // The picture with the print wiped off (or not, for the fine pass), ready for looking up edges.
  function field(im, size, wipe) {
    const k = Math.min(1, size / Math.max(im.w, im.h)),
      sm = k < 1 ? resize(im, Math.max(40, Math.round(im.w * k)), Math.max(40, Math.round(im.h * k))) : im,
      { w, h, n } = sm,
      N = w * h;
    const ch = [0, 1, 2].map((c) => {
      const a = new Float32Array(N);
      for (let i = 0; i < N; i++) a[i] = sm.data[i * n + (n > 1 ? c : 0)];
      return a;
    });
    const cl = ch.map((a) => (wipe ? box(morph(morph(a, w, h, wipe, Math.max), w, h, wipe, Math.min), w, h, 1) : box(a, w, h, 1)));
    const g = new Uint32Array(512);
    let cnt = 0; // how strong the strongest tenth of the edges are
    for (let y = 3; y < h - 3; y += 2)
      for (let x = 3; x < w - 3; x += 2) {
        const i = y * w + x;
        let m = 0;
        for (const a of cl) {
          const p = Math.abs(a[i + 2] - a[i - 2]),
            q = Math.abs(a[i + 2 * w] - a[i - 2 * w]);
          if (p > m) m = p;
          if (q > m) m = q;
        }
        g[Math.min(511, (m * 2) | 0)]++;
        cnt++;
      }
    let tenth = 0,
      seen = 0;
    while (tenth < 511 && (seen += g[tenth]) < 0.9 * cnt) tenth++;
    return { w, h, cl, ch, full: clamp((2.4 * (tenth + 0.5)) / 2, 14, 46) };
  }
  // Smoothest curve through y with weights w (second differences cost lam). Banded normal equations, solved in place.
  function smooth(y, w, lam) {
    const n = y.length,
      A = [],
      b = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      A.push(new Float64Array(5));
      A[i][2] = w[i] + 1e-6;
      b[i] = w[i] * y[i];
    }
    for (let i = 0; i + 2 < n; i++) {
      const c = [1, -2, 1];
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) A[i + p][2 + q - p] += lam * c[p] * c[q];
    }
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j <= Math.min(n - 1, i + 2); j++) {
        const f = A[j][2 + i - j] / A[i][2];
        if (!f) continue;
        for (let c = i; c <= Math.min(n - 1, i + 2); c++) A[j][2 + c - j] -= f * A[i][2 + c - i];
        b[j] -= f * b[i];
      }
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let c = i + 1; c <= Math.min(n - 1, i + 2); c++) s -= A[i][2 + c - i] * b[c];
      b[i] = s / A[i][2];
    }
    return b;
  }
  const lerpAt = (a, t) => {
    const u = clamp(t, 0, 1) * (a.length - 1),
      i = Math.min(a.length - 2, u | 0),
      f = u - i;
    return [a[i][0] * (1 - f) + a[i + 1][0] * f, a[i][1] * (1 - f) + a[i + 1][1] * f];
  };
  // One side: base is a list of points along the side as known so far, inside of the sheet to the right-hand side of its direction.
  function traceSide(F, base, reach, o) {
    const { w, h, cl } = F,
      len = Math.hypot(base[base.length - 1][0] - base[0][0], base[base.length - 1][1] - base[0][1]),
      m = clamp(Math.round(len / o.step), 16, 110),
      S = 2 * reach + 1,
      pts = [],
      nor = [];
    for (let i = 0; i < m; i++) {
      const t = (i + 0.5) / m,
        p = lerpAt(base, t),
        a = lerpAt(base, t - 0.06),
        b = lerpAt(base, t + 0.06),
        l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      pts.push(p);
      nor.push([-(b[1] - a[1]) / l, (b[0] - a[0]) / l]);
    }
    const get = (a, x, y) => {
      x = clamp(x, 0, w - 1.001);
      y = clamp(y, 0, h - 1.001);
      const i = x | 0,
        j = y | 0,
        f = x - i,
        g = y - j,
        p = j * w + i;
      return (a[p] * (1 - f) + a[p + 1] * f) * (1 - g) + (a[p + w] * (1 - f) + a[p + w + 1] * f) * g;
    };
    const E = [new Float32Array(m * S), new Float32Array(m * S)],
      off = new Uint8Array(m * S),
      far = o.far;
    for (let i = 0; i < m; i++) {
      const [x, y] = pts[i],
        [nx, ny] = nor[i],
        from = -reach - far - 1,
        L = S + 2 * far + 2,
        row = cl.map(() => new Float32Array(L));
      for (let s = 0; s < L; s++) {
        const X = x + nx * (from + s),
          Yy = y + ny * (from + s);
        for (let c = 0; c < 3; c++) row[c][s] = get(cl[c], X, Yy);
      }
      const pre = row.map((r) => {
        const a = new Float32Array(L + 1);
        for (let s = 0; s < L; s++) a[s + 1] = a[s] + r[s];
        return a;
      });
      for (let s = 0; s < S; s++) {
        const u = s + far + 1,
          q = i * S + s,
          X = x + nx * (s - reach),
          Yy = y + ny * (s - reach);
        if (X < 2 || Yy < 2 || X > w - 3 || Yy > h - 3) {
          off[q] = 1;
          E[0][q] = E[1][q] = o.off;
          continue;
        }
        let near = 0,
          sn = 0,
          wide = 0;
        const ds = [];
        for (let c = 0; c < 3; c++) {
          const d = row[c][u + 2] - row[c][u - 2];
          ds.push(d);
          if (Math.abs(d) > near) near = Math.abs(d);
          sn += d;
          const a = (pre[c][u + far + 1] - pre[c][u + 2]) / (far - 1),
            b = (pre[c][u - 1] - pre[c][u - far]) / (far - 1);
          wide = Math.max(wide, Math.abs(a - b));
        }
        const e = Math.min(1, near / F.full),
          v = e * (0.45 + 0.55 * Math.min(1, wide / o.wide)),
          tone = clamp(sn / 3 / (near || 1), -1, 1); // tone: 1 when the sheet is the brighter side
        E[0][q] = v * (tone > 0 ? 1 : 1 + 0.75 * tone);
        E[1][q] = v * (tone < 0 ? 0.85 : 0.85 - 0.7 * tone);
      }
    }
    let best = null;
    for (let z = 0; z < 2; z++) {
      // sheet brighter or darker than what lies around it, one of the two all along
      if (o.sign !== undefined && o.sign !== z) continue;
      const T = new Float32Array(m * S),
        B = new Int8Array(m * S),
        e = E[z],
        pull = 0.1 / reach;
      for (let s = 0; s < S; s++) T[s] = e[s] - pull * Math.abs(s - reach);
      for (let i = 1; i < m; i++)
        for (let s = 0; s < S; s++) {
          let v = -1e9,
            bd = 0;
          for (let d = -3; d <= 3; d++) {
            const p = s + d;
            if (p < 0 || p >= S) continue;
            const c = T[(i - 1) * S + p] - o.bend * Math.abs(d);
            if (c > v) {
              v = c;
              bd = d;
            }
          }
          T[i * S + s] = v + e[i * S + s] - pull * Math.abs(s - reach);
          B[i * S + s] = bd;
        }
      let s = 0;
      for (let q = 1; q < S; q++) if (T[(m - 1) * S + q] > T[(m - 1) * S + s]) s = q;
      const total = T[(m - 1) * S + s],
        path = new Array(m);
      for (let i = m - 1; i >= 0; i--) {
        path[i] = s;
        s += B[i * S + s];
      }
      if (!best || total > best.total) best = { total, path, z };
    }
    const e = E[best.z],
      y = best.path.map((s) => s - reach),
      at = best.path.map((s, i) => e[i * S + s]),
      out = best.path.map((s, i) => off[i * S + s]);
    // sub-pixel peak, then a smooth curve that lets go of fingers and other things lying across the edge
    for (let i = 0; i < m; i++) {
      const s = best.path[i],
        q = i * S + s;
      if (s > 0 && s < S - 1 && !out[i]) {
        const a = e[q - 1],
          b = e[q],
          c = e[q + 1],
          d = a - 2 * b + c;
        if (d < -1e-4) y[i] += clamp((0.5 * (a - c)) / d, -0.5, 0.5);
      }
    }
    let wt = at.map((v, i) => (out[i] ? 0.02 : 0.02 + v)),
      f = smooth(y, wt, o.lam);
    for (let r = 0; r < 5; r++) {
      const res = y.map((v, i) => Math.abs(v - f[i])),
        t = Math.max(o.tol, 1.6 * res.slice().sort((a, b) => a - b)[m >> 1]);
      f = smooth(
        y,
        wt.map((v, i) => v / (1 + (res[i] / t) ** 4)),
        o.lam,
      );
    }
    const near = y.map((v, i) => Math.abs(v - f[i]) < 2.5 * o.tol + 1),
      seen = out.filter((v) => !v).length;
    return {
      pts: pts.map((p, i) => [p[0] + nor[i][0] * f[i], p[1] + nor[i][1] * f[i]]),
      hold: seen ? at.reduce((s, v, i) => s + (out[i] || !near[i] ? 0 : v), 0) / seen : 0,
      out: 1 - seen / m,
      sign: best.z,
    };
  }
  // Where the end of side a meets the start of side b.
  function corner(a, b, was) {
    const tail = (p, n) => {
      const k = Math.max(2, Math.round(p.length * n)),
        e = p[p.length - 1],
        s = p[p.length - 1 - k],
        l = Math.hypot(e[0] - s[0], e[1] - s[1]) || 1;
      return [(e[0] - s[0]) / l, (e[1] - s[1]) / l];
    };
    const len = (p) => Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]),
      rb = b.slice().reverse(),
      da = tail(a, 0.12),
      db = tail(rb, 0.12),
      ea = a[a.length - 1],
      eb = b[0],
      la = 0.25 * len(a),
      lb = 0.25 * len(b);
    const A = [...a, [ea[0] + da[0] * la, ea[1] + da[1] * la]],
      B = [[eb[0] + db[0] * lb, eb[1] + db[1] * lb], ...b];
    let hit = null,
      hd = 1e9;
    for (let i = A.length >> 1; i < A.length - 1; i++)
      for (let j = 0; j < B.length >> 1; j++) {
        const p = A[i],
          r = [A[i + 1][0] - p[0], A[i + 1][1] - p[1]],
          q = B[j],
          s = [B[j + 1][0] - q[0], B[j + 1][1] - q[1]],
          d = cross(r[0], r[1], s[0], s[1]);
        if (Math.abs(d) < 1e-9) continue;
        const t = cross(q[0] - p[0], q[1] - p[1], s[0], s[1]) / d,
          u = cross(q[0] - p[0], q[1] - p[1], r[0], r[1]) / d;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const x = [p[0] + r[0] * t, p[1] + r[1] * t],
          v = Math.hypot(x[0] - was[0], x[1] - was[1]);
        if (v < hd) {
          hd = v;
          hit = x;
        }
      }
    return hit;
  }
  // The part of a side between its two corners, as n points evenly spaced.
  function between(p, a, b, n) {
    const d = [b[0] - a[0], b[1] - a[1]],
      l2 = d[0] * d[0] + d[1] * d[1],
      u = (v) => ((v[0] - a[0]) * d[0] + (v[1] - a[1]) * d[1]) / l2,
      mid = p.filter((v) => u(v) > 0.012 && u(v) < 0.988),
      all = [a, ...mid, b],
      s = [0];
    for (let i = 1; i < all.length; i++) s.push(s[i - 1] + Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]));
    const out = [];
    for (let i = 0, j = 0; i < n; i++) {
      const t = (s[s.length - 1] * i) / (n - 1);
      while (j < s.length - 2 && s[j + 1] < t) j++;
      const f = (t - s[j]) / (s[j + 1] - s[j] || 1);
      out.push([all[j][0] + (all[j + 1][0] - all[j][0]) * f, all[j][1] + (all[j + 1][1] - all[j][1]) * f]);
    }
    return out;
  }
  const straight = (q) => [0, 1, 2, 3].map((z) => [q[z], q[(z + 1) & 3]]),
    NODES = 33;
  // Most of a side on one line: it is that line, and the rest was drawn aside by something next to the sheet.
  function rule(pts, tol, need) {
    const n = pts.length;
    let best = 0,
      set = null;
    for (let i = 0; i < n; i += 2)
      for (let j = i + Math.round(n * 0.4); j < n; j += 3) {
        const a = pts[i],
          b = pts[j],
          l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
          c = -(b[1] - a[1]) / l,
          s = (b[0] - a[0]) / l,
          r = a[0] * c + a[1] * s;
        let k = 0;
        for (const p of pts) if (Math.abs(p[0] * c + p[1] * s - r) < tol) k++;
        if (k > best) {
          best = k;
          set = [c, s, r];
        }
      }
    if (!set || best < need * n) return pts;
    const on = pts.filter((p) => Math.abs(p[0] * set[0] + p[1] * set[1] - set[2]) < tol);
    let mx = 0,
      my = 0,
      xx = 0,
      xy = 0,
      yy = 0;
    for (const p of on) {
      mx += p[0] / on.length;
      my += p[1] / on.length;
    }
    for (const p of on) {
      xx += (p[0] - mx) ** 2;
      xy += (p[0] - mx) * (p[1] - my);
      yy += (p[1] - my) ** 2;
    }
    const a = 0.5 * Math.atan2(2 * xy, xx - yy),
      ux = Math.cos(a),
      uy = Math.sin(a);
    return pts.map((p) => {
      const t = (p[0] - mx) * ux + (p[1] - my) * uy;
      return [mx + t * ux, my + t * uy];
    });
  }
  // sides: 4 lists of points (0..1). Returns the same after moving them onto the edges seen in F, with how well each is backed.
  function traceAll(F, sides, reach, o) {
    const px = sides.map((s) => s.map((p) => [p[0] * F.w, p[1] * F.h])),
      T = px.map((s, z) =>
        traceSide(F, s, Math.max(3, Math.round(reach * Math.max(F.w, F.h))), Object.assign({}, o, o.signs ? { sign: o.signs[z] } : null)),
      ),
      size = Math.max(F.w, F.h);
    for (const t of T) t.pts = rule(t.pts, 0.0019 * size, t.out > 0.15 ? 0.45 : 0.78);
    const C = [0, 1, 2, 3].map((z) => {
      const was = px[z][0],
        x = corner(T[(z + 3) & 3].pts, T[z].pts, was);
      return x && Math.hypot(x[0] - was[0], x[1] - was[1]) < 2.2 * reach * size + 3 ? x : was;
    });
    return {
      sides: T.map((t, z) => between(t.pts, C[z], C[(z + 1) & 3], NODES).map((p) => [p[0] / F.w, p[1] / F.h])),
      hold: T.map((t) => t.hold),
      out: T.map((t) => t.out),
      signs: T.map((t) => t.sign),
    };
  }
  const COARSE = { step: 6, far: 9, wide: 24, bend: 0.05, lam: 6, tol: 1.6, off: 0.3 },
    FINE = { step: 12, far: 7, wide: 20, bend: 0.06, lam: 3, tol: 1.4, off: 0.3 };
  const cornersOf = (s) => s.map((v) => v[0]);
  // A band of colour printed along the edge of the sheet stands out more than the edge. If both neighbouring sides carry on
  // past the side that was found, up to another edge, the sheet ends there.
  function grow(F, t) {
    const size = Math.max(F.w, F.h),
      px = (v) => [v[0] * F.w, v[1] * F.h],
      small = Math.max(4, Math.round(0.013 * size)),
      O = Object.assign({}, COARSE, { step: 5 });
    for (let turn = 0; turn < 3; turn++) {
      let best = null;
      for (let z = 0; z < 4; z++) {
        const own = t.sides[z].map(px),
          prev = t.sides[(z + 3) & 3].map(px),
          next = t.sides[(z + 1) & 3].map(px),
          a = own[0],
          b = own[own.length - 1],
          n = prev.length,
          dir = (e, i) => {
            const l = Math.hypot(e[0] - i[0], e[1] - i[1]) || 1;
            return [(e[0] - i[0]) / l, (e[1] - i[1]) / l];
          },
          da = dir(prev[n - 1], prev[Math.round(n * 0.7)]),
          db = dir(next[0], next[Math.round(n * 0.3)]);
        for (let d = 0.02; d <= 0.24; d += 0.012) {
          const la = d * size,
            lb = la,
            A = [a[0] + da[0] * la, a[1] + da[1] * la],
            B = [b[0] + db[0] * lb, b[1] + db[1] * lb];
          if ([A, B].some((p) => p[0] < 2 || p[1] < 2 || p[0] > F.w - 3 || p[1] > F.h - 3)) break;
          const ea = traceSide(F, [a, A], small, O),
            eb = traceSide(F, [B, b], small, O);
          if (Math.min(ea.hold, eb.hold) < 0.4) break;
          const m = own.length,
            c = traceSide(
              F,
              own.map((p, i) => {
                const k = i / (m - 1);
                return [p[0] + (A[0] - a[0]) * (1 - k) + (B[0] - b[0]) * k, p[1] + (A[1] - a[1]) * (1 - k) + (B[1] - b[1]) * k];
              }),
              small,
              O,
            ),
            v = c.hold + 0.4 * Math.min(ea.hold, eb.hold);
          if (c.hold > 0.34 && c.hold > 0.55 * t.hold[z] && (!best || v > best.v)) best = { v, z, A, B, c, d };
        }
      }
      if (!best) return t;
      const { z, A, B, c } = best,
        sides = t.sides.slice(),
        un = (p) => [p[0] / F.w, p[1] / F.h],
        pr = t.sides[(z + 3) & 3],
        nx = t.sides[(z + 1) & 3];
      sides[z] = [un(A), ...c.pts.map(un), un(B)];
      sides[(z + 3) & 3] = [...pr, un(A)];
      sides[(z + 1) & 3] = [un(B), ...nx];
      const even = sides.map((q) => between(q.map(px), px(q[0]), px(q[q.length - 1]), NODES).map(un)),
        again = traceAll(F, even, 0.016, COARSE);
      if (!sound(cornersOf(again.sides), F.w, F.h)) return t;
      again.grown = (t.grown || 0) + 1;
      t = again;
    }
    return t;
  }
  // Wavy sides are the outline of something drawn on the page, not of a sheet.
  function waves(sides, w, h) {
    const size = Math.max(w, h);
    let worst = 0;
    for (const s of sides) {
      const a = s[0],
        b = s[s.length - 1],
        dx = (b[0] - a[0]) * w,
        dy = (b[1] - a[1]) * h,
        l = Math.hypot(dx, dy) || 1,
        y = s.map((p) => ((p[0] - a[0]) * w * dy - (p[1] - a[1]) * h * dx) / l),
        f = smooth(
          y,
          y.map(() => 1),
          60,
        );
      worst = Math.max(worst, Math.sqrt(y.reduce((q, v, i) => q + (v - f[i]) ** 2, 0) / y.length) / size);
    }
    return worst;
  }
  // How far the sides leave the straight line between their corners, in shares of the long side of the picture.
  function bow(sides, w, h) {
    const L = Math.max(w, h);
    return sides.map((s) => {
      const a = s[0],
        b = s[s.length - 1],
        dx = (b[0] - a[0]) * w,
        dy = (b[1] - a[1]) * h,
        l = Math.hypot(dx, dy) || 1;
      return Math.max(...s.map((p) => Math.abs((p[0] - a[0]) * w * dy - (p[1] - a[1]) * h * dx) / l)) / L;
    });
  }
  function overlap(a, b) {
    // of two outlines given in 0..1
    const n = 72,
      fill = (p) => {
        const m = new Uint8Array(n * n);
        for (let y = 0; y < n; y++) {
          const Y = ((y + 0.5) / n) * 1.2 - 0.1,
            xs = [];
          for (let i = 0; i < p.length; i++) {
            const u = p[i],
              v = p[(i + 1) % p.length];
            if (u[1] <= Y !== v[1] <= Y) xs.push(u[0] + ((Y - u[1]) / (v[1] - u[1])) * (v[0] - u[0]));
          }
          xs.sort((s, t) => s - t);
          for (let i = 0; i + 1 < xs.length; i += 2)
            for (let x = Math.max(0, Math.ceil(((xs[i] + 0.1) / 1.2) * n - 0.5)); x < n && ((x + 0.5) / n) * 1.2 - 0.1 < xs[i + 1]; x++)
              m[y * n + x] = 1;
        }
        return m;
      };
    const A = fill(a),
      B = fill(b);
    let i = 0,
      u = 0;
    for (let k = 0; k < A.length; k++) {
      i += A[k] & B[k];
      u += A[k] | B[k];
    }
    return u ? i / u : 0;
  }
  // Share of outline a that lies within outline b.
  function within(a, b) {
    let k = 0,
      n = 0;
    const inside = (x, y, p) => {
      let c = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++)
        if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
      return c;
    };
    for (let y = 0.02; y < 1; y += 0.03)
      for (let x = 0.02; x < 1; x += 0.03)
        if (inside(x, y, a)) {
          n++;
          if (inside(x, y, b)) k++;
        }
    return n ? k / n : 0;
  }
  const outline = (sides) => sides.flatMap((s) => s.slice(0, -1));
  function sound(q, w, h) {
    // a believable sheet: convex, no needle corners, not tiny
    let area = 0;
    for (let z = 0; z < 4; z++) {
      const o = q[(z + 3) & 3],
        p = q[z],
        r = q[(z + 1) & 3],
        u = [(o[0] - p[0]) * w, (o[1] - p[1]) * h],
        v = [(r[0] - p[0]) * w, (r[1] - p[1]) * h],
        l = Math.hypot(...u) * Math.hypot(...v);
      if (!l || Math.abs((u[0] * v[0] + u[1] * v[1]) / l) > 0.72 || cross(v[0], v[1], u[0], u[1]) <= 0) return false;
      area += cross(p[0], p[1], r[0], r[1]) / 2;
    }
    const d = (a, b) => Math.hypot((q[a][0] - q[b][0]) * w, (q[a][1] - q[b][1]) * h),
      r = (a, b) => Math.min(a, b) / Math.max(a, b);
    return Math.abs(area) > 0.04 && r(d(0, 1), d(2, 3)) > 0.38 && r(d(1, 2), d(3, 0)) > 0.38;
  }
  // A weakly backed side close to the rim of the picture: the sheet goes on out of the picture, so nothing is cut off there.
  function toRim(sides, hold) {
    const S = sides.map((s) => s.slice());
    for (let z = 0; z < 4; z++) {
      if (hold[z] > 0.5) continue;
      const s = S[z],
        gap = [
          Math.max(...s.map((p) => p[0])),
          Math.max(...s.map((p) => 1 - p[0])),
          Math.max(...s.map((p) => p[1])),
          Math.max(...s.map((p) => 1 - p[1])),
        ],
        r = gap.indexOf(Math.min(...gap));
      if (gap[r] > 0.09 || gap[r] < 0.004) continue;
      const ax = r < 2 ? 0 : 1,
        at = r % 2 ? 1 : 0,
        prev = S[(z + 3) & 3],
        next = S[(z + 1) & 3],
        n = NODES,
        go = (e, i) => {
          const d = e[ax] - i[ax];
          if (Math.abs(d) < 1e-4) return null;
          const k = (at - e[ax]) / d;
          return k < -0.15 || k > 1 ? null : [0, 1].map((c) => (c === ax ? at : e[c] + (e[c] - i[c]) * k));
        };
      const A = go(prev[n - 1], prev[Math.round(n * 0.7)]),
        B = go(next[0], next[Math.round(n * 0.3)]);
      if (!A || !B) continue;
      S[z] = Array.from({ length: n }, (_, i) => [A[0] + ((B[0] - A[0]) * i) / (n - 1), A[1] + ((B[1] - A[1]) * i) / (n - 1)]);
      const past = (c) => (at ? c[ax] >= 1 : c[ax] <= 0),
        grow = (p, c, end) => {
          const body = p.filter((v) => !past(v)),
            q = end ? [...body, c] : [c, ...body];
          return between(q, q[0], q[q.length - 1], n);
        };
      S[(z + 3) & 3] = grow(prev, A, true);
      S[(z + 1) & 3] = grow(next, B, false);
    }
    return S;
  }
  /* The sheet in a photo. hints: what the corner network says, [{ quad, score }] with the best guess first, or null.
   * Returns { quad, curves: 4 lists of points along the sides (clockwise from the top left) or null when they are straight, sure } or null. */
  function findSheet(im, hints) {
    const w = im.w,
      h = im.h; // a guess that is not the first one counts for less
    const hint = hints && (hints.find((v) => v.score > 0.5 && sound(v.quad, w, h)) || hints[0]),
      second = hint && hint !== hints[0],
      told = hint && hint.score > 0.5 && sound(hint.quad, w, h) ? hint.quad : null,
      L = linePage(im, told),
      F = field(im, 560, 5),
      cand = [];
    const add = (q, reach, from, sure) => {
      if (!q || cand.some((c) => c.start && Math.max(...c.start.map((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]))) < 0.012)) return;
      let t = traceAll(F, straight(q), reach, COARSE);
      if (!sound(cornersOf(t.sides), w, h)) return;
      t = traceAll(F, t.sides, reach * 0.45, COARSE);
      if (!sound(cornersOf(t.sides), w, h)) return;
      t = grow(F, t);
      const s = t.hold.map((v, z) => (t.out[z] > 0.6 ? 0.42 : v)),
        o = s.slice().sort((a, b) => a - b),
        hold = (0.5 * (s[0] + s[1] + s[2] + s[3])) / 4 + (0.5 * (o[0] + o[1])) / 2;
      const vis = t.hold.filter((v, z) => t.out[z] <= 0.6),
        firm = vis.length > 2 && Math.min(...vis) > 0.74 && vis.reduce((a, v) => a + v, 0) / vis.length > 0.88;
      // the network now and then stops at the block of print: a well backed sheet that holds all of that is the better answer
      const near = told ? Math.max(overlap(outline(t.sides), told), firm && !t.grown ? 0.93 * within(told, outline(t.sides)) ** 2 : 0) : 0;
      cand.push({
        start: q,
        t,
        firm,
        near,
        hold,
        low: o[0],
        from,
        sure,
        cut: t.out.filter((v) => v > 0.6).length,
        wavy: waves(t.sides, w, h),
        inner: t.signs.filter((s) => s === 1).length > 2 && printAround(F, t.sides) > 0.16,
      });
    };
    if (told) add(told, 0.075, 'net', 0);
    if (L.near) add(L.near.quad, 0.045, 'line', L.near.sure);
    if (L.best) add(L.best.quad, 0.045, 'line', L.best.sure);
    if (!cand.length) return null;
    const value = (c) =>
      c.hold +
      (told ? (second ? 0.12 : 1.1) * c.near * c.near * hint.score : 0) +
      (c.from === 'line' ? 0.06 * c.sure : 0) +
      (c.firm ? 0.12 : 0) -
      0.04 * c.cut -
      (c.inner ? 0.3 : 0) -
      clamp((c.wavy - 0.0022) * 90, 0, 0.35);
    let b = cand[0];
    for (const c of cand) if (value(c) > value(b)) b = c;
    const agreed = told && !second && b.near > 0.74,
      need = agreed ? (b.near > 0.9 ? 0.32 : 0.44) : told ? (second || b.near > 0.6 ? 0.74 : 0.9) : hint ? 0.93 - 0.16 * hint.score : 0.56;
    // a picture that is already cut to the page: three sides on its rim and the fourth with brighter paper beyond it
    const rim = b.t.sides.map((s) => s.every((p) => Math.min(p[0], p[1], 1 - p[0], 1 - p[1]) < 0.03)),
      lone = rim.indexOf(false),
      whole = rim.filter((v) => v).length === 3 && b.t.signs[lone] === 1;
    const sure = b.inner || whole || b.wavy > (b.near > 0.9 ? 0.008 : 0.005) ? 0.1 : clamp(0.6 + (b.hold - need) * 2.5, 0, 1);
    b.t = Object.assign({}, b.t, { sides: toRim(b.t.sides, b.t.hold) });
    // fine pass on the real picture
    const G = field(im, 1500, 0),
      f = traceAll(G, b.t.sides, 0.0075, Object.assign({ signs: b.t.signs }, FINE));
    let sides = sound(cornersOf(f.sides), w, h) ? f.sides : b.t.sides;
    const bend = bow(sides, w, h);
    let quad = cornersOf(sides),
      curves = null;
    if (Math.max(...bend) < 0.0042) quad = refine(im, quad);
    else curves = sides;
    let first = 0;
    quad.forEach((p, i) => {
      if (p[0] * w + p[1] * h < quad[first][0] * w + quad[first][1] * h) first = i;
    });
    const rot = (a) => [0, 1, 2, 3].map((i) => a[(first + i) & 3]);
    return {
      quad: rot(quad),
      curves: curves && rot(curves),
      sure,
      hold: b.hold,
      low: b.low,
      near: b.near,
      from: b.from,
      inner: b.inner,
      wavy: b.wavy,
      grown: b.t.grown,
      bend: Math.max(...bend),
    };
  }
  // The corners are where the person put them: only the sides between them move onto the edges they lie on.
  function cling(im, quad, told) {
    const w = im.w,
      h = im.h;
    if (!sound(quad, w, h)) return null;
    const F = field(im, 560, 5),
      G = field(im, 1500, 0),
      px = (l, f) => l.map((p) => [p[0] * f.w, p[1] * f.h]),
      row = (f) => Array.from({ length: NODES }, (_, i) => f(i / (NODES - 1)));
    const run = (f, line, z, reach, o) => {
      const t = traceSide(f, px(line, f), Math.max(3, Math.round(reach * Math.max(f.w, f.h))), o),
        a = quad[z],
        b = quad[(z + 1) & 3];
      return {
        hold: t.out > 0.5 ? 0 : t.hold,
        line: between(t.pts, px([a], f)[0], px([b], f)[0], NODES).map((p) => [p[0] / f.w, p[1] / f.h]),
      };
    };
    const flat = straight(quad).map(([a, b]) => row((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    // a strongly bent side is out of reach of the straight line: arcs to either hand are tried as well
    const arc = (z, k) => {
      const a = [quad[z][0] * w, quad[z][1] * h],
        b = [quad[(z + 1) & 3][0] * w, quad[(z + 1) & 3][1] * h],
        d = [b[0] - a[0], b[1] - a[1]];
      return row((t) => {
        const v = 4 * t * (1 - t) * k;
        return [(a[0] + d[0] * t - d[1] * v) / w, (a[1] + d[1] * t + d[0] * v) / h];
      });
    };
    const sides = flat.map((line, z) => {
      const own = told && told[z],
        from = own || line;
      let b = run(F, from, z, own ? 0.015 : 0.03, COARSE);
      if (b.hold < 0.8)
        for (const k of [-0.05, 0.05, -0.09, 0.09]) {
          const t = run(F, arc(z, k), z, 0.025, COARSE);
          if (t.hold > Math.max(0.6, b.hold + 0.12)) b = t;
        }
      if (b.hold < 0.45) return from;
      const c = run(G, b.line, z, 0.007, FINE);
      return c.hold < 0.45 ? b.line : c.line;
    });
    return waves(sides, w, h) > (told ? 0.008 : 0.005) ? told || null : Math.max(...bow(sides, w, h)) < 0.0042 ? null : sides;
  }
  // Share of the ring just outside the sides that carries print.
  function printAround(F, sides) {
    const { w, h } = F,
      size = Math.max(w, h);
    let n = 0,
      k = 0;
    for (const s of sides) {
      const a = s[0],
        b = s[s.length - 1],
        dx = (b[0] - a[0]) * w,
        dy = (b[1] - a[1]) * h,
        l = Math.hypot(dx, dy) || 1;
      for (const p of s)
        for (let o = 0.012; o < 0.07; o += 0.004) {
          const x = Math.round(p[0] * w + (dy / l) * o * size),
            y = Math.round(p[1] * h - (dx / l) * o * size);
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          n++;
          const i = y * w + x,
            v = (F.cl[0][i] + F.cl[1][i] + F.cl[2][i]) / 3,
            c = (F.ch[0][i] + F.ch[1][i] + F.ch[2][i]) / 3;
          if (v > 70 && v - c > 0.14 * v) k++;
        }
    }
    return n > 60 ? k / n : 0;
  }
  // ---------- หน้าตั้งตรงหรือตะแคง / กลับหัว ----------
  /* Looks at the lines of print only: along a line the ink is spread differently over the height for upright and upside-down text
   * (Thai carries its vowels and tone marks above, Latin has more ascenders than descenders). The weights were fitted to rendered pages. */
  const WAY = {
    least: 8,
    side: 0.4,
    turn: 3,
    flip: 5,
    w: [-0.825, -0.694, -0.677, -0.512, -0.138, 0.174, 0.52, 1.48, -0.448, -0.402, -0.304, -0.399, -0.579, -0.575, -0.415, -0.928],
  };
  function wayBands(bits, w, h) {
    // profile of ink and of strokes over the height of the lines, in upright strips of the page
    const n = 7,
      B = 16,
      ink = new Float64Array(B),
      turns = new Float64Array(B);
    let rough = 0,
      mass = 0,
      bands = 0,
      conc = 0,
      gaps = 0,
      all = 0;
    for (let s = 0; s < n; s++) {
      const x0 = Math.round(w * (0.03 + (0.94 * s) / n)),
        x1 = Math.round(w * (0.03 + (0.94 * (s + 1)) / n)),
        row = new Float64Array(h),
        cut = new Float64Array(h);
      for (let y = 0; y < h; y++) {
        let a = 0,
          t = 0,
          p = 0;
        for (let x = x0; x < x1; x++) {
          const v = bits[y * w + x];
          a += v;
          if (v !== p) t++;
          p = v;
        }
        row[y] = a;
        cut[y] = t;
      }
      for (let y = 2; y < h; y++) {
        rough += Math.abs(row[y] - row[y - 2]);
        mass += row[y];
      }
      {
        // how much the ink gathers in rows, over windows of a tenth of the page
        const sm = new Float64Array(h);
        let m = 0;
        for (let y = 2; y < h - 2; y++) sm[y] = (row[y - 2] + row[y - 1] + row[y] + row[y + 1] + row[y + 2]) / 5;
        const win = Math.max(60, Math.round(h / 10));
        for (let a = 0; a + win <= h; a += win >> 1) {
          let t = 0,
            q = 0,
            z = 0;
          for (let y = a; y < a + win; y++) {
            t += sm[y];
            q += sm[y] * sm[y];
          }
          if (t < win * (x1 - x0) * 0.02) continue;
          const mean = t / win;
          for (let y = a; y < a + win; y++) if (sm[y] < 0.22 * mean) z++;
          conc += t * ((q * win) / (t * t));
          gaps += (t * z) / win;
          all += t;
        }
      }
      const top = Float64Array.from(row).sort()[Math.floor(h * 0.92)],
        thr = Math.max(1.5, 0.06 * top);
      for (let y = 1; y < h;) {
        while (y < h && row[y] <= thr) y++;
        const a = y;
        while (y < h && row[y] > thr) y++;
        const l = y - a;
        if (l < 7 || l > 64) continue;
        let sum = 0,
          st = 0;
        for (let i = a; i < y; i++) {
          sum += row[i];
          st += cut[i];
        }
        if (sum < l * (x1 - x0) * 0.05 || st < l * 3) continue;
        bands++;
        for (let b = 0; b < B; b++) {
          const f = a + ((b + 0.5) / B) * l - 0.5,
            i = clamp(Math.floor(f), 0, h - 2),
            k = f - i;
          ink[b] += ((row[i] * (1 - k) + row[i + 1] * k) * l) / sum;
          turns[b] += ((cut[i] * (1 - k) + cut[i + 1] * k) * l) / (st || 1);
        }
      }
    }
    const f = [];
    for (let b = 0; b < B / 2; b++) f.push((ink[b] - ink[B - 1 - b]) / (bands || 1));
    for (let b = 0; b < B / 2; b++) f.push((turns[b] - turns[B - 1 - b]) / (bands || 1));
    return { f, bands, rough: rough / (mass || 1), conc: conc / (all || 1), gaps: gaps / (all || 1) };
  }
  function textBits(im) {
    // print of the page without rules, frames and pictures
    const k = Math.min(1, 1000 / Math.max(im.w, im.h)),
      sm = k < 1 ? resize(im, Math.round(im.w * k), Math.round(im.h * k)) : im,
      c = clean(sm, 'gray', 0),
      { w, h } = c,
      bits = threshold(c, 0),
      seen = new Uint8Array(w * h),
      st = [],
      part = [];
    for (let s = 0; s < bits.length; s++) {
      if (!bits[s] || seen[s]) continue;
      st.length = part.length = 0;
      st.push(s);
      seen[s] = 1;
      let x0 = w,
        x1 = 0,
        y0 = h,
        y1 = 0;
      while (st.length) {
        const p = st.pop(),
          x = p % w,
          y = (p / w) | 0;
        part.push(p);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let j = y ? -1 : 0; j <= (y < h - 1 ? 1 : 0); j++)
          for (let i = x ? -1 : 0; i <= (x < w - 1 ? 1 : 0); i++) {
            const q = p + j * w + i;
            if (bits[q] && !seen[q]) {
              seen[q] = 1;
              st.push(q);
            }
          }
      }
      const L = Math.max(x1 - x0, y1 - y0) + 1,
        S = Math.min(x1 - x0, y1 - y0) + 1;
      if (L > 0.12 * Math.max(w, h) || S > 60 || (L > 40 && S < 4) || part.length < 3) for (const p of part) bits[p] = 0;
    }
    return { bits, w, h };
  }
  const quarter = ({ bits, w, h }) => {
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + (h - 1 - y)] = bits[y * w + x];
    return { bits: o, w: h, h: w };
  }; // turned clockwise
  // How far the page has to be turned clockwise to stand upright: 0, 90, 180 or 270. 0 when it is not clear.
  function textWay(im, raw) {
    const a = textBits(im),
      b = quarter(a),
      A = wayBands(a.bits, a.w, a.h),
      B = wayBands(b.bits, b.w, b.h);
    if (raw) return { A, B };
    if (Math.max(A.bands, B.bands) < WAY.least) return 0;
    const side = Math.log(B.conc / A.conc) + 0.5 * Math.log((B.gaps + 0.02) / (A.gaps + 0.02)),
      lying = side > WAY.side,
      X = lying ? B : A;
    if (X.bands < WAY.least) return 0;
    const v = X.f.reduce((q, f, i) => q + f * WAY.w[i], 0) * Math.sqrt(X.bands);
    if (Math.abs(v) < (lying ? WAY.turn : WAY.flip)) return 0;
    return lying ? (v > 0 ? 90 : 270) : v > 0 ? 0 : 180;
  }
  // ---------- JPEG เดิม เข้ารหัสใหม่โดยไม่แตะจุดภาพ ----------
  // Coefficients of a baseline JPEG: { w, h, comps, qt, adobe, head }, or null. head: the marks that tell a reader what the channels are, as they were.
  function readJpeg(b) {
    const u16 = (i) => (b[i] << 8) | b[i + 1],
      qt = [],
      hd = [],
      ha = [];
    let i = 2,
      frame = null,
      restart = 0,
      adobe = null,
      jfif = false,
      at = 0;
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    while (i < b.length - 4) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      const len = u16(i + 2),
        end = i + 2 + len;
      let p = i + 4;
      if (m === 0xdb)
        while (p < end) {
          const t = b[p++];
          if (t >> 4) return null;
          const q = new Array(64);
          for (let z = 0; z < 64; z++) q[ZZ[z]] = b[p++];
          qt[t & 15] = q;
        }
      else if (m === 0xc4)
        while (p < end) {
          const t = b[p++],
            n = b.subarray(p, p + 16);
          p += 16;
          const look = new Int32Array(65536).fill(-1);
          for (let l = 1, c = 0; l <= 16; l++, c <<= 1)
            for (let k = 0; k < n[l - 1]; k++, c++) {
              const v = (l << 8) | b[p++],
                s = 16 - l;
              look.fill(v, c << s, (c + 1) << s);
            }
          (t >> 4 ? ha : hd)[t & 15] = look;
        }
      else if (m === 0xc0 || m === 0xc1) {
        if (b[p] !== 8) return null;
        frame = { h: u16(p + 1), w: u16(p + 3), c: [] };
        for (let k = 0; k < b[p + 5]; k++) {
          const o = p + 6 + k * 3;
          frame.c.push({ id: b[o], hs: b[o + 1] >> 4, vs: b[o + 1] & 15, tq: b[o + 2] });
        }
      } else if (m >= 0xc2 && m <= 0xcf && m !== 0xc8 && m !== 0xcc) return null;
      else if (m === 0xdd) restart = u16(p);
      else if (m === 0xee && b[p] === 65 && b[p + 1] === 100) adobe = b.slice(i, end);
      else if (m === 0xe0 && b[p] === 74 && b[p + 1] === 70) jfif = true;
      else if (m === 0xda) {
        if (!frame || !frame.h || b[p] !== frame.c.length) return null;
        for (let k = 0; k < b[p]; k++) {
          const c = frame.c.find((v) => v.id === b[p + 1 + k * 2]);
          if (!c) return null;
          c.d = hd[b[p + 2 + k * 2] >> 4];
          c.a = ha[b[p + 2 + k * 2] & 15];
          if (!c.d || !c.a) return null;
        }
        at = end;
        break;
      }
      i = end;
    }
    if (!at) return null;
    const { w, h, c: comps } = frame,
      H = Math.max(...comps.map((c) => c.hs)),
      V = Math.max(...comps.map((c) => c.vs));
    if (comps.length === 1) comps[0].hs = comps[0].vs = 1;
    const one = comps.length === 1,
      mx = Math.ceil(w / (8 * (one ? 1 : H))),
      my = Math.ceil(h / (8 * (one ? 1 : V)));
    for (const c of comps) {
      c.bw = mx * c.hs;
      c.bh = my * c.vs;
      c.cw = one ? w : Math.ceil((w * c.hs) / H);
      c.ch = one ? h : Math.ceil((h * c.vs) / V);
      c.blocks = new Int16Array(c.bw * c.bh * 64);
      c.pred = 0;
      if (!qt[c.tq] || c.tq > 3) return null;
    }
    let acc = 0,
      cnt = 0,
      bad = false;
    const need = (n) => {
      while (cnt < n) {
        let v = 0;
        if (at < b.length) {
          v = b[at];
          if (v === 0xff) {
            if (b[at + 1] === 0) at += 2;
            else v = 0;
          } else at++;
        }
        acc = ((acc << 8) | v) & 0xfffffff;
        cnt += 8;
      }
    };
    const sym = (t) => {
      need(16);
      const v = t[(acc >> (cnt - 16)) & 0xffff];
      if (v < 0) {
        bad = true;
        return 0;
      }
      cnt -= v >> 8;
      return v & 255;
    };
    const bits = (n) => {
      if (!n) return 0;
      need(n);
      cnt -= n;
      const v = (acc >> cnt) & ((1 << n) - 1);
      return v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
    };
    const block = (c, k) => {
      c.pred += bits(sym(c.d));
      c.blocks[k] = c.pred;
      for (let z = 1; z < 64; z++) {
        const s = sym(c.a),
          r = s >> 4,
          l = s & 15;
        if (!l) {
          if (r < 15) break;
          z += 15;
          continue;
        }
        z += r;
        if (z > 63) {
          bad = true;
          break;
        }
        c.blocks[k + z] = bits(l);
      }
    };
    for (let y = 0, left = restart; y < my && !bad; y++)
      for (let x = 0; x < mx && !bad; x++) {
        if (restart && left === 0) {
          acc = cnt = 0;
          while (at < b.length - 1 && !(b[at] === 0xff && b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7)) at++;
          at += 2;
          comps.forEach((c) => {
            c.pred = 0;
          });
          left = restart;
        }
        left--;
        for (const c of comps)
          for (let v = 0; v < c.vs; v++) for (let u = 0; u < c.hs; u++) block(c, ((y * c.vs + v) * c.bw + x * c.hs + u) * 64);
      }
    if (bad) return null;
    const used = [...new Set(comps.map((c) => c.tq))];
    comps.forEach((c) => {
      c.tq = used.indexOf(c.tq);
    });
    return { w, h, comps, qt: used.map((t) => qt[t]), adobe, head: [...(jfif ? JFIF : []), ...(adobe || [])] };
  }
  // The same coefficients written again as progressive with code tables of their own.
  function repack(b) {
    const j = readJpeg(b);
    return j && writeJpeg(j.w, j.h, j.comps, j.qt, j.head);
  }
  // One plane of a JPEG in pixels.
  function planeOf(c, q) {
    const w = c.bw * 8,
      h = c.bh * 8,
      out = new Uint8ClampedArray(w * h),
      t = new Float32Array(64),
      u = new Float32Array(64),
      C = [];
    for (let f = 0; f < 8; f++)
      for (let x = 0; x < 8; x++) C.push((f ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * f * Math.PI) / 16));
    for (let by = 0; by < c.bh; by++)
      for (let bx = 0; bx < c.bw; bx++) {
        const k = (by * c.bw + bx) * 64;
        let ac = 0;
        t.fill(0);
        for (let z = 0; z < 64; z++) {
          const v = c.blocks[k + z];
          if (v) {
            t[ZZ[z]] = v * q[ZZ[z]];
            if (z) ac = 1;
          }
        }
        const o = by * 8 * w + bx * 8;
        if (!ac) {
          const v = t[0] / 8 + 128;
          for (let y = 0; y < 8; y++) out.fill(v, o + y * w, o + y * w + 8);
          continue;
        }
        for (let r = 0; r < 8; r++)
          for (let x = 0; x < 8; x++) {
            let v = 0;
            for (let f = 0; f < 8; f++) v += t[r * 8 + f] * C[f * 8 + x];
            u[r * 8 + x] = v;
          }
        for (let x = 0; x < 8; x++)
          for (let y = 0; y < 8; y++) {
            let v = 0;
            for (let f = 0; f < 8; f++) v += u[f * 8 + x] * C[f * 8 + y];
            out[o + y * w + x] = v + 128;
          }
      }
    if (c.cw === w && c.ch === h) return { data: out, w, h, n: 1 };
    const cut = new Uint8ClampedArray(c.cw * c.ch);
    for (let y = 0; y < c.ch; y++) cut.set(out.subarray(y * w, y * w + c.cw), y * c.cw);
    return { data: cut, w: c.cw, h: c.ch, n: 1 };
  }
  // Pictures in printing inks (cyan, magenta, yellow, black): browsers cannot hand these over without turning them into screen colours, so
  // each ink is shrunk on its own and the numbers keep their meaning.
  function fourInks(m) {
    const { im } = m,
      j = im.plain ? { w: im.w, h: im.h, comps: [0, 1, 2, 3].map((i) => ({ id: i + 1 })) } : readJpeg(im.bytes);
    if (!j || j.comps.length !== 4 || (im.plain && m.lossless)) return null;
    const plane = (c, i) => {
      if (!im.plain) return planeOf(c, j.qt[c.tq]);
      const d = new Uint8ClampedArray(im.w * im.h);
      for (let p = 0, q = i; p < d.length; p++, q += 4) d[p] = im.bytes[q];
      return { data: d, w: im.w, h: im.h, n: 1 };
    };
    const k = Math.min(1, m.photo / m.dpi),
      W = Math.max(8, Math.round(j.w * k)),
      H = Math.max(8, Math.round(j.h * k)),
      ycck = !!j.adobe && j.adobe[15] === 2,
      q = quality(m),
      tables = [quantTable(q), quantTable(Math.max(20, q - 4))];
    const same = () => ({ kind: 'same', bytes: writeJpeg(j.w, j.h, j.comps, j.qt, j.head) });
    if (m.lossless) return same();
    const s = ycck ? 2 : 1,
      mcu = 8 * s,
      bw = Math.ceil(W / mcu) * s,
      bh = Math.ceil(H / mcu) * s;
    const comps = j.comps.map((c, i) => {
      const soft = ycck && (i === 1 || i === 2),
        cw = soft ? Math.ceil(W / s) : W,
        ch = soft ? Math.ceil(H / s) : H,
        p = resize(plane(c, i), cw, ch),
        t = soft ? 1 : 0,
        b = soft ? 1 : s;
      return {
        id: c.id,
        blocks: planeBlocks(p.data, cw, ch, soft ? bw / s : bw, soft ? bh / s : bh, tables[t]),
        bw: soft ? bw / s : bw,
        bh: soft ? bh / s : bh,
        cw,
        ch,
        hs: b,
        vs: b,
        tq: t,
      };
    });
    const bytes = writeJpeg(W, H, comps, ycck ? tables : tables.slice(0, 1), j.head || []);
    if (k > 0.97 && !im.plain && bytes.length > 0.86 * im.bytes.length) return same();
    return { kind: 'jpeg', w: W, h: H, bytes, inks: true };
  }

  // ---------- แฟกซ์ (CCITT) -> จุดขาวดำ ----------
  const FAX = [
    // run lengths of white, then of black: the codes in order for 0-63, then 64, 128, ... 1728
    '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100 11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011',
    '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111 0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101',
  ];
  const FAXLONG =
    '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111'; // 1792, 1856, ... 2560
  let faxCodes = null;
  function fax(m) {
    // -> one byte per pixel, 1 = black. Throws when the data does not fit the picture exactly.
    const { bytes: b, w, h, k, align } = m,
      out = new Uint8Array(w * h);
    faxCodes =
      faxCodes ||
      FAX.map((t) => {
        const look = new Int32Array(8192),
          put = (c, v) => {
            const s = 13 - c.length,
              a = parseInt(c, 2) << s;
            look.fill((c.length << 16) | v, a, a + (1 << s));
          };
        t.split(' ').forEach((c, i) => put(c, i < 64 ? i : (i - 63) * 64));
        FAXLONG.split(' ').forEach((c, i) => put(c, 1792 + i * 64));
        return look;
      });
    let at = 0;
    const end = b.length * 8;
    const peek = (n) => {
      const i = at >> 3,
        v = (((b[i] || 0) << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0;
      return ((v << (at & 7)) >>> 0) >>> (32 - n);
    };
    const run = (black) => {
      let n = 0;
      for (;;) {
        const v = faxCodes[black][peek(13)];
        if (!v || at > end) throw new Error('fax');
        at += v >> 16;
        n += v & 0xffff;
        if ((v & 0xffff) < 64) return n;
      }
    };
    const eol = () => {
      let n = 0;
      while (at + n + 12 <= end && n < 32 && peek(12) !== 1) {
        if (peek(12)) return false;
        at++;
        n++;
      }
      if (peek(12) !== 1 || at + 12 > end) return false;
      at += 12;
      return true;
    };
    let ref = [w, w],
      y = 0;
    for (; y < h; y++) {
      if (align) at = (at + 7) & ~7;
      let flat = k === 0;
      if (k >= 0) {
        const was = at,
          found = eol();
        if (!found) at = was;
        if (k > 0) {
          flat = peek(1) === 1;
          at++;
        }
        if (found && !k && peek(12) === 1) break;
      } else if (peek(24) === 0x001001) break;
      const cur = [];
      let a0 = 0,
        black = 0;
      if (flat)
        while (a0 < w) {
          a0 += run(black);
          cur.push(a0);
          black ^= 1;
        }
      else {
        let i = 0,
          first = true;
        while (a0 < w) {
          // b1: the first change on the line above that lies right of a0 and goes to the other colour
          i = Math.max(0, i - 2);
          if ((i & 1) !== black) i++;
          while (i < ref.length && !(ref[i] > a0 || (first && ref[i] === 0 && a0 === 0 && i === 0 && !black))) i += 2;
          const b1 = i < ref.length ? ref[i] : w,
            b2 = i + 1 < ref.length ? ref[i + 1] : w;
          let d;
          if (peek(1) === 1) {
            at += 1;
            d = 0;
          } else if (peek(3) === 3) {
            at += 3;
            d = 1;
          } else if (peek(3) === 2) {
            at += 3;
            d = -1;
          } else if (peek(3) === 1) {
            at += 3;
            const p = a0 + run(black),
              q = p + run(black ^ 1);
            cur.push(p, q);
            a0 = q;
            first = false;
            continue;
          } else if (peek(4) === 1) {
            at += 4;
            a0 = b2;
            first = false;
            continue;
          } else if (peek(6) === 3) {
            at += 6;
            d = 2;
          } else if (peek(6) === 2) {
            at += 6;
            d = -2;
          } else if (peek(7) === 3) {
            at += 7;
            d = 3;
          } else if (peek(7) === 2) {
            at += 7;
            d = -3;
          } else throw new Error('fax');
          a0 = b1 + d;
          if (a0 < 0 || (cur.length && a0 < cur[cur.length - 1])) throw new Error('fax');
          cur.push(a0);
          black ^= 1;
          first = false;
        }
      }
      if (a0 > w || at > end + 7) throw new Error('fax');
      for (let i = 0, R = y * w; i < cur.length; i += 2) out.fill(1, R + cur[i], R + (i + 1 < cur.length ? cur[i + 1] : w));
      ref = [];
      for (const v of cur)
        if (ref.length && ref[ref.length - 1] === v) ref.pop();
        else ref.push(v); // empty runs are no change
      while (ref.length && ref[ref.length - 1] >= w) ref.pop();
    }
    if (y < h) throw new Error('fax');
    return out;
  }

  // ---------- งานที่หน้าหลักส่งมา ----------
  // A PDF viewer goes by the colour space written in the PDF and takes no notice of a profile or a "turn me" mark inside the JPEG. So those are
  // left out before the browser reads it. The rest goes in as one piece: Firefox tells the kind of picture from the first piece alone, and the
  // two bytes that a JPEG starts with are too few for it.
  function bare(b) {
    const out = new Uint8Array(b.length);
    out.set(b.subarray(0, 2));
    let i = 2,
      at = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xda) break;
      const n = 2 + ((b[i + 2] << 8) | b[i + 3]);
      if (!((m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe)) {
        out.set(b.subarray(i, i + n), at);
        at += n;
      }
      i += n;
    }
    if (i <= 2 || i >= b.length || b[i] !== 0xff) return new Blob([b], { type: 'image/jpeg' });
    out.set(b.subarray(i), at);
    return new Blob([out.subarray(0, at + b.length - i)], { type: 'image/jpeg' });
  }
  async function pixels(im) {
    // -> raw image
    let out;
    if (im.type === 'fax' || im.type === 'bits') {
      const b = im.type === 'fax' ? fax(im) : im.bytes,
        d = new Uint8Array(b.length),
        one = im.one || 0;
      for (let i = 0; i < d.length; i++) d[i] = b[i] ^ one ? 0 : 255;
      out = { data: d, w: im.w, h: im.h, n: 1 };
    } else if (im.type !== 'jpeg') out = { data: im.bytes, w: im.w, h: im.h, n: im.n };
    else {
      const file = bare(im.bytes),
        bmp = await createImageBitmap(file, { imageOrientation: 'none', colorSpaceConversion: 'none' }).catch(() =>
          createImageBitmap(file),
        );
      if (bmp.width !== im.w || bmp.height !== im.h) {
        bmp.close();
        return null;
      }
      const c =
          typeof document === 'undefined'
            ? new OffscreenCanvas(im.w, im.h)
            : Object.assign(document.createElement('canvas'), { width: im.w, height: im.h }),
        x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(bmp, 0, 0);
      bmp.close();
      out = { data: x.getImageData(0, 0, im.w, im.h).data, w: im.w, h: im.h, n: 4 };
      c.width = c.height = 1;
    }
    if (im.decode) {
      // the PDF's own scale for each channel, for instance a negative
      const n = out.n,
        tab = Array.from({ length: im.decode.length >> 1 }, (_, c) =>
          Uint8ClampedArray.from(
            { length: 256 },
            (_, v) => 255 * (im.decode[c * 2] + (v / 255) * (im.decode[c * 2 + 1] - im.decode[c * 2])),
          ),
        ),
        d = out.data;
      for (let p = 0; p < d.length; p += n) for (let c = 0; c < Math.min(3, n); c++) d[p + c] = tab[Math.min(c, tab.length - 1)][d[p + c]];
    }
    return out;
  }
  // The transparency that goes with a picture, one value per pixel of the picture; null when all of it is solid.
  async function coverOf(c, w, h) {
    const a = await pixels(c);
    if (!a) return undefined;
    let d = a.data;
    if (a.n > 1) {
      d = new Uint8Array(a.w * a.h);
      for (let i = 0; i < d.length; i++) d[i] = a.data[i * a.n];
    }
    if (d.every((v) => v === 255)) return null;
    return a.w === w && a.h === h ? d : resize({ data: d, w: a.w, h: a.h, n: 1 }, w, h).data;
  }
  function paletteOf(im) {
    // up to 256 colours, or null
    const { data, w, h, n } = im,
      map = new Map(),
      idx = new Uint8Array(w * h),
      pal = [];
    if (n < 3) return null;
    let last = -1,
      k = 0;
    for (let i = 0, p = 0; i < idx.length; i++, p += n) {
      const c = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      if (c !== last) {
        last = c;
        k = map.get(c);
        if (k === undefined) {
          if (map.size === 256) return null;
          k = map.size;
          map.set(c, k);
          pal.push(data[p], data[p + 1], data[p + 2]);
        }
      }
      idx[i] = k;
    }
    return { idx, pal };
  }
  function packIndex(idx, w, h, colours) {
    // 1, 2, 4 or 8 bits per pixel
    const bpc = colours <= 2 ? 1 : colours <= 4 ? 2 : colours <= 16 ? 4 : 8;
    if (bpc === 8) return { bytes: idx, bpc };
    const row = Math.ceil((w * bpc) / 8),
      out = new Uint8Array(row * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[y * row + ((x * bpc) >> 3)] |= idx[y * w + x] << (8 - bpc - ((x * bpc) & 7));
    return { bytes: out, bpc };
  }
  function pngFilter(data, row, h, bpp) {
    // for each row the filter with the smallest residue
    const out = new Uint8Array((row + 1) * h),
      t = [0, 1, 2, 3, 4].map(() => new Uint8Array(row));
    for (let y = 0; y < h; y++) {
      const o = y * row,
        u = o - row;
      let best = 0,
        bs = Infinity;
      for (let f = 0; f < 5; f++) {
        let s = 0;
        const T = t[f];
        for (let x = 0; x < row; x++) {
          const v = data[o + x],
            a = x >= bpp ? data[o + x - bpp] : 0,
            b = y ? data[u + x] : 0,
            c = y && x >= bpp ? data[u + x - bpp] : 0;
          let e = 0;
          if (f === 1) e = a;
          else if (f === 2) e = b;
          else if (f === 3) e = (a + b) >> 1;
          else if (f === 4) {
            const p = a + b - c,
              pa = Math.abs(p - a),
              pb = Math.abs(p - b),
              pc = Math.abs(p - c);
            e = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          }
          const d = (v - e) & 255;
          T[x] = d;
          s += d < 128 ? d : 256 - d;
        }
        if (s < bs) {
          bs = s;
          best = f;
        }
      }
      out[y * (row + 1)] = best;
      out.set(t[best], y * (row + 1) + 1);
    }
    return out;
  }
  const colourless = (im) => {
    if (im.n < 3) return true;
    const { data, w, h, n } = im;
    let c = 0,
      m = 0;
    for (let p = 0; p < w * h * n; p += n * 7) {
      m++;
      const a = data[p],
        b = data[p + 1],
        d = data[p + 2];
      if (Math.max(a, b, d) - Math.min(a, b, d) > 14) c++;
    }
    return c < 0.0004 * m;
  };
  const weigh = (r) => r.parts.reduce((s, p) => s + (p.bytes ? p.bytes.length + 190 : 40) + (p.map ? p.map.bytes.length + 190 : 0), 260);
  // A picture coarser than the level asks for shows each of its pixels larger, faults too, so it gets a little more quality.
  const quality = (m) => {
    const near = m.photo / m.dpi;
    return near > 1 ? Math.max(m.q, Math.min(90, m.q + 9 * Math.log2(near))) : m.q;
  };
  // Transparency: its edges are what draws a stamp, a signature or a logo, so it stays finer than the colours and free of JPEG specks.
  function feather(m, src) {
    const { w, h } = src,
      n = src.n,
      d = new Uint8Array(w * h);
    let hard = 0;
    for (let i = 0; i < d.length; i++) {
      d[i] = src.data[i * n];
      if (d[i] < 3 || d[i] > 252) hard++;
    }
    const k = Math.min(1, (m.edge || 200) / m.dpi),
      W = Math.max(8, Math.round(w * k)),
      H = Math.max(8, Math.round(h * k)),
      small = resize({ data: d, w, h, n: 1 }, W, H),
      steps = m.q >= 70 ? 63 : 31;
    const fine = Uint8Array.from(small.data, (v) =>
      v < 3 ? 0 : v > 252 ? 255 : Math.round((Math.round((v * steps) / 255) * 255) / steps),
    );
    const flat = { kind: 'flat', w: W, h: H, gray: true, predictor: true, bytes: pngFilter(fine, W, H, 1) };
    if (hard < 0.5 * d.length)
      flat.alt = { kind: 'jpeg', w: W, h: H, gray: true, bytes: jpeg(small, Math.min(90, m.q + 12), { gray: true }) };
    return flat;
  }
  async function shrink(m) {
    const { im } = m;
    if (im.type === 'inks') return fourInks(m);
    if (im.type === 'fax' || im.type === 'bits') {
      let b = im.type === 'fax' ? fax(im) : im.bytes;
      if (im.one) b = b.map((v) => v ^ 1);
      return { kind: 'bits', bytes: jbig2(b, im.w, im.h), w: im.w, h: im.h };
    }
    const two = im.type === 'raw' && im.n === 1 && !im.decode && im.bytes.every((v) => v === 0 || v === 255);
    if (two && (m.soft || m.lossless))
      return {
        kind: 'bits',
        bytes: jbig2(
          im.bytes.map((v) => (v ? 0 : 1)),
          im.w,
          im.h,
        ),
        w: im.w,
        h: im.h,
      };
    const same = () => {
      const b = im.type === 'jpeg' && repack(im.bytes);
      return b ? { kind: 'same', bytes: b } : null;
    };
    if (m.lossless && im.type === 'jpeg') return same();
    const flat = (raw) => {
      const p = m.soft ? null : paletteOf(raw);
      if (p) return Object.assign({ kind: 'flat', w: im.w, h: im.h, palette: p.pal }, packIndex(p.idx, im.w, im.h, p.pal.length / 3));
      return m.predicted || m.few
        ? null
        : { kind: 'flat', w: im.w, h: im.h, gray: im.n === 1, predictor: true, bytes: pngFilter(raw.data, im.w * im.n, im.h, im.n) };
    };
    if (m.lossless) return m.few || im.decode ? null : flat({ data: im.bytes, w: im.w, h: im.h, n: im.n });
    const src = await pixels(im);
    if (!src) return null;
    if (m.soft) return feather(m, src);
    let alpha = null,
      solid = false;
    if (m.cover) {
      alpha = await coverOf(m.cover, im.w, im.h);
      if (alpha === undefined) return m.matte ? null : shrink(Object.assign({}, m, { cover: null, layers: null }));
      solid = alpha === null;
      if (alpha && m.matte)
        for (let i = 0, p = 0, n = src.n, d = src.data; i < alpha.length; i++, p += n) {
          const a = alpha[i];
          if (a && a < 255)
            for (let c = 0; c < Math.min(3, n); c++) {
              const o = (m.matte[c] ?? m.matte[0]) * 255;
              d[p + c] = clamp(Math.round(o + ((d[p + c] - o) * 255) / a), 0, 255);
            }
        }
      if (alpha)
        for (let i = 0, p = 0, n = src.n, d = src.data, c3 = Math.min(3, n); i < alpha.length; i++, p += n)
          if (!alpha[i]) for (let c = 0; c < c3; c++) d[p + c] = i ? d[p - n + c] : 255; // what nobody can see follows its neighbour
    }
    const plain = im.type === 'raw' && im.n >= 3 ? flat(src) : null,
      few = plain && plain.palette ? plain : null,
      gray = im.n === 1 || m.gray || (!m.space && colourless(src)),
      own = !!m.space && (im.n === 1 || !gray);
    const done = (r) => {
      if (r.alt) Object.assign(r.alt, { own });
      return Object.assign(r, { solid, own, clear: !!m.matte && !!alpha });
    };
    let r = null;
    if (m.layers && !alpha) {
      const l = layers(src, m.dpi, Object.assign({ gray, space: own }, m.layers));
      if (l) r = { kind: 'layers', w: l.w, h: l.h, parts: l.parts };
      if (r && l.photo < 0.03) return done(few ? Object.assign(few, { alt: r }) : r);
    }
    const k = Math.min(1, m.photo / m.dpi),
      W = Math.max(8, Math.round(im.w * k)),
      H = Math.max(8, Math.round(im.h * k)),
      whole = k >= 0.97;
    let j = { kind: 'jpeg', w: whole ? im.w : W, h: whole ? im.h : H, gray };
    j.bytes = jpeg(whole && !alpha ? src : resize(src, j.w, j.h, alpha), quality(m), { gray });
    if (whole && im.type === 'jpeg' && !im.decode && j.bytes.length > (m.dpi < 0.4 * m.photo ? 0.4 : 0.86) * im.bytes.length)
      j = (!m.matte && same()) || j;
    if (r && j.kind === 'jpeg' && weigh(r) <= 1.15 * j.bytes.length) j = r;
    if (few) return done(Object.assign(few, { alt: j }));
    return done(plain && m.dpi < 0.6 * m.photo ? Object.assign(plain, { alt: j, lean: 0.25 }) : j); // few, large pixels: keep them as they are unless that is far heavier
  }
  // ---------- สแกน ----------
  /* Corner network: DocCornerNet LEAN from scanic-ml 0.3.0 with scanic's WebAssembly engine (both MIT). It sees the picture at 224 x 224 and says
   * roughly where the sheet is, folded and bent ones too; the edges themselves are then followed in the picture. */
  const CORNER_NET = SCAN_CORNER_ENGINE;
  let cornerNet = null;
  async function cornerGuess(im, weights) {
    cornerNet =
      cornerNet ||
      (async () => {
        const x = (
            await WebAssembly.instantiate(
              Uint8Array.from(atob(CORNER_NET), (c) => c.charCodeAt(0)),
              {},
            )
          ).instance.exports,
          p = x.init();
        if (x.weights_len() * 4 !== weights.length) throw new Error('corner network');
        new Uint8Array(x.memory.buffer, p, weights.length).set(weights);
        return x;
      })();
    const x = await cornerNet,
      S = 224,
      sm = resize(im, S, S),
      n = sm.n,
      px = new Uint8Array(S * S * 4);
    const ask = (fx, fy) => {
      // the picture as it is, or mirrored
      for (let y = 0; y < S; y++)
        for (let q = 0; q < S; q++) {
          const a = ((fy ? S - 1 - y : y) * S + (fx ? S - 1 - q : q)) * n,
            o = (y * S + q) * 4;
          px[o] = sm.data[a];
          px[o + 1] = sm.data[a + (n > 1 ? 1 : 0)];
          px[o + 2] = sm.data[a + (n > 1 ? 2 : 0)];
          px[o + 3] = 255;
        }
      new Uint8Array(x.memory.buffer, x.rgba_ptr(), px.length).set(px);
      x.run_rgba();
      const v = Array.from(new Float32Array(x.memory.buffer, x.output_ptr(), 9));
      if (!v.every(Number.isFinite)) return null;
      const q = [0, 1, 2, 3].map((i) => [fx ? 1 - v[i * 2] : v[i * 2], fy ? 1 - v[i * 2 + 1] : v[i * 2 + 1]]),
        o = fx ? [1, 0, 3, 2] : fy ? [3, 2, 1, 0] : [0, 1, 2, 3];
      return { quad: o.map((i) => q[i]), score: 1 / (1 + Math.exp(-v[8])) };
    };
    return [ask(false, false), ask(true, false), ask(false, true)].filter(Boolean);
  }
  const neat = (c) => c && c.map((s) => s.map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5]));
  // The sheet in the photo with its bent sides, or the whole picture straightened by its lines of print; and which way up it is.
  async function find(m) {
    const im = { data: m.im.bytes, w: m.im.w, h: m.im.h, n: m.im.n };
    if (m.from) return { curves: neat(cling(im, m.from, m.bent)) };
    let hints = null;
    if (m.net)
      try {
        hints = await cornerGuess(im, m.net);
      } catch (e) {
        cornerNet = null;
      }
    const f = findSheet(im, hints),
      out = { quad: null, curves: null, found: false };
    if (f && (f.sure >= 0.6 || m.force)) Object.assign(out, { quad: f.quad, curves: neat(f.curves), found: true });
    else if (!m.force) {
      const a = (textAngle(im) * Math.PI) / 180;
      if (a) {
        const c = Math.cos(a),
          s = Math.sin(a),
          { w, h } = im;
        out.quad = [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ].map(([x, y]) => {
          const u = (x - 0.5) * w,
            v = (y - 0.5) * h;
          return [(u * c - v * s) / w + 0.5, (u * s + v * c) / h + 0.5];
        });
      }
    }
    if (m.way) {
      const q = out.quad || [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        r = out.found ? sheetRatio(q, im.w, im.h, out.curves) : im.w / im.h,
        W = Math.round(r < 1 ? 1050 * r : 1050),
        H = Math.round(r < 1 ? 1050 : 1050 / r);
      out.turn = textWay(warp(im, q, W, H, out.curves));
    }
    return out;
  }
  function scan(m) {
    const im = { data: m.im.bytes, w: m.im.w, h: m.im.h, n: m.im.n },
      whole = !m.quad;
    let q = m.quad || [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      cv = (m.quad && m.curves) || null,
      ratio = whole || !m.found ? im.w / im.h : sheetRatio(q, im.w, im.h, cv);
    for (let t = m.turn || 0; t > 0; t -= 90) {
      q = [q[3], q[0], q[1], q[2]];
      cv = cv && [cv[3], cv[0], cv[1], cv[2]];
      ratio = 1 / ratio;
    }
    const len = (a, b) => Math.hypot((q[a][0] - q[b][0]) * im.w, (q[a][1] - q[b][1]) * im.h),
      long = Math.max(len(0, 1), len(2, 3), len(0, 3), len(1, 2)),
      photo = m.look === 'photo';
    // print is worked out at up to twice the detail of the photo, which gives the letters smooth edges
    const side = Math.round(m.side ? Math.min(m.side, long * 1.2) : Math.min(3508, long * (photo ? 1 : 2))),
      W = Math.max(16, ratio < 1 ? Math.round(side * ratio) : side),
      H = Math.max(16, ratio < 1 ? side : Math.round(side / ratio));
    const flat = whole && !m.turn && W === im.w && H === im.h && im.n === 3 ? im : warp(im, q, W, H, cv),
      c = photo ? flat : clean(flat, m.look === 'color' || m.look === 'bw' ? m.look : 'gray', m.ink || 0);
    const bits = m.look === 'bw' ? threshold(c, m.ink || 0) : null,
      out = { w: W, h: H, ratio };
    if (bits) straighten(bits, W, H);
    if (m.side || m.pixels) {
      // for the screen, or for reading the text
      const px = new Uint8ClampedArray(W * H * 4),
        n = c.n;
      for (let i = 0, p = 0; i < W * H; i++, p += 4) {
        if (bits) px[p] = px[p + 1] = px[p + 2] = bits[i] ? 0 : 255;
        else {
          px[p] = c.data[i * n];
          px[p + 1] = c.data[i * n + (n > 1 ? 1 : 0)];
          px[p + 2] = c.data[i * n + (n > 1 ? 2 : 0)];
        }
        px[p + 3] = 255;
      }
      out.pixels = px;
      if (m.side) return out;
    }
    const dpi = side / 11.693,
      gray = c.n === 1;
    if (bits) out.r = { kind: 'bits', bytes: jbig2(bits, W, H), w: W, h: H };
    else {
      const l = photo
        ? null
        : layers(c, dpi, { mask: Math.min(300, dpi), bg: 100, photo: 150, q: 66, pq: 76, smooth: 0.014, calm: 3, gray });
      if (l) out.r = { kind: 'layers', w: l.w, h: l.h, parts: l.parts };
      else {
        const k = Math.min(1, (photo ? 200 : 180) / dpi),
          w = Math.round(W * k),
          h = Math.round(H * k);
        out.r = { kind: 'jpeg', w, h, gray, bytes: jpeg(resize(c, w, h), photo ? 82 : 76, { gray }) };
      }
    }
    return out;
  }
  const jobs = { shrink, find, scan };
  async function work(m) {
    return jobs[m.job](m);
  }
  const buffers = (r) => {
    const out = new Set(),
      walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (ArrayBuffer.isView(o)) out.add(o.buffer);
        else Object.values(o).forEach(walk);
      };
    walk(r);
    return [...out];
  };
  return {
    work,
    buffers,
    jpeg,
    jbig2,
    repack,
    resize,
    luma,
    layers,
    findPage: findSheet,
    cling,
    textWay,
    warp,
    clean,
    threshold,
    sheetRatio,
  };
};
const PageImage = createPageImage();
