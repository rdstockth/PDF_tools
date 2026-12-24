/* อ่าน QR และบาร์โค้ดจากภาพ: ใช้ ZXing (WebAssembly) อ่านตรง ๆ ก่อน ถ้าไม่พบจึงหาแถบบาร์โค้ดเอง หมุนให้ตรง เกลี่ยตามแนวแท่ง แล้วอ่านซ้ำ
 * CodeReader.read(ZX, { data: RGBA, width, height }, { fast }) -> [{ text, format, type, at: [4 จุด 0..1], bytes }] */
const createCodeReader = () => {
  'use strict';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function gray(im) {
    const { data: d, width: w, height: h } = im,
      g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    return { g, w, h };
  }
  // ย่อด้วยค่าเฉลี่ยของพื้นที่
  function shrink(im, W, H) {
    const { g, w, h } = im;
    if (W === w && H === h) return im;
    const axis = (n, N) => {
      const m = Math.ceil(n / N) + 1,
        at = new Int32Array(N),
        k = new Float32Array(N * m);
      for (let i = 0; i < N; i++) {
        const a = (i * n) / N,
          b = ((i + 1) * n) / N;
        at[i] = Math.floor(a);
        for (let q = 0; q < m; q++) {
          const p = at[i] + q;
          k[i * m + q] = p < n ? (Math.max(0, Math.min(b, p + 1) - Math.max(a, p)) * N) / n : 0;
        }
      }
      return { m, at, k };
    };
    const X = axis(w, W),
      Y = axis(h, H),
      t = new Float32Array(W * h),
      o = new Float32Array(W * H);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < W; x++) {
        const p = y * w + X.at[x],
          e = x * X.m;
        let s = 0;
        for (let q = 0; q < X.m; q++) {
          const v = X.k[e + q];
          if (v) s += g[p + q] * v;
        }
        t[y * W + x] = s;
      }
    for (let y = 0; y < H; y++)
      for (let q = 0; q < Y.m; q++) {
        const v = Y.k[y * Y.m + q];
        if (!v) continue;
        const p = (Y.at[y] + q) * W,
          e = y * W;
        for (let x = 0; x < W; x++) o[e + x] += t[p + x] * v;
      }
    return { g: o, w: W, h: H };
  }
  function box(g, w, h, r, across) {
    // ค่าเฉลี่ยเลื่อนแนวตั้ง หรือแนวนอนเมื่อ across
    const o = new Float32Array(w * h),
      n = across ? w : h,
      m = across ? h : w,
      st = across ? 1 : w,
      ln = across ? w : 1;
    for (let j = 0; j < m; j++) {
      const b = j * ln;
      let s = 0,
        c = 0;
      for (let i = 0; i < Math.min(r, n); i++) {
        s += g[b + i * st];
        c++;
      }
      for (let i = 0; i < n; i++) {
        if (i + r < n) {
          s += g[b + (i + r) * st];
          c++;
        }
        if (i - r - 1 >= 0) {
          s -= g[b + (i - r - 1) * st];
          c--;
        }
        o[b + i * st] = s / c;
      }
    }
    return o;
  }
  const soft = (im, r) => {
    let g = im.g;
    for (let k = 0; k < 2; k++) g = box(box(g, im.w, im.h, r, true), im.w, im.h, r, false);
    return g;
  };
  function rgba(im) {
    const { g, w, h } = im,
      d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) {
      d[p] = d[p + 1] = d[p + 2] = g[i];
      d[p + 3] = 255;
    }
    return { data: d, width: w, height: h };
  }
  // ขยายแบบ cubic (Catmull-Rom) พร้อมหมุน: ตัดกรอบ W x H รอบจุด (cx, cy) ของภาพเดิม แกน x ชี้ไปทางมุม a
  function crop(im, cx, cy, a, W, H, k, kv = k) {
    const { g, w, h } = im,
      OW = Math.max(8, Math.round(W * k)),
      OH = Math.max(8, Math.round(H * kv)),
      o = new Float32Array(OW * OH),
      c = Math.cos(a),
      s = Math.sin(a);
    const cub = (t) => [
      ((-0.5 * t + 1) * t - 0.5) * t,
      (1.5 * t - 2.5) * t * t + 1,
      ((-1.5 * t + 2) * t + 0.5) * t,
      (0.5 * t - 0.5) * t * t,
    ];
    for (let y = 0; y < OH; y++)
      for (let x = 0; x < OW; x++) {
        const u = (x + 0.5 - OW / 2) / k,
          v = (y + 0.5 - OH / 2) / kv,
          X = cx + u * c - v * s - 0.5,
          Y = cy + u * s + v * c - 0.5;
        if (X < -1 || Y < -1 || X > w || Y > h) {
          o[y * OW + x] = 255;
          continue;
        }
        const i = Math.floor(X),
          j = Math.floor(Y),
          A = cub(X - i),
          B = cub(Y - j);
        let t = 0;
        for (let q = 0; q < 4; q++) {
          const p = clamp(j + q - 1, 0, h - 1) * w;
          let r = 0;
          for (let z = 0; z < 4; z++) r += A[z] * g[p + clamp(i + z - 1, 0, w - 1)];
          t += B[q] * r;
        }
        o[y * OW + x] = t;
      }
    return { g: o, w: OW, h: OH };
  }
  // เกลี่ยแสงให้เท่ากันทั้งภาพ แล้วเร่งขอบ
  function even(im, r, sharp) {
    const { w, h } = im,
      m = soft(im, r),
      sq = new Float32Array(w * h);
    for (let i = 0; i < sq.length; i++) sq[i] = Math.abs(im.g[i] - m[i]);
    const dev = soft({ g: sq, w, h }, r),
      fine = sharp ? soft(im, sharp) : null,
      o = new Float32Array(w * h);
    for (let i = 0; i < o.length; i++) {
      const v = fine ? im.g[i] + 1.5 * (im.g[i] - fine[i]) : im.g[i];
      o[i] = clamp(128 + ((v - m[i]) * 60) / Math.max(3, dev[i]), 0, 255);
    }
    return { g: o, w, h };
  }
  // หาแถบแท่งบาร์โค้ด: บริเวณที่ขอบแรงและชี้ทางเดียวกันหมด (structure tensor ทีละช่อง)
  function strips(im) {
    const { g, w, h } = im,
      C = 8,
      W = Math.floor(w / C),
      H = Math.floor(h / C),
      xx = new Float32Array(W * H),
      yy = new Float32Array(W * H),
      xy = new Float32Array(W * H);
    for (let y = 1; y < H * C - 1; y++)
      for (let x = 1; x < W * C - 1; x++) {
        const p = y * w + x,
          a = g[p + 1] - g[p - 1],
          b = g[p + w] - g[p - w],
          q = ((y / C) | 0) * W + ((x / C) | 0);
        xx[q] += a * a;
        yy[q] += b * b;
        xy[q] += a * b;
      }
    const wide = (a) => box(box(a, W, H, 1, true), W, H, 1, false),
      A = wide(xx),
      B = wide(yy),
      D = wide(xy),
      e = new Float32Array(W * H),
      an = new Float32Array(W * H),
      ok = new Uint8Array(W * H);
    for (let i = 0; i < e.length; i++) {
      const s = A[i] + B[i],
        c = Math.hypot(A[i] - B[i], 2 * D[i]);
      e[i] = Math.sqrt(s / (C * C));
      an[i] = 0.5 * Math.atan2(2 * D[i], A[i] - B[i]);
      ok[i] = e[i] > 10 && c / (s + 1) > 0.72 ? 1 : 0;
    }
    const seen = new Uint8Array(W * H),
      out = [];
    for (let s0 = 0; s0 < e.length; s0++) {
      if (!ok[s0] || seen[s0]) continue;
      const L = [s0];
      seen[s0] = 1;
      for (let k = 0; k < L.length; k++) {
        const p = L[k],
          x = p % W,
          y = (p / W) | 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const X = x + dx,
              Y = y + dy,
              q = Y * W + X;
            if (X < 0 || Y < 0 || X >= W || Y >= H || seen[q] || !ok[q]) continue;
            let d = Math.abs(an[q] - an[p]) % Math.PI;
            if (d > Math.PI / 2) d = Math.PI - d;
            if (d > 0.26) continue;
            seen[q] = 1;
            L.push(q);
          }
      }
      if (L.length < 6) continue;
      let c2 = 0,
        s2 = 0,
        E = 0;
      for (const p of L) {
        c2 += e[p] * Math.cos(2 * an[p]);
        s2 += e[p] * Math.sin(2 * an[p]);
        E += e[p];
      }
      const a = 0.5 * Math.atan2(s2, c2),
        c = Math.cos(a),
        s = Math.sin(a);
      let u0 = 1e9,
        u1 = -1e9,
        v0 = 1e9,
        v1 = -1e9;
      for (const p of L) {
        const x = ((p % W) + 0.5) * C,
          y = (((p / W) | 0) + 0.5) * C,
          u = x * c + y * s,
          v = -x * s + y * c;
        u0 = Math.min(u0, u);
        u1 = Math.max(u1, u);
        v0 = Math.min(v0, v);
        v1 = Math.max(v1, v);
      }
      const lu = u1 - u0 + C,
        lv = v1 - v0 + C,
        fill = (L.length * C * C) / (lu * lv),
        u = (u0 + u1) / 2,
        v = (v0 + v1) / 2;
      if (lu < 40 || lv < 10 || fill < 0.35) continue;
      out.push({ x: (u * c - v * s) / w, y: (u * s + v * c) / h, a, lu: lu / w, lv: lv / w, score: E * fill });
    }
    return out.sort((p, q) => q.score - p.score).slice(0, 8);
  }
  // ---- อ่าน ----
  const THAI = /[\u0E01-\u0E5B]/,
    LOOSE = /(^|[^\u0E01-\u0E2E\u0E31\u0E34-\u0E3A\u0E47-\u0E4E])[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]|[\u0E40-\u0E44](?![\u0E01-\u0E2E])/; // สระหรือวรรณยุกต์ลอย = ไม่ใช่ภาษาไทย
  // QR ไทยรุ่นเก่าเข้ารหัสแบบ TIS-620 โดยไม่บอก ตัวอ่านจึงเดาเป็นภาษาอื่น
  function words(r) {
    if (r.hasECI || !r.bytes || THAI.test(r.text)) return r.text;
    let hi = 0,
      th = 0,
      letters = 0;
    for (const b of r.bytes)
      if (b > 127) {
        hi++;
        if ((b >= 0xa1 && b <= 0xda) || (b >= 0xdf && b <= 0xfb)) th++;
        if (b >= 0xa1 && b <= 0xce) letters++;
      }
    if (hi < 3 || th < hi || letters < hi * 0.4) return r.text;
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(r.bytes);
      return r.text;
    } catch (e) {
      /* ไม่ใช่ UTF-8 */
    }
    try {
      const t = new TextDecoder('windows-874').decode(r.bytes);
      return LOOSE.test(t) || !/[\u0E30-\u0E3A\u0E40-\u0E4E]/.test(t) ? r.text : t;
    } catch (e) {
      return r.text;
    }
  }
  const NOCHECK = /^(ITF|Codabar|Code39|Code32|PZN|Telepen|Code11|MSI|Pharma|DXFilm)/i;
  const inside = (p, q) => {
    let t = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++)
      if (q[i][1] > p[1] !== q[j][1] > p[1] && p[0] < ((q[j][0] - q[i][0]) * (p[1] - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) t = !t;
    return t;
  };
  const mid = (q) => [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
  // เลขตรวจของ EAN/UPC จับเลขเพี้ยนได้แค่ 9 ใน 10 และบางชนิดไม่มีเลขตรวจเลย จึงต้องอ่านได้ค่าเดียวกันหลายครั้งก่อนเชื่อ
  const BARS = /^(EAN|UPC|ITF|Code|Codabar|Telepen|MSI|Pharma|DXFilm|DataBar(?!Exp|Stk))/i;
  const UPRIGHT = { formats: ['AllLinear', 'PDF417', 'MicroPDF417'], tryRotate: false, tryInvert: false, tryDownscale: false };
  const WEAK = /^(EAN|UPC|ITF|Codabar|Code39|Code32|Telepen|MSI|Pharma|DXFilm|DataBar)/i;
  async function read(ZX, im, how = {}) {
    const w = im.width,
      h = im.height,
      out = [],
      same = (a, b) => a.text === b.text && a.format === b.format;
    // map: จุดในภาพที่อ่าน -> จุดในภาพเดิม
    const look = async (pic, map, more) => {
      const r = await ZX.readBarcodes(pic, Object.assign({}, how.options, more));
      return r
        .filter((v) => v.isValid && v.text && !(map && NOCHECK.test(v.format) && v.text.replace(/\W/g, '').length < 6))
        .map((v) => {
          // แถบสั้นที่ไม่มีเลขตรวจ มักเป็นลายอื่นในภาพ
          const o = v.position,
            at = [o.topLeft, o.topRight, o.bottomRight, o.bottomLeft].map((p) => {
              const q = map ? map(p.x, p.y) : [p.x, p.y];
              return [q[0] / w, q[1] / h];
            });
          return {
            text: words(v),
            format: v.format,
            type: v.contentType,
            at,
            lines: map ? 1 : v.lineCount,
            sure: !WEAK.test(v.format) || (!map && v.lineCount >= 10),
          };
        });
    };
    const add = (v) => {
      const c = mid(v.at);
      if (!out.some((x) => same(x, v) && (inside(c, x.at) || inside(mid(x.at), v.at)))) out.push(v);
    };
    // ลองทีละภาพจนมีค่าที่เชื่อได้ ถ้าเสียงไม่พอจะคืนค่าที่ได้มากสุดโดย sure = false ให้ผู้ใช้เทียบเลขใต้แท่งเอง
    const vote = async (looks, first = [], quit = 99, more) => {
      const box = first.map((v) => ({ v, n: v.lines > 2 ? 2 : 1 }));
      let k = 0;
      for (const [f, map] of looks) {
        if (k++ === quit && !box.length) break; // หลายมุมมองแล้วไม่มีเค้า แปลว่าไม่ใช่บาร์โค้ด
        const got = await look(rgba(f()), map, more),
          firm = got.filter((v) => v.sure);
        if (firm.length) return firm;
        for (const v of got) {
          const b = box.find((x) => same(x.v, v));
          if (b) b.n++;
          else box.push({ v, n: 1 });
        }
        box.sort((a, b) => b.n - a.n);
        if (box.length && box[0].n > 1 && (box.length < 2 || box[0].n > box[1].n)) return [Object.assign(box[0].v, { sure: true })];
      }
      return box.length && !first.length && (box.length < 2 || box[0].n > box[1].n) ? [box[0].v] : [];
    };
    (await look(im)).forEach(add);
    if (how.fast && out.length) return out;
    const g = gray(im),
      k = Math.min(1, 900 / Math.max(w, h)),
      small = k < 1 ? shrink(g, Math.round(w * k), Math.round(h * k)) : g;
    // แถบแท่งที่ยังอ่านไม่ออก หรืออ่านได้แต่ยังไม่แน่ใจ: ตัดมาหมุนให้ตรง เกลี่ยตามแนวแท่ง แล้วอ่านทั้งแถบและครึ่งบนครึ่งล่าง
    for (const b of strips(small).slice(0, how.fast ? 2 : 8)) {
      const cx = b.x * w,
        cy = b.y * h,
        ca = Math.cos(b.a),
        sa = Math.sin(b.a);
      const here = out.filter((x) => {
        const p = mid(x.at),
          X = p[0] * w - cx,
          Y = p[1] * h - cy;
        return inside([b.x, b.y], x.at) || (Math.abs(X * ca + Y * sa) < (b.lu * w) / 2 && Math.abs(Y * ca - X * sa) < (b.lv * w) / 2 + 8);
      });
      // กรอบของบาร์โค้ดแท่ง: ตัวอ่านให้มาแค่เส้นที่อ่านผ่าน ใช้กรอบแถบจริงแทนเมื่อยาวพอกัน
      const frame = (x) => {
        const p = x.at.map((q) => [(q[0] * w - cx) * ca + (q[1] * h - cy) * sa]).map((q) => q[0]),
          L = Math.max(...p) - Math.min(...p),
          a = (b.lu * w) / 2,
          v = (b.lv * w) / 2;
        if (BARS.test(x.format) && L > a * 1.4)
          x.at = [
            [-a, -v],
            [a, -v],
            [a, v],
            [-a, v],
          ].map((q) => [(cx + q[0] * ca - q[1] * sa) / w, (cy + q[0] * sa + q[1] * ca) / h]);
        return x;
      };
      if (here.some((x) => x.sure)) {
        here.forEach(frame);
        continue;
      }
      const W = b.lu * w * 1.25 + 24,
        H = Math.max(24, b.lv * w * 0.8),
        z = Math.min(4, Math.max(Math.min(1, 1400 / W), 900 / W)),
        zv = Math.min(z, 260 / H),
        t = crop(g, cx, cy, b.a, W, H, z, zv),
        R = Math.round(t.w / 20);
      const map = (x, y) => {
        const u = (x - t.w / 2) / z,
          v = (y - t.h / 2) / zv;
        return [cx + u * ca - v * sa, cy + u * sa + v * ca];
      };
      const part = (y0, n) => {
        const c = {
          g: box(t.g.slice(y0 * t.w, (y0 + n) * t.w), t.w, n, Math.max(2, Math.round(n * (n < t.h ? 0.3 : 0.12))), false),
          w: t.w,
          h: n,
        };
        return (s) => [() => (s < 0 ? c : even(c, R, s)), (x, y) => map(x, y + y0)];
      };
      const all = part(0, t.h),
        n = Math.max(8, t.h >> 1),
        top = part(0, n),
        low = part(t.h - n, n);
      const got = await vote(
        how.fast ? [all(-1), all(2), top(2)] : [all(-1), all(0), all(2), all(4), top(2), low(2), top(0), low(0), top(4), low(4)],
        here,
        4,
        UPRIGHT,
      );
      if (got.length) {
        here.forEach((x) => out.splice(out.indexOf(x), 1));
        got.map(frame).forEach(add);
      } else
        here
          .sort((p, q) => q.lines - p.lines)
          .slice(1)
          .forEach((x) => out.splice(out.indexOf(x), 1));
    }
    if (out.length || how.fast || how.light) return out;
    // ยังไม่พบเลย: ปรับแสง ลดเม็ดรบกวน หรือขยายทั้งภาพ
    const s = Math.min(1, 2000 / Math.max(w, h)),
      p = s < 1 ? shrink(g, Math.round(w * s), Math.round(h * s)) : g,
      m = Math.max(p.w, p.h),
      R = Math.max(8, Math.round(m / 40)),
      calm = { g: soft(p, 1), w: p.w, h: p.h },
      back = (x, y) => [(x * w) / p.w, (y * h) / p.h];
    const big = m <= 1300,
      up = big ? crop(p, w / 2, h / 2, 0, w, h, 2) : null,
      half = (x, y) => [x / 2, y / 2];
    (
      await vote([
        [() => even(calm, R, 0), back],
        [() => even(p, R, 1), back],
        [() => even(p, R, 0), back],
        [() => calm, back],
        ...(big
          ? [
              [() => up, half],
              [() => even(up, 2 * R, 2), half],
            ]
          : []),
      ])
    ).forEach(add);
    return out;
  }
  return { read, gray, shrink, box, soft, rgba, crop, even, strips };
};
const CodeReader = createCodeReader();
