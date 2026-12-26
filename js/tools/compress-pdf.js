// บีบอัดไฟล์: ตัวลดขนาด PDF
// ========== Compress ==========
/* ระดับการบีบอัด
 * photo: ความละเอียดของรูป (จุดต่อนิ้ว)  q: คุณภาพ JPEG
 * layers: หน้าที่สแกนมาแยกเป็นหมึกคมทีละสีกับพื้นหลังเบา
 *   mask / bg / photo = ความละเอียดของตัวหนังสือ พื้นกระดาษ และภาพถ่ายในหน้า, q / pq = คุณภาพของพื้นและภาพถ่าย
 *   smooth = เกลาขอบตัวหนังสือแค่ไหน, calm = ล้างเม็ดจางๆ ของกระดาษแค่ไหน, even = พื้นเรียบยอมเพี้ยนได้กี่ระดับจึงใช้จุดน้อยลง
 *   off = จุดเล็กๆ ผิดจากต้นฉบับได้ไม่เกินสัดส่วนนี้ของความเข้มหมึก, care ต่ำกว่า 1 = เก็บรายละเอียดจางๆ มากขึ้น
 *   shade = สีไล่เฉดในโลโก้หรือลายเซ็นต่างกันเกินกี่ระดับจึงเก็บสีจริงไว้, tones = สีหมึกใกล้กันแค่ไหนจึงรวมเป็นสีเดียว */
const COMPRESS_LEVELS = {
  lossless: { name: 'ไม่ลดคุณภาพ' },
  high: {
    name: 'คมชัดมาก',
    photo: 220,
    q: 86,
    layers: { mask: 400, most: 12e6, bg: 150, photo: 220, q: 80, pq: 84, smooth: 0.01, calm: 2, even: 3, off: 0.24, care: 0.75, shade: 9 },
  },
  recommended: {
    name: 'แนะนำ',
    photo: 150,
    q: 76,
    layers: { mask: 300, bg: 100, photo: 150, q: 62, pq: 72, smooth: 0.018, calm: 3, even: 5, off: 0.3 },
  },
  small: {
    name: 'ไฟล์เล็ก',
    photo: 120,
    q: 62,
    layers: { mask: 300, bg: 75, photo: 120, q: 50, pq: 58, smooth: 0.03, calm: 4, even: 6, off: 0.32, tones: 30, shade: 16 },
  },
  smallest: {
    name: 'เล็กที่สุด',
    photo: 96,
    q: 48,
    layers: { mask: 240, bg: 60, photo: 96, q: 38, pq: 44, smooth: 0.028, calm: 5, even: 8, off: 0.34, tones: 32, shade: 22 },
  },
  tiny: {
    name: 'เล็กที่สุด',
    photo: 72,
    q: 34,
    layers: { mask: 200, bg: 50, photo: 72, q: 28, pq: 32, smooth: 0.06, calm: 6, even: 10, off: 0.42, tones: 40, shade: 30 },
  },
};
const COMPRESS_ORDER = ['lossless', 'high', 'recommended', 'small', 'smallest'];
const compressLevelOf = (level) => (typeof level === 'string' ? COMPRESS_LEVELS[level] : level);
// ค่าที่อยู่ระหว่างสองระดับ: t = 0 เท่ากับ a, 1 เท่ากับ b
function compressBetween(a, b, t) {
  const mix = (p, q) => {
    const o = {};
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
      const u = p[k],
        v = q[k];
      if (u && typeof u === 'object') o[k] = mix(u, v);
      else if (typeof u === 'number' && typeof v === 'number') {
        const w = u + (v - u) * t;
        o[k] = Math.abs(w) >= 10 ? Math.round(w) : Math.round(w * 1e4) / 1e4;
      } else if ((t < 0.5 ? u : v) !== undefined) o[k] = t < 0.5 ? u : v;
    }
    return o;
  };
  return Object.assign(mix(COMPRESS_LEVELS[a], COMPRESS_LEVELS[b]), { key: `${a}-${b}-${t.toFixed(3)}` });
}
// iOS Safari silently renders canvases above 16,777,216 px blank, so stay under it.
const COMPRESS_MAX_CANVAS_PIXELS = 16_000_000;

// ---------- งานภาพทำเบื้องหลัง หน้าจอจึงไม่ค้าง ----------
const imagePool = {
  idle: [],
  all: [],
  queue: [],
  next: 1,
  timer: 0,
  off: typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined',
};
const imageWorkers = () =>
  imagePool.off ? 1 : Math.max(1, Math.min(matchMedia('(pointer: coarse)').matches ? 2 : 4, (navigator.hardwareConcurrency || 2) - 1));
function imageWorker() {
  const url = URL.createObjectURL(
    new Blob(
      [
        `const SCAN_CORNER_ENGINE = '${SCAN_CORNER_ENGINE}';
const PageImage = (${createPageImage})();` +
          `
self.onmessage = async ({ data }) => { try { const r = await PageImage.work(data.m); self.postMessage({ id: data.id, r }, PageImage.buffers(r)); } catch (e) { self.postMessage({ id: data.id, error: String(e && e.message || e) }); } };`,
      ],
      { type: 'text/javascript' },
    ),
  );
  const w = new Worker(url);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  w.onmessage = ({ data }) => {
    const t = w.task;
    w.task = null;
    imagePool.idle.push(w);
    if (t) {
      if (data.error) t.no(new Error(data.error));
      else t.ok(data.r);
    }
    imagePump();
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    const t = w.task;
    w.task = null;
    imagePool.all = imagePool.all.filter((x) => x !== w);
    w.terminate();
    if (t) t.no(new Error(e.message || 'worker'));
    imagePump();
  };
  imagePool.all.push(w);
  return w;
}
function imagePump() {
  clearTimeout(imagePool.timer);
  while (imagePool.queue.length) {
    if (!imagePool.idle.length && imagePool.all.length < imageWorkers()) {
      try {
        imagePool.idle.push(imageWorker());
      } catch (e) {
        imagePool.off = true;
        imagePool.queue.splice(0).forEach((t) => PageImage.work(t.m).then(t.ok, t.no));
        return;
      }
    }
    const w = imagePool.idle.pop();
    if (!w) return;
    w.task = imagePool.queue.shift();
    w.postMessage({ id: imagePool.next++, m: w.task.m }, w.task.move);
  }
  // ว่างนาน ๆ คืนหน่วยความจำ
  imagePool.timer = setTimeout(() => {
    if (!imagePool.queue.length && imagePool.idle.length === imagePool.all.length)
      (imagePool.all.splice(0).forEach((w) => w.terminate()), (imagePool.idle.length = 0));
  }, 45000);
}
// ส่งงานภาพให้ทำเบื้องหลัง ข้อมูลที่ไม่ใช่ของไฟล์ต้นฉบับจะถูกย้ายไปเลย ไม่ต้องคัดลอก
function imageWork(m, move = m.im && ['raw', 'bits', 'rgba'].includes(m.im.type) ? [m.im.bytes.buffer] : []) {
  if (imagePool.off) return new Promise((r) => setTimeout(r, 0)).then(() => PageImage.work(m));
  return new Promise((ok, no) => {
    imagePool.queue.push({ m, move, ok, no });
    imagePump();
  });
}

function compressBytesToLatin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
}
function compressStreamBytes(stream) {
  if (stream instanceof PDFLib.PDFRawStream) return PDFLib.decodePDFRawStream(stream).decode();
  if (stream && typeof stream.getUnencodedContents === 'function') return stream.getUnencodedContents();
  if (stream && typeof stream.getContents === 'function') return stream.getContents();
  return new Uint8Array(0);
}

// Walks every page's content stream (and nested Form XObjects) to find how large each image is actually drawn, in points.
function compressImagePlacements(doc) {
  const { PDFName, PDFArray, PDFDict, PDFNumber, PDFRef, PDFRawStream } = PDFLib;
  const ctx = doc.context,
    N = (k) => PDFName.of(k),
    sizes = new Map();
  let pageLong = 0;
  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
  const isDelim = (c) =>
    c === 32 ||
    c === 10 ||
    c === 13 ||
    c === 9 ||
    c === 12 ||
    c === 0 ||
    c === 40 ||
    c === 41 ||
    c === 60 ||
    c === 62 ||
    c === 91 ||
    c === 93 ||
    c === 123 ||
    c === 125 ||
    c === 47 ||
    c === 37;
  const mixes = (res) => {
    const st = res && res.lookupMaybe(N('ExtGState'), PDFDict),
      seen = {};
    return (name) => {
      if (name in seen) return seen[name];
      const e = st && st.lookup(N(name));
      if (!(e instanceof PDFDict)) return null;
      const v = (k) => e.lookup(N(k)),
        has = ['ca', 'BM', 'SMask'].some((k) => e.has(N(k))),
        bm = v('BM'),
        sm = v('SMask');
      return (seen[name] = has
        ? (v('ca') instanceof PDFNumber && v('ca').asNumber() < 0.999) ||
          (bm && !/^\/(Normal|Compatible)$/.test(String(bm))) ||
          sm instanceof PDFDict
        : null);
    };
  };
  const walk = (s, res, ctm0, depth, visiting, mix0) => {
    let i = 0,
      ctm = ctm0,
      ops = [],
      mix = mix0;
    const mixOf = mixes(res);
    const n = s.length,
      stack = [];
    const onDo = (name, m) => {
      const xo = res && res.lookupMaybe(N('XObject'), PDFDict);
      const ref = xo && xo.get(N(name));
      if (!(ref instanceof PDFRef)) return;
      const obj = ctx.lookup(ref),
        key = ref.toString();
      if (!obj || !obj.dict) return;
      const sub = obj.dict.get(N('Subtype'));
      if (sub === N('Image')) {
        const w = Math.hypot(m[0], m[1]),
          h = Math.hypot(m[2], m[3]),
          prev = sizes.get(key);
        sizes.set(key, prev ? { w: Math.max(prev.w, w), h: Math.max(prev.h, h), mix: prev.mix || mix } : { w, h, mix });
      } else if (sub === N('Form') && depth < 8 && !visiting.has(key)) {
        const mat = obj.dict.lookupMaybe(N('Matrix'), PDFArray);
        const fm =
          mat && mat.size() === 6
            ? mat.asArray().map((x) => {
                const v = ctx.lookup(x);
                return v instanceof PDFNumber ? v.asNumber() : 0;
              })
            : [1, 0, 0, 1, 0, 0];
        const fres = obj.dict.lookupMaybe(N('Resources'), PDFDict) || res;
        visiting.add(key);
        try {
          walk(compressBytesToLatin1(compressStreamBytes(obj)), fres, mul(fm, m), depth + 1, visiting, mix);
        } catch (_) {}
        visiting.delete(key);
      }
    };
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0) {
        i++;
        continue;
      }
      if (c === 37) {
        while (i < n && s[i] !== '\n' && s[i] !== '\r') i++;
        continue;
      }
      if (c === 40) {
        let d = 1;
        i++;
        while (i < n && d) {
          const ch = s[i];
          if (ch === '\\') i += 2;
          else {
            if (ch === '(') d++;
            else if (ch === ')') d--;
            i++;
          }
        }
        ops.push(null);
        continue;
      }
      if (c === 60) {
        if (s[i + 1] === '<') {
          i += 2;
          continue;
        }
        const j = s.indexOf('>', i);
        i = j < 0 ? n : j + 1;
        ops.push(null);
        continue;
      }
      if (c === 62) {
        i += s[i + 1] === '>' ? 2 : 1;
        continue;
      }
      if (c === 91 || c === 93 || c === 123 || c === 125 || c === 41) {
        i++;
        continue;
      }
      if (c === 47) {
        let j = i + 1;
        while (j < n && !isDelim(s.charCodeAt(j))) j++;
        ops.push({ name: s.slice(i + 1, j).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) });
        i = j;
        continue;
      }
      let j = i;
      while (j < n && !isDelim(s.charCodeAt(j))) j++;
      const tok = s.slice(i, j);
      i = j > i ? j : i + 1;
      if (/^[+\-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
        ops.push(+tok);
        continue;
      }
      if (tok === 'q') stack.push([ctm, mix]);
      else if (tok === 'Q') {
        if (stack.length) [ctm, mix] = stack.pop();
      } else if (tok === 'gs') {
        const nm = ops[ops.length - 1],
          v = nm && nm.name ? mixOf(nm.name) : null;
        if (v !== null) mix = v;
      } else if (tok === 'cm') {
        const m = ops.slice(-6);
        if (m.length === 6 && m.every((x) => typeof x === 'number')) ctm = mul(m, ctm);
      } else if (tok === 'Do') {
        const nm = ops[ops.length - 1];
        if (nm && nm.name) onDo(nm.name, ctm);
      } else if (tok === 'BI') {
        const k = s.indexOf('ID', i),
          re = /\sEI(?=\s|$)/g;
        re.lastIndex = k < 0 ? n : k + 2;
        const mm = re.exec(s);
        i = mm ? mm.index + 3 : n;
      }
      ops = [];
    }
  };
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    pageLong = Math.max(pageLong, width, height);
    try {
      const c = page.node.Contents(),
        streams = c instanceof PDFArray ? c.asArray().map((r) => ctx.lookup(r)) : c ? [c] : [];
      const text = streams.map((st) => compressBytesToLatin1(compressStreamBytes(st))).join('\n');
      walk(text, page.node.Resources(), [1, 0, 0, 1, 0, 0], 0, new Set(), false);
    } catch (_) {}
    // รูปในตราประทับ ลายเซ็น และช่องฟอร์มที่วางทับหน้า
    try {
      const list = page.node.Annots(),
        nums = (a) =>
          a instanceof PDFArray
            ? a.asArray().map((v) => {
                const n = ctx.lookup(v);
                return n instanceof PDFNumber ? n.asNumber() : 0;
              })
            : null;
      for (let i = 0; list && i < list.size(); i++) {
        const a = list.lookup(i),
          ap = a instanceof PDFDict && a.lookup(N('AP')),
          n = ap instanceof PDFDict && ap.lookup(N('N')),
          rect = a instanceof PDFDict && nums(a.lookup(N('Rect')));
        if (!n || !rect || rect.length !== 4) continue;
        for (const st of n instanceof PDFRawStream ? [n] : n instanceof PDFDict ? n.entries().map((e) => ctx.lookup(e[1])) : []) {
          if (!(st instanceof PDFRawStream)) continue;
          const b = nums(st.dict.lookup(N('BBox'))),
            m = nums(st.dict.lookup(N('Matrix'))) || [1, 0, 0, 1, 0, 0];
          if (!b || b.length !== 4 || m.length !== 6) continue;
          const xs = [],
            ys = [];
          for (const x of [b[0], b[2]])
            for (const y of [b[1], b[3]]) {
              xs.push(x * m[0] + y * m[2] + m[4]);
              ys.push(x * m[1] + y * m[3] + m[5]);
            }
          const bw = Math.max(...xs) - Math.min(...xs),
            bh = Math.max(...ys) - Math.min(...ys);
          if (!(bw > 0 && bh > 0)) continue;
          walk(
            compressBytesToLatin1(compressStreamBytes(st)),
            st.dict.lookupMaybe(N('Resources'), PDFDict),
            mul(m, [Math.abs(rect[2] - rect[0]) / bw, 0, 0, Math.abs(rect[3] - rect[1]) / bh, 0, 0]),
            1,
            new Set(),
            false,
          );
        }
      }
    } catch (_) {}
  }
  return { sizes, pageLong: pageLong || 842 };
}

function compressPngUnpredict(data, rowLen, bpp) {
  const rows = Math.floor(data.length / (rowLen + 1)),
    out = new Uint8Array(rows * rowLen);
  for (let y = 0; y < rows; y++) {
    const type = data[y * (rowLen + 1)],
      src = y * (rowLen + 1) + 1,
      dst = y * rowLen,
      up = dst - rowLen;
    for (let x = 0; x < rowLen; x++) {
      const raw = data[src + x],
        a = x >= bpp ? out[dst + x - bpp] : 0,
        b = y ? out[up + x] : 0,
        cc = y && x >= bpp ? out[up + x - bpp] : 0;
      let v;
      if (type === 0) v = raw;
      else if (type === 1) v = raw + a;
      else if (type === 2) v = raw + b;
      else if (type === 3) v = raw + ((a + b) >> 1);
      else if (type === 4) {
        const p = a + b - cc,
          pa = Math.abs(p - a),
          pb = Math.abs(p - b),
          pc = Math.abs(p - cc);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc);
      } else throw new Error('Unknown PNG predictor');
      out[dst + x] = v & 255;
    }
  }
  return out;
}

// ---------- ของที่ติดมาในไฟล์โดยไม่มีผลกับหน้าตา ----------
/* บีบ/คลายแบบ Flate ด้วยตัวที่มากับเบราว์เซอร์ ทำนอกหน้าหลักจึงไม่ค้าง เบราว์เซอร์เก่าใช้ของไลบรารีแทน */
const pdfNative = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && typeof Response === 'function';
const pdfPipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
async function pdfDeflate(ctx, bytes) {
  if (pdfNative)
    try {
      return await pdfPipe(bytes, new CompressionStream('deflate'));
    } catch (_) {}
  return ctx.flateStream(bytes).contents;
}
async function pdfInflate(ctx, bytes) {
  // ข้อมูลที่เสียหรือขาด (ผลรวมตรวจสอบไม่ตรง) ถือว่าอ่านไม่ได้ ผู้เรียกต้องปล่อยของเดิมไว้
  if (pdfNative)
    try {
      return await pdfPipe(bytes, new DecompressionStream('deflate'));
    } catch (_) {}
  const d = ctx.obj({});
  d.set(PDFLib.PDFName.of('Filter'), PDFLib.PDFName.of('FlateDecode'));
  const out = PDFLib.decodePDFRawStream(PDFLib.PDFRawStream.of(d, bytes)).decode();
  let a = 1,
    b = 0;
  for (let i = 0; i < out.length;) {
    const end = Math.min(out.length, i + 3800);
    for (; i < end; i++) {
      a += out[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  for (let i = bytes.length - 4; i >= Math.max(0, bytes.length - 16); i--)
    if (bytes[i] === b >> 8 && bytes[i + 1] === (b & 255) && bytes[i + 2] === a >> 8 && bytes[i + 3] === (a & 255)) return out;
  throw new Error('flate');
}
// ทำทีละหลายชิ้นพร้อมกัน
async function pdfEach(list, many, job) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(many, list.length) }, async () => {
      while (i < list.length) await job(list[i++]);
    }),
  );
}

// เลขฐานสิบหกใน PDF เว้นวรรคหรือขึ้นบรรทัดคั่นได้ แต่ไลบรารีนับช่องว่างเป็นตัวเลขด้วย ค่าที่อ่านได้จึงเลื่อนทั้งชุด
const pdfHex = (v) => (v instanceof PDFLib.PDFHexString ? PDFLib.PDFHexString.of(v.asString().replace(/[^0-9a-f]/gi, '')) : v);
// โปรแกรมบางตัวเขียนชื่อที่มีช่องว่างลงไปตรงๆ (/BaseFont /Arial Unicode MS) ไลบรารีอ่านไม่ออกทั้งวัตถุ ฟอนต์จึงหาย แก้ให้ถูกรูปแบบก่อนใช้
function pdfRepair(doc) {
  const { PDFInvalidObject, PDFObjectParser } = PDFLib,
    ctx = doc.context;
  if (!PDFInvalidObject || !PDFObjectParser) return;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFInvalidObject) || !obj.data || obj.data[0] !== 60 || obj.data[1] !== 60 || obj.data.length > 2e6) continue;
    const s = compressBytesToLatin1(obj.data);
    if (/>>\s*stream\r?\n/.test(s)) continue;
    const t = s.replace(
      /(\/[^\s\/<>\[\](){}%]+)((?:[ ]+(?!(?:true|false|null|R)\b)[A-Za-z][^\s\/<>\[\](){}%]*)+)(?=\s*(?:\/|>>|\]|$))/g,
      (_, a, b) => a + b.replace(/ +/g, '#20'),
    );
    if (t === s) continue;
    try {
      ctx.assign(
        ref,
        PDFObjectParser.forBytes(
          Uint8Array.from(t, (c) => c.charCodeAt(0)),
          ctx,
        ).parseObject(),
      );
    } catch (err) {
      console.warn('object', ref.toString(), err);
    }
  }
}

/* ตารางในฟอนต์ TrueType ที่ PDF ใช้จริง ที่เหลือ (การจัดวาง ข้อมูลสำหรับพิมพ์งาน ชื่อฟอนต์ ลายเซ็น) มีไว้ให้โปรแกรมพิมพ์เอกสาร
 * ไฟล์จาก Word และ Excel มีส่วนนี้ติดมาเกินครึ่งของฟอนต์ */
const FONT_TABLES = new Set([
  'cmap',
  'cvt ',
  'fpgm',
  'glyf',
  'head',
  'hhea',
  'hmtx',
  'loca',
  'maxp',
  'prep',
  'post',
  'OS/2',
  'vhea',
  'vmtx',
]);
function fontTables(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    kind = b.length > 12 ? v.getUint32(0) : 0,
    n = b.length > 12 ? v.getUint16(4) : 0,
    out = new Map();
  if ((kind !== 0x00010000 && kind !== 0x74727565) || !n || n > 80 || b.length < 12 + n * 16) return null;
  for (let i = 0, p = 12; i < n; i++, p += 16) {
    const tag = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]),
      at = v.getUint32(p + 8),
      len = v.getUint32(p + 12);
    if (!FONT_TABLES.has(tag)) continue;
    if (at + len > b.length || out.has(tag)) return null;
    out.set(tag, b.subarray(at, at + len));
  }
  return ['glyf', 'loca', 'head', 'hhea', 'hmtx', 'maxp'].every((t) => out.has(t)) ? out : null;
}
// ฟอนต์ที่เหลือรูปตัวอักษรไม่กี่ตัวแต่ยังมีความกว้างของทุกตัวติดมา: ล้างของตัวที่ว่าง (PDF ใช้ความกว้างที่จดไว้ในไฟล์เอง)
function fontTrim(t) {
  const v = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength),
    n = v(t.get('maxp')).getUint16(4),
    long = v(t.get('hhea')).getUint16(34),
    big = v(t.get('head')).getUint16(50),
    loca = v(t.get('loca')),
    at = (i) => (big ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2);
  if (n < 200 || t.get('loca').length < (n + 1) * (big ? 4 : 2) || t.get('hmtx').length < long * 4 + (n - long) * 2) return;
  let blank = 0;
  for (let i = 0; i < n; i++) if (at(i) === at(i + 1)) blank++;
  if (blank < 0.6 * n) return;
  const h = t.get('hmtx').slice();
  for (let i = 4; i < n; i++)
    if (at(i) === at(i + 1)) {
      if (i < long - 1) h.fill(0, i * 4, i * 4 + 4);
      else if (i >= long) h.fill(0, long * 4 + (i - long) * 2, long * 4 + (i - long) * 2 + 2);
    }
  t.set('hmtx', h);
}
function fontBuild(tables) {
  const list = [...tables].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    n = list.length,
    head = 12 + n * 16;
  const out = new Uint8Array(head + list.reduce((s, t) => s + ((t[1].length + 3) & ~3), 0)),
    v = new DataView(out.buffer),
    p2 = 1 << (31 - Math.clz32(n));
  v.setUint32(0, 0x00010000);
  v.setUint16(4, n);
  v.setUint16(6, p2 * 16);
  v.setUint16(8, 31 - Math.clz32(n));
  v.setUint16(10, (n - p2) * 16);
  const sum = (from, len) => {
    let s = 0;
    for (let i = from; i < from + len; i += 4) s = (s + v.getUint32(i)) >>> 0;
    return s;
  };
  let at = head,
    headAt = 0;
  list.forEach(([tag, d], i) => {
    const p = 12 + i * 16,
      size = (d.length + 3) & ~3;
    out.set(d, at);
    if (tag === 'head' && d.length >= 12) {
      headAt = at;
      v.setUint32(at + 8, 0);
    }
    for (let k = 0; k < 4; k++) out[p + k] = tag.charCodeAt(k);
    v.setUint32(p + 4, sum(at, size));
    v.setUint32(p + 8, at);
    v.setUint32(p + 12, d.length);
    at += size;
  });
  if (headAt) v.setUint32(headAt + 8, (0xb1b0afba - sum(0, out.length)) >>> 0);
  return out;
}
async function pdfSlimFonts(doc) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFRawStream, PDFNumber } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context,
    files = new Map(),
    simple = new Set(),
    typed = new Set();
  // ฟอนต์ของช่องฟอร์มใช้พิมพ์ข้อความใหม่ได้ ต้องอยู่ครบ
  const form = doc.catalog.lookup(N('AcroForm')),
    dr = form instanceof PDFDict && form.lookup(N('DR')),
    own = dr instanceof PDFDict && dr.lookup(N('Font'));
  if (own instanceof PDFDict)
    own.entries().forEach(([, r]) => {
      const f = ctx.lookup(r),
        kids = f instanceof PDFDict && f.lookup(N('DescendantFonts'));
      [f, ...(kids instanceof PDFArray ? kids.asArray().map((k) => ctx.lookup(k)) : [])].forEach((x) => {
        const fd = x instanceof PDFDict && x.lookup(N('FontDescriptor')),
          ff = fd instanceof PDFDict && fd.get(N('FontFile2'));
        if (ff instanceof PDFRef) typed.add(ff.toString());
      });
    });
  for (const [, d] of ctx.enumerateIndirectObjects()) {
    if (!(d instanceof PDFDict)) continue;
    const f = d.get(N('FontFile2'));
    if (f instanceof PDFRef) files.set(f.toString(), f);
    const fd = d.get(N('FontDescriptor'));
    if (fd && d.get(N('Subtype')) !== N('CIDFontType2')) {
      const x = ctx.lookup(fd),
        ff = x instanceof PDFDict && x.get(N('FontFile2'));
      if (ff instanceof PDFRef) simple.add(ff.toString());
    }
  }
  await pdfEach([...files.values()], 4, async (ref) => {
    const obj = ctx.lookup(ref);
    if (!(obj instanceof PDFRawStream) || typed.has(ref.toString())) return;
    const fs = compressFilters(obj.dict),
      parms = obj.dict.has(N('DecodeParms'));
    if (fs.length > 1 || parms || (fs.length && fs[0] !== 'FlateDecode')) return;
    try {
      const b = fs.length ? await pdfInflate(ctx, obj.contents) : obj.contents,
        t = fontTables(b);
      if (!t) return;
      // ฟอนต์ที่อ้างด้วยหมายเลขรูปตัวอักษรไม่ต้องมีรายชื่อรูปตัวอักษร
      const post = t.get('post');
      if (post && post.length > 32 && !simple.has(ref.toString())) {
        const p = post.slice(0, 32);
        p[0] = 0;
        p[1] = 3;
        p[2] = p[3] = 0;
        t.set('post', p);
      }
      fontTrim(t);
      const next = fontBuild(t),
        z = await pdfDeflate(ctx, next);
      if (z.length > obj.contents.length * 0.98) return;
      const d = obj.dict.clone(ctx);
      d.delete(N('Length'));
      d.set(N('Filter'), N('FlateDecode'));
      d.set(N('Length1'), PDFNumber.of(next.length));
      ctx.assign(ref, PDFRawStream.of(d, z));
    } catch (err) {
      console.warn('font', ref.toString(), err);
    }
  });
}

// ---------- ทำความสะอาดโครงสร้างไฟล์: ไม่แตะเนื้อหาที่มองเห็น ----------
const PDF_LOCKED = 'ไฟล์นี้ถูกล็อกไม่ให้แก้ไข ต้องปลดล็อกจากโปรแกรมที่สร้างไฟล์ก่อน';
async function pdfLoad(bytes, options) {
  const doc = await PDFLib.PDFDocument.load(bytes, Object.assign({ ignoreEncryption: true }, options));
  if (doc.isEncrypted) throw new Error(PDF_LOCKED);
  pdfRepair(doc);
  // ทำขนาดหน้าให้ตรงกับที่โปรแกรมอ่าน PDF เห็น: ไม่ได้บอกขนาดถือเป็นกระดาษ Letter มุมที่เขียนสลับกันก็เรียงใหม่
  // ไลบรารีใช้ค่าในไฟล์ตรง ๆ จึงหยุดทำงาน หรือวางลายเซ็นผิดที่และใหญ่จนทับหน้า
  const { PDFName, PDFArray } = PDFLib,
    ctx = doc.context;
  doc.getPages().forEach(({ node }) =>
    ['MediaBox', 'CropBox'].forEach((name) => {
      const key = PDFName.of(name),
        box = ctx.lookup(node.getInheritableAttribute(key)),
        [x0, y0, x1, y1] = box instanceof PDFArray && box.size() === 4 ? box.asArray().map((x) => pdfNum(ctx.lookup(x))) : [];
      if (x0 === x1 || y0 === y1) {
        if (name === 'MediaBox') node.set(key, ctx.obj([0, 0, 612, 792]));
      } else if (x0 > x1 || y0 > y1) node.set(key, ctx.obj([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]));
    }),
  );
  return doc;
}
/* ชั้นในเอกสาร (Layers): ชั้นใดซ่อนอยู่จดไว้ที่หัวไฟล์ ไม่ได้ติดมากับหน้า ถ้าไม่ย้ายมาด้วย ของที่ซ่อนไว้จะโผล่ในไฟล์ใหม่
 * ก่อนคัดลอกหน้าใส่เครื่องหมายไว้ที่ชั้นเดิม จึงรู้ว่าชั้นใดกลายเป็นวัตถุใด */
const PDF_LAYER = 'PageToolsLayer';
function pdfCopyLayers(out, ctx, from) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFString, PDFHexString } = PDFLib,
    N = (k) => PDFName.of(k),
    to = out.context,
    now = new Map();
  for (const [ref, o] of to.enumerateIndirectObjects()) {
    const was = o instanceof PDFDict && o.get(N(PDF_LAYER));
    if (!was) continue;
    o.delete(N(PDF_LAYER));
    now.set(was.asString(), ref);
  }
  if (!now.size) return;
  const d = from.lookup(N('D')),
    set = (k) => (d instanceof PDFDict ? d.lookup(N(k)) : null),
    list = (a) => (a instanceof PDFArray ? a.asArray() : []),
    move = (a) =>
      list(a)
        .map((r) => now.get(r.toString()))
        .filter(Boolean),
    order = (a, deep = 0) =>
      list(a).flatMap((v) => {
        const x = ctx.lookup(v);
        if (now.has(v.toString())) return [now.get(v.toString())];
        if (x instanceof PDFString || x instanceof PDFHexString) return [x];
        const inner = deep < 20 ? order(x, deep + 1) : [];
        return inner.some((i) => i instanceof PDFRef || i instanceof PDFArray) ? [to.obj(inner)] : [];
      });
  const all = move(from.lookup(N('OCGs'))),
    on = new Set(move(set('ON')));
  let props = out.catalog.lookup(N('OCProperties'));
  if (!(props instanceof PDFDict)) out.catalog.set(N('OCProperties'), (props = to.obj({ OCGs: [], D: {} })));
  const add = (dict, k, items) => {
      const a = dict.lookup(N(k));
      if (a instanceof PDFArray) items.forEach((v) => a.push(v));
      else if (items.length) dict.set(N(k), to.obj(items));
    },
    D = props.lookup(N('D'));
  add(props, 'OCGs', all);
  add(D, 'OFF', set('BaseState') === N('OFF') ? all.filter((r) => !on.has(r)) : move(set('OFF')));
  add(D, 'Order', order(set('Order')));
  add(D, 'Locked', move(set('Locked')));
  add(
    D,
    'RBGroups',
    list(set('RBGroups'))
      .map((v) => move(ctx.lookup(v)))
      .filter((g) => g.length > 1),
  );
  // ชั้นที่เห็นเฉพาะตอนพิมพ์หรือเฉพาะบนจอ
  add(
    D,
    'AS',
    list(set('AS'))
      .map((v) => ctx.lookup(v))
      .filter((u) => u instanceof PDFDict && move(u.lookup(N('OCGs'))).length)
      .map((u) => ({ Event: u.lookup(N('Event')), Category: list(u.lookup(N('Category'))), OCGs: move(u.lookup(N('OCGs'))) })),
  );
}
/* คัดลอกหน้าไปไฟล์ใหม่ ใช้แทน copyPages ของ pdf-lib ซึ่งคัดลอกทุกอย่างที่หน้าอ้างถึง ผลคือ
 * หน้าอื่นที่มีลิงก์ถึงกันซ่อนติดไปด้วย ลิงก์ภายในไปไม่ถูกหน้า และช่องฟอร์มที่กรอกไว้หายเมื่อเปิดใน Chrome */
async function pdfCopyPages(out, src, indices) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFNull, PDFString, PDFHexString, PDFObjectCopier } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = src.context,
    MARK = 'PageToolsTarget';
  const all = src.getPages(),
    at = new Map(all.map((p, i) => [p.ref.toString(), i])),
    chosen = new Set(indices),
    undo = [];
  const put = (d, k, v) => {
    const had = d.get(k);
    undo.push(() => (had === undefined ? d.delete(k) : d.set(k, had)));
    if (v === undefined) d.delete(k);
    else d.set(k, v);
  };
  const pageOf = (v) => (v instanceof PDFRef ? at.get(v.toString()) : undefined),
    text = (v) => (v instanceof PDFString || v instanceof PDFHexString || v instanceof PDFName ? pdfHex(v).decodeText() : null);
  let names = null;
  const named = (key) => {
    // ปลายทางที่ตั้งชื่อไว้ในสารบัญของไฟล์
    if (!names) {
      names = new Map();
      const add = (k, v) => {
          const o = ctx.lookup(v),
            d = o instanceof PDFDict ? o.lookup(N('D')) : o;
          if (k != null && d instanceof PDFArray) names.set(k, d);
        },
        seen = new Set();
      const walk = (node) => {
        if (!(node instanceof PDFDict) || seen.has(node)) return;
        seen.add(node);
        const list = node.lookup(N('Names')),
          kids = node.lookup(N('Kids'));
        if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) add(text(list.lookup(i)), list.get(i + 1));
        if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i));
      };
      const tree = src.catalog.lookup(N('Names')),
        old = src.catalog.lookup(N('Dests'));
      if (tree instanceof PDFDict) walk(tree.lookup(N('Dests')));
      if (old instanceof PDFDict) old.entries().forEach(([k, v]) => add(k.decodeText(), v));
    }
    return names.get(key);
  };
  // ช่องฟอร์มที่อยู่บนหน้าที่เลือก รวมถึงช่องแม่
  const mine = new Set(),
    seen = new Set(),
    annotsOf = (p) => {
      const a = p.node.lookup(N('Annots'));
      return a instanceof PDFArray
        ? a
            .asArray()
            .map((r) => ctx.lookup(r))
            .filter((d) => d instanceof PDFDict)
        : [];
    };
  indices.forEach((i) =>
    annotsOf(all[i]).forEach((a) => {
      for (let d = a, n = 0; d instanceof PDFDict && !mine.has(d) && n < 40; n++) {
        mine.add(d);
        d = d.get(N('Subtype')) === N('Popup') ? null : d.lookup(N('Parent'));
      }
    }),
  );
  const target = (v) => (chosen.has(v) ? N(MARK + v) : undefined);
  const scan = (o) => {
    if (seen.has(o)) return;
    seen.add(o);
    if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const v = o.get(i),
          p = pageOf(v);
        if (p !== undefined) {
          undo.push(() => o.set(i, v));
          o.set(i, target(p) || PDFNull);
        } else {
          const x = ctx.lookup(v);
          if (x instanceof PDFDict || x instanceof PDFArray) scan(x);
        }
      }
      return;
    }
    const kids = o.lookup(N('Kids'));
    if (kids instanceof PDFArray && mine.has(o)) put(o, N('Kids'), ctx.obj(kids.asArray().filter((k) => mine.has(ctx.lookup(k)))));
    for (const [k, v] of o.entries()) {
      const p = pageOf(v);
      if (p !== undefined) {
        put(o, k, target(p));
        continue;
      }
      let x = ctx.lookup(v);
      const isDest = k === N('Dest') || (k === N('D') && o.get(N('S')) === N('GoTo'));
      if (isDest && !(x instanceof PDFArray)) {
        x = named(text(x));
        if (!x) {
          put(o, k, undefined);
          continue;
        }
      }
      if (x instanceof PDFArray && x.size() && pageOf(x.get(0)) !== undefined) {
        const to = target(pageOf(x.get(0)));
        put(o, k, to && ctx.obj([to, ...x.asArray().slice(1)]));
        continue;
      }
      if (x instanceof PDFDict || x instanceof PDFArray) {
        scan(x);
        if (x instanceof PDFDict && x.get(N('S')) === N('GoTo') && !x.has(N('D'))) put(o, k, undefined);
      }
    }
  };
  const layers = src.catalog.lookup(N('OCProperties')),
    groups = layers instanceof PDFDict && layers.lookup(N('OCGs'));
  let pages;
  try {
    indices.forEach((i) => {
      if (all[i].node.has(N('B'))) put(all[i].node, N('B'), undefined);
      annotsOf(all[i]).forEach(scan);
    });
    if (groups instanceof PDFArray)
      groups.asArray().forEach((r) => {
        const g = ctx.lookup(r);
        if (g instanceof PDFDict) put(g, N(PDF_LAYER), PDFString.of(r.toString()));
      });
    pages = await out.copyPages(src, indices);
  } finally {
    while (undo.length) undo.pop()();
  }
  if (groups instanceof PDFArray) pdfCopyLayers(out, ctx, layers);
  // ชี้ลิงก์ไปหน้าใหม่ และลงทะเบียนช่องฟอร์มในไฟล์ใหม่
  const to = out.context,
    newRef = new Map(indices.map((i, k) => [MARK + i, pages[k].ref])),
    done = new Set(),
    hit = (v) => (v instanceof PDFName ? newRef.get(v.decodeText()) : undefined);
  const fix = (o) => {
    if (done.has(o)) return;
    done.add(o);
    if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const r = hit(o.get(i));
        if (r) o.set(i, r);
        else {
          const x = to.lookup(o.get(i));
          if (x instanceof PDFDict || x instanceof PDFArray) fix(x);
        }
      }
    } else
      for (const [k, v] of o.entries()) {
        const r = hit(v);
        if (r) o.set(k, r);
        else {
          const x = to.lookup(v);
          if (x instanceof PDFDict || x instanceof PDFArray) fix(x);
        }
      }
  };
  const form = src.catalog.lookup(N('AcroForm')),
    roots = new Map();
  pages.forEach((page) => {
    const list = page.node.lookup(N('Annots'));
    if (!(list instanceof PDFArray)) return;
    for (let i = 0; i < list.size(); i++) {
      if (list.get(i) instanceof PDFDict) list.set(i, to.register(list.get(i)));
      let ref = list.get(i);
      const a = to.lookup(ref);
      if (!(a instanceof PDFDict)) continue;
      fix(a);
      a.set(N('P'), page.ref);
      if (a.get(N('Subtype')) !== N('Widget') || !(form instanceof PDFDict)) continue;
      let d = a,
        kind = d.lookup(N('FT')),
        value = d.lookup(N('V'));
      while (d.get(N('Parent')) instanceof PDFRef) {
        ref = d.get(N('Parent'));
        d = to.lookup(ref);
        if (!(d instanceof PDFDict)) break;
        kind = kind || d.lookup(N('FT'));
        value = value || d.lookup(N('V'));
      }
      if (kind === N('Sig') && value) {
        a.set(N('Subtype'), N('Stamp'));
        ['FT', 'T', 'V', 'Parent', 'Kids', 'MK', 'DA', 'Lock', 'SV'].forEach((k) => a.delete(N(k)));
        continue;
      } // ลายเซ็นดิจิทัลใช้ตรวจสอบกับไฟล์ใหม่ไม่ได้ เก็บไว้เป็นภาพ
      if (d instanceof PDFDict) roots.set(ref.toString(), ref);
    }
  });
  if (roots.size) {
    const acro = out.catalog.getOrCreateAcroForm(),
      used = out.fieldNames || (out.fieldNames = new Set()),
      copier = PDFObjectCopier.for(ctx, to);
    roots.forEach((ref) => {
      const d = to.lookup(ref),
        name = text(d.lookup(N('T'))) || 'field';
      let free = name,
        k = 2;
      while (used.has(free)) free = `${name}_${k++}`;
      used.add(free);
      if (free !== name) d.set(N('T'), PDFHexString.fromText(free));
      acro.addField(ref);
    });
    const dr = form.lookup(N('DR')),
      have = acro.dict.lookup(N('DR'));
    if (dr instanceof PDFDict) {
      if (!(have instanceof PDFDict)) acro.dict.set(N('DR'), copier.copy(dr));
      else {
        const f = dr.lookup(N('Font')),
          g = have.lookup(N('Font'));
        if (f instanceof PDFDict && g instanceof PDFDict)
          f.entries().forEach(([k, v]) => {
            if (!g.has(k)) g.set(k, copier.copy(v));
          });
      }
    }
    if (form.has(N('DA')) && !acro.dict.has(N('DA'))) acro.dict.set(N('DA'), copier.copy(form.get(N('DA'))));
    if (String(form.lookup(N('NeedAppearances'))) === 'true') acro.dict.set(N('NeedAppearances'), to.obj(true));
  }
  return pages;
}
// ลบของที่ไม่มีใครอ้างถึง (ค้างจากการแก้ไขครั้งก่อน) และข้อมูลส่วนตัวของโปรแกรมที่สร้างไฟล์
function pdfTidy(doc) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFRawStream, PDFInvalidObject } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context,
    drop = [N('PieceInfo'), N('Thumb')],
    META = N('Metadata');
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const d = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : null;
    if (!d) continue;
    drop.forEach((k) => {
      if (d.has(k)) d.delete(k);
    });
    if (d !== doc.catalog && d.has(META)) d.delete(META);
  }
  // ข้อมูลประกอบของเอกสาร (ชื่อเรื่อง ผู้เขียน) คงไว้ ตัดที่ว่างสำรอง รูปย่อ และประวัติการแก้ไข ซึ่งบางไฟล์ใหญ่เป็นเมกะไบต์
  const meta = doc.catalog.lookup(META),
    metaRef = doc.catalog.get(META);
  if (
    meta instanceof PDFRawStream &&
    metaRef instanceof PDFRef &&
    !meta.dict.has(N('Filter')) &&
    meta.contents[0] < 0xfe &&
    meta.contents[0]
  ) {
    const s = compressBytesToLatin1(meta.contents),
      t = s
        .replace(
          /<(xmp:Thumbnails|xap:Thumbnails|xmpMM:History|xmpMM:Ingredients|xmpMM:Pantry|photoshop:DocumentAncestors)\b(?:[^>]*[^\/>])?>[\s\S]*?<\/\1>/g,
          '',
        )
        .replace(/\s{40,}(?=<\?xpacket end)/, '\n');
    if (t.length < s.length - 200) {
      const d = meta.dict.clone(ctx);
      d.delete(N('Length'));
      ctx.assign(
        metaRef,
        PDFRawStream.of(
          d,
          Uint8Array.from(t, (c) => c.charCodeAt(0)),
        ),
      );
    }
  }
  const seen = new Set(),
    stack = [ctx.trailerInfo.Root, ctx.trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) {
      const k = o.toString();
      if (seen.has(k)) continue;
      seen.add(k);
      const t = ctx.lookup(o);
      if (t) stack.push(t);
    } else if (o instanceof PDFDict) o.entries().forEach((e) => stack.push(e[1]));
    else if (o instanceof PDFArray) stack.push(...o.asArray());
    else if (o instanceof PDFStream) o.dict.entries().forEach((e) => stack.push(e[1]));
    else if (PDFInvalidObject && o instanceof PDFInvalidObject)
      for (const m of compressBytesToLatin1(o.data).matchAll(/(\d+)\s+(\d+)\s+R\b/g)) stack.push(PDFRef.of(+m[1], +m[2])); // อ่านไม่ออกแต่ยังชี้ถึงของอื่นอยู่
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}
const compressFilters = (d) => {
  const f = d.lookup(PDFLib.PDFName.of('Filter'));
  return (f instanceof PDFLib.PDFArray ? f.asArray().map((x) => d.context.lookup(x)) : f ? [f] : []).map((x) => x.toString().slice(1));
};
// ค่าประกอบของตัวเข้ารหัส: null เมื่อไม่มีหรือว่าง
function compressParms(d) {
  const { PDFName, PDFArray, PDFDict } = PDFLib,
    p = d.lookup(PDFName.of('DecodeParms')) || d.lookup(PDFName.of('DP'));
  if (p instanceof PDFArray) {
    const has = p
      .asArray()
      .map((x) => d.context.lookup(x))
      .filter((x) => x instanceof PDFDict);
    return has.length ? (p.size() === 1 ? has[0] : p) : null;
  }
  return p instanceof PDFDict ? p : null;
}
// สตรีมที่ยังไม่บีบ บีบมาหลวมๆ หรือเข้ารหัสแบบเก่า (ASCII85, LZW, RunLength) เปลี่ยนเป็น Flate ที่กระชับ
async function pdfPackStreams(doc) {
  const { PDFName, PDFRawStream } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context,
    plain = new Set(['ASCII85Decode', 'A85', 'ASCIIHexDecode', 'AHx', 'LZWDecode', 'LZW', 'RunLengthDecode', 'RL', 'FlateDecode', 'Fl']),
    list = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects())
    if (obj instanceof PDFRawStream && obj.dict.get(N('Type')) !== N('Metadata') && !obj.dict.has(N('F'))) list.push([ref, obj]);
  await pdfEach(list, 6, async ([ref, obj]) => {
    const fs = compressFilters(obj.dict),
      parms = compressParms(obj.dict);
    if (fs.length === 1 && /^(DCT|JPX|CCITT|JBIG2|CCF)/.test(fs[0])) return;
    try {
      const nd = obj.dict.clone(ctx);
      nd.delete(N('Length'));
      if (fs.length === 1 && /^(FlateDecode|Fl)$/.test(fs[0])) {
        if (!pdfNative || obj.contents.length < 1024 || obj.dict.get(N('Subtype')) === N('Image')) return;
        const z = await pdfDeflate(ctx, await pdfInflate(ctx, obj.contents));
        if (z.length < obj.contents.length * 0.97) ctx.assign(ref, PDFRawStream.of(nd, z));
        return;
      }
      if (parms) return;
      let bytes = obj.contents,
        k = 0;
      while (k < fs.length && plain.has(fs[k])) k++;
      if (fs.length && !k) return;
      if (k) {
        const d = ctx.obj({});
        d.set(N('Filter'), k === 1 ? N(fs[0]) : ctx.obj(fs.slice(0, k).map((f) => N(f))));
        bytes = PDFLib.decodePDFRawStream(PDFRawStream.of(d, bytes)).decode();
      }
      const rest = fs.slice(k);
      ['Filter', 'DecodeParms', 'DP'].forEach((key) => nd.delete(N(key)));
      if (rest.length)
        nd.set(N('Filter'), rest.length === 1 ? N(rest[0]) : ctx.obj(rest.map((f) => N(f)))); // ชั้นนอกของรูป JPEG เอาออก รูปจึงลดต่อได้
      else {
        bytes = await pdfDeflate(ctx, bytes);
        nd.set(N('Filter'), N('FlateDecode'));
        if (bytes.length >= obj.contents.length) return;
      }
      ctx.assign(ref, PDFRawStream.of(nd, bytes));
    } catch (err) {
      console.warn('stream', ref.toString(), err);
    }
  });
}

// ---------- รูปในไฟล์ ----------
const pdfNum = (v) => (v instanceof PDFLib.PDFNumber ? v.asNumber() : 0);
/* โปรไฟล์สีที่ให้ผลเหมือนสีมาตรฐานของจอ (sRGB) ไม่ต้องเก็บไว้ ส่วนโปรไฟล์อื่น (Adobe RGB สแกนเนอร์ เครื่องพิมพ์)
 * ต้องติดไปกับรูป ไม่อย่างนั้นสีเพี้ยน */
const plainProfiles = new WeakMap();
function compressPlainProfile(icc, n) {
  if (plainProfiles.has(icc)) return plainProfiles.get(icc);
  let ok = false;
  try {
    const b = compressStreamBytes(icc),
      v = new DataView(b.buffer, b.byteOffset, b.byteLength),
      tags = new Map(),
      fix = (p) => v.getInt32(p) / 65536,
      word = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    for (let i = 0, p = 132; i < Math.min(100, v.getUint32(128)); i++, p += 12) tags.set(word(p), v.getUint32(p + 4));
    const curve = (tag) => {
      const p = tags.get(tag),
        kind = word(p),
        m = v.getUint32(p + 8);
      if (kind === 'curv') {
        if (!m) return (x) => x;
        if (m === 1) return (x) => Math.pow(x, v.getUint16(p + 12) / 256);
        return (x) => {
          const q = x * (m - 1),
            i = Math.min(m - 2, Math.floor(q)),
            f = q - i;
          return (v.getUint16(p + 12 + i * 2) * (1 - f) + v.getUint16(p + 14 + i * 2) * f) / 65535;
        };
      }
      const t = v.getUint16(p + 8),
        [g, a = 1, o = 0, c = 0, d = t ? -o / a : 0, e = 0, f = 0] = Array.from({ length: [1, 3, 4, 5, 7][t] }, (_, i) =>
          fix(p + 12 + i * 4),
        );
      return t === 0
        ? (x) => Math.pow(x, g)
        : t < 3
          ? (x) => (x >= -o / a ? Math.pow(a * x + o, g) : 0) + (t === 2 ? c : 0)
          : (x) => (x >= d ? Math.pow(a * x + o, g) + e : c * x + f);
    };
    const screen = (y) => (y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055),
      even = (tag) => {
        const c = curve(tag);
        return [0.06, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1].every((x) => Math.abs(screen(c(x)) - x) < 0.012);
      };
    const want = { rXYZ: [0.4361, 0.2225, 0.0139], gXYZ: [0.3851, 0.7169, 0.0971], bXYZ: [0.1431, 0.0606, 0.7141] };
    if (word(36) === 'acsp' && !tags.has('A2B0'))
      ok =
        n === 1
          ? word(16) === 'GRAY' && even('kTRC')
          : word(16) === 'RGB ' &&
            ['rTRC', 'gTRC', 'bTRC'].every(even) &&
            Object.keys(want).every((k) => want[k].every((w, i) => Math.abs(fix(tags.get(k) + 8 + i * 4) - w) < 0.006));
  } catch (_) {}
  plainProfiles.set(icc, ok);
  return ok;
}
// จำนวนช่องสี จานสี และระบบสีที่ต้องติดไปกับรูปใหม่ (space ว่าง = สีมาตรฐานของจอ)
function compressColorSpace(d, cs, own = cs) {
  const { PDFName, PDFArray, PDFString, PDFHexString, PDFStream } = PDFLib,
    N = (k) => PDFName.of(k);
  if (cs === N('DeviceRGB') || cs === N('CalRGB') || cs === N('RGB')) return { n: 3 };
  if (cs === N('DeviceGray') || cs === N('CalGray') || cs === N('G')) return { n: 1 };
  if (cs === N('DeviceCMYK') || cs === N('CMYK')) return { n: 4, space: N('DeviceCMYK') };
  if (!(cs instanceof PDFArray) || !cs.size()) return null;
  if (cs.size() === 1) return compressColorSpace(d, d.context.lookup(cs.get(0)));
  const kind = d.context.lookup(cs.get(0));
  if (kind === N('ICCBased')) {
    const icc = d.context.lookup(cs.get(1)),
      n = icc && icc.dict ? pdfNum(icc.dict.lookup(N('N'))) : 0;
    return n === 4 ? { n, space: own } : n === 1 || n === 3 ? { n, space: compressPlainProfile(icc, n) ? null : own } : null;
  }
  if (kind === N('CalRGB')) return { n: 3, space: own };
  if (kind === N('CalGray')) return { n: 1, space: own };
  if ((kind === N('Indexed') || kind === N('I')) && cs.size() === 4) {
    const base = compressColorSpace(d, d.context.lookup(cs.get(1)), cs.get(1)),
      t = d.context.lookup(cs.get(3));
    if (!base || base.table || base.n > 3) return null;
    const table =
      t instanceof PDFStream ? compressStreamBytes(t) : t instanceof PDFHexString || t instanceof PDFString ? pdfHex(t).asBytes() : null;
    return table ? { n: 1, table, base: base.n, space: base.space } : null;
  }
  return null;
}
// อ่านรูปออกจาก PDF: คืนงานที่ส่งให้ตัวทำภาพได้ หรือ null เมื่อเป็นชนิดที่ไม่ควรแตะ
function compressReadImage(stream) {
  const { PDFName, PDFBool, PDFArray, PDFStream } = PDFLib,
    N = (k) => PDFName.of(k),
    d = stream.dict,
    g = (k) => d.lookup(N(k)),
    touch = matchMedia('(pointer: coarse)').matches;
  const w = pdfNum(g('Width')),
    h = pdfNum(g('Height')),
    stencil = g('ImageMask') === PDFBool.True,
    bpc = stencil ? 1 : pdfNum(g('BitsPerComponent')) || (compressFilters(d)[0] === 'CCITTFaxDecode' ? 1 : 8),
    fs = compressFilters(d),
    parms = compressParms(d),
    num = (k) => pdfNum(parms && parms.lookup ? parms.lookup(N(k)) : 0);
  const cs = stencil || (!g('ColorSpace') && bpc === 1) ? { n: 1 } : compressColorSpace(d, g('ColorSpace'), d.get(N('ColorSpace'))),
    mask = g('Mask');
  if (
    w * h < 48 * 48 ||
    !cs ||
    fs.length !== 1 ||
    parms instanceof PDFArray ||
    mask instanceof PDFArray ||
    w * h > (bpc === 1 ? (touch ? 40e6 : 110e6) : 60e6)
  )
    return null;
  const cover = g('SMask') instanceof PDFStream ? g('SMask') : mask instanceof PDFStream ? mask : null,
    dec = g('Decode');
  let decode = dec instanceof PDFArray ? dec.asArray().map((v) => pdfNum(d.context.lookup(v))) : null;
  if (decode && (decode.length !== cs.n * 2 || cs.table)) {
    if (cs.table && decode[0] === 0 && decode[1] === (1 << bpc) - 1) decode = null;
    else return null;
  }
  if (decode && decode.every((v, i) => v === (i & 1))) decode = null;
  const im = { w, h, n: cs.n, space: cs.space || null, cover, stencil, decode };
  if (bpc === 1 && cs.n === 1) {
    // ขาวดำล้วน ในงาน one = 1 เมื่อต้องกลับขาวเป็นดำ
    let one = 0;
    if (decode) {
      if (decode[0] === 1 && decode[1] === 0) one = 1;
      else return null;
    }
    if (cs.table) {
      const t = cs.table,
        k = cs.base,
        all = (o, v) => {
          for (let i = 0; i < k; i++) if (t[o + i] !== v) return false;
          return true;
        };
      if (cs.space || !((all(0, 0) && all(k, 255)) || (all(0, 255) && all(k, 0)))) {
        if (fs[0] !== 'FlateDecode') return null;
        one = -1;
      } else if (all(0, 255)) one = 1;
    }
    if (one >= 0) {
      im.decode = null;
      im.n = 1;
      if (fs[0] === 'CCITTFaxDecode' || fs[0] === 'CCF') {
        if ((num('Columns') || 1728) !== w) return null;
        return Object.assign(im, {
          type: 'fax',
          bytes: stream.contents,
          k: num('K'),
          align: parms ? parms.lookup(N('EncodedByteAlign')) === PDFBool.True : false,
          one: one ^ (parms && parms.lookup(N('BlackIs1')) === PDFBool.True ? 1 : 0),
        });
      }
      if (fs[0] !== 'FlateDecode' || num('Predictor') === 2) return null;
      const row = Math.ceil(w / 8),
        bits = new Uint8Array(w * h);
      let raw = PDFLib.decodePDFRawStream(stream).decode();
      if (num('Predictor') >= 10) raw = compressPngUnpredict(raw, row, 1);
      if (raw.length < row * h) return null;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bits[y * w + x] = ((raw[y * row + (x >> 3)] >> (7 - (x & 7))) & 1) ^ 1;
      return Object.assign(im, { type: 'bits', bytes: bits, one });
    }
  }
  if (stencil) return null;
  if (fs[0] === 'DCTDecode' || fs[0] === 'DCT')
    return parms || cs.table || bpc !== 8 ? null : Object.assign(im, { type: cs.n === 4 ? 'inks' : 'jpeg', bytes: stream.contents });
  if (fs[0] !== 'FlateDecode' || (cs.n === 4 && bpc !== 8)) return null;
  let raw = PDFLib.decodePDFRawStream(stream).decode();
  const pred = num('Predictor') || 1,
    row = Math.ceil((w * cs.n * bpc) / 8);
  if (pred >= 10) raw = compressPngUnpredict(raw, row, Math.max(1, (cs.n * bpc) >> 3));
  else if (pred === 2 && bpc === 8) {
    raw = raw.slice();
    for (let y = 0; y < h; y++) for (let x = cs.n, o = y * row; x < row; x++) raw[o + x] += raw[o + x - cs.n];
  } else if (pred !== 1) return null;
  if (raw.length < row * h) return null;
  im.predicted = pred >= 10;
  if (bpc === 8 && !cs.table)
    return Object.assign(im, {
      type: cs.n === 4 ? 'inks' : 'raw',
      plain: true,
      bytes: raw.length === row * h ? raw : raw.slice(0, row * h),
    });
  if (![1, 2, 4, 8, 16].includes(bpc) || (bpc < 8 && cs.n !== 1)) return null;
  const n = cs.table ? cs.base : cs.n,
    out = new Uint8Array(w * h * n),
    max = (1 << bpc) - 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < cs.n; c++) {
        const i = x * cs.n + c,
          v =
            bpc === 16
              ? raw[y * row + i * 2]
              : bpc === 8
                ? raw[y * row + i]
                : (raw[y * row + ((i * bpc) >> 3)] >> (8 - bpc - ((i * bpc) & 7))) & max,
          o = (y * w + x) * n;
        if (cs.table) for (let q = 0; q < n; q++) out[o + q] = cs.table[v * n + q] || 0;
        else out[o + c] = bpc < 8 ? Math.round((v * 255) / max) : v;
      }
  return Object.assign(im, { type: 'raw', bytes: out, n, predicted: false, few: !!cs.table, deep: bpc === 16 });
}
// ผลจากตัวทำภาพ -> วัตถุใน PDF (รูปเดียว หรือฟอร์มที่ซ้อนสองชั้น)
function compressXObject(ctx, r, extra, from) {
  const { PDFName, PDFNumber, PDFRawStream, PDFHexString, PDFBool } = PDFLib,
    N = (k) => PDFName.of(k);
  const image = (o, bytes) => {
    const d = ctx.obj({ Type: 'XObject', Subtype: 'Image' });
    for (const k in o) d.set(N(k), typeof o[k] === 'number' ? PDFNumber.of(o[k]) : typeof o[k] === 'string' ? N(o[k]) : o[k]);
    return PDFRawStream.of(d, bytes);
  };
  const jpg = (p, more) =>
    image(
      Object.assign(
        { Width: p.w, Height: p.h, ColorSpace: r.space || (p.gray ? 'DeviceGray' : 'DeviceRGB'), BitsPerComponent: 8, Filter: 'DCTDecode' },
        more,
      ),
      p.bytes,
    );
  let out;
  if (r.kind === 'same') {
    const d = from.dict.clone(ctx);
    d.delete(N('Length'));
    if (r.solid) {
      d.delete(N('SMask'));
      d.delete(N('Mask'));
    }
    return PDFRawStream.of(d, r.bytes);
  } // ข้อมูลภาพเดิมทุกจุด แค่เข้ารหัสให้กระชับ
  if (r.kind === 'jpeg') out = jpg(r, r.inks && from.dict.has(N('Decode')) ? { Decode: from.dict.get(N('Decode')) } : null);
  else if (r.kind === 'bits')
    out = image(
      Object.assign(
        { Width: r.w, Height: r.h, BitsPerComponent: 1, Filter: 'JBIG2Decode' },
        r.stencil ? { ImageMask: PDFBool.True } : { ColorSpace: 'DeviceGray' },
      ),
      r.bytes,
    );
  else if (r.kind === 'flat') {
    const z = ctx.flateStream(r.bytes),
      o = { Width: r.w, Height: r.h, BitsPerComponent: r.bpc || 8, Filter: 'FlateDecode' };
    if (r.palette)
      o.ColorSpace = ctx.obj([
        N('Indexed'),
        r.space || N('DeviceRGB'),
        PDFNumber.of(r.palette.length / 3 - 1),
        PDFHexString.of(Array.from(r.palette, (v) => v.toString(16).padStart(2, '0')).join('')),
      ]);
    else o.ColorSpace = r.space || (r.gray ? 'DeviceGray' : 'DeviceRGB');
    if (r.predictor)
      o.DecodeParms = ctx.obj({ Predictor: 15, Colors: r.palette || r.gray ? 1 : 3, BitsPerComponent: r.bpc || 8, Columns: r.w });
    // สีน้อย (ภาพหน้าจอ ลายเส้น) เก็บแบบไม่เสียรายละเอียดถ้าไม่ใหญ่กว่า JPEG มากนัก
    if (r.alt && compressWeight(r.alt) < (r.lean || 0.3) * z.contents.length) return compressXObject(ctx, r.alt, extra, from);
    out = image(o, z.contents);
  } else {
    // layers: พื้นหลัง ภาพถ่าย แล้วทับด้วยหมึกทีละสี
    const x = ctx.obj({}),
      num = (v) => String(Math.round(v * 1e6) / 1e6),
      ink = (v) => {
        const [a, b, d] = v.map((v) => String(Math.round(v / 0.255) / 1000));
        return r.space ? (from && r.one ? `${a} sc` : `${a} ${b} ${d} sc`) : a === b && b === d ? `${a} g` : `${a} ${b} ${d} rg`;
      };
    let ops = r.space ? '/C cs\n' : '',
      at = 0;
    for (const p of r.parts) {
      if (p.kind === 'fill') {
        ops += `${ink(p.color)} 0 0 1 1 re f\n`;
        continue;
      }
      const key = 'L' + at++,
        [x0, y0, x1, y1] = p.at,
        whole = !x0 && !y0 && x1 === r.w && y1 === r.h;
      let obj;
      if (p.kind === 'jpeg') obj = jpg(p);
      else {
        obj = image({ Width: p.w, Height: p.h, ImageMask: PDFBool.True, BitsPerComponent: 1, Filter: 'JBIG2Decode' }, p.bytes);
        if (p.map) obj = jpg(p.map, { Mask: ctx.register(obj) });
        else ops += `${ink(p.color)}\n`;
      }
      x.set(N(key), ctx.register(obj));
      ops += whole
        ? `/${key} Do\n`
        : `q ${num((x1 - x0) / r.w)} 0 0 ${num((y1 - y0) / r.h)} ${num(x0 / r.w)} ${num(1 - y1 / r.h)} cm /${key} Do Q\n`;
    }
    out = ctx.flateStream(ops);
    const d = out.dict;
    d.set(N('Type'), N('XObject'));
    d.set(N('Subtype'), N('Form'));
    d.set(N('BBox'), ctx.obj([0, 0, 1, 1]));
    d.set(N('Resources'), ctx.obj(r.space ? { XObject: x, ColorSpace: ctx.obj({ C: r.space }) } : { XObject: x }));
    if (r.mix) d.set(N('Group'), ctx.obj({ S: 'Transparency' })); // วาดแบบโปร่งหรือผสมสี ทุกชั้นต้องรวมเป็นภาพเดียวก่อน
  }
  if (extra) for (const k in extra) if (extra[k]) out.dict.set(N(k), extra[k]);
  return out;
}
const compressWeight = (r) =>
  r.kind === 'layers'
    ? r.parts.reduce((s, p) => s + (p.bytes ? p.bytes.length + 190 : 40) + (p.map ? p.map.bytes.length + 190 : 0), 260)
    : r.kind === 'flat'
      ? 0
      : r.bytes.length;

// รายการรูปในไฟล์ พร้อมขนาดที่ถูกวางจริงบนหน้า
function compressListImages(doc) {
  const { PDFName, PDFRawStream, PDFRef } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context,
    { sizes, pageLong } = compressImagePlacements(doc),
    soft = new Set(),
    list = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects())
    if (obj instanceof PDFRawStream && obj.dict.get(N('Subtype')) === N('Image')) {
      list.push({ ref, obj, key: ref.toString(), owners: 0 });
      const sm = obj.dict.get(N('SMask'));
      if (sm instanceof PDFRef) soft.add(sm.toString());
    }
  const byKey = new Map(list.map((x) => [x.key, x]));
  for (const x of list) {
    x.soft = soft.has(x.key);
    x.size = x.obj.contents.length;
    const w = pdfNum(x.obj.dict.lookup(N('Width'))),
      h = pdfNum(x.obj.dict.lookup(N('Height'))),
      p = sizes.get(x.key);
    // จุดต่อนิ้วของรูปบนหน้า ถ้าหาตำแหน่งไม่พบ ถือว่ารูปใหญ่สุดเท่าหน้า
    x.dpi = p && p.w > 0.5 && p.h > 0.5 ? Math.min(w / p.w, h / p.h) * 72 : (Math.max(w, h) / pageLong) * 72;
    x.inches = [w / x.dpi, h / x.dpi];
    x.mix = !!(p && p.mix);
    const sm = x.obj.dict.get(N('SMask')),
      mask = sm && byKey.get(sm.toString());
    if (mask) {
      mask.owner = x;
      mask.owners++;
      x.mask = mask;
    }
  }
  list.forEach((x) => {
    if (x.owner) {
      const d = N('Width');
      x.dpi = (x.owner.dpi * pdfNum(x.obj.dict.lookup(d))) / Math.max(1, pdfNum(x.owner.obj.dict.lookup(d)));
    }
  });
  return list;
}
// รูป JPEG 2000: เบราว์เซอร์อ่านเองไม่ได้ ให้ตัวแสดง PDF วาดรูปนั้นรูปเดียวออกมาเท่าขนาดจริง
async function compressDrawImage(stream) {
  const { PDFName, PDFDocument, PDFObjectCopier, PDFRawStream, PDFStream, PDFArray } = PDFLib,
    N = (k) => PDFName.of(k),
    d = stream.dict,
    g = (k) => d.lookup(N(k)),
    w = pdfNum(g('Width')),
    h = pdfNum(g('Height'));
  const cs = g('ColorSpace') ? compressColorSpace(d, g('ColorSpace'), d.get(N('ColorSpace'))) : { n: 3 },
    mask = g('Mask');
  if (
    w * h < 96 * 96 ||
    w * h > COMPRESS_MAX_CANVAS_PIXELS ||
    !cs ||
    cs.table ||
    cs.n > 3 ||
    pdfNum(g('SMaskInData')) ||
    mask instanceof PDFArray ||
    d.has(N('Decode'))
  )
    return null;
  // เฉพาะแบบธรรมดา: จำนวนช่องสีตรงกับที่ PDF บอก ช่องละ 8 บิต
  const b = stream.contents;
  let i = 0;
  while (i < b.length - 48 && !(b[i] === 0xff && b[i + 1] === 0x4f && b[i + 2] === 0xff && b[i + 3] === 0x51)) i++;
  const u32 = (p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0,
    parts = (b[i + 40] << 8) | b[i + 41];
  if (
    i >= b.length - 48 ||
    u32(i + 8) - u32(i + 16) !== w ||
    u32(i + 12) - u32(i + 20) !== h ||
    (parts !== 3 && parts !== 1) ||
    (g('ColorSpace') && parts !== cs.n)
  )
    return null;
  for (let k = 0; k < parts; k++) if (b[i + 42 + k * 3] !== 7) return null;
  const doc = await PDFDocument.create({ updateMetadata: false }),
    only = d.clone(d.context);
  ['SMask', 'Mask', 'OC', 'Length', 'Intent', 'Interpolate'].forEach((k) => only.delete(N(k)));
  const page = doc.addPage([w, h]),
    ref = doc.context.register(PDFObjectCopier.for(d.context, doc.context).copy(PDFRawStream.of(only, stream.contents)));
  page.node.setXObject(N('I'), ref);
  page.node.addContentStream(doc.context.register(doc.context.flateStream(`${w} 0 0 ${h} 0 0 cm /I Do`)));
  const pdf = await pdfOpen(await doc.save()),
    c = document.createElement('canvas');
  try {
    c.width = w;
    c.height = h;
    const x = c.getContext('2d', { alpha: false, willReadFrequently: true }),
      p = await pdf.getPage(1);
    await p.render({ canvasContext: x, viewport: p.getViewport({ scale: 1 }) }).promise;
    return {
      type: 'rgba',
      bytes: x.getImageData(0, 0, w, h).data,
      w,
      h,
      n: 4,
      space: cs.n === 3 ? cs.space || null : null,
      tone: cs.n,
      cover: g('SMask') instanceof PDFStream ? g('SMask') : mask instanceof PDFStream ? mask : null,
    };
  } finally {
    c.width = c.height = 0;
    pdf.destroy().catch(() => {});
  }
}
// รูปเดียวที่ระดับหนึ่ง คืนผลจากตัวทำภาพ หรือ null เมื่อของเดิมดีกว่า level = ชื่อระดับ หรือค่าของระดับที่คั่นกลาง
async function compressImage(x, level, gray) {
  const { PDFName, PDFArray } = PDFLib,
    N = (k) => PDFName.of(k),
    P = compressLevelOf(level),
    lossless = level === 'lossless';
  let im = compressReadImage(x.obj);
  if (!im && !lossless && !x.soft && compressFilters(x.obj.dict).join() === 'JPXDecode') im = await compressDrawImage(x.obj);
  if (x.soft && x.obj.dict.has(N('Matte'))) return undefined; // ต้องรอให้สีของรูปเจ้าของแยกออกจากฉากหลังก่อน
  if (!im || (x.soft && im.n !== 1) || (lossless && im.deep)) return null;
  let cover = null,
    matte = null;
  if (!lossless && im.cover) {
    const c = compressReadImage(im.cover),
      m = im.cover.dict.lookup(N('Matte'));
    if (m instanceof PDFArray) {
      if (!c || im.type === 'inks' || c.w !== im.w || c.h !== im.h || !x.mask || x.mask.owners > 1) return null;
      matte = m.asArray().map((v) => pdfNum(x.obj.dict.context.lookup(v)));
    }
    if (c && c.n === 1 && im.type !== 'inks')
      cover = {
        type: c.type,
        bytes: c.bytes,
        w: c.w,
        h: c.h,
        n: 1,
        k: c.k,
        align: c.align,
        decode: c.decode,
        one: (c.one || 0) ^ (c.stencil ? 1 : 0),
      };
  }
  const page = !x.soft && (!im.cover || cover) && Math.min(...x.inches) > 2.4 && P.layers;
  const r = await imageWork({
    job: 'shrink',
    im: {
      type: im.type,
      bytes: im.bytes,
      w: im.w,
      h: im.h,
      n: im.n,
      k: im.k,
      align: im.align,
      one: im.one,
      decode: im.decode,
      plain: !!im.plain,
    },
    cover,
    matte,
    space: !!im.space,
    dpi: x.dpi,
    photo: P.photo || 0,
    q: P.q || 0,
    edge: P.layers ? P.layers.mask * 0.7 : 0,
    layers: page || null,
    gray: !!gray,
    soft: x.soft,
    lossless,
    predicted: !!im.predicted,
    few: !!im.few,
  });
  if (!r || !r.kind) return null;
  if (r.alt && P.q < 70) r.lean = 0.75;
  for (const o of [r, r.alt])
    if (o) {
      o.stencil = im.stencil;
      o.mix = x.mix;
      if (o.own || o.inks) {
        o.space = im.space;
        o.one = im.n === 1;
      }
    }
  if (r.kind === 'flat' && lossless) r.space = x.obj.dict.lookup(N('ColorSpace'));
  return r;
}
// ลดขนาดรูปทุกรูปในเอกสาร cache ใช้ร่วมกับการประเมินขนาด
async function compressImages(doc, level, { grayscale = false, onProgress = () => {}, stats = {}, cache = null, live = () => true } = {}) {
  const { PDFName, PDFRef } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context,
    list = compressListImages(doc),
    name = typeof level === 'string' ? level : level.key;
  let done = 0;
  stats.imagesTotal = list.length;
  stats.imagesCompressed = 0;
  const run = async (part) => {
    let next = 0;
    await Promise.all(
      Array.from({ length: imageWorkers() }, async () => {
        while (next < part.length && live()) {
          const x = part[next++],
            id = `${x.key}|${name}|${grayscale ? 1 : 0}`,
            keep = (k) => x.obj.dict.get(N(k));
          let r;
          try {
            r = cache && cache.has(id) ? cache.get(id) : await compressImage(x, level, grayscale);
          } catch (err) {
            console.warn('image', x.key, err);
            r = null;
          }
          if (cache && r !== undefined) cache.set(id, r);
          onProgress(++done, list.length);
          if (!r) continue;
          const isLayers = r.kind === 'layers' || (r.alt && r.alt.kind === 'layers');
          const made = compressXObject(
            ctx,
            r,
            isLayers
              ? { OC: keep('OC') }
              : {
                  SMask: r.solid ? null : keep('SMask'),
                  Mask: r.solid ? null : keep('Mask'),
                  OC: keep('OC'),
                  Interpolate: keep('Interpolate'),
                  Intent: keep('Intent'),
                },
            x.obj,
          );
          const size = made.dict.get(N('Subtype')) === N('Form') ? compressWeight(r.alt || r) : made.contents.length;
          if (size > x.size * (level === 'lossless' ? 0.995 : 0.95)) continue;
          ctx.assign(x.ref, made);
          stats.imagesCompressed++;
          if (r.clear && x.mask) x.mask.obj.dict.delete(N('Matte')); // สีถูกแยกออกจากฉากหลังแล้ว
        }
      }),
    );
  };
  // ภาพความโปร่งใสทำทีหลัง เพราะขึ้นกับว่ารูปเจ้าของเปลี่ยนไปอย่างไร
  await run(list.filter((x) => !x.soft));
  const used = new Set();
  for (const x of list) {
    const o = ctx.lookup(x.ref),
      sm = o && o.dict && o.dict.get(N('SMask'));
    if (sm instanceof PDFRef) used.add(sm.toString());
  }
  await run(list.filter((x) => x.soft && used.has(x.key)));
}

// Approximate bytes each page costs in the original file: its own objects, with shared ones (fonts, logos) split between pages.
function compressPageCosts(doc) {
  const { PDFName, PDFDict, PDFArray, PDFRef } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context;
  const skipKeys = new Set([N('Parent'), N('P'), N('Dest'), N('Prev'), N('Next'), N('First'), N('Last')]);
  const pages = doc.getPages(),
    reach = [],
    use = new Map();
  const sizeOf = (o) => (o && typeof o.getContentsSize === 'function' ? o.getContentsSize() : 0) + 40;
  pages.forEach((page, idx) => {
    const seen = new Map(),
      stack = [page.node];
    while (stack.length) {
      const o = stack.pop();
      const dict = o instanceof PDFDict ? o : o && o.dict instanceof PDFDict ? o.dict : null;
      const vals = dict
        ? dict
            .entries()
            .filter(([k]) => !skipKeys.has(k))
            .map(([, v]) => v)
        : o instanceof PDFArray
          ? o.asArray()
          : [];
      for (const v of vals) {
        if (v instanceof PDFRef) {
          const key = v.toString();
          if (seen.has(key)) continue;
          const t = ctx.lookup(v);
          const type = t instanceof PDFDict ? t.get(N('Type')) : null;
          if (type === N('Page') || type === N('Pages')) continue;
          seen.set(key, sizeOf(t));
          stack.push(t);
        } else if (v instanceof PDFDict || v instanceof PDFArray) stack.push(v);
      }
    }
    reach[idx] = seen;
    for (const key of seen.keys()) use.set(key, (use.get(key) || 0) + 1);
  });
  return reach.map((seen) => {
    let cost = 200;
    for (const [key, size] of seen) cost += size / use.get(key);
    return cost;
  });
}

// แปลงทุกหน้าเป็นภาพ หน้าใดที่ภาพใหญ่กว่าของเดิมจะคงของเดิมไว้ คืน null เมื่อถูกยกเลิก
async function compressAsImages(pdfDoc, level, { srcBytes, grayscale = false, onProgress = () => {}, stats = {}, live = () => true } = {}) {
  const P = compressLevelOf(level === 'lossless' ? 'high' : level),
    src = await pdfLoad(srcBytes, { updateMetadata: false }),
    costs = compressPageCosts(src),
    out = await PDFLib.PDFDocument.create(),
    total = pdfDoc.numPages,
    made = new Array(total).fill(null),
    kept = [];
  for (let i = 0; i < total && live(); i++) {
    onProgress(i + 1, total);
    const page = await pdfDoc.getPage(i + 1),
      base = page.getViewport({ scale: 1 }),
      unit = page.userUnit || 1, // หน้าขนาดใหญ่มาก (โปสเตอร์) ใช้หน่วยที่ใหญ่กว่า 1/72 นิ้ว
      scale = Math.min(((P.layers ? 300 : P.photo) / 72) * unit, Math.sqrt(COMPRESS_MAX_CANVAS_PIXELS / (base.width * base.height))),
      vp = page.getViewport({ scale }),
      canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const c = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    c.fillStyle = '#fff';
    c.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: c, viewport: vp }).promise;
    const w = canvas.width,
      h = canvas.height,
      r = await imageWork({
        job: 'shrink',
        im: { type: 'rgba', bytes: c.getImageData(0, 0, w, h).data, w, h, n: 4 },
        dpi: (scale * 72) / unit,
        photo: P.photo,
        q: P.q,
        layers: P.layers || null,
        gray: grayscale,
      });
    canvas.width = canvas.height = 0;
    if (!r || compressWeight(r) >= costs[i]) kept.push(i);
    else made[i] = { ref: out.context.register(compressXObject(out.context, r)), w: base.width, h: base.height, unit };
  }
  if (!live()) return null;
  stats.pagesTotal = total;
  stats.pagesKeptOriginal = kept.length;
  // หน้าที่คงของเดิมคัดลอกพร้อมกันครั้งเดียว ช่องฟอร์มและลิงก์จึงยังใช้ได้ และฟอนต์ที่ใช้ร่วมกันไม่ซ้ำ
  const copies = kept.length ? await pdfCopyPages(out, src, kept) : [];
  for (const m of made) {
    const sheet = out.addPage(m ? [m.w, m.h] : copies.shift());
    if (!m) continue;
    const name = sheet.node.newXObject('Im', m.ref);
    if (m.unit !== 1) sheet.node.set(PDFLib.PDFName.of('UserUnit'), PDFLib.PDFNumber.of(m.unit));
    sheet.node.addContentStream(out.context.register(out.context.flateStream(`q ${m.w} 0 0 ${m.h} 0 0 cm ${name.toString()} Do Q`)));
  }
  if (kept.length) pdfDedupeObjects(out);
  return out.save({ useObjectStreams: true });
}

// mode: 'structure' ไม่แตะคุณภาพรูป, 'images' ลดขนาดรูป คงข้อความไว้, 'image' แปลงทั้งหน้าเป็นภาพ
// ไม่คืนไฟล์ที่ใหญ่กว่าเดิม stats.keptOriginalFile บอกว่าคืนไฟล์เดิม
async function compressPdfBytes({
  bytes,
  pdfJsDoc = null,
  mode = 'structure',
  level = 'recommended',
  grayscale = false,
  onProgress = () => {},
  stats = {},
  cache = null,
  live = () => true,
}) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  stats.mode = mode;
  stats.keptOriginalFile = false;
  let out;
  if (mode === 'image') {
    const own = pdfJsDoc ? null : await pdfOpen(input.slice());
    try {
      out = await compressAsImages(pdfJsDoc || own, level, { srcBytes: input.slice(), grayscale, onProgress, stats, live });
    } finally {
      if (own) own.destroy().catch(() => {});
    }
  } else {
    const doc = await pdfLoad(input.slice(), { updateMetadata: false });
    pdfTidy(doc);
    await pdfPackStreams(doc);
    await pdfSlimFonts(doc);
    await compressImages(doc, mode === 'structure' ? 'lossless' : level, {
      grayscale: grayscale && mode !== 'structure',
      onProgress,
      stats,
      cache,
      live,
    });
    if (!live()) return null;
    pdfTidy(doc);
    pdfDedupeObjects(doc);
    out = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  }
  if (!out) return null;
  if (out.length >= input.length) {
    stats.keptOriginalFile = true;
    return input;
  }
  return out;
}

// Merged files often carry the same logo, font or page template many times over.
// Keep one copy of every identical stream (and of the font/graphics-state objects that then become identical).
function pdfDedupeObjects(doc) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFRawStream, PDFStream } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = doc.context;
  const dictTypes = new Set(['Font', 'FontDescriptor', 'ExtGState', 'Encoding'].map(N));
  const skipStreamTypes = new Set(['XRef', 'ObjStm'].map(N));
  const LENGTH = N('Length'),
    TYPE = N('Type');
  const fnv = (b) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < b.length; i++) {
      h ^= b[i];
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const same = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  const dictKey = (d) =>
    d
      .entries()
      .filter(([k]) => k !== LENGTH)
      .map(([k, v]) => k.toString() + ' ' + v.toString())
      .join('\n');
  const contentsOf = (s) => (s instanceof PDFRawStream ? s.contents : typeof s.getContents === 'function' ? s.getContents() : null);
  let removed = 0,
    savedBytes = 0;
  for (let pass = 0; pass < 6; pass++) {
    const seen = new Map(),
      repl = new Map(),
      dupRefs = [];
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      let key,
        bytes = null;
      if (obj instanceof PDFStream) {
        if (skipStreamTypes.has(obj.dict.get(TYPE))) continue;
        bytes = contentsOf(obj);
        if (!bytes || bytes.length < 64) continue;
        key = 's' + bytes.length + ':' + fnv(bytes) + ':' + dictKey(obj.dict);
      } else if (obj instanceof PDFDict) {
        if (!dictTypes.has(obj.get(TYPE))) continue;
        key = 'd' + dictKey(obj);
      } else if (obj instanceof PDFArray) {
        if (obj.size() < 4) continue;
        key = 'a' + obj.toString();
      } else continue;
      const list = seen.get(key),
        hit = list && list.find((c) => !bytes || same(c.bytes, bytes));
      if (hit) {
        repl.set(ref.toString(), hit.ref);
        dupRefs.push(ref);
        if (bytes) savedBytes += bytes.length;
      } else if (list) list.push({ ref, bytes });
      else seen.set(key, [{ ref, bytes }]);
    }
    if (!repl.size) break;
    const swap = (v) => (v instanceof PDFRef ? repl.get(v.toString()) : undefined);
    const fix = (o) => {
      if (o instanceof PDFDict) {
        for (const [k, v] of o.entries()) {
          const r = swap(v);
          if (r) o.set(k, r);
          else fix(v);
        }
      } else if (o instanceof PDFArray) {
        for (let i = 0; i < o.size(); i++) {
          const v = o.get(i),
            r = swap(v);
          if (r) o.set(i, r);
          else fix(v);
        }
      }
    };
    for (const [, obj] of ctx.enumerateIndirectObjects()) fix(obj instanceof PDFStream ? obj.dict : obj);
    dupRefs.forEach((ref) => ctx.delete(ref));
    removed += dupRefs.length;
  }
  return { removed, savedBytes };
}
