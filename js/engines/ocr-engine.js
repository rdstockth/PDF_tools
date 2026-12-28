/* ========== OpenThai 2.2 OCR (iapp/OpenThai2.2-OCR-Text-20261127, Apache-2.0) ==========
 * Browser port of the model's runtime/line_engine.py on onnxruntime-web:
 * DB line detector (det.onnx) -> line crops -> CTC line recognizer (rec.onnx, H=48)
 * -> second recognizer for loopless Thai fonts (rec2.onnx) -> ๕/๙ judge (judge9.onnx)
 * -> Thai canonical form. Settings follow the model's config.json + det.yml (v2.2.1).
 * Added in this app: every doubtful line is read by both recognizers and settled with the browser's Thai dictionary,
 * C/G/E and V/W are looked at once more by a judge of their own (letterPass), short boxes are re-read repeated, lone numbers in table columns are recovered, tables are found from boxes and lines.
 * Also ported: 90/180° page orientation, column-by-column reading order (XY-cut with the
 * prose/list tests), floating-mark re-attachment and optional phone-photo dewarping
 * (dewarp_mask.onnx page mask + PaddlePaddle UVDoc, downloaded only when turned on). */
const createOpenThaiOCR = () => {
  const VERSION = '2.2.1';
  const ORT_VERSION = '1.31.1';
  const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
  const HF = 'https://huggingface.co/iapp/OpenThai2.2-OCR-Text-20261127/resolve/main/';
  // Mirror of the same release, pinned to a commit. Every file is checked against the SHA-256 below.
  const MIRROR = 'https://cdn.jsdelivr.net/gh/pawanpanpan/thai-ocr-kit@d89110e253a286cfc77e2b83b64989015326a992/model/';
  const SOURCES = [HF, MIRROR];
  const DEWARP_FILES = {
    // official SHA256SUMS of the model release
    'dewarp_mask.onnx': {
      hash: '1f7f854e06af984da6354d8e665a21a080a3ab12ce5e61b0bfb696d2e59d20a9',
      urls: [HF + 'dewarp/dewarp_mask.onnx', MIRROR + 'dewarp/dewarp_mask.onnx'],
    },
    // PaddlePaddle/UVDoc_onnx inference.onnx (Apache-2.0); hash of the copy shipped beside the model release
    'uvdoc.onnx': {
      hash: '54cab30dc2cf347b4f3d6971c833b1c3d84f5ef17280f1f6d15796bff20e63d6',
      urls: ['https://huggingface.co/PaddlePaddle/UVDoc_onnx/resolve/main/inference.onnx', MIRROR + 'dewarp/inference.onnx'],
    },
  };
  const FILES = {
    'det.onnx': '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8',
    'rec.onnx': '82ec89533346faadcb30df96703dad2dd7521de65709e60d83fd9745b8968124',
    'rec2.onnx': '6ec0f96f5ade665fc7eb33a9800ed055bc220870cbf963cf97c4750e64cd27ce',
    'judge9.onnx': '8e421711f75ecdfa974677f0b76e0771af6cd64170bde0b299c7fe02343e242a',
    'rec_dict.txt': '259ef2636cec0eeae225ae9fd9a63fa9305285650c22d7ec34fe8a82b24c2f1a',
  };
  const CACHE_NAME = 'openthai-ocr-' + VERSION;
  const CFG = {
    det: {
      limit: 1280,
      thresh: 0.2,
      boxThresh: 0.4,
      unclip: 1.4,
      minSize: 3,
      maxCandidates: 3000,
      splitGap: 1.2,
      tiny: 15,
      goal: 26,
      maxTiles: 48,
    },
    rec: {
      height: 48,
      maxW: 3200,
      batch: 16,
      dropBelow: 0.8,
      minChars: 2,
      minCharsDigits: 1,
      minCharsDigitsHeight: 0.4,
      minCharsLatin: true,
      junkBelow: 0.9,
      junkInvalid: 0.05,
      shortBox: 2.6,
    },
    lex: { weight: 1.6, margin: 0, sure: 0.995, min: 0.004, skip: 0.15, second: 0.97, again: 0.9 },
    review: 0.76, // a character less certain than this is offered for checking
    deskewAbove: 2.5,
    judge9: 0.95,
    decimalComma: true,
    ori: { sample: 8, flipBelow: 0.95, flipMargin: 0.15, sure: 0.92, sureMargin: 0.05 },
    marks: { maxGap: 0.35, maxExt: 0.9, maxHeight: 0.9, margin: 0.0, pageShare: 0.25, pageMin: 3, keepBase: true },
    cols: { listRep: 0.6, listFacing: 0.0, listMaxW: 10.0, listEnum: 0.0 },
    dewarp: { skipCoverage: 0.9, maskThresh: 0.8, maxPixels: 8000000 },
  };
  const DET_MEAN = [0.485, 0.456, 0.406],
    DET_STD = [0.229, 0.224, 0.225];

  let ortPromise = null,
    loadPromise = null,
    models = null,
    chars = null,
    dewarpPromise = null,
    dewarpModels = null;

  function loadScript(src) {
    if (typeof document === 'undefined') {
      importScripts(src);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = resolve;
      s.onerror = () => reject(new Error('โหลด ONNX Runtime ไม่สำเร็จ: ' + src));
      document.head.appendChild(s);
    });
  }
  async function getOrt() {
    if (!ortPromise)
      ortPromise = (async () => {
        if (typeof ort === 'undefined') await loadScript(ORT_BASE + 'ort.wasm.min.js');
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
        return ort;
      })().catch((e) => {
        ortPromise = null;
        throw e;
      });
    return ortPromise;
  }
  function hex(buf) {
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function sha256(buf) {
    return hex(await crypto.subtle.digest('SHA-256', buf));
  }

  async function fetchFile(name, onProgress) {
    return fetchVerified(
      name,
      FILES[name],
      SOURCES.map((b) => b + name),
      onProgress,
    );
  }
  async function fetchVerified(name, want, urls, onProgress) {
    const canHash = !!(self.crypto && crypto.subtle);
    let cache = null;
    try {
      cache = self.caches ? await caches.open(CACHE_NAME) : null;
    } catch (e) {
      cache = null;
    }
    if (cache) {
      const hit = await cache.match(name);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (!canHash || (await sha256(buf)) === want) return buf;
        await cache.delete(name);
      }
    }
    let lastErr = null;
    for (let ui = 0; ui < urls.length; ui++) {
      const url = urls[ui];
      // Without WebCrypto the file cannot be checked: then only the first (official) source is used.
      if (!canHash && ui > 0) continue;
      try {
        const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get('content-length')) || 0;
        let buf;
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader(),
            parts = [];
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(value);
            got += value.length;
            if (onProgress) onProgress(got, total);
          }
          const out = new Uint8Array(got);
          let o = 0;
          for (const p of parts) {
            out.set(p, o);
            o += p.length;
          }
          buf = out.buffer;
        } else buf = await res.arrayBuffer();
        if (canHash && (await sha256(buf)) !== want) throw new Error('SHA-256 ไม่ตรงกับไฟล์ต้นฉบับ');
        if (cache) {
          try {
            await cache.put(name, new Response(buf.slice(0)));
          } catch (e) {
            /* quota */
          }
        }
        return buf;
      } catch (e) {
        lastErr = e;
        console.warn(`OpenThai OCR: ${url}:`, e);
      }
    }
    throw new Error(`ดาวน์โหลดโมเดล ${name} ไม่สำเร็จ (${lastErr ? lastErr.message : 'unknown'})`);
  }

  async function fetchModels(onStatus) {
    const names = Object.keys(FILES),
      bufs = {};
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      bufs[n] = await fetchFile(n, (got, total) => {
        if (onStatus)
          onStatus(
            `ดาวน์โหลดโมเดล OpenThai ${i + 1}/${names.length} (${n}) ${total ? Math.round((got / total) * 100) + '%' : Math.round(got / 1024) + ' KB'}`,
            (i + (total ? got / total : 0)) / names.length,
          );
      });
      if (onStatus) onStatus(`โหลดโมเดล OpenThai ${i + 1}/${names.length}`, (i + 1) / names.length);
    }
    return bufs;
  }
  async function load(onStatus, given) {
    if (models) return;
    if (!loadPromise)
      loadPromise = (async () => {
        const o = await getOrt(),
          bufs = given || (await fetchModels(onStatus));
        const dict = new TextDecoder('utf-8')
          .decode(bufs['rec_dict.txt'])
          .split('\n')
          .filter((c) => c);
        const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false };
        const m = {};
        for (const n of ['det', 'rec', 'rec2', 'judge9']) m[n] = await o.InferenceSession.create(new Uint8Array(bufs[n + '.onnx']), opts);
        m.symbols = await o.InferenceSession.create(
          Uint8Array.from(atob(SYM.net), (c) => c.charCodeAt(0)),
          opts,
        ).catch((e) => {
          console.warn('symbols:', e);
          return null;
        });
        m.letters = await o.InferenceSession.create(
          Uint8Array.from(atob(ABC.net), (c) => c.charCodeAt(0)),
          opts,
        ).catch((e) => {
          console.warn('letters:', e);
          return null;
        });
        chars = [''].concat(dict, [' ']);
        models = m;
      })().catch((e) => {
        loadPromise = null;
        throw e;
      });
    return loadPromise;
  }

  async function fetchDewarp(onStatus) {
    const names = Object.keys(DEWARP_FILES),
      bufs = {};
    for (let i = 0; i < names.length; i++) {
      const n = names[i],
        f = DEWARP_FILES[n];
      const buf = await fetchVerified(n, f.hash, f.urls, (got, total) => {
        if (onStatus)
          onStatus(
            `ดาวน์โหลดโมเดลแก้ภาพโค้ง ${i + 1}/${names.length} ${total ? Math.round((got / total) * 100) + '%' : Math.round(got / 1048576) + ' MB'}`,
            (i + (total ? got / total : 0)) / names.length,
          );
      });
      bufs[n] = buf;
    }
    return bufs;
  }
  async function loadDewarp(onStatus, given) {
    if (dewarpModels) return;
    if (!dewarpPromise)
      dewarpPromise = (async () => {
        const o = await getOrt(),
          bufs = given || (await fetchDewarp(onStatus)),
          m = {};
        for (const n of Object.keys(bufs))
          m[n.replace('.onnx', '')] = await o.InferenceSession.create(new Uint8Array(bufs[n]), {
            executionProviders: ['wasm'],
            graphOptimizationLevel: 'all',
            enableCpuMemArena: false,
            enableMemPattern: false,
          });
        dewarpModels = m;
      })().catch((e) => {
        dewarpPromise = null;
        throw e;
      });
    return dewarpPromise;
  }
  async function run(name, data, dims) {
    const s = models[name] || (dewarpModels && dewarpModels[name]);
    const feeds = {};
    feeds[s.inputNames[0]] = new ort.Tensor('float32', data, dims);
    const out = await s.run(feeds);
    const t = out[s.outputNames[0]];
    return { data: t.data, dims: t.dims };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // ---------- image helpers ----------
  function canvasPixels(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }
  function toGray(rgba, n) {
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return g;
  }
  function makeCanvas(w, h) {
    if (typeof document === 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  // _deskew fill: the median colour of the page's border pixels.
  function edgeColour(src) {
    const px = canvasPixels(src),
      w = src.width,
      h = src.height,
      ch = [[], [], []];
    const add = (i) => {
      for (let c = 0; c < 3; c++) ch[c].push(px[i * 4 + c]);
    };
    for (let x = 0; x < w; x++) {
      add(x);
      add((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      add(y * w);
      add(y * w + w - 1);
    }
    return `rgb(${ch.map((v) => Math.round(medianOf(v))).join(',')})`;
  }
  // np.rot90(img, k): k = 1 counter-clockwise, -1 clockwise, 2 half turn.
  function rot90Canvas(src, k) {
    const w = src.width,
      h = src.height,
      swap = k !== 2;
    const out = makeCanvas(swap ? h : w, swap ? w : h),
      ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(k === 1 ? -Math.PI / 2 : k === -1 ? Math.PI / 2 : Math.PI);
    ctx.drawImage(src, -w / 2, -h / 2);
    return out;
  }
  function rotateCanvas(src, deg) {
    const a = (deg * Math.PI) / 180,
      c = Math.abs(Math.cos(a)),
      s = Math.abs(Math.sin(a));
    const w = src.width,
      h = src.height,
      W = Math.round(w * c + h * s),
      H = Math.round(w * s + h * c);
    const out = makeCanvas(W, H),
      ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = edgeColour(src);
    ctx.fillRect(0, 0, W, H);
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-a);
    ctx.drawImage(src, -w / 2, -h / 2);
    return out;
  }
  // Bilinear sample of a grey page with replicated borders.
  function sample(page, x, y) {
    const { gray, width: w, height: h } = page;
    x = Math.min(Math.max(x, 0), w - 1);
    y = Math.min(Math.max(y, 0), h - 1);
    const x0 = Math.floor(x),
      y0 = Math.floor(y),
      x1 = Math.min(x0 + 1, w - 1),
      y1 = Math.min(y0 + 1, h - 1);
    const fx = x - x0,
      fy = y - y0,
      r0 = y0 * w,
      r1 = y1 * w;
    const a = gray[r0 + x0] + (gray[r0 + x1] - gray[r0 + x0]) * fx;
    const b = gray[r1 + x0] + (gray[r1 + x1] - gray[r1 + x0]) * fx;
    return a + (b - a) * fy;
  }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  // crop_line size: the quad's longer opposite sides.
  function quadSize(q) {
    return [
      Math.max(1, Math.floor(Math.max(dist(q[0], q[1]), dist(q[2], q[3])))),
      Math.max(1, Math.floor(Math.max(dist(q[0], q[3]), dist(q[1], q[2])))),
    ];
  }
  // Grey line image of quad q (tl, tr, br, bl), outW x outH, sampled from the page (supersampled when shrinking).
  function warp(page, q, outW, outH, cropW, cropH) {
    const out = new Float32Array(outW * outH);
    const ux = [(q[1][0] - q[0][0]) / cropW, (q[1][1] - q[0][1]) / cropW];
    const vy = [(q[3][0] - q[0][0]) / cropH, (q[3][1] - q[0][1]) / cropH];
    const sx = cropW / outW,
      sy = cropH / outH;
    const nx = Math.min(4, Math.max(1, Math.round(sx))),
      ny = Math.min(4, Math.max(1, Math.round(sy)));
    for (let v = 0; v < outH; v++) {
      for (let u = 0; u < outW; u++) {
        let acc = 0;
        for (let j = 0; j < ny; j++) {
          const cy = (v + (j + 0.5) / ny) * sy - 0.5;
          for (let i = 0; i < nx; i++) {
            const cx = (u + (i + 0.5) / nx) * sx - 0.5;
            acc += sample(page, q[0][0] + cx * ux[0] + cy * vy[0], q[0][1] + cx * ux[1] + cy * vy[1]);
          }
        }
        out[v * outW + u] = acc / (nx * ny);
      }
    }
    return out;
  }
  function medianOf(arr) {
    const s = Array.from(arr).sort((a, b) => a - b),
      n = s.length;
    return n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }
  // _flatten: dark text on white from any crop; background = per-column median of the top/bottom margin rows,
  // median-filtered along the line.
  function flatten(g, w, h) {
    const k = Math.max(2, Math.floor(h / 6));
    const bg0 = new Uint8Array(w),
      col = new Array(2 * k);
    for (let x = 0; x < w; x++) {
      for (let i = 0; i < k; i++) {
        col[i] = Math.round(g[i * w + x]);
        col[k + i] = Math.round(g[(h - k + i) * w + x]);
      }
      bg0[x] = Math.floor(medianOf(col));
    }
    const win = Math.max(3, Math.min(h | 1, 255)),
      r = win >> 1,
      bg = new Float32Array(w),
      hist = new Int32Array(256);
    for (let x = 0; x < w; x++) {
      if (x === 0) {
        hist.fill(0);
        for (let d = -r; d <= r; d++) hist[bg0[Math.min(Math.max(x + d, 0), w - 1)]]++;
      } else {
        hist[bg0[Math.max(x - r - 1, 0)]]--;
        hist[bg0[Math.min(x + r, w - 1)]]++;
      }
      let c = 0,
        m = 0;
      for (; m < 256; m++) {
        c += hist[m];
        if (c > r) break;
      }
      bg[x] = m;
    }
    const d = new Float32Array(w * h),
      dh = new Int32Array(256);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = Math.abs(Math.round(g[y * w + x]) - bg[x]);
        d[y * w + x] = v;
        dh[Math.min(255, v | 0)]++;
      }
    const target = 0.98 * w * h;
    let c = 0,
      hi = 0;
    for (; hi < 256; hi++) {
      c += dh[hi];
      if (c >= target) break;
    }
    hi = Math.max(hi, 24);
    const out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = Math.floor(255 - Math.min(255, Math.max(0, (d[i] * 255) / hi)));
    return out;
  }

  // ---------- detection ----------
  function orderPoints(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0]);
    const left = [p[0], p[1]].sort((a, b) => a[1] - b[1]),
      right = [p[2], p[3]].sort((a, b) => a[1] - b[1]);
    return [left[0], right[0], right[1], left[1]].map((q) => [q[0], q[1]]);
  }
  function convexHull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [],
      upper = [];
    for (const q of p) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
      lower.push(q);
    }
    for (let i = p.length - 1; i >= 0; i--) {
      const q = p[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
      upper.push(q);
    }
    upper.pop();
    lower.pop();
    return lower.concat(upper);
  }
  // Minimum-area rectangle of a point set: {c, w, h, angle} with u along w.
  function minAreaRect(points) {
    const hull = convexHull(points);
    if (hull.length === 1) return { c: hull[0].slice(), w: 0, h: 0, u: [1, 0] };
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i],
        b = hull[(i + 1) % hull.length];
      let ex = b[0] - a[0],
        ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (!len) continue;
      ex /= len;
      ey /= len;
      let minU = Infinity,
        maxU = -Infinity,
        minV = Infinity,
        maxV = -Infinity;
      for (const q of hull) {
        const pu = q[0] * ex + q[1] * ey,
          pv = -q[0] * ey + q[1] * ex;
        if (pu < minU) minU = pu;
        if (pu > maxU) maxU = pu;
        if (pv < minV) minV = pv;
        if (pv > maxV) maxV = pv;
      }
      const area = (maxU - minU) * (maxV - minV);
      if (!best || area < best.area) {
        const cu = (minU + maxU) / 2,
          cv = (minV + maxV) / 2;
        best = { area, w: maxU - minU, h: maxV - minV, u: [ex, ey], c: [cu * ex - cv * ey, cu * ey + cv * ex] };
      }
    }
    return best;
  }
  function rectPoints(r, grow) {
    const hw = r.w / 2 + grow,
      hh = r.h / 2 + grow,
      u = r.u,
      v = [-u[1], u[0]];
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => [r.c[0] + a * hw * u[0] + b * hh * v[0], r.c[1] + a * hw * u[1] + b * hh * v[1]]);
  }
  function insideConvex(q, x, y) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i],
        b = q[(i + 1) % 4];
      const cr = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (cr !== 0) {
        const s = cr > 0 ? 1 : -1;
        if (!sign) sign = s;
        else if (s !== sign) return false;
      }
    }
    return true;
  }
  function boxScore(prob, pw, ph, q) {
    const xs = q.map((p) => p[0]),
      ys = q.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))),
      x1 = Math.min(pw - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))),
      y1 = Math.min(ph - 1, Math.ceil(Math.max(...ys)));
    const qi = q.map((p) => [Math.trunc(p[0]), Math.trunc(p[1])]);
    let s = 0,
      n = 0;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++)
        if (insideConvex(qi, x, y)) {
          s += prob[y * pw + x];
          n++;
        }
    return n ? s / n : 0;
  }
  // The detector sees the page at 1280 px. On a large sheet (drawings, posters) small text disappears at that size,
  // so when the text it finds is tiny the page is also searched tile by tile.
  async function detect(canvas, isCancelled) {
    const whole = await detectOne(canvas),
      side = Math.max(canvas.width, canvas.height),
      s = CFG.det.limit / side;
    if (s >= 0.7) return whole;
    const hs = whole.map((b) => dist(b[0], b[3])).sort((a, b) => a - b),
      small = hs.length ? hs[Math.floor(hs.length * 0.25)] : 16 / s;
    if (hs.length && small * s >= CFG.det.tiny) return whole;
    const scale = Math.min(1, CFG.det.goal / Math.max(small, 14)),
      tile = Math.round(CFG.det.limit / scale / 1.1),
      lap = Math.round(Math.min(tile * 0.25, 9 * small));
    const starts = (len) => {
      if (len <= tile) return [0];
      const n = Math.ceil((len - lap) / (tile - lap)),
        step = (len - tile) / (n - 1);
      return Array.from({ length: n }, (_, i) => Math.round(i * step));
    };
    const xs = starts(canvas.width),
      ys = starts(canvas.height);
    if (xs.length * ys.length > CFG.det.maxTiles) return whole;
    const found = [];
    for (const y of ys)
      for (const x of xs) {
        if (isCancelled && isCancelled()) throw new Error('__OCR_CANCELLED__');
        const w = Math.min(tile, canvas.width - x),
          h = Math.min(tile, canvas.height - y),
          part = makeCanvas(w, h);
        part.getContext('2d', { willReadFrequently: true }).drawImage(canvas, x, y, w, h, 0, 0, w, h);
        for (const b of await detectOne(part)) {
          const e = extOf(b),
            m = 3;
          const cut = [
            x > 0 && e[0] <= m,
            x + w < canvas.width && e[1] >= w - 1 - m,
            y > 0 && e[2] <= m,
            y + h < canvas.height && e[3] >= h - 1 - m,
          ];
          found.push({ q: b.map((p) => [p[0] + x, p[1] + y]), cut: cut.some(Boolean), side: cut[0] || cut[1] });
        }
        await tick();
      }
    return mergeTiles(found, whole);
  }
  // One box per text: the same text seen by two tiles is kept once, a line cut by a tile edge is joined again.
  function mergeTiles(found, whole) {
    const items = found.map((f) => ({ ...f, e: extOf(f.q) })),
      out = [];
    items.sort((a, b) => a.cut - b.cut || b.e[1] - b.e[0] - (a.e[1] - a.e[0]));
    for (const it of items) {
      const [x0, x1, y0, y1] = it.e,
        h = y1 - y0;
      let done = false;
      for (const o of out) {
        const ix = Math.min(x1, o.e[1]) - Math.max(x0, o.e[0]),
          iy = Math.min(y1, o.e[3]) - Math.max(y0, o.e[2]),
          oh = o.e[3] - o.e[2];
        if (iy < 0.55 * Math.min(h, oh) || Math.max(h, oh) > 2 * Math.min(h, oh) || ix <= 0) continue;
        if (ix >= 0.6 * Math.min(x1 - x0, o.e[1] - o.e[0]) && !(it.side && o.side && ix < 0.9 * Math.min(x1 - x0, o.e[1] - o.e[0]))) {
          done = true;
          if (!o.cut || !it.cut) break;
        }
        // two halves of one line
        const e = [Math.min(x0, o.e[0]), Math.max(x1, o.e[1]), Math.min(y0, o.e[2]), Math.max(y1, o.e[3])],
          l = x0 < o.e[0] ? it.q : o.q,
          r = x1 > o.e[1] ? it.q : o.q;
        o.q = [l[0], r[1], r[2], l[3]];
        o.e = e;
        o.cut = false;
        done = true;
        break;
      }
      if (!done) out.push({ ...it });
    }
    // large headings that no tile saw in full
    for (const q of whole) {
      const e = extOf(q),
        area = (e[1] - e[0]) * (e[3] - e[2]);
      let covered = 0;
      for (const o of out)
        covered +=
          Math.max(0, Math.min(e[1], o.e[1]) - Math.max(e[0], o.e[0])) * Math.max(0, Math.min(e[3], o.e[3]) - Math.max(e[2], o.e[2]));
      if (covered < 0.2 * area) out.push({ q, e });
    }
    return out.map((o) => o.q);
  }
  async function detectOne(canvas) {
    const c = CFG.det,
      W0 = canvas.width,
      H0 = canvas.height;
    const pad = Math.max(8, Math.floor(0.05 * Math.min(H0, W0)));
    const w = W0 + 2 * pad,
      h = H0 + 2 * pad;
    const s = Math.min(c.limit / Math.max(h, w), 4.0);
    const rh = Math.max(32, Math.round((h * s) / 32) * 32),
      rw = Math.max(32, Math.round((w * s) / 32) * 32);
    const tmp = makeCanvas(rw, rh),
      ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, rw, rh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, (pad * rw) / w, (pad * rh) / h, (W0 * rw) / w, (H0 * rh) / h);
    const px = ctx.getImageData(0, 0, rw, rh).data,
      plane = rw * rh,
      x = new Float32Array(3 * plane);
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      // BGR order, as the model was trained (cv2)
      x[i] = (px[j + 2] / 255 - DET_MEAN[0]) / DET_STD[0];
      x[plane + i] = (px[j + 1] / 255 - DET_MEAN[1]) / DET_STD[1];
      x[2 * plane + i] = (px[j] / 255 - DET_MEAN[2]) / DET_STD[2];
    }
    const out = await run('det', x, [1, 3, rh, rw]);
    const ph = out.dims[2],
      pw = out.dims[3],
      prob = out.data;
    // Connected regions of the thresholded map (8-connected) stand in for cv2.findContours.
    const label = new Int32Array(pw * ph),
      stack = new Int32Array(pw * ph);
    const sx = w / pw,
      sy = h / ph,
      boxes = [];
    let regions = 0;
    for (let start = 0; start < pw * ph && regions < c.maxCandidates; start++) {
      if (label[start] || prob[start] <= c.thresh) continue;
      regions++;
      let top = 0;
      stack[top++] = start;
      label[start] = regions;
      const edge = [];
      while (top) {
        const p = stack[--top],
          py = (p / pw) | 0,
          pxx = p - py * pw;
        let boundary = false;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = pxx + dx,
              ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) {
              boundary = true;
              continue;
            }
            const n = ny * pw + nx;
            if (prob[n] <= c.thresh) {
              if (!dx || !dy) boundary = true;
              continue;
            }
            if (!label[n]) {
              label[n] = regions;
              stack[top++] = n;
            }
          }
        if (boundary) edge.push([pxx, py]);
      }
      const r = minAreaRect(edge);
      if (Math.min(r.w, r.h) < c.minSize) continue;
      const core = rectPoints(r, 0);
      if (boxScore(prob, pw, ph, core) < c.boxThresh) continue;
      const perim = 2 * (r.w + r.h);
      if (!perim) continue;
      const grow = (r.w * r.h * c.unclip) / perim; // pyclipper round offset of a rectangle -> its minAreaRect
      if (Math.min(r.w, r.h) + 2 * grow < c.minSize + 2) continue;
      const q = orderPoints(rectPoints(r, grow)).map((p) => [
        Math.min(Math.max(p[0] * sx - pad, 0), W0 - 1),
        Math.min(Math.max(p[1] * sy - pad, 0), H0 - 1),
      ]);
      const xs = q.map((p) => p[0]),
        ys = q.map((p) => p[1]);
      if (Math.max(...xs) - Math.min(...xs) >= 2 && Math.max(...ys) - Math.min(...ys) >= 2) boxes.push(q);
    }
    return boxes;
  }
  function lineHeight(boxes) {
    const hs = boxes.map((b) => Math.max(dist(b[0], b[3]), 1));
    const lines = hs.filter((h, i) => dist(boxes[i][0], boxes[i][1]) >= 2 * h);
    return hs.length ? medianOf(lines.length >= 3 ? lines : hs) : 1;
  }
  function pageSkew(boxes) {
    const a = [];
    for (const b of boxes) {
      const dx = b[1][0] - b[0][0],
        dy = b[1][1] - b[0][1];
      if (Math.hypot(dx, dy) >= 3 * Math.max(dist(b[0], b[3]), 1)) a.push((Math.atan2(dy, dx) * 180) / Math.PI);
    }
    return a.length ? medianOf(a) : 0;
  }

  // ---------- recognition ----------
  // Line image at the recognizer's height, flattened: {g, w}. rot: 0, 1 (np.rot90 k=1) or -1.
  function recLine(page, box, rot) {
    let q = box;
    if (rot === 1) q = [box[1], box[2], box[3], box[0]];
    else if (rot === -1) q = [box[3], box[0], box[1], box[2]];
    else if (rot === 2) q = [box[2], box[3], box[0], box[1]];
    const [cw, ch] = quadSize(q),
      H = CFG.rec.height;
    const w = Math.min(CFG.rec.maxW, Math.max(1, Math.ceil((H * cw) / ch)));
    return { g: flatten(warp(page, q, w, H, cw, ch), w, H), w };
  }
  // Frames whose best class is c, with the runners-up: chars = [char, x0, x1, conf, alternatives, t0, t1].
  function ctcDecode(p, T, C, stride, width) {
    const ids = new Int32Array(T),
      conf = new Float32Array(T);
    for (let t = 0; t < T; t++) {
      let bi = 0,
        bv = -Infinity;
      for (let k = 0, o = t * C; k < C; k++)
        if (p[o + k] > bv) {
          bv = p[o + k];
          bi = k;
        }
      ids[t] = bi;
      conf[t] = bv;
    }
    const out = [];
    for (let t = 0; t < T;) {
      let end = t + 1;
      while (end < T && ids[end] === ids[t]) end++;
      if (ids[t] !== 0) {
        let peak = conf[t];
        for (let q = t + 1; q < end; q++) if (conf[q] > peak) peak = conf[q];
        out.push([
          ids[t] < chars.length ? chars[ids[t]] : '',
          Math.min(1, (t * stride) / width),
          Math.min(1, (end * stride) / width),
          conf[t],
          peak,
          t,
          end,
        ]);
      }
      t = end;
    }
    return summary(out);
  }
  function summary(out) {
    return { text: out.map((c) => c[0]).join(''), conf: out.length ? out.reduce((s, c) => s + c[3], 0) / out.length : 0, chars: out };
  }

  // ---------- spelling ----------
  // The browser's own Thai dictionary (Intl.Segmenter): a misspelt word falls apart into more and shorter pieces.
  const segmenter = (() => {
    try {
      return typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
    } catch (e) {
      return null;
    }
  })();
  const costCache = new Map();
  const UPPER = /[ัิีึื็่้๊๋์ํ๎]/;
  function thaiCost(run) {
    let cost = 0;
    // structure: marks need a consonant, one vowel mark and one tone mark at most, leading vowels need a consonant after them
    for (let i = 0; i < run.length; i++) {
      const ch = run[i],
        prev = run[i - 1] || ' ';
      if (VOWEL_MARKS.includes(ch)) {
        if (!isCons(prev)) cost += 3;
      } else if (TONE_MARKS.includes(ch)) {
        if (!(isCons(prev) || (VOWEL_MARKS.includes(prev) && prev !== '็'))) cost += 3;
      } else if (LEADING.has(ch) && !isCons(run[i + 1] || ' ')) cost += 2;
      else if (
        'ะาำ'.includes(ch) &&
        !(isCons(prev) || TONE_MARKS.includes(prev) || (ch === 'ะ' && 'าัิ'.includes(prev)) || (ch === 'า' && prev === 'ำ'))
      )
        cost += 2;
    }
    if (segmenter)
      for (const { segment } of segmenter.segment(run)) {
        const base = segment.replace(/[ัิ-ฺ็-๎]/g, '');
        cost += 1;
        if (base.length === 1 && !/[ๆฯณ]/.test(segment)) cost += 0.8;
      }
    return cost;
  }
  function textCost(text) {
    let v = costCache.get(text);
    if (v !== undefined) return v;
    v = 0;
    for (const run of text.match(/[ก-ฺเ-๎]+/g) || []) v += thaiCost(run);
    for (const tok of text.split(/\s+/)) {
      // a Latin capital glued to Thai letters is nearly always a misread loopless letter
      v += 1.6 * (tok.match(/(?<=[ก-๎])[A-Za-z$#&]|[A-Za-z$#&](?=[ก-๎])/g) || []).length;
      // the letter O next to a digit, or a zero next to letters only
      if (/[0-9]/.test(tok)) v += 2.2 * (tok.match(/(?<=[0-9][.,]?)[Oo]|[Oo](?=[.,]?[0-9])/g) || []).length;
      v += 1.2 * (tok.match(/(?<=[A-Z])0(?=[A-Z-]|$)/g) || []).length;
      // an e-mail address whose @ was read as a letter
      if (/^(?!www\.)[A-Za-z0-9._%+-]{8,}\.(com|net|org|(co|go|ac|or|in)\.th)$/i.test(tok)) v += 2.4;
    }
    if (costCache.size > 20000) costCache.clear();
    costCache.set(text, v);
    return v;
  }
  // ps: the T x C probabilities of both recognizers. Tries the runners-up where the reading is not certain.
  function settle(r, ps, T, C) {
    const L = CFG.lex,
      ch = r.chars;
    if (!ch.length) return r;
    // Their spikes may sit a frame apart, so each recognizer's own peak in the window counts, not the mean per frame.
    const peak = (k, a, b) => {
      let sum = 0;
      for (const p of ps) {
        let m = 0;
        for (let t = Math.max(0, a); t < Math.min(T, b); t++) {
          const v = p[t * C + k];
          if (v > m) m = v;
        }
        sum += m;
      }
      return sum / ps.length;
    };
    const blankIn = (a, b) => {
      let sum = 0;
      for (const p of ps) {
        let m = 1;
        for (let t = Math.max(0, a); t < Math.min(T, b); t++) m = Math.min(m, p[t * C]);
        sum += m;
      }
      return sum / ps.length;
    };
    const index = new Map(chars.map((c, k) => [c, k]));
    for (const c of ch) {
      const k = index.get(c[0]);
      if (k) c[4] = peak(k, c[5] - 1, c[6] + 1);
    }
    const local = (list, i) => {
      // the word around position i
      let a = i,
        b = i;
      while (a > 0 && i - a < 18 && list[a - 1][0] !== ' ') a--;
      while (b < list.length && b - i < 18 && (list[b] ? list[b][0] !== ' ' : false)) b++;
      return [a, b];
    };
    let changed = false;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      const glued = /[A-Za-z$#&]/.test(c[0]) && ((i && isThai(ch[i - 1][0])) || (i + 1 < ch.length && isThai(ch[i + 1][0]))),
        min = glued ? L.min / 20 : L.min;
      if (c[4] > L.sure && !glued) continue;
      const [a, b] = local(ch, i),
        before = ch
          .slice(a, i)
          .map((x) => x[0])
          .join(''),
        after = ch
          .slice(i + 1, b)
          .map((x) => x[0])
          .join('');
      const now = textCost(before + c[0] + after);
      let best = null;
      const consider = (sym, prob) => {
        if (prob < min) return;
        const gain = Math.log(prob / Math.max(c[4], 1e-6)) + L.weight * (now - textCost(before + sym + after));
        if (gain > L.margin && (!best || gain > best.gain)) best = { sym, prob, gain };
      };
      const seen = [];
      for (let k = 1; k < C && k < chars.length; k++) {
        if (chars[k] === c[0]) continue;
        if ((i && ch[i - 1][0] === chars[k]) || (i + 1 < ch.length && ch[i + 1][0] === chars[k])) continue;
        const v = peak(k, c[5] - 1, c[6] + 1);
        if (v >= min) seen.push([k, v]);
      }
      seen.sort((x, y) => y[1] - x[1]);
      for (const [k, v] of seen.slice(0, 4)) consider(chars[k], v);
      if (MARKS.has(c[0])) consider('', blankIn(c[5], c[6]));
      else if (c[4] < 0.6) {
        // something is there, only its shape is open (o, O or 0): it goes only if the blank beats all of them together
        const mass = seen.slice(0, 4).reduce((sum, v) => sum + v[1], c[4]),
          blank = blankIn(c[5], c[6]);
        if (blank > mass) consider('', blank);
      }
      if (best) {
        c[0] = best.sym;
        c[3] = c[4] = Math.max(best.prob, 0.5);
        changed = true;
        if (!best.sym) {
          ch.splice(i, 1);
          i--;
        }
      }
    }
    // a character the greedy path skipped (blank won narrowly)
    for (let i = 0; i <= ch.length; i++) {
      const t0 = i ? ch[i - 1][6] : 0,
        t1 = i < ch.length ? ch[i][5] : T;
      if (t1 <= t0 || t1 - t0 > 40) continue;
      let bk = 0,
        bv = L.skip;
      for (let k = 1; k < C && k < chars.length; k++) {
        if (chars[k] === ' ' || (i && ch[i - 1][0] === chars[k]) || (i < ch.length && ch[i][0] === chars[k])) continue;
        const v = peak(k, t0, t1);
        if (v > bv) {
          bv = v;
          bk = k;
        }
      }
      if (!bk) continue;
      const [a, b] = local(ch, i),
        before = ch
          .slice(a, i)
          .map((x) => x[0])
          .join(''),
        after = ch
          .slice(i, b)
          .map((x) => x[0])
          .join('');
      const gain = Math.log(bv / (1 - bv)) + L.weight * (textCost(before + after) - textCost(before + chars[bk] + after));
      if (gain > L.margin) {
        const x0 = i ? ch[i - 1][2] : 0,
          x1 = i < ch.length ? ch[i][1] : 1;
        ch.splice(i, 0, [chars[bk], x0, Math.max(x0, x1), Math.max(bv, 0.5), bv, t0, t1]);
        changed = true;
      }
    }
    return changed ? summary(ch) : r;
  }
  const score = (r) =>
    (r.chars && r.chars.length ? r.chars.reduce((s, c) => s + Math.log(Math.max(c[4], 1e-3)), 0) : -9) - CFG.lex.weight * textCost(r.text);
  // Every line is read by both recognizers (rec: looped fonts, rec2: loopless fonts); the reading that is more
  // certain and better spelt wins, then settle() decides the doubtful characters.
  async function recognize(lines, isCancelled) {
    const H = CFG.rec.height,
      bs = CFG.rec.batch,
      res = new Array(lines.length);
    const order = lines.map((l, i) => i).sort((a, b) => lines[a].w - lines[b].w);
    for (let b = 0; b < order.length; b += bs) {
      if (isCancelled && isCancelled()) throw new Error('__OCR_CANCELLED__');
      const idx = order.slice(b, b + bs);
      const W = Math.min(CFG.rec.maxW, Math.max(16, Math.max(...idx.map((i) => lines[i].w))));
      const x = new Float32Array(idx.length * 3 * H * W),
        plane = H * W; // 0 = mid-grey padding
      idx.forEach((i, n) => {
        const { g, w } = lines[i],
          base = n * 3 * plane;
        for (let y = 0; y < H; y++)
          for (let xx = 0; xx < w; xx++) {
            const v = g[y * w + xx] / 127.5 - 1,
              o = y * W + xx;
            x[base + o] = v;
            x[base + plane + o] = v;
            x[base + 2 * plane + o] = v;
          }
      });
      const o1 = await run('rec', x, [idx.length, 3, H, W]),
        T = o1.dims[1],
        C = o1.dims[2];
      const probs = (o, n) => o.data.subarray(n * T * C, (n + 1) * T * C);
      // Lines the first recognizer reads without any doubt do not need the second opinion.
      const first = idx.map((i, n) => ctcDecode(probs(o1, n), T, C, W / T, lines[i].w)),
        ask = [];
      first.forEach((r, n) => {
        if (!r.chars.length || r.chars.some((c) => c[4] < CFG.lex.second)) ask.push(n);
        else {
          res[idx[n]] = r;
          r.agree = true;
        }
      });
      if (ask.length) {
        const y = ask.length === idx.length ? x : new Float32Array(ask.length * 3 * plane);
        if (y !== x) ask.forEach((n, m) => y.set(x.subarray(n * 3 * plane, (n + 1) * 3 * plane), m * 3 * plane));
        const o2 = await run('rec2', y, [ask.length, 3, H, W]);
        ask.forEach((n, m) => {
          const i = idx[n],
            a = first[n],
            b2 = ctcDecode(probs(o2, m), T, C, W / T, lines[i].w),
            agree = a.text === b2.text;
          res[i] = settle(score(b2) > score(a) ? b2 : a, [probs(o1, n), probs(o2, m)], T, C);
          res[i].agree = agree;
        });
      }
      await tick();
    }
    return res;
  }
  // ---------- short boxes ----------
  // One digit or one short word alone is too little context for the recognizer: the box is repeated side by side,
  // read again, and the repeated unit is taken.
  function repeatLine(line, n, gap) {
    const H = CFG.rec.height,
      g = Math.round(H * gap),
      W = line.w * n + g * (n + 1),
      out = new Float32Array(W * H).fill(255);
    for (let t = 0; t < n; t++)
      for (let y = 0; y < H; y++) out.set(line.g.subarray(y * line.w, (y + 1) * line.w), y * W + g + t * (line.w + g));
    return { g: out, w: W };
  }
  function repeatedUnit(text, n) {
    const t = text.replace(/[\s-]+/g, ''),
      parts = text.trim().split(/[\s-]+/);
    if (t && t.length % n === 0) {
      const u = t.slice(0, t.length / n);
      if (u.repeat(n) === t) return [u, 1];
    }
    const count = new Map();
    for (const p of parts) if (p) count.set(p, (count.get(p) || 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= 2 ? [top[0], top[1] / Math.max(n, parts.length)] : ['', 0];
  }
  async function readShort(lines, res, short, isCancelled) {
    short = short.filter((i) => !(res[i].agree && res[i].conf >= 0.97 && (res[i].text.length > 1 || /[0-9๐-๙]/.test(res[i].text))));
    if (!short.length) return;
    const tiles = [
      [3, 0.35],
      [4, 0.6],
      [3, 0.15],
    ];
    const again = await recognize([].concat(...short.map((i) => tiles.map(([n, gap]) => repeatLine(lines[i], n, gap)))), isCancelled);
    short.forEach((i, k) => {
      const votes = new Map(),
        add = (t, w) => {
          if (t) votes.set(t, (votes.get(t) || 0) + w);
        };
      add(res[i].text.trim(), res[i].conf * (res[i].agree ? 1 : 0.6));
      tiles.forEach(([n], j) => {
        const r = again[k * tiles.length + j],
          [u, share] = repeatedUnit(r.text, n);
        add(u, r.conf * share);
      });
      const top = [...votes].sort((a, b) => b[1] - a[1])[0];
      if (!top) return;
      const total = 1 + tiles.length;
      res[i] = {
        text: top[0],
        conf: Math.min(1, 0.55 + (0.6 * top[1]) / total),
        chars: top[0] === res[i].text ? res[i].chars : null,
        digit: ([...votes].filter((v) => /^[0-9๐-๙]{1,3}$/.test(v[0])).sort((a, b) => b[1] - a[1])[0] || [''])[0],
        arabic: ([...votes].filter((v) => /^[0-9]{1,3}$/.test(v[0])).sort((a, b) => b[1] - a[1])[0] || [''])[0],
      };
    });
  }
  // Loopless fonts: the letters ร์ look like a 5. They are taken when they finish a Thai word (เกีย5 -> เกียร์, not หมู่5).
  function fixRo(r) {
    const ch = r.chars;
    if (!ch) return r;
    let hit = false;
    for (let i = 2; i < ch.length; i++) {
      if (ch[i][0] !== '5' || !isThai(ch[i - 1][0]) || (i + 1 < ch.length && /[0-9.,:/-]/.test(ch[i + 1][0]))) continue;
      let a = i,
        b = i + 1;
      while (a > 0 && isThai(ch[a - 1][0])) a--;
      while (b < ch.length && isThai(ch[b][0])) b++;
      const left = ch
          .slice(a, i)
          .map((c) => c[0])
          .join(''),
        right = ch
          .slice(i + 1, b)
          .map((c) => c[0])
          .join('');
      if (textCost(left + 'ร์' + right) > textCost(left) + (right ? textCost(right) : 0)) continue;
      const c = ch[i],
        m = (c[1] + c[2]) / 2;
      ch.splice(i, 1, ['ร', c[1], m, c[3], 0.9, c[5], c[6]], ['์', m, c[2], c[3], 0.9, c[5], c[6]]);
      hit = true;
    }
    // spellings that do not exist, each with the look-alike it stands for (same length, so the places stay right)
    const text = ch.map((c) => c[0]).join('');
    if (text.length === ch.length)
      for (const [wrong, right] of LOOKALIKE)
        for (const m of text.matchAll(wrong))
          for (let k = 0; k < right.length; k++)
            if (ch[m.index + k][0] !== right[k]) {
              ch[m.index + k][0] = right[k];
              hit = true;
            }
    return hit ? summary(ch) : r;
  }
  const LOOKALIKE = [
    [/(?<!เ)ชื้อ/g, 'ซื้อ'],
    [/เชนเซอ/g, 'เซนเซอ'],
    [/ชีลยาง/g, 'ซีลยาง'],
    [/ไดรพ์/g, 'ไดรฟ์'],
    [/(?<![ก-๎])ชณะ/g, 'ขณะ'],
    [/เด็ดชาด/g, 'เด็ดขาด'],
    ...['O', 'V', 'W', 'C', 'S', 'X', 'Z'].map((c) => [
      new RegExp('(?<=\\b[A-Za-z]?[a-z]{2,})' + c + '(?![A-Za-z0-9])', 'g'),
      c.toLowerCase(),
    ]),
    [/(?<=\bRe)V(?=\.)/g, 'v'],
    [/(?<=\d[.:]\d\d ?)[uU](?=\.)/g, 'น'],
    [/(?<![A-Z])MB(?=x\d)/g, 'M8'],
    [/(?<=mm\/)5(?![\d.])/g, 's'],
  ];
  // ---------- symbols ----------
  // The line recognizers hardly know symbols (± reads as a colon, Ω as Q, a tick as nothing). A small network trained for
  // this app looks at the same line images and marks only symbols: which one, where, how wide. Its finds replace or
  // complete what the recognizers wrote there.
  const SYM = {
    classes:
      '°±ØΩμ×÷²³¹₂≤≥≈≠∠·√∞⊥∥∴ΔφπαβγεηθλρστωψΣ☐☑☒✓✗■●○▲△▼▽►★☆◆◇→←↑↓↔⇒฿€£¥$©®™§†½¼¾‰№①②③④⑤⑥⑦⑧⑨⑩⏚⚠&*#@/\\-_=+<>|{}[]()~"\':;!?%⁰⁴⁵⁶⁷⁸⁹⁻',
    net: OCR_SYMBOL_MODEL,
    stride: 4,
    min: 0.35,
    sure: 0.9,
  };
  const SYM_CLASS = Array.from(SYM.classes);
  const SYM_SAME = {
    μ: 'µμ',
    Ω: 'ΩΩ',
    Ø: 'Ø⌀ø∅',
    Δ: 'Δ∆',
    Σ: 'Σ∑⅀',
    '☐': '☐□',
    '✓': '✓✔',
    '✗': '✗✘✕✖',
    '■': '■▪◼',
    '●': '●•',
    '►': '►▶',
    '-': '-–—−‐‑‒―',
    '"': '"“”„″‟',
    "'": "'‘’‛′`´",
    '~': '~∼',
    '∥': '∥‖',
    '·': '·⋅∙‧',
    '°': '°º',
    '*': '*∗',
    ':': ':∶',
    '/': '/∕',
    '|': '|¦',
    '⇒': '⇒',
  };
  const symSame = (cls, ch) => ch === cls || (SYM_SAME[cls] || '').includes(ch);
  const SYM_ALONE = new Set('☐☑☒✓✗■●○▲△▼▽►★☆◆◇→←↑↓↔⇒①②③④⑤⑥⑦⑧⑨⑩-+×±⚠'); // may stand by themselves
  const symSure = (e) => ('●☐☑☒✓✗'.includes(e.c) ? 0.7 : SYM.sure); // for a mark nobody else has seen; these shapes are hard to mistake
  async function spot(lines) {
    const H = CFG.rec.height,
      S = SYM.stride,
      C = SYM_CLASS.length + 1,
      res = lines.map(() => []);
    if (!models.symbols) return res;
    const order = lines.map((l, i) => i).sort((a, b) => lines[a].w - lines[b].w);
    for (let b = 0; b < order.length; b += 16) {
      const idx = order.slice(b, b + 16),
        W = Math.ceil((Math.max(...idx.map((i) => lines[i].w)) + 12) / S) * S,
        x = new Float32Array(idx.length * H * W);
      idx.forEach((i, n) => {
        const { g, w } = lines[i];
        for (let y = 0; y < H; y++) for (let u = 0; u < w; u++) x[(n * H + y) * W + u] = (255 - g[y * w + u]) / 255;
      });
      const o = await run('symbols', x, [idx.length, 1, H, W]),
        T = o.dims[1];
      idx.forEach((i, n) => {
        const p = o.data,
          at = n * T * (C + 1),
          all = [];
        for (let t = 0; t < T;) {
          const best = (f) => {
            let k = 0,
              v = p[at + f * (C + 1)];
            for (let c = 1; c < C; c++)
              if (p[at + f * (C + 1) + c] > v) {
                v = p[at + f * (C + 1) + c];
                k = c;
              }
            return k;
          };
          const k = best(t);
          let e = t + 1;
          while (e < T && best(e) === k) e++;
          if (k) {
            let sum = 0,
              mid = 0,
              wide = 0,
              top = 0;
            for (let f = t; f < e; f++) {
              const v = p[at + f * (C + 1) + k];
              sum += v;
              mid += f * v;
              wide += p[at + f * (C + 1) + C] * v;
              top = Math.max(top, v);
            }
            all.push({ c: SYM_CLASS[k - 1], m: (mid / sum) * S + S / 2, h: (Math.exp(wide / sum) * H) / 2, p: top, f0: t * S, f1: e * S });
          }
          t = e;
        }
        all.sort((q, r) => r.p - q.p);
        for (const e of all)
          if (
            e.p >= SYM.min &&
            res[i].every((f) => Math.min(e.m + e.h, f.m + f.h) - Math.max(e.m - e.h, f.m - f.h) < 0.7 * Math.min(e.h, f.h))
          )
            res[i].push(e); // symbols do not overlap
        res[i].sort((q, r) => q.m - r.m);
      });
      await tick();
    }
    return res;
  }
  // Runs of columns that hold ink: [first, last + 1].
  function inkRuns(line, cut) {
    const { g, w } = line,
      H = CFG.rec.height,
      runs = [];
    for (let x = 0, open = -1; x <= w; x++) {
      let ink = false;
      if (x < w)
        for (let y = 1; y < H - 1; y++)
          if (g[y * w + x] < (cut || 150)) {
            ink = true;
            break;
          }
      if (ink && open < 0) open = x;
      else if (!ink && open >= 0) {
        runs.push([open, x]);
        open = -1;
      }
    }
    return runs;
  }
  const isWordy = (ch) => /[A-Za-z0-9ก-๛]/.test(ch);
  // The character to write for a find: small filled circles are bullets.
  function symChar(e, wide) {
    return e.c === 'μ' ? 'µ' : e.c === '●' ? ((wide || (2 * e.h) / CFG.rec.height) < 0.4 ? '•' : '●') : e.c;
  }
  // Puts the finds of one line into its reading. Every character of the reading is given to the piece of ink it stands
  // for, in order: either a find or the ink between the finds. Only what falls on a find is replaced by it.
  function withSymbols(line, finds, rec) {
    const w = line.w,
      H = CFG.rec.height;
    if (!finds.length) return rec;
    const runs = inkRuns(line);
    // two dashes in a row are one find: as many as there are pieces of ink
    finds = [].concat(
      ...finds.map((e) => {
        if (!'-_=*●☐■'.includes(e.c)) return [e];
        const mine = runs.filter((r) => r[0] >= e.f0 - 3 && r[1] <= e.f1 + 3 && r[1] - r[0] >= 3);
        return mine.length < 2 || (e.c === '●' && mine.some((r) => r[1] - r[0] < 5))
          ? [e]
          : mine.map((r) => ({ ...e, m: (r[0] + r[1]) / 2, h: (r[1] - r[0]) / 2 }));
      }),
    );
    let chars = rec.chars;
    if (!chars) {
      // a reading without places: spread it over the ink
      const list = Array.from(rec.text),
        a = runs.length ? runs[0][0] : 0,
        b = runs.length ? runs[runs.length - 1][1] : w;
      chars = list.map((ch, i) => [
        ch,
        (a + ((b - a) * i) / list.length) / w,
        (a + ((b - a) * (i + 1)) / list.length) / w,
        rec.conf,
        rec.conf,
        0,
        0,
      ]);
    }
    // nodes: the finds, and the ink left between them
    const nodes = [];
    for (const e of finds) {
      let x0 = e.m - e.h,
        x1 = e.m + e.h;
      const on = runs.filter((r) => Math.min(r[1], x1 + 1) - Math.max(r[0], x0 - 1) > 0);
      if (!on.length) continue; // nothing is printed there
      for (const r of on) {
        if (r[0] < x0 && x0 - r[0] < 5) x0 = r[0];
        if (r[1] > x1 && r[1] - x1 < 5) x1 = r[1];
      }
      nodes.push({ e, a: x0, b: x1, whole: on.every((r) => r[0] >= x0 - 0.5 && r[1] <= x1 + 0.5) });
    }
    if (!nodes.length) return rec;
    const taken = nodes.slice();
    for (const r of runs) {
      let parts = [[r[0], r[1]]];
      for (const n of taken)
        parts = [].concat(
          ...parts.map(([a, b]) =>
            n.b <= a || n.a >= b
              ? [[a, b]]
              : [
                  [a, n.a],
                  [n.b, b],
                ].filter((q) => q[1] - q[0] >= (n.a > r[0] + 5 || n.b < r[1] - 5 ? 5 : 3)),
          ),
        );
      for (const [a, b] of parts) nodes.push({ a, b });
    }
    nodes.sort((p, q) => p.a + p.b - q.a - q.b);
    const late = rec.chars ? 5 : 0; // the recognizers speak up a little past the middle of a character
    const text = chars.filter((c) => c[0] !== ' ').map((c) => ({ c, x: ((c[1] + c[2]) / 2) * w - late })),
      n = text.length,
      m = nodes.length;
    // How wide the ink of a character is, in units of an ordinary letter of this line
    const sizes = nodes.filter((d) => !d.e && d.b - d.a >= 8 && d.b - d.a <= 32).map((d) => d.b - d.a),
      unit = sizes.length >= 3 ? Math.min(24, Math.max(11, medianOf(sizes))) : 17;
    const span = (ch) =>
      /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(ch)
        ? 0
        : /[.,:;'"!|lIijtfr()\[\]°·เ-]/.test(ch)
          ? 0.35
          : /[1ะาำใไโ]/.test(ch)
            ? 0.55
            : /[mwMW@]/.test(ch)
              ? 1.4
              : 0.95;
    // cost of standing beside the ink, and of being a different character than the find
    const off = (q, d) => ((q.x < d.a ? d.a - q.x : q.x > d.b ? q.x - d.b : 0) + 0.12 * Math.abs(q.x - (d.a + d.b) / 2)) / 6;
    const lone = (d) => (d.e ? 0 : d.b - d.a >= 0.5 * unit ? 2 : 0.3); // ink that no character stands for
    const empty = [0];
    for (let j = 0; j < m; j++) empty.push(empty[j] + lone(nodes[j]));
    // done[i][j]: the best way to have characters 0..i-1 on nodes up to j, with the nodes after the last used one still open
    const last = Array.from({ length: n + 1 }, () => new Array(m).fill(Infinity)),
      back = Array.from({ length: n + 1 }, () => new Array(m).fill(null));
    for (let i = 0; i < n; i++) {
      let run = i ? Infinity : 0,
        at = null; // characters before i are placed on nodes before j
      for (let j = 0; j < m; j++) {
        const d = nodes[j],
          width = d.b - d.a;
        if (run < Infinity) {
          let sum = run,
            wide = 0,
            hits = 0;
          for (let k = i; k < n; k++) {
            // characters i..k stand on node j
            const q = text[k],
              o = off(q, d);
            if (o > 7 && k > i) break;
            sum += o;
            wide += span(q.c[0]) * unit;
            if (d.e) {
              if (symSame(d.e.c, q.c[0])) sum += hits++ ? 0.5 : -1.5;
              else sum += isWordy(q.c[0]) ? 0.25 + 1.1 * q.c[4] * (1.45 - d.e.p) : -0.4;
              if (k > i) sum += 0.25;
              if (k - i > 4) break;
            }
            const over = d.e ? 0 : (Math.max(0, wide - width - 0.12 * unit) / unit) * 4,
              total = sum + over;
            if (total < last[k + 1][j]) {
              last[k + 1][j] = total;
              back[k + 1][j] = [i, at];
            }
            if (!d.e && over > 6) break;
          }
        }
        const stay = run + lone(d),
          here = i ? last[i][j] : Infinity;
        if (here < stay) {
          run = here;
          at = j;
        } else run = stay;
      }
    }
    const on = new Array(n).fill(-1);
    if (n) {
      let v = Infinity,
        at = null;
      for (let j = 0; j < m; j++) {
        const u = last[n][j] + empty[m] - empty[j + 1];
        if (u < v) {
          v = u;
          at = j;
        }
      }
      for (let e = n; e > 0 && at != null;) {
        const [from, before] = back[e][at];
        for (let k = from; k < e; k++) on[k] = at;
        e = from;
        at = before;
      }
    }
    // the finds that are believed take the place of their characters
    const list = chars.map((c) => ({ c })),
      where = new Map(text.map((q, i) => [q.c, i]));
    let hit = false;
    const out = [];
    const plan = new Map(),
      figures = nodes
        .filter(
          (d, j) =>
            !d.e &&
            text
              .filter((q, i) => on[i] === j)
              .map((q) => q.c[0])
              .join('')
              .match(/^[02-9]$/),
        )
        .map((d) => d.b - d.a),
      digit = figures.length ? medianOf(figures) : unit;
    nodes.forEach((d, j) => {
      if (!d.e) return;
      const inside = text.filter((q, i) => on[i] === j),
        same = inside.find((q) => symSame(d.e.c, q.c[0]));
      const L = nodes[j - 1],
        R = nodes[j + 1],
        gapL = L ? d.a - L.b : H,
        gapR = R ? R.a - d.b : H;
      if (inside.length > 1 && inside.every((q) => symSame(d.e.c, q.c[0]))) return; // -- read as two dashes stays two
      if (!inside.length) {
        // read already, but placed on the ink beside it
        const twin = text.find(
          (q, i) =>
            symSame(d.e.c, q.c[0]) &&
            Math.abs(on[i] - j) === 1 &&
            !nodes[on[i]].e &&
            (nodes[on[i]].b - nodes[on[i]].a < 0.7 * (d.b - d.a) ||
              (!text.some((r, h) => on[h] === on[i] + Math.sign(on[i] - j)) && Math.abs(q.x - (d.a + d.b) / 2) < 0.3 * H)),
        );
        if (twin) return;
      }
      if (SYM.rule(d.e, inside, same, gapL, gapR, d.whole, d.b - d.a, digit)) plan.set(j, { d, inside, same, gapL, gapR });
    });
    if (!plan.size) return rec;
    const wide = 0.2 * H,
      done = new Set(),
      space = (x) => [' ', x / w, x / w, 1, 1, 0, 0];
    const put = (j, after) => {
      const { d, same, gapL, gapR } = plan.get(j),
        e = d.e,
        ch = same && !(e.c === '-' && d.b - d.a < 0.42 * H) ? same.c[0] : symChar(e, (d.b - d.a) / H);
      const made = [ch, Math.max(0, d.a) / w, Math.min(w, d.b) / w, Math.max(e.p, 0.6), Math.max(e.p, 0.6), 0, 0];
      made.sym = true;
      done.add(j);
      hit = true;
      const arrow = nodes[j + 1] && nodes[j + 1].e && nodes[j + 1].e.c === '>' && nodes[j + 1].a - d.b < 0.15 * H; // --> : two dashes that touch
      const last = out[out.length - 1];
      if (!plan.get(j).inside.length && last && last[0] !== ' ' && gapL >= wide) out.push(space(d.a - gapL / 2));
      out.push(made);
      if (arrow && ch === '-' && d.b - d.a > 0.3 * H && (!plan.get(j).inside.length || plan.get(j).inside.length === 1))
        out.push(made.slice());
      if (!plan.get(j).inside.length && after && gapR >= wide) out.push(space(d.b + gapR / 2));
    };
    for (let k = 0; k < list.length; k++) {
      const c = list[k].c,
        i = where.get(c),
        j = i == null ? -1 : on[i];
      if (c[0] === ' ') {
        // finds that stand before the next character but got no character of their own come in here
        const next = list.slice(k + 1).find((q) => q.c[0] !== ' '),
          upto = next ? on[where.get(next.c)] : m;
        for (const q of [...plan.keys()].sort((a, b) => a - b))
          if (
            !done.has(q) &&
            !plan.get(q).inside.length &&
            q < upto &&
            plan.get(q).gapL < plan.get(q).gapR &&
            plan.get(q).gapL < 0.5 * wide &&
            !(list[k + 1] && list[k + 1].c[0] === ' ')
          )
            put(q, false);
        if (out.length && out[out.length - 1][0] === ' ' && list[k - 1] && list[k - 1].c[0] === ' ')
          for (const q of [...plan.keys()].sort((a, b) => a - b)) if (!done.has(q) && !plan.get(q).inside.length && q < upto) put(q, false); // between two spaces
        out.push(c);
        continue;
      }
      for (const q of [...plan.keys()].sort((a, b) => a - b)) if (!done.has(q) && q < j && !plan.get(q).inside.length) put(q, true);
      if (plan.has(j)) {
        if (!done.has(j)) put(j, true);
        continue;
      }
      out.push(c);
    }
    for (const q of [...plan.keys()].sort((a, b) => a - b)) if (!done.has(q)) put(q, false);
    if (!hit) return rec;
    const tidy = out.filter((c, i) => c[0] !== ' ' || (i && i < out.length - 1 && out[i - 1][0] !== ' '));
    // a mark alone in its box: what is left of a wrong reading beside it goes, a root sign alone is a tick, a wave alone is a dash
    const marks = tidy.filter((c) => c.sym),
      rest = tidy.filter((c) => !c.sym && c[0] !== ' ');
    if (
      marks.length === 1 &&
      rest.length &&
      rest.length <= 2 &&
      SYM_ALONE.has(marks[0][0] === '√' ? '✓' : marks[0][0]) &&
      marks[0][4] >= 0.8 &&
      (w <= 1.6 * H || runs[runs.length - 1][1] - runs[0][0] < 1.5 * (marks[0][2] - marks[0][1]) * w + 4)
    )
      tidy.splice(0, tidy.length, marks[0]);
    if (tidy.length === 1 && tidy[0].sym) {
      if (tidy[0][0] === '√') tidy[0][0] = '✓';
      if (tidy[0][0] === '~') tidy[0][0] = '-';
    }
    crossOrTimes(tidy);
    const res = summary(tidy);
    res.agree = rec.agree;
    res.symbols = true;
    if (
      tidy.length &&
      tidy.every(
        (c) => c[0] === ' ' || (c.sym && c[4] >= 0.6 && (SYM_ALONE.has(c[0]) || c[0] === '•' || (c[0] === '/' && tidy.length === 1))),
      )
    )
      res.keep = true; // nothing but symbols: a cell with a dash or a tick
    return res;
  }
  // × and ✗ are one shape: between numbers or variables it multiplies, before words or alone it is a cross.
  function crossOrTimes(list) {
    list.forEach((c, i) => {
      if (c[0] !== '×' && c[0] !== '✗') return;
      const text = list.map((q) => q[0]),
        L = text.slice(0, i).join('').trimEnd(),
        R = text
          .slice(i + 1)
          .join('')
          .trimStart();
      const times =
        /[0-9๐-๙)²³]$|\|$|(?:^|[^A-Za-z])[A-Za-zα-ωΑ-Ω]{1,2}$|(?<=[0-9]\s?)(?:mm|cm|m|in)$/.test(L) &&
        /^(?:[0-9๐-๙(√π.|]|[A-Za-zα-ωΑ-Ω]{1,2}(?![A-Za-z])|(?:cos|sin|tan|log|ln|exp)(?![a-z]))/i.test(R);
      if (c[0] === '×' && !times) c[0] = '✗';
      else if (c[0] === '✗' && times && /[0-9]$/.test(L) && /^[0-9]/.test(R)) c[0] = '×';
    });
    // 30×45x8: one size is written one way
    for (const m of list
      .map((c) => (c[0].length === 1 ? c[0] : '?'))
      .join('')
      .matchAll(/[0-9.]+(?:[x×][0-9.]+){2,}/g))
      if (m[0].includes('x') && m[0].includes('×'))
        for (let k = m.index; k < m.index + m[0].length; k++) if (list[k][0] === '×') list[k][0] = 'x';
  }
  // Should this find be believed? inside: the characters the recognizers saw in the same place.
  SYM.rule = (e, inside, same, gapL, gapR, whole, width, digit) => {
    if (same) return true;
    const sure = inside.filter((q) => isWordy(q.c[0]) && q.c[4] >= 0.95).length,
      H = CFG.rec.height;
    if (sure > 1 || inside.length > 3) return false;
    if (e.c === '_' && sure) return false;
    if ('²³¹₂⁰⁴⁵⁶⁷⁸⁹⁻'.includes(e.c) && gapL > 0.2 * H) return false; // raised and lowered figures hang on something
    if (e.c === 'Ø' && inside.length === 1 && inside[0].c[0] === '0' && inside[0].c[4] >= 0.9 && (width < 1.17 * digit || e.p < 0.95))
      return false; // a zero with a stroke
    const apart = gapL >= 0.2 * H && gapR >= 0.2 * H; // stands by itself
    if (apart && SYM_ALONE.has(e.c) && inside.length <= 1)
      return e.p >= ('▽△'.includes(e.c) ? 0.97 : inside.length && /[0-9]/.test(inside[0].c[0]) && inside[0].c[4] >= 0.55 ? 0.85 : 0.5); // an open 4 looks like a triangle
    const odd = inside.length === 1 && ('$#*"@='.includes(inside[0].c[0]) || inside[0].c[4] < 0.5); // what the recognizers write for a shape they do not know
    return e.p >= (sure ? 0.85 : odd ? 0.42 : inside.length ? 0.6 : whole ? 0.5 : 0.75); // whole: ink of its own that nobody read
  };
  // Runs of dots that lead the eye across a form ("Date ......30.06.2026......"): the recognizers trip over them.
  function dotLeaders(line) {
    const { g, w } = line,
      H = CFG.rec.height,
      seen = new Uint8Array(w * H),
      dots = [],
      stack = [];
    for (let s = 0; s < w * H; s++) {
      if (seen[s] || g[s] >= 150) continue;
      let a = w,
        b = 0,
        c = H,
        d = 0,
        n = 0;
      stack.push(s);
      seen[s] = 1;
      while (stack.length) {
        const q = stack.pop(),
          y = (q / w) | 0,
          x = q - y * w;
        n++;
        if (x < a) a = x;
        if (x > b) b = x;
        if (y < c) c = y;
        if (y > d) d = y;
        if (x > 0 && !seen[q - 1] && g[q - 1] < 150) {
          seen[q - 1] = 1;
          stack.push(q - 1);
        }
        if (x < w - 1 && !seen[q + 1] && g[q + 1] < 150) {
          seen[q + 1] = 1;
          stack.push(q + 1);
        }
        if (y > 0 && !seen[q - w] && g[q - w] < 150) {
          seen[q - w] = 1;
          stack.push(q - w);
        }
        if (y < H - 1 && !seen[q + w] && g[q + w] < 150) {
          seen[q + w] = 1;
          stack.push(q + w);
        }
      }
      dots.push({ a, b: b + 1, c, d: d + 1, n });
    }
    let small = dots.filter((q) => q.b - q.a <= 0.2 * H && q.d - q.c <= 0.2 * H && q.c > 0.4 * H).sort((p, q) => p.a - q.a);
    if (small.length >= 4) {
      // in a box drawn tightly around the dots they look bigger
      const size = medianOf(small.map((q) => Math.max(q.b - q.a, q.d - q.c))),
        top = medianOf(small.map((q) => q.c));
      small = dots
        .filter((q) => small.includes(q) || (Math.max(q.b - q.a, q.d - q.c) <= 1.7 * size && Math.abs(q.c - top) < size))
        .sort((p, q) => p.a - q.a);
    }
    const pair = dots.filter((q) => !small.includes(q) && q.b - q.a <= 0.5 * H && q.d - q.c <= 0.2 * H && q.c > 0.5 * H),
      big = dots.filter((q) => !small.includes(q) && !pair.includes(q) && q.n > 6),
      spans = [];
    let cur = [];
    const close = () => {
      if (cur.length >= 5) {
        // the full stop of a word before the dots stays with the word
        const gaps = cur.slice(1).map((q, i) => q.a - cur[i].b),
          usual = medianOf(gaps);
        if (gaps[0] > 1.8 * usual + 2) cur.shift();
        if (gaps[gaps.length - 1] > 1.8 * usual + 2 && gaps.length > 4) cur.pop();
      }
      if (cur.length >= 4) spans.push([cur[0].a, cur[cur.length - 1].b, cur.length]);
      cur = [];
    };
    for (const q of small) {
      const l = cur[cur.length - 1];
      if (l && (q.a - l.b > 0.62 * H || Math.abs((q.c + q.d) / 2 - (l.c + l.d) / 2) > 0.12 * H || big.some((r) => r.a < q.a && r.b > l.b)))
        close();
      cur.push(q);
    }
    close();
    // the last dots of a leader may stand a little apart
    for (const s of spans)
      for (let again = true; again;) {
        again = false;
        for (const q of small.concat(pair)) {
          if (q.a >= s[0] && q.b <= s[1]) continue;
          const l = q.b <= s[0] ? s[0] - q.b : q.a - s[1],
            lo = Math.min(q.a, s[0]),
            hi = Math.max(q.b, s[1]);
          if (l < 0 || l > 1.3 * H || big.some((r) => r.a < (q.a < s[0] ? s[0] : q.a) && r.b > (q.a < s[0] ? q.b : s[1]))) continue;
          s[0] = lo;
          s[1] = hi;
          s[2]++;
          again = true;
        }
      }
    return spans.filter((s, i) => !spans.some((t, j) => j < i && t[0] <= s[0] && t[1] >= s[1]));
  }
  // Boxes are cut at dot leaders, the pieces read by themselves and put together again with "....".
  async function readBoxes(page, boxes, isCancelled) {
    const H = CFG.rec.height,
      flat = [],
      plan = boxes.map((b) => {
        const [cw, ch] = quadSize(b),
          one = () => {
            flat.push(b);
            return { at: flat.length - 1 };
          };
        if (cw < 3 * ch) return one();
        const line = recLine(page, b, 0),
          spans = dotLeaders(line);
        if (!spans.length) return one();
        const w = line.w,
          runs = inkRuns(line),
          parts = [],
          cut = (x0, x1) => {
            const t0 = Math.max(0, x0 / w),
              t1 = Math.min(1, x1 / w),
              lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
            return [lerp(b[0], b[1], t0), lerp(b[0], b[1], t1), lerp(b[3], b[2], t1), lerp(b[3], b[2], t0)];
          };
        let from = 0;
        const text = (x0, x1) => {
          const r = runs.filter((q) => q[0] >= x0 - 1 && q[1] <= x1 + 1 && q[1] - q[0] >= 2);
          if (!r.length) return;
          const a = Math.max(x0, r[0][0] - 5),
            z = Math.min(x1, r[r.length - 1][1] + 5);
          if (z - a < 5) return;
          parts.push({ at: flat.length, x0: a, x1: z });
          flat.push(cut(a, z));
        };
        for (const [a, z, n] of spans) {
          text(from, a - 1);
          parts.push({ dots: Math.min(n, 4), x0: a, x1: z });
          from = z + 1;
        }
        text(from, w);
        return { w, parts };
      });
    const recs = flat.length ? await readBoxesRaw(page, flat, isCancelled) : [];
    return plan.map((p) => {
      if (!p.parts) return recs[p.at];
      const chars = [],
        push = (ch, a, z, c3, c4) => chars.push([ch, a / p.w, z / p.w, c3, c4, 0, 0]);
      let doubt = 0;
      p.parts.forEach((s, i) => {
        const before = p.parts[i - 1];
        if (s.dots) {
          for (let j = 0; j < s.dots; j++) push('.', s.x0 + ((s.x1 - s.x0) * j) / s.dots, s.x0 + ((s.x1 - s.x0) * (j + 1)) / s.dots, 1, 1);
          return;
        }
        const r = recs[s.at],
          list = r.chars || Array.from(r.text).map((ch, j, all) => [ch, j / all.length, (j + 1) / all.length, r.conf, r.conf]);
        if (!r.text || r.conf < 0.5) {
          doubt++;
          return;
        }
        if (before && s.x0 - before.x1 > 0.3 * H) push(' ', before.x1, s.x0, 1, 1);
        for (const c of list) push(c[0], s.x0 + c[1] * (s.x1 - s.x0), s.x0 + c[2] * (s.x1 - s.x0), c[3], c[4] == null ? c[3] : c[4]);
        const next = p.parts[i + 1];
        if (next && next.x0 - s.x1 > 0.3 * H) push(' ', s.x1, next.x0, 1, 1);
      });
      const out = summary(chars);
      out.leaders = true;
      if (doubt && !out.text.replace(/[. ]/g, '')) out.conf = 0.3;
      return out;
    });
  }

  // A character at the very end of a line may go unread ("position 1" without its 1): ink at an end that no character
  // stands for. Such a line is read again with white space around it, and the longer reading is taken if it is sound.
  async function readEdges(lines, out, skip, isCancelled) {
    const H = CFG.rec.height,
      pad = 18,
      ends = (line, r) => {
        const runs = inkRuns(line).filter((q) => {
          if (q[1] - q[0] < 3) return false;
          let a = H,
            b = 0;
          for (let y = 0; y < H; y++)
            for (let x = q[0]; x < q[1]; x++)
              if (line.g[y * line.w + x] < 150) {
                if (y < a) a = y;
                if (y > b) b = y;
              }
          return b - a >= 0.3 * H && (b - a < 0.9 * H || q[1] - q[0] > 8);
        });
        const list = r.chars.filter((c) => c[0] !== ' ');
        if (!runs.length || !list.length) return false;
        const x = (c) => ((c[1] + c[2]) / 2) * line.w - 5,
          f = runs[0],
          l = runs[runs.length - 1];
        return (runs.length > 1 && x(list[list.length - 1]) < l[0] - 5 && l[0] > 0) || (runs.length > 1 && x(list[0]) > f[1] + 5);
      };
    const at = out.map((r, i) => i).filter((i) => !skip.has(i) && out[i].chars && out[i].chars.length > 2 && ends(lines[i], out[i]));
    if (!at.length) return;
    const res = await recognize(
      at.map((i) => {
        const { g, w } = lines[i],
          W = w + 2 * pad,
          q = new Float32Array(W * H).fill(255);
        for (let y = 0; y < H; y++) q.set(g.subarray(y * w, (y + 1) * w), y * W + pad);
        return { g: q, w: W };
      }),
      isCancelled,
    );
    at.forEach((i, k) => {
      const w = lines[i].w,
        r = res[k],
        old = out[i];
      if (!r.chars) return;
      const move = (v) => Math.min(1, Math.max(0, (v * (w + 2 * pad) - pad) / w)),
        nw = summary(
          r.chars.map((c) => {
            const v = c.slice();
            v[1] = move(v[1]);
            v[2] = move(v[2]);
            return v;
          }),
        ),
        bare = (t) => t.replace(/\s/g, '');
      nw.agree = r.agree;
      if (
        bare(nw.text).length > bare(old.text).length &&
        nw.conf > 0.85 &&
        bare(nw.text).includes(bare(old.text).slice(1, -1)) &&
        !ends(lines[i], nw)
      )
        out[i] = nw;
    });
  }
  async function addSymbols(page, boxes, rec) {
    const at = boxes
      .map((b, i) => i)
      .filter((i) => {
        const [cw, ch] = quadSize(boxes[i]);
        return cw >= 4 && ch >= 6 && !(ch >= 1.5 * cw && rec[i].text.length > 1);
      });
    const med = lineHeight(boxes),
      ext = boxes.map(extOf);
    // a box drawn tightly around a dash or a dot says nothing about its size: it is seen in the height of its row
    const frame = (i) => {
      const b = boxes[i],
        [cw, ch] = quadSize(b),
        e = ext[i],
        cy = (e[2] + e[3]) / 2;
      if (ch >= 0.72 * med || cw > 3 * med) return b;
      let near = null,
        gap = 1e9;
      ext.forEach((o, j) => {
        const oh = o[3] - o[2];
        if (j === i || oh < 0.75 * med || oh > 1.6 * med || cy < o[2] || cy > o[3]) return;
        const q = Math.max(o[0] - e[1], e[0] - o[1], 0);
        if (q < gap) {
          gap = q;
          near = o;
        }
      });
      const y0 = Math.min(near ? near[2] : cy - med / 2, e[2]),
        y1 = Math.max(near ? near[3] : cy + med / 2, e[3]);
      return [
        [e[0], y0],
        [e[1], y0],
        [e[1], y1],
        [e[0], y1],
      ];
    };
    const seen = at.map(frame),
      lines = seen.map((b) => recLine(page, b, 0)),
      finds = await spot(lines),
      letters = await dropLetterFinds(page, seen, finds);
    // a short box that reads badly and shows no symbol is looked at once more, a little closer and from a little further off
    const odd = at
      .map((i, k) => k)
      .filter(
        (k) => !finds[k].length && !letters.has(k) && rec[at[k]].conf < 0.75 && rec[at[k]].text.trim().length <= 2 && quadSize(boxes[at[k]])[0] < 2 * med,
      );
    if (odd.length) {
      const near = [-0.14, 0.16].map((f) =>
        odd.map((k) => {
          const b = seen[k],
            v = [(b[3][0] - b[0][0]) * f, (b[3][1] - b[0][1]) * f],
            u = f > 0 ? 0.1 * med : 0;
          return [
            [b[0][0] - v[0] - u, b[0][1] - v[1]],
            [b[1][0] - v[0] + u, b[1][1] - v[1]],
            [b[2][0] + v[0] + u, b[2][1] + v[1]],
            [b[3][0] + v[0] - u, b[3][1] + v[1]],
          ];
        }),
      );
      const alt = near.map((list) => list.map((b) => recLine(page, b, 0))),
        more = [await spot(alt[0]), await spot(alt[1])];
      odd.forEach((k, n) => {
        for (const j of [0, 1])
          if (
            more[j][n].length === 1 &&
            more[j][n][0].p >= 0.7 &&
            SYM_ALONE.has(more[j][n][0].c) &&
            !(finds[k].length && finds[k][0].p >= more[j][n][0].p)
          ) {
            finds[k] = more[j][n];
            lines[k] = alt[j][n];
            rec[at[k]] = { text: '', conf: 0, chars: [] };
          }
      });
    }
    at.forEach((i, k) => {
      const r = withSymbols(lines[k], finds[k], rec[i]);
      // a piece of a logo is no symbol: too big, or a shape that only means something beside a text and has none
      if (r.keep && quadSize(boxes[i])[1] > 1.9 * med) return;
      if (r.keep && r.text.length === 1 && !'•●○☐☑☒✓✗-/'.includes(r.text)) {
        const e = ext[i],
          cy = (e[2] + e[3]) / 2,
          beside = ext.some(
            (o, j) => j !== i && cy > o[2] && cy < o[3] && Math.max(o[0] - e[1], e[0] - o[1]) < 3 * med && rec[j].text.length > 2,
          );
        if (r.conf < (beside ? 0.75 : 0.97)) return;
      }
      rec[i] = r;
    });
  }
  // Symbols the text detector passed over: a tick or a dash alone in a table cell, a box or a bullet before a line.
  async function looseSymbols(page, boxes, rec) {
    if (!models.symbols || !boxes.length) return;
    const med = lineHeight(boxes),
      k = Math.min(1, 26 / med),
      W = Math.max(1, Math.round(page.width * k)),
      H = Math.max(1, Math.round(page.height * k)),
      h = med * k;
    if (W * H > 12e6 || h < 9) return;
    // the page at a size where a line is about 26 pixels high, dark against what is around it
    const g = new Float32Array(W * H),
      n = Math.max(1, Math.round(1 / k));
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let a = 0;
        for (let j = 0; j < n; j++)
          for (let i = 0; i < n; i++)
            a +=
              page.gray[
                Math.min(page.height - 1, ((y + (j + 0.5) / n) / k) | 0) * page.width +
                  Math.min(page.width - 1, ((x + (i + 0.5) / n) / k) | 0)
              ];
        g[y * W + x] = a / (n * n);
      }
    const sum = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        row += g[y * W + x];
        sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row;
      }
    }
    const r = Math.round(h),
      ink = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const a = Math.max(0, x - r),
          b = Math.min(W, x + r + 1),
          c = Math.max(0, y - r),
          d = Math.min(H, y + r + 1),
          m = (sum[d * (W + 1) + b] - sum[c * (W + 1) + b] - sum[d * (W + 1) + a] + sum[c * (W + 1) + a]) / ((b - a) * (d - c));
        if (g[y * W + x] < 0.86 * m - 6) ink[y * W + x] = 1;
      }
    const ext = boxes.map((b) => extOf(b).map((v) => v * k));
    // what a box covers is read already
    for (const [a, b, c, d] of ext) {
      const p = 0.06 * (d - c);
      for (let y = Math.max(0, Math.floor(c - p)); y < Math.min(H, d + p); y++)
        ink.fill(2, y * W + Math.max(0, Math.floor(a - p)), y * W + Math.min(W, Math.ceil(b + p)));
    }
    const parts = [],
      stack = [];
    for (let s = 0; s < W * H; s++) {
      if (ink[s] !== 1) continue;
      let a = W,
        b = 0,
        c = H,
        d = 0,
        count = 0,
        touch = false;
      stack.push(s);
      ink[s] = 3;
      while (stack.length) {
        const q = stack.pop(),
          y = (q / W) | 0,
          x = q - y * W;
        count++;
        if (x < a) a = x;
        if (x > b) b = x;
        if (y < c) c = y;
        if (y > d) d = y;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const u = x + i,
              v = y + j;
            if (u < 0 || v < 0 || u >= W || v >= H) {
              touch = true;
              continue;
            }
            const z = v * W + u;
            if (ink[z] === 1) {
              ink[z] = 3;
              stack.push(z);
            }
          }
      }
      b++;
      d++;
      if (!touch && count >= 3 && b - a <= 2.2 * h && d - c <= 1.5 * h && Math.max(b - a, d - c) >= 0.16 * h) parts.push([a, b, c, d]);
    }
    if (parts.length > 1500) return; // a picture or a dirty scan
    // pieces of one symbol: ± is a plus and a dash, a tick may stand free in its box
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < parts.length && !again; i++)
        for (let j = i + 1; j < parts.length; j++) {
          const p = parts[i],
            q = parts[j],
            m = 0.14 * h;
          if (p[0] - m > q[1] || q[0] - m > p[1] || p[2] - m > q[3] || q[2] - m > p[3]) continue;
          const u = [Math.min(p[0], q[0]), Math.max(p[1], q[1]), Math.min(p[2], q[2]), Math.max(p[3], q[3])];
          parts[i] = u;
          parts.splice(j, 1);
          again = true;
          break;
        }
    }
    const wants = [];
    for (const [a, b, c, d] of parts) {
      const w = b - a,
        t = d - c;
      if (w > 2.2 * h || t > 1.5 * h) continue;
      const cy = (c + d) / 2;
      let near = -1,
        gap = 1e9;
      ext.forEach((e, i) => {
        const eh = e[3] - e[2];
        if (eh < 0.6 * h || eh > 1.7 * h || cy < e[2] + 0.05 * eh || cy > e[3] - 0.05 * eh) return;
        const q = Math.max(e[0] - b, a - e[1], 0);
        if (q < gap) {
          gap = q;
          near = i;
        }
      });
      const flat = t < 0.3 * h; // a dash needs its row: alone it may be a scratch
      if (near < 0 && (flat || Math.max(w, t) < 0.45 * h)) continue;
      const e = near >= 0 ? ext[near] : [0, 0, cy - 0.62 * h, cy + 0.62 * h],
        y0 = Math.min(e[2], c - 0.08 * h),
        y1 = Math.max(e[3], d + 0.08 * h),
        x0 = Math.max(0, a - 0.3 * h),
        x1 = Math.min(W - 1, b + 0.3 * h);
      wants.push({
        a,
        b,
        c,
        d,
        near,
        gap,
        flat,
        box: [
          [x0 / k, y0 / k],
          [x1 / k, y0 / k],
          [x1 / k, y1 / k],
          [x0 / k, y1 / k],
        ],
      });
    }
    if (!wants.length || wants.length > 400) return;
    const lines = wants.map((q) => recLine(page, q.box, 0)),
      finds = await spot(lines),
      good = wants.map((q, i) => i).filter((i) => finds[i].length === 1 && finds[i][0].p >= symSure(finds[i][0]) && finds[i][0].c !== '-');
    // a figure or a letter by itself may look like a symbol (7 and ▽, 0 and ○): the recognizers are asked too
    const said = new Map(),
      tried = good.length ? await recognize(good.map((i) => repeatLine(lines[i], 3, 0.3))) : [];
    good.forEach((i, k) => said.set(i, repeatedUnit(tried[k].text, 3)));
    wants.forEach((q, i) => {
      const other = said.get(i);
      if (
        other &&
        other[1] === 1 &&
        /^[0-9A-Za-z]$/.test(other[0]) &&
        tried[good.indexOf(i)].conf > 0.9 &&
        !(finds[i][0].p > 0.97 && /[☐☑☒✓●■▲▼→←↑↓↔]/.test(finds[i][0].c))
      )
        return;
      const f = finds[i],
        line = lines[i],
        scale = CFG.rec.height / quadSize(q.box)[1] / k,
        x0 = 0.3 * h * scale; // place of the ink in the crop
      if (f.length !== 1 || !SYM_ALONE.has(f[0].c) || f[0].p < symSure(f[0])) return;
      const e = f[0],
        w = (q.b - q.a) * scale;
      if (Math.abs(e.m - (x0 + w / 2)) > 0.35 * w + 3 || Math.abs(2 * e.h - w) > 0.5 * w + 4) return;
      if (q.flat !== (e.c === '-')) return;
      if ('+×±'.includes(e.c) && q.near < 0) return;
      if (!'●○☐☑☒✓✗-'.includes(e.c) && (q.near < 0 || q.gap > 3 * h)) return; // arrows and bullets go with a text
      const ch = symChar(e),
        beside = q.near >= 0 && q.gap < 1.3 * h,
        end = beside && q.a > ext[q.near][1] - 1 ? 1 : 0;
      if (e.c === '-') {
        // a dash fills a cell: other cells of the row left and right, or the same column above and below
        const row = ext.filter((v, j) => q.c > v[2] - 0.3 * h && q.d < v[3] + 0.3 * h),
          cx = (q.a + q.b) / 2,
          wide = q.b - q.a;
        if (
          beside ||
          wide < 0.13 * h ||
          wide > 1.2 * h ||
          !(row.some((v) => v[1] < q.a) || row.some((v) => v[0] > q.b)) ||
          !ext.some((v) => v[0] - h < cx && v[1] + h > cx && (v[3] < q.c || v[2] > q.d))
        )
          return;
      }
      if (beside) {
        // belongs to the line next to it
        const b = boxes[q.near],
          r = rec[q.near],
          bw = dist(b[0], b[1]),
          more = (end ? q.b - ext[q.near][1] : ext[q.near][0] - q.a) / k + 0.08 * med,
          ux = [(b[1][0] - b[0][0]) / bw, (b[1][1] - b[0][1]) / bw],
          total = bw + more;
        const list = (
          r.chars || Array.from(r.text).map((c, j, all) => [c, j / all.length, (j + 1) / all.length, r.conf, r.conf, 0, 0])
        ).map((c) => {
          const v = c.slice();
          v[1] = (v[1] * bw + (end ? 0 : more)) / total;
          v[2] = (v[2] * bw + (end ? 0 : more)) / total;
          return v;
        });
        const wd = (q.b - q.a) / k,
          one = end ? [ch, (total - wd - 0.08 * med) / total, 1, e.p, e.p, 0, 0] : [ch, 0, (wd + 0.08 * med) / total, e.p, e.p, 0, 0],
          space = q.gap > 0.12 * h ? [[' ', one[1], one[2], 1, 1, 0, 0]] : [];
        boxes[q.near] = end
          ? [b[0], [b[1][0] + ux[0] * more, b[1][1] + ux[1] * more], [b[2][0] + ux[0] * more, b[2][1] + ux[1] * more], b[3]]
          : [[b[0][0] - ux[0] * more, b[0][1] - ux[1] * more], b[1], b[2], [b[3][0] - ux[0] * more, b[3][1] - ux[1] * more]];
        ext[q.near] = extOf(boxes[q.near]).map((v) => v * k);
        const joined = summary(end ? list.concat(space, [one]) : [one].concat(space, list));
        joined.symbols = true;
        joined.keep = r.keep;
        rec[q.near] = joined;
        return;
      }
      boxes.push(q.box);
      ext.push(extOf(q.box).map((v) => v * k));
      const alone = summary([[ch, (0.3 * h * scale) / line.w, Math.min(1, ((0.3 * h + q.b - q.a) * scale) / line.w), e.p, e.p, 0, 0]]);
      alone.keep = alone.symbols = true;
      rec.push(alone);
    });
  }
  // _read_boxes: tall boxes are also read turned both ways; short boxes are read again repeated.
  async function readBoxesRaw(page, boxes, isCancelled) {
    const lines = boxes.map((b) => recLine(page, b, 0)),
      tall = [],
      short = [];
    boxes.forEach((b, n) => {
      const [cw, ch] = quadSize(b);
      if (ch >= 1.5 * cw) tall.push(n);
      if (cw <= CFG.rec.shortBox * ch) short.push(n);
    });
    const extra = [];
    for (const k of [1, -1]) for (const n of tall) extra.push(recLine(page, boxes[n], k));
    const res = await recognize(lines.concat(extra), isCancelled),
      out = res.slice(0, lines.length);
    await readAgain(page, boxes, out, new Set(short.concat(tall)), isCancelled);
    await readEdges(lines, out, new Set(short.concat(tall)), isCancelled);
    await readShort(lines, out, short, isCancelled);
    tall.forEach((n, j) => {
      for (const alt of [res[lines.length + j], res[lines.length + tall.length + j]])
        if (alt.conf > out[n].conf && alt.text.length > 1) out[n] = { text: alt.text, conf: alt.conf, chars: null };
    });
    return out.map(fixRo);
  }
  // Lines that still hold a doubtful character are cut out a little taller and a little tighter and read again.
  async function readAgain(page, boxes, out, skip, isCancelled) {
    const doubt = out
      .map((r, n) => n)
      .filter(
        (n) =>
          !skip.has(n) &&
          out[n].chars &&
          out[n].chars.length > 1 &&
          (out[n].chars.some((c) => c[4] < CFG.lex.again) || /[ก-๎][A-Za-z$#&]|[A-Za-z$#&][ก-๎]/.test(out[n].text)),
      );
    if (!doubt.length) return;
    const cuts = [0.09, -0.07],
      lines = [];
    const grow = (b, f) => {
      const v = [(b[3][0] - b[0][0]) * f, (b[3][1] - b[0][1]) * f];
      return [
        [b[0][0] - v[0], b[0][1] - v[1]],
        [b[1][0] - v[0], b[1][1] - v[1]],
        [b[2][0] + v[0], b[2][1] + v[1]],
        [b[3][0] + v[0], b[3][1] + v[1]],
      ];
    };
    for (const n of doubt) for (const f of cuts) lines.push(recLine(page, grow(boxes[n], f), 0));
    const res = await recognize(lines, isCancelled);
    doubt.forEach((n, k) => {
      for (let j = 0; j < cuts.length; j++) {
        const r = res[k * cuts.length + j];
        if (score(r) > score(out[n]) + 0.1) out[n] = r;
      }
    });
  }
  // split_one: cut a line box at blank stretches >= splitGap x its height.
  function splitOne(page, b) {
    const ratio = CFG.det.splitGap,
      [w, h] = quadSize(b);
    if (w < 4 * h || h < 4) return [b];
    const g = flatten(warp(page, b, w, h, w, h), w, h),
      ink = new Uint8Array(w);
    for (let x = 0; x < w; x++)
      for (let y = 0; y < h; y++)
        if (g[y * w + x] < 128) {
          ink[x] = 1;
          break;
        }
    const segs = [];
    let start = -1,
      blank = 0;
    for (let x = 0; x < w; x++) {
      if (ink[x]) {
        if (start < 0) start = x;
        else if (blank >= ratio * h) {
          segs.push([start, x - blank]);
          start = x;
        }
        blank = 0;
      } else if (start >= 0) blank++;
    }
    if (start >= 0) segs.push([start, w - blank]);
    if (!segs.length || (segs.length === 1 && segs[0][0] < ratio * h && w - segs[0][1] < ratio * h)) return [b];
    const top = [b[1][0] - b[0][0], b[1][1] - b[0][1]],
      bot = [b[2][0] - b[3][0], b[2][1] - b[3][1]],
      pad = 0.15 * h;
    return segs.map(([x0, x1]) => {
      const t0 = Math.max(0, (x0 - pad) / w),
        t1 = Math.min(1, (x1 + pad) / w);
      return [
        [b[0][0] + t0 * top[0], b[0][1] + t0 * top[1]],
        [b[0][0] + t1 * top[0], b[0][1] + t1 * top[1]],
        [b[3][0] + t1 * bot[0], b[3][1] + t1 * bot[1]],
        [b[3][0] + t0 * bot[0], b[3][1] + t0 * bot[1]],
      ];
    });
  }
  // judge9: ๕ that old typefaces' ๙ is read as; a 48x80 window around each one.
  async function ninePass(page, boxes, rec, skip) {
    const at = [],
      wins = [];
    rec.forEach((r, i) => {
      if (skip.has(i) || !r.chars || r.text.indexOf('๕') < 0) return;
      const [w, h] = quadSize(boxes[i]);
      if (h >= 1.5 * w) return;
      const q = boxes[i],
        ux = [(q[1][0] - q[0][0]) / w, (q[1][1] - q[0][1]) / w],
        vy = [(q[3][0] - q[0][0]) / h, (q[3][1] - q[0][1]) / h];
      const n = Math.max(1, Math.min(4, Math.round(h / 48)));
      r.chars.forEach((c, k) => {
        if (c[0] !== '๕') return;
        const a = Math.round(((c[1] + c[2]) / 2) * w - h),
          win = new Float32Array(48 * 80);
        for (let v = 0; v < 48; v++)
          for (let u = 8; u < 88; u++) {
            let acc = 0;
            for (let j = 0; j < n; j++)
              for (let i2 = 0; i2 < n; i2++) {
                const cx = Math.min(Math.max(a + (u + (i2 + 0.5) / n) * ((2 * h) / 96) - 0.5, 0), w - 1);
                const cy = Math.min(Math.max((v + (j + 0.5) / n) * (h / 48) - 0.5, 0), h - 1);
                acc += sample(page, q[0][0] + cx * ux[0] + cy * vy[0], q[0][1] + cx * ux[1] + cy * vy[1]);
              }
            win[v * 80 + (u - 8)] = Math.round(acc / (n * n)) / 127.5 - 1;
          }
        at.push([i, k]);
        wins.push(win);
      });
    });
    for (let b = 0; b < at.length; b += 64) {
      const part = wins.slice(b, b + 64),
        x = new Float32Array(part.length * 48 * 80);
      part.forEach((wv, n) => x.set(wv, n * 48 * 80));
      const out = await run('judge9', x, [part.length, 1, 48, 80]);
      at.slice(b, b + 64).forEach(([i, k], n) => {
        if (out.data[n] >= CFG.judge9) {
          rec[i].chars[k] = ['๙'].concat(rec[i].chars[k].slice(1));
          rec[i].text = rec[i].chars.map((c) => c[0]).join('');
        }
      });
    }
  }

  // ---------- C G E and V W ----------
  // The recognizers see a line squeezed to 48 rows, where the bar of a G or the middle of a W is a pixel or two, and no
  // dictionary helps in a code such as GCE-40W. A small network trained for this app looks at each of these letters by
  // itself, cut out of the page as a piece of ink, and says which of them it is, or that it is none of them.
  const ABC = {
    net: OCR_LETTER_MODEL,
    classes: ['', 'C', 'G', 'E', 'e', 'V', 'W'],
    height: 64, // rows of the line image the letters are cut from
    side: 32, // the network's input
    fill: 28, // the longer side of a letter in it
    cut: 150, // darker than this is ink
    min: 0.8, // the judge must be this certain to overrule the recognizers
    gain: 2.2, // and by this much more certain (log) than of their letter; the surer they are, the more it takes
    cutMin: 0.95, // the same for a letter cut from its neighbours: part of it may be gone
    cutGain: 3.5,
    join: 0.95, // VV -> W
    veto: 0.9, // a letter this certain is no symbol
    doubt: 0.6, // from here on the letter is at least offered for checking
  };
  const ABC_GROUP = { C: 'CGEe', G: 'CGEe', E: 'CGEe', c: 'CGEe', e: 'CGEe', V: 'VW', W: 'VW', v: 'VW', w: 'VW' };
  // The letter to write for a shape: C, V and W look the same in both cases, so the case that was read stays.
  const abcChar = (shape, was) => ('CVW'.includes(shape) && was === was.toLowerCase() ? shape.toLowerCase() : shape);
  // The pieces of ink (8-connected) of a line image that are the size of a letter: { ids, x0, x1, y0, y1 }, ends included.
  // What broke off a letter (the bar of a G, an arm of an E) stands within its width and goes with it.
  function inkPieces(g, w, h) {
    const id = new Int32Array(w * h),
      stack = [],
      all = [],
      list = [];
    for (let i = 0; i < id.length; i++) {
      if (id[i] || g[i] >= ABC.cut) continue;
      const n = all.length + 1,
        p = { ids: [n], x0: w, x1: 0, y0: h, y1: 0, n: 0 };
      all.push(p);
      id[i] = n;
      stack.push(i);
      while (stack.length) {
        const k = stack.pop(),
          x = k % w,
          y = (k - x) / w;
        p.n++;
        if (x < p.x0) p.x0 = x;
        if (x > p.x1) p.x1 = x;
        if (y < p.y0) p.y0 = y;
        if (y > p.y1) p.y1 = y;
        for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
          for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
            const o = v * w + u;
            if (!id[o] && g[o] < ABC.cut) {
              id[o] = n;
              stack.push(o);
            }
          }
      }
    }
    all.sort((p, q) => q.n - p.n);
    for (const p of all) {
      const c = (p.x0 + p.x1) / 2,
        q = list.find(({ box: [a, b, t, d] }) => {
          const slack = 0.35 * (d - t);
          return c >= a - 1 && c <= b + 1 && p.x1 - p.x0 <= 1.1 * (b - a) && p.y0 >= t - slack && p.y1 <= d + slack;
        });
      if (!q) {
        if (p.y1 - p.y0 >= 13 && p.x1 - p.x0 >= 4) list.push({ ...p, box: [p.x0, p.x1, p.y0, p.y1] });
      } else if (p.n >= Math.max(6, 0.03 * q.n)) {
        q.ids.push(...p.ids);
        q.x0 = Math.min(q.x0, p.x0);
        q.x1 = Math.max(q.x1, p.x1);
        q.y0 = Math.min(q.y0, p.y0);
        q.y1 = Math.max(q.y1, p.y1);
      }
    }
    return { id, list };
  }
  // Letters that touch are one piece of ink. It is cut along the lightest way from top to bottom between their places (at).
  function slicePiece({ g, id, w }, p, at) {
    const rows = p.y1 - p.y0 + 1,
      cuts = [];
    for (let i = 0; i + 1 < at.length; i++) {
      const m = (at[i] + at[i + 1]) / 2,
        r = Math.max(3, Math.min(12, 0.45 * (at[i + 1] - at[i]))),
        lo = Math.max(p.x0, Math.ceil(m - r)),
        n = Math.min(p.x1, Math.floor(m + r)) - lo + 1;
      if (n < 2) return null;
      const sum = new Float32Array(rows * n),
        from = new Int8Array(rows * n);
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < n; x++) {
          let best = 0;
          if (y) {
            const up = (y - 1) * n + x;
            best = sum[up];
            if (x && sum[up - 1] + 0.02 < best) {
              best = sum[up - 1] + 0.02;
              from[y * n + x] = -1;
            }
            if (x + 1 < n && sum[up + 1] + 0.02 < best) {
              best = sum[up + 1] + 0.02;
              from[y * n + x] = 1;
            }
          }
          sum[y * n + x] = best + (255 - g[(p.y0 + y) * w + lo + x]) / 255 + 0.004 * Math.abs(lo + x - m);
        }
      let x = 0;
      for (let k = 1; k < n; k++) if (sum[(rows - 1) * n + k] < sum[(rows - 1) * n + x]) x = k;
      const cut = new Int32Array(rows);
      for (let y = rows - 1; y >= 0; y--) {
        cut[y] = lo + x;
        x += from[y * n + x];
      }
      cuts.push(cut);
    }
    const mine = new Set(p.ids),
      base = id.reduce((a, v) => Math.max(a, v), 0) + 1,
      out = at.map((v, i) => ({ ids: [base + i], x0: w, x1: 0, y0: p.y1, y1: 0, sliced: true }));
    for (let y = 0; y < rows; y++)
      for (let x = p.x0; x <= p.x1; x++) {
        const o = (p.y0 + y) * w + x;
        if (!mine.has(id[o])) continue;
        let k = 0;
        while (k < cuts.length && x > cuts[k][y]) k++;
        if (k < cuts.length && x === cuts[k][y]) {
          id[o] = 0;
          continue;
        }
        const q = out[k];
        id[o] = q.ids[0];
        q.x0 = Math.min(q.x0, x);
        q.x1 = Math.max(q.x1, x);
        q.y0 = Math.min(q.y0, p.y0 + y);
        q.y1 = Math.max(q.y1, p.y0 + y);
      }
    return out.filter((q) => q.y1 - q.y0 >= 13 && q.x1 - q.x0 >= 4);
  }
  // One piece of ink, without its neighbours, in the middle of a side x side image: 0 = paper, 1 = ink.
  function pieceImage({ g, id, w, h }, p) {
    const x0 = Math.max(0, p.x0 - 1),
      y0 = Math.max(0, p.y0 - 1),
      gw = Math.min(w - 1, p.x1 + 1) - x0 + 1,
      gh = Math.min(h - 1, p.y1 + 1) - y0 + 1,
      cut = new Float32Array(gw * gh),
      mine = (x, y) => x >= x0 && y >= y0 && x < x0 + gw && y < y0 + gh && p.ids.includes(id[y * w + x]);
    for (let y = y0; y < y0 + gh; y++)
      for (let x = x0; x < x0 + gw; x++) {
        let near = mine(x, y);
        if (!near && !id[y * w + x]) for (let k = 0; k < 9 && !near; k++) near = mine(x + (k % 3) - 1, y + Math.floor(k / 3) - 1);
        if (near) cut[(y - y0) * gw + x - x0] = 255 - g[y * w + x];
      }
    const px = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : cut[y * gw + x]),
      S = ABC.side,
      k = ABC.fill / Math.max(gw, gh),
      n = Math.max(1, Math.min(4, Math.round(1 / k))),
      out = new Float32Array(S * S);
    for (let v = 0; v < S; v++)
      for (let u = 0; u < S; u++) {
        let sum = 0;
        for (let j = 0; j < n; j++)
          for (let i = 0; i < n; i++) {
            const x = (u + (i + 0.5) / n - S / 2) / k + gw / 2 - 0.5,
              y = (v + (j + 0.5) / n - S / 2) / k + gh / 2 - 0.5,
              a = Math.floor(x),
              b = Math.floor(y),
              fx = x - a,
              fy = y - b;
            sum += (px(a, b) * (1 - fx) + px(a + 1, b) * fx) * (1 - fy) + (px(a, b + 1) * (1 - fx) + px(a + 1, b + 1) * fx) * fy;
          }
        out[v * S + u] = sum / (n * n * 255);
      }
    return out;
  }
  // The ink of a line box, cut a little larger than the box: boxes stand tight around capitals and may cut through a letter
  // at their end. Where much of the ink still runs into the edge above or below, more is taken. x() takes a place in the box (0..1) to a column of the image, back() takes it back; whole() is false for
  // ink that runs into the edge.
  function inkLine(page, b) {
    let ink = null;
    for (const fy of [0.15, 0.4]) {
      ink = inkFrame(page, b, fy);
      if (ink.list.filter((p) => p.y0 === 0 || p.y1 === ink.h - 1).length <= 0.2 * ink.list.length) break;
    }
    return ink;
  }
  function inkFrame(page, b, fy) {
    const [cw, ch] = quadSize(b),
      fx = (0.3 * ch) / cw,
      h = ABC.height,
      w = Math.ceil((h * cw * (1 + 2 * fx)) / (ch * (1 + 2 * fy))),
      // the corner p, moved away from its neighbours along the line (q) and across it (r)
      out = (p, q, r) => [0, 1].map((k) => p[k] - (q[k] - p[k]) * fx - (r[k] - p[k]) * fy),
      quad = [out(b[0], b[1], b[3]), out(b[1], b[0], b[2]), out(b[2], b[3], b[1]), out(b[3], b[2], b[0])],
      g = flatten(warp(page, quad, w, h, cw * (1 + 2 * fx), ch * (1 + 2 * fy)), w, h),
      { id, list } = inkPieces(g, w, h),
      edge = (h * fy) / (1 + 2 * fy);
    return {
      g,
      w,
      h,
      id,
      list: list.filter((p) => p.y0 + p.y1 > 2 * edge && p.y0 + p.y1 < 2 * (h - edge)), // not the lines above and below
      x: (v) => ((v + fx) / (1 + 2 * fx)) * w,
      back: (x) => Math.min(1, Math.max(0, (x / w) * (1 + 2 * fx) - fx)),
      whole: (p) => p.x0 > 0 && p.y0 > 0 && p.x1 < w - 1 && p.y1 < h - 1,
    };
  }
  // The judge's opinion of each image: a probability for every class.
  async function judgeLetters(images) {
    const S = ABC.side,
      N = ABC.classes.length,
      res = [];
    for (let b = 0; b < images.length; b += 128) {
      const part = images.slice(b, b + 128),
        x = new Float32Array(part.length * S * S);
      part.forEach((im, n) => x.set(im, n * S * S));
      const { data } = await run('letters', x, [part.length, 1, S, S]);
      part.forEach((im, n) => res.push((shape) => data[n * N + ABC.classes.indexOf(shape)]));
    }
    return res;
  }
  // Which piece of ink each character stands for: the two must be nearest to each other. `at` holds the characters'
  // columns; the recognizers speak up a little late, by how much is taken from the line itself. Where several characters
  // fall on one piece it is cut between them first, unless they are a W read as two V or ink beside it was left over.
  function pairUp(ink, at, text) {
    let list = ink.list,
      mid;
    const see = (l) => {
        list = l;
        mid = l.map((p) => (p.x0 + p.x1) / 2);
      },
      nearest = (v, all) => {
        let k = -1;
        for (let i = 0; i < all.length; i++) if (k < 0 || Math.abs(all[i] - v) < Math.abs(all[k] - v)) k = i;
        return k;
      },
      pairs = (late) => {
        const x = at.map((v) => v - late);
        return x.map((v) => {
          const j = nearest(v, mid);
          return j >= 0 && Math.abs(v - mid[j]) <= (list[j].x1 - list[j].x0) / 2 + 6 ? { j, own: nearest(mid[j], x) } : null;
        });
      };
    see(list.slice().sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1));
    let late = 5;
    const off = [];
    pairs(late).forEach((q, i) => {
      if (q && q.own === i) off.push(at[i] - mid[q.j]);
    });
    if (off.length >= 4) late = Math.min(16, Math.max(-4, medianOf(off)));
    const on = list.map((p) => at.map((v, i) => i).filter((i) => at[i] - late >= p.x0 - 1 && at[i] - late <= p.x1 + 1));
    see(
      [].concat(
        ...list.map((p, j) => {
          const n = on[j].length,
            spare = (k) => list[k] && !on[k].length;
          if (n < 2 || n > 7 || spare(j - 1) || spare(j + 1) || /^(VV|vv)$/.test(on[j].map((i) => text[i]).join(''))) return [p];
          return (
            slicePiece(
              ink,
              p,
              on[j].map((i) => at[i] - late),
            ) || [p]
          );
        }),
      ),
    );
    return { list, pairs: pairs(late) };
  }
  // Takes out the finds of the symbol network that lie on one of these letters (a C is no ○, an E no ☐, the round side of
  // a G no bracket) and tells which lines had any.
  async function dropLetterFinds(page, boxes, finds) {
    const hit = new Set();
    if (!models.letters) return hit;
    const jobs = [],
      images = [];
    finds.forEach((list, k) => {
      if (!list.length) return;
      const ink = inkLine(page, boxes[k]),
        w = (CFG.rec.height * quadSize(boxes[k])[0]) / quadSize(boxes[k])[1];
      for (const e of list) {
        const a = ink.x((e.m - e.h) / w),
          b = ink.x((e.m + e.h) / w),
          p = ink.list.find((q) => Math.min(q.x1 + 1, b) - Math.max(q.x0, a) >= 0.6 * (b - a));
        if (!p || !ink.whole(p)) continue;
        jobs.push([k, e]);
        images.push(pieceImage(ink, p));
      }
    });
    (await judgeLetters(images)).forEach((p, n) => {
      const [k, e] = jobs[n];
      if (!ABC.classes.some((c) => c && p(c) >= ABC.veto)) return;
      finds[k] = finds[k].filter((f) => f !== e);
      hit.add(k);
    });
    return hit;
  }
  async function letterPass(page, boxes, rec, skip) {
    if (!models.letters) return;
    const jobs = [],
      images = [];
    for (let i = 0; i < rec.length; i++) {
      const r = rec[i];
      if (skip.has(i) || !/[CGEVWcevw]/.test(r.text)) continue;
      const [cw, ch] = quadSize(boxes[i]),
        letters = Array.from(r.text.replace(/ /g, ''));
      if (ch < 6 || (ch >= 1.5 * cw && letters.length > 1)) continue;
      const ink = inkLine(page, boxes[i]);
      let list = ink.list,
        chars = r.chars && r.chars.filter((c) => c[0] !== ' '),
        pairs;
      if (!list.length) continue;
      if (chars)
        ({ list, pairs } = pairUp(
          ink,
          chars.map((c) => ink.x((c[1] + c[2]) / 2)),
          chars.map((c) => c[0]),
        ));
      else {
        // a reading without places: only where every character has its own piece of ink
        if (list.length !== letters.length || r.text !== letters.join('')) continue;
        list.sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1);
        chars = r.chars = letters.map((c, k) => [c, ink.back(list[k].x0), ink.back(list[k].x1 + 1), r.conf, r.conf, 0, 0]);
        pairs = chars.map((c, k) => ({ j: k, own: k }));
      }
      const thai = (c) => c && isThai(c[0]);
      chars.forEach((c, k) => {
        const q = pairs[k],
          next = pairs[k + 1];
        if (!q || !ABC_GROUP[c[0]] || !ink.whole(list[q.j]) || thai(chars[k - 1]) || thai(chars[k + 1])) return;
        const twin = /^[Vv]$/.test(c[0]) && next && next.j === q.j && chars[k + 1][0] === c[0] && (q.own === k || q.own === k + 1);
        if (q.own !== k && !twin) return;
        jobs.push({ r, c, twin: twin ? chars[k + 1] : null, sliced: list[q.j].sliced });
        images.push(pieceImage(ink, list[q.j]));
      });
    }
    const touched = new Set();
    (await judgeLetters(images)).forEach((p, n) => {
      const { r, c, twin, sliced } = jobs[n],
        was = c[0] === 'e' ? 'e' : c[0].toUpperCase(),
        sure = c[4] == null ? c[3] : c[4],
        top = Array.from(ABC_GROUP[c[0]]).reduce((a, s) => (p(s) > p(a) ? s : a));
      if (twin) {
        // one W read as two V
        if (top !== 'W' || p('W') < ABC.join || !r.chars.includes(twin)) return;
        c[2] = twin[2];
        c[6] = twin[6];
        r.chars.splice(r.chars.indexOf(twin), 1);
      } else if (top === was) return;
      else if (
        p(top) < (sliced ? ABC.cutMin : ABC.min) ||
        Math.log(p(top) / Math.max(p(was), 1e-6)) + 0.5 * Math.log((1.002 - sure) / Math.max(sure, 0.01)) < (sliced ? ABC.cutGain : ABC.gain)
      ) {
        if (p(top) >= ABC.doubt) c[4] = Math.min(sure, CFG.review - 0.01);
        return;
      }
      c[0] = abcChar(top, c[0]);
      c[3] = c[4] = p(top);
      touched.add(r);
    });
    for (const r of touched) r.text = r.chars.map((c) => c[0]).join('');
  }

  // ---------- text ----------
  const PUA = {
    0xf700: 0x0e10,
    0xf701: 0x0e34,
    0xf702: 0x0e35,
    0xf703: 0x0e36,
    0xf704: 0x0e37,
    0xf705: 0x0e48,
    0xf706: 0x0e49,
    0xf707: 0x0e4a,
    0xf708: 0x0e4b,
    0xf709: 0x0e4c,
    0xf70a: 0x0e48,
    0xf70b: 0x0e49,
    0xf70c: 0x0e4a,
    0xf70d: 0x0e4b,
    0xf70e: 0x0e4c,
    0xf70f: 0x0e0d,
    0xf710: 0x0e31,
    0xf711: 0x0e4d,
    0xf712: 0x0e47,
    0xf713: 0x0e48,
    0xf714: 0x0e49,
    0xf715: 0x0e4a,
    0xf716: 0x0e4b,
    0xf717: 0x0e4c,
    0xf718: 0x0e38,
    0xf719: 0x0e39,
    0xf71a: 0x0e3a,
  };
  const VOWEL_MARKS = 'ัิีึืฺุู็',
    TONE_MARKS = '่้๊๋์๎',
    MARK_RUN = /[ัิีึืฺุู็่้๊๋์๎ํ]{2,}/g;
  // thai_norm.canonical
  function canonical(text) {
    let t = '';
    for (const ch of String(text || '')) {
      const cp = ch.codePointAt(0);
      if (PUA[cp]) t += String.fromCodePoint(PUA[cp]);
      else if ('​‌‍⁠­﻿'.includes(ch)) continue;
      else if (cp === 0xa0) t += ' ';
      else t += ch;
    }
    t = t.normalize('NFC').replace(MARK_RUN, (run) => {
      const out = [];
      for (const ch of Array.from(run).sort((a, b) => rank(a) - rank(b))) if (!out.length || out[out.length - 1] !== ch) out.push(ch);
      return out.join('');
    });
    t = t
      .replace(/([่-๋]?)ํ([่-๋]?)า/g, (m, a, b) => a + b + 'ำ')
      .replace(/เเ/g, 'แ')
      .replace(/ำำ/g, 'ำ');
    return t
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.replace(/[ \t\f\v]+/g, ' ').trim())
      .join('\n')
      .trim();
  }
  function rank(c) {
    return VOWEL_MARKS.includes(c) ? 0 : TONE_MARKS.includes(c) ? 1 : 2;
  }
  function fixScripts(text) {
    return text.replace(/(?<![A-Za-z])[Ww](?=\.?[ก-ฮเ-ไ])/g, 'พ').replace(/(?<=[๐-๙])[Oo0]|[Oo0](?=[๐-๙])/g, '๐');
  }
  // Digits decide: 15,0O0.O0 -> 15,000.00, 38OV -> 380V, PO.10 -> P0.10 (not NO.1, not H2O); S inside a Thai word is ร.
  function fixDigits(text) {
    return text
      .replace(/\S+/g, (tok) => {
        if (/^[(]?[0-9Oo.,:%/-]+[)]?$/.test(tok) && /[0-9]/.test(tok)) return tok.replace(/[Oo]/g, '0');
        return tok
          .replace(/(?<=[0-9])O+(?![a-z])/g, (m, at) => (/H2$/.test(tok.slice(0, at)) ? m : '0'.repeat(m.length)))
          .replace(/(?<!N)O(?=\.[0-9])/g, '0');
      })
      .replace(/(?<=[ก-๎])S(?![A-Za-z0-9-])/g, 'ร')
      .replace(/S(?=[ัิ-ฺ็-๎])/g, 'ร')
      .replace(/(^|\s|[+-])OV(?![A-Za-z0-9])/g, '$10V')
      .replace(/([0-9]\s?[mc]m)(?:["'?]|2(?![0-9]))/g, '$1²');
  }
  const DECIMAL_COMMA = /(?<![0-9๐-๙.,])([0-9๐-๙]{1,3}(?:,[0-9๐-๙]{3})*),([0-9๐-๙]{2})(?![0-9๐-๙.,])/g;
  function finish(text) {
    let t = fixDigits(fixScripts(canonical(text)));
    if (CFG.decimalComma) t = t.replace(DECIMAL_COMMA, '$1.$2');
    t = t
      .replace(/[–—]>/g, '-->')
      .replace(/<[–—]/g, '<--')
      .replace(/(?<![0-9.,])0(?=₂)/g, 'O')
      .replace(/(?<=\bH₂)0(?![0-9])/g, 'O');
    return t;
  }
  const isThai = (ch) => ch >= '฀' && ch <= '๿',
    isCons = (ch) => ch >= 'ก' && ch <= 'ฮ';
  const MARKS = new Set('ัิีึืฺุู็่้๊๋์ํ๎');
  const LEADING = new Set('เแโใไ');
  function invalidShare(text) {
    let thai = 0,
      bad = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (!isThai(ch)) continue;
      thai++;
      const prev = i ? text[i - 1] : ' ';
      if (MARKS.has(ch) && !(isCons(prev) || (MARKS.has(prev) && i >= 2 && isCons(text[i - 2])))) bad++;
      else if (LEADING.has(ch) && !(i + 1 < text.length && isCons(text[i + 1]))) bad++;
    }
    return thai ? bad / thai : 0;
  }
  function dropReason(text, conf, hratio) {
    const rc = CFG.rec;
    if (!text) return 'empty';
    if (conf < rc.dropBelow) return 'low_confidence';
    const bare = text.replace(/ /g, '');
    let short = rc.minChars;
    const cls = rc.minCharsLatin ? /^[0-9๐-๙A-Za-z]+$/ : /^[0-9๐-๙]+$/;
    if (bare && cls.test(bare) && hratio >= rc.minCharsDigitsHeight) short = rc.minCharsDigits;
    if (Array.from(bare).length < short) return 'too_short';
    if (conf < rc.junkBelow && invalidShare(text) > rc.junkInvalid) return 'invalid_thai';
    return null;
  }
  // _fragments: tiny pieces (stacked marks, tails) of a neighbouring line.
  function fragments(boxes, rec) {
    const out = new Set();
    if (boxes.length < 3) return out;
    const hs = boxes.map((b) => dist(b[0], b[3])),
      hmed = lineHeight(boxes);
    const ext = boxes.map((b) => [
      Math.min(...b.map((p) => p[0])),
      Math.max(...b.map((p) => p[0])),
      Math.min(...b.map((p) => p[1])),
      Math.max(...b.map((p) => p[1])),
    ]);
    boxes.forEach((b, i) => {
      if (rec[i].keep || hs[i] >= 0.35 * hmed || rec[i].text.replace(/ /g, '').length > 3) return;
      const [x0, x1, y0, y1] = ext[i];
      for (let j = 0; j < boxes.length; j++) {
        if (j === i || hs[j] < 0.6 * hmed) continue;
        const e = ext[j];
        if (e[0] <= x1 && x0 <= e[1] && Math.min(Math.abs(y0 - e[3]), Math.abs(e[2] - y1)) <= 0.5 * hmed) {
          out.add(i);
          break;
        }
      }
    });
    return out;
  }
  // ---------- reading order ----------
  const extOf = (pts) => [
    Math.min(...pts.map((q) => q[0])),
    Math.max(...pts.map((q) => q[0])),
    Math.min(...pts.map((q) => q[1])),
    Math.max(...pts.map((q) => q[1])),
  ];
  const median = (arr) => medianOf(arr);
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  // _gaps: empty bands between intervals, at least minGap wide.
  function gaps(iv, minGap) {
    if (!iv.length) return [];
    iv = iv.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const out = [];
    let reach = iv[0][1];
    for (let k = 1; k < iv.length; k++) {
      const [lo, hi] = iv[k];
      if (lo - reach >= minGap) out.push([reach, lo]);
      reach = Math.max(reach, hi);
    }
    return out;
  }
  const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
  function enumOf(text) {
    const m = /^\s*\(?([0-9๐-๙]{1,4})\s*[.)]/.exec(text);
    return m
      ? parseInt(
          m[1].replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d))),
          10,
        )
      : null;
  }
  const cyOf = (e) => (e[2] + e[3]) / 2;
  function numberedAcross(lcol, rcol, ext, hmed, texts) {
    if (!texts) return false;
    let pairs = 0;
    for (const i of lcol) {
      const a = enumOf(texts[i]);
      if (a === null) continue;
      const cy = cyOf(ext[i]);
      if (rcol.some((j) => enumOf(texts[j]) === a + 1 && Math.abs(cyOf(ext[j]) - cy) <= 0.5 * hmed)) pairs++;
    }
    return pairs >= 0.5 * Math.min(lcol.length, rcol.length);
  }
  function startRep(lines) {
    const st = lines
      .filter((x) => x.trim())
      .map((x) =>
        x
          .trim()
          .replace(/[0-9๐-๙]+/g, 'D')
          .slice(0, 3),
      );
    if (!st.length) return 0;
    const counts = {};
    for (const x of st) counts[x] = (counts[x] || 0) + 1;
    return (
      Object.values(counts)
        .sort((p, q) => q - p)
        .slice(0, 2)
        .reduce((s, v) => s + v, 0) / st.length
    );
  }
  // _list_pair: the two sides of a gap are the columns of a list (read row by row), not prose columns.
  function listPair(lcol, rcol, ext, hmed, texts) {
    const r = CFG.cols;
    if (!(r.listRep || r.listFacing || r.listEnum) || !lcol.length || !rcol.length) return false;
    if (r.listRep && texts && mean([lcol, rcol].map((col) => startRep(col.map((i) => texts[i])))) >= r.listRep) return true;
    const [small, other] = lcol.length <= rcol.length ? [lcol, rcol] : [rcol, lcol];
    const cy = other.map((j) => cyOf(ext[j]));
    const face = mean(small.map((i) => (cy.some((c) => Math.abs(cyOf(ext[i]) - c) <= 0.5 * hmed) ? 1 : 0)));
    const wide = Math.max(...[lcol, rcol].map((col) => median(col.map((i) => ext[i][1] - ext[i][0])))) / hmed;
    if (r.listFacing && face >= r.listFacing && wide < r.listMaxW) return true;
    if (r.listEnum && texts && face >= 0.6) return mean(lcol.map((i) => (enumOf(texts[i]) !== null ? 1 : 0))) >= r.listEnum;
    return false;
  }
  // _prose: a column of wrapped text (enough lines, long for their height, mostly full width, few digits, no repeats).
  function prose(col, ext, hmed, texts) {
    if (col.length < 12) return false;
    const widths = col.map((i) => ext[i][1] - ext[i][0]);
    const span = Math.max(...col.map((i) => ext[i][1])) - Math.min(...col.map((i) => ext[i][0]));
    if (median(widths) < 7 * hmed || mean(widths.map((w) => (w >= 0.75 * span ? 1 : 0))) < 0.35) return false;
    if (texts) {
      const cs = Array.from(col.map((i) => texts[i]).join('')).filter((c) => !/\s/.test(c));
      if (cs.length && cs.filter((c) => /[0-9๐-๙]/.test(c)).length > 0.3 * cs.length) return false;
      if (new Set(col.map((i) => texts[i].trim())).size < 0.8 * col.length) return false;
    }
    return true;
  }
  function nextTo(side, ext, hmed, gutterOnRight) {
    if (!side.length) return side;
    const g = gaps(
      side.map((i) => [ext[i][0], ext[i][1]]),
      0.8 * hmed,
    );
    if (!g.length) return side;
    return gutterOnRight ? side.filter((i) => ext[i][0] >= g[g.length - 1][1]) : side.filter((i) => ext[i][1] <= g[0][0]);
  }
  const columnPair = (lcol, rcol, ext, hmed, texts) =>
    prose(lcol, ext, hmed, texts) &&
    prose(rcol, ext, hmed, texts) &&
    !numberedAcross(lcol, rcol, ext, hmed, texts) &&
    !listPair(lcol, rcol, ext, hmed, texts);
  // _blocks: recursive XY-cut; a vertical cut only between two prose columns, else the widest horizontal gap.
  function blocks(idx, ext, hmed, texts, depth) {
    if (idx.length < 6 || depth > 12) return [idx];
    const cuts = [];
    for (const [g0, g1] of gaps(
      idx.map((i) => [ext[i][0], ext[i][1]]),
      0.8 * hmed,
    )) {
      const left = idx.filter((i) => ext[i][1] <= g0),
        right = idx.filter((i) => ext[i][0] >= g1);
      if (columnPair(nextTo(left, ext, hmed, true), nextTo(right, ext, hmed, false), ext, hmed, texts)) cuts.push([g1 - g0, left, right]);
    }
    if (cuts.length) {
      const [, left, right] = cuts.reduce((p, q) => (q[0] > p[0] ? q : p));
      return blocks(left, ext, hmed, texts, depth + 1).concat(blocks(right, ext, hmed, texts, depth + 1));
    }
    const hg = gaps(
      idx.map((i) => [ext[i][2], ext[i][3]]),
      0.8 * hmed,
    );
    if (!hg.length) return bandedColumns(idx, ext, hmed, texts, depth) || [idx];
    const [g0, g1] = hg.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p));
    return blocks(
      idx.filter((i) => ext[i][3] <= g0),
      ext,
      hmed,
      texts,
      depth + 1,
    ).concat(
      blocks(
        idx.filter((i) => ext[i][2] >= g1),
        ext,
        hmed,
        texts,
        depth + 1,
      ),
    );
  }
  // _banded_columns: prose columns crossed by a few full-width lines (a title, a heading, a footer).
  function bandedColumns(idx, ext, hmed, texts, depth) {
    const x0 = Math.min(...idx.map((i) => ext[i][0])),
      x1 = Math.max(...idx.map((i) => ext[i][1]));
    const wide = idx.filter((i) => ext[i][1] - ext[i][0] >= 0.55 * (x1 - x0));
    if (wide.length > 0.15 * idx.length) return null;
    const wideSet = new Set(wide),
      rest = idx.filter((i) => !wideSet.has(i));
    if (rest.length < 24) return null;
    const lo = Math.trunc(x0 + 0.15 * (x1 - x0)),
      n = Math.trunc(0.7 * (x1 - x0)) + 1,
      cover = new Int32Array(n);
    for (const i of rest) {
      const a = Math.max(0, Math.trunc(ext[i][0]) - lo),
        b = Math.min(n, Math.ceil(ext[i][1]) - lo);
      for (let x = a; x < b; x++) cover[x]++;
    }
    const limit = Math.max(1, Math.trunc(0.03 * rest.length)),
      runs = [];
    let s = -1;
    for (let x = 0; x <= n; x++) {
      const f = x < n && cover[x] <= limit;
      if (f && s < 0) s = x;
      else if (!f && s >= 0) {
        if (x - s >= 0.4 * hmed) runs.push([lo + s, lo + x]);
        s = -1;
      }
    }
    let best = null;
    runs.forEach(([g0, g1], k) => {
      const left = rest.filter((i) => ext[i][1] <= g0),
        right = rest.filter((i) => ext[i][0] >= g1);
      const lcol = left.filter((i) => k === 0 || ext[i][0] >= runs[k - 1][1]);
      const rcol = right.filter((i) => k === runs.length - 1 || ext[i][1] <= runs[k + 1][0]);
      if (columnPair(lcol, rcol, ext, hmed, texts) && (!best || g1 - g0 > best[0])) best = [g1 - g0, g0, g1];
    });
    if (!best) return null;
    const [, g0, g1] = best;
    const mid = rest.filter((i) => ext[i][0] < g0 && ext[i][1] > g1),
      midSet = new Set(mid);
    const cy = (i) => cyOf(ext[i]),
      cx = (i) => (ext[i][0] + ext[i][1]) / 2;
    const seps = wide.concat(mid).sort((p, q) => cy(p) - cy(q)),
      out = [];
    for (let b = 0; b <= seps.length; b++) {
      const blo = b ? cy(seps[b - 1]) : -Infinity,
        bhi = b < seps.length ? cy(seps[b]) : Infinity;
      const band = rest.filter((i) => !midSet.has(i) && blo < cy(i) && cy(i) <= bhi);
      for (const side of [band.filter((i) => cx(i) < (g0 + g1) / 2), band.filter((i) => cx(i) >= (g0 + g1) / 2)])
        if (side.length) out.push(...blocks(side, ext, hmed, texts, depth + 1));
      if (b < seps.length) out.push([seps[b]]);
    }
    return out;
  }
  // reading_order: blocks (columns) one after another; inside a block, rows top to bottom by vertical overlap
  // in the deskewed frame, each row left to right.
  function readingOrder(boxes, angle, texts) {
    if (!boxes.length) return [];
    const a = (-(angle == null ? pageSkew(boxes) : angle) * Math.PI) / 180,
      ca = Math.cos(a),
      sa = Math.sin(a);
    const ext = boxes.map((b) => extOf(b.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca])));
    const hmed = lineHeight(boxes),
      tol = 0.5 * hmed,
      idx = boxes.map((b, i) => i);
    let blks = blocks(idx, ext, hmed, texts, 0);
    if (a) {
      const alt = blocks(idx, boxes.map(extOf), hmed, texts, 0);
      if (alt.length > blks.length) blks = alt;
    }
    const cy = ext.map(cyOf),
      rx = ext.map((e) => (e[0] + e[1]) / 2),
      hs = boxes.map((b) => Math.max(dist(b[0], b[3]), 1));
    const rows = [];
    for (const blk of blks) {
      let full = blk.filter((i) => hs[i] >= 0.6 * hmed);
      if (!full.length) full = blk.slice();
      const fullSet = new Set(full),
        small = blk.filter((i) => !fullSet.has(i)),
        brows = [];
      for (const i of full.slice().sort((p, q) => cy[p] - cy[q])) {
        const last = brows[brows.length - 1];
        if (last && Math.abs(cy[i] - mean(last.map((j) => cy[j]))) <= tol) last.push(i);
        else brows.push([i]);
      }
      const centre = brows.map((r) => mean(r.map((j) => cy[j])));
      for (const i of small) {
        let bi = -1,
          bd = Infinity;
        centre.forEach((c, r) => {
          const d = Math.abs(cy[i] - c);
          if (d < bd) {
            bd = d;
            bi = r;
          }
        });
        if (bi >= 0 && bd <= tol + 0.5 * hs[i]) brows[bi].push(i);
        else {
          brows.push([i]);
          centre.push(cy[i]);
        }
      }
      rows.push(
        ...brows
          .map((r, k) => k)
          .sort((p, q) => centre[p] - centre[q])
          .map((k) => brows[k].sort((p, q) => rx[p] - rx[q])),
      );
    }
    return rows;
  }

  // ---------- floating marks ----------
  const digitsOf = (t) => (t.match(/[0-9๐-๙]/g) || []).join('');
  const baseOf = (t) => t.replace(/ำ/g, 'า').replace(/[ัิ-ฺ็-๎\s]/g, '');
  // _attach_marks: tone marks / upper vowels the detector boxed apart from their line (old letterpress) are put back:
  // the line's box grows over them and the line is read again. Returns the absorbed mark boxes.
  async function attachMarks(page, pg, frag, isCancelled) {
    const mc = CFG.marks,
      boxes = pg.boxes,
      rec = pg.rec,
      n = boxes.length;
    let hmed = n ? lineHeight(boxes) : 1;
    const junk = boxes.map(
      (b, i) => frag.has(i) || dropReason(fixScripts(canonical(rec[i].text)), rec[i].conf, dist(b[0], b[3]) / hmed) !== null,
    );
    if (!junk.some(Boolean) || junk.every(Boolean)) return new Set();
    hmed = lineHeight(boxes.filter((b, i) => !junk[i]));
    const frame = new Map();
    boxes.forEach((b, a) => {
      if (junk[a]) return;
      const wa = dist(b[1], b[0]),
        ha = dist(b[3], b[0]);
      if (wa >= 1 && ha >= 0.5 * hmed)
        frame.set(a, {
          o: b[0],
          u: [(b[1][0] - b[0][0]) / wa, (b[1][1] - b[0][1]) / wa],
          v: [(b[3][0] - b[0][0]) / ha, (b[3][1] - b[0][1]) / ha],
          wa,
          ha,
        });
    });
    if (!frame.size) return new Set();
    const proj = (a, j) => {
      const f = frame.get(a),
        ss = [],
        ts = [];
      for (const p of boxes[j]) {
        const dx = p[0] - f.o[0],
          dy = p[1] - f.o[1];
        ss.push(dx * f.u[0] + dy * f.u[1]);
        ts.push(dx * f.v[0] + dy * f.v[1]);
      }
      return [Math.min(...ss), Math.max(...ss), Math.min(...ts), Math.max(...ts)];
    };
    const reach = new Map([...frame.keys()].map((a) => [a, [0, 0]])),
      owner = new Map();
    for (let j = 0; j < n; j++) {
      if (!junk[j]) continue;
      let best = null;
      for (const [a, f] of frame) {
        const [s0, s1, t0, t1] = proj(a, j);
        if (t1 - t0 > mc.maxHeight * f.ha || Math.min(s1, f.wa) - Math.max(s0, 0) < 0.5 * (s1 - s0)) continue;
        let gap, side, ex;
        if (t1 <= 0.5 * f.ha) {
          gap = Math.max(0, -t1);
          side = 0;
          ex = -t0;
        } else if (t0 >= 0.5 * f.ha) {
          gap = Math.max(0, t0 - f.ha);
          side = 1;
          ex = t1 - f.ha;
        } else continue;
        if (gap > mc.maxGap * f.ha || ex > mc.maxExt * f.ha) continue;
        if (!best || gap < best.gap || (gap === best.gap && side < best.side)) best = { gap, side, a, ex };
      }
      if (best) {
        owner.set(j, best.a);
        const r = reach.get(best.a);
        r[best.side] = Math.max(r[best.side], best.ex);
      }
    }
    if (!owner.size) return new Set();
    let floating = false;
    for (const side of [0, 1]) {
      const lifted = [...frame.keys()].filter((a) => reach.get(a)[side] > 0);
      if (lifted.length < Math.max(mc.pageMin, mc.pageShare * frame.size)) continue;
      floating = true;
      const typ = median(lifted.map((a) => reach.get(a)[side] / frame.get(a).ha));
      for (const [a, f] of frame) {
        if (reach.get(a)[side] > 0) continue;
        let room = typ * f.ha;
        for (const b of frame.keys()) {
          if (b === a) continue;
          const [s0, s1, t0, t1] = proj(a, b);
          if (Math.min(s1, f.wa) - Math.max(s0, 0) <= 0) continue;
          if (side === 0 && t1 <= 0.5 * f.ha) room = Math.min(room, Math.max(0, -t1 * 0.9));
          else if (side === 1 && t0 >= 0.5 * f.ha) room = Math.min(room, Math.max(0, (t0 - f.ha) * 0.9));
        }
        reach.get(a)[side] = room;
      }
    }
    const grown = [],
      newBoxes = [],
      W = page.width,
      H = page.height;
    for (const [a, f] of frame) {
      const [up, down] = reach.get(a);
      if (up <= 0 && down <= 0) continue;
      const b = boxes[a].map((p) => p.slice());
      if (up > 0)
        for (const k of [0, 1]) {
          b[k][0] -= f.v[0] * (up + mc.margin * f.ha);
          b[k][1] -= f.v[1] * (up + mc.margin * f.ha);
        }
      if (down > 0)
        for (const k of [2, 3]) {
          b[k][0] += f.v[0] * (down + mc.margin * f.ha);
          b[k][1] += f.v[1] * (down + mc.margin * f.ha);
        }
      for (const p of b) {
        p[0] = Math.min(Math.max(p[0], 0), W - 1);
        p[1] = Math.min(Math.max(p[1], 0), H - 1);
      }
      grown.push(a);
      newBoxes.push(b);
    }
    const done = new Set();
    const res = newBoxes.length ? await readBoxes(page, newBoxes, isCancelled) : [];
    if (models.symbols && res.length) await addSymbols(page, newBoxes, res);
    grown.forEach((a, k) => {
      const r = res[k],
        nw = fixScripts(canonical(r.text));
      if (dropReason(nw, r.conf) !== null) return;
      const old = fixScripts(canonical(rec[a].text));
      if (mc.keepBase && (floating ? digitsOf(nw) !== digitsOf(old) : baseOf(nw) !== baseOf(old))) return;
      boxes[a] = newBoxes[k];
      rec[a] = r;
      done.add(a);
    });
    return new Set([...owner].filter(([, a]) => done.has(a)).map(([j]) => j));
  }

  // ---------- orientation ----------
  function vertical(b, ratio) {
    const w = dist(b[0], b[1]),
      h = dist(b[0], b[3]);
    return h >= ratio * Math.max(w, 1) ? 1 : w >= ratio * Math.max(h, 1) ? -1 : 0;
  }
  // _sideways: np.rot90 k that turns a page whose lines run vertically upright (0 if it is not sideways).
  async function sideways(page, boxes, isCancelled) {
    const votes = boxes.map((b) => vertical(b, 2.0));
    const vert = boxes.filter((b, i) => votes[i] === 1);
    if (vert.length < 3 || vert.length <= votes.filter((v) => v === -1).length) return 0;
    vert.sort((p, q) => dist(q[0], q[3]) - dist(p[0], p[3]));
    const sample = vert.slice(0, CFG.ori.sample);
    const res = await recognize(sample.map((b) => recLine(page, b, 1)).concat(sample.map((b) => recLine(page, b, -1))), isCancelled);
    const ccw = res.slice(0, sample.length).reduce((s, r) => s + r.conf, 0),
      cw = res.slice(sample.length).reduce((s, r) => s + r.conf, 0);
    if (Math.max(ccw, cw) < 0.5 * sample.length) return 0; // ลายในรูปถ่ายที่บังเอิญเป็นแนวตั้ง ไม่ใช่ตัวหนังสือ
    return ccw > cw ? 1 : -1;
  }
  // _upside_down: only for a page that does not read well; do its longest lines read better turned 180 degrees?
  // Digits and capitals still score 0.85 to 0.92 upside down, so a clear reading the other way up is enough by itself.
  async function upsideDown(page, boxes, rec, isCancelled) {
    const confs = rec.filter((r) => Array.from(r.text).length >= 2).map((r) => r.conf);
    if (confs.length < 3 || median(confs) >= CFG.ori.flipBelow) return false;
    const idx = boxes
      .map((b, i) => i)
      .filter((i) => vertical(boxes[i], 2.0) === -1)
      .sort((p, q) => dist(boxes[q][0], boxes[q][1]) - dist(boxes[p][0], boxes[p][1]))
      .slice(0, CFG.ori.sample);
    if (idx.length < 3) return false;
    const up = mean(idx.map((i) => rec[i].conf));
    const flipped = await recognize(
      idx.map((i) => recLine(page, boxes[i], 2)),
      isCancelled,
    );
    const turned = mean(flipped.map((r) => r.conf));
    return turned > up + CFG.ori.flipMargin || (turned >= CFG.ori.sure && turned > up + CFG.ori.sureMargin);
  }

  // ---------- dewarp (phone photos) ----------
  // Flat pages (the page mask covers >= skipCoverage of the image, as scans and PDFs do) are left alone.
  async function dewarp(canvas, onStatus) {
    await loadDewarp(onStatus);
    if (onStatus) onStatus('กำลังตรวจว่าเป็นภาพถ่ายที่ต้องแก้โค้งหรือไม่', 0.05);
    const S = 512,
      tmp = makeCanvas(S, S),
      tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(canvas, 0, 0, S, S);
    const mp = tctx.getImageData(0, 0, S, S).data,
      x = new Float32Array(3 * S * S);
    for (let i = 0, j = 0; i < S * S; i++, j += 4) {
      x[i] = mp[j] / 255;
      x[S * S + i] = mp[j + 1] / 255;
      x[2 * S * S + i] = mp[j + 2] / 255;
    }
    const m = (await run('dewarp_mask', x, [1, 3, S, S])).data;
    // largest 8-connected component of the mask
    const lab = new Int32Array(S * S),
      stack = new Int32Array(S * S);
    let bestN = 0,
      cur = 0;
    for (let st = 0; st < S * S; st++) {
      if (lab[st] || m[st] <= CFG.dewarp.maskThresh) continue;
      cur++;
      let top = 0,
        cnt = 0;
      stack[top++] = st;
      lab[st] = cur;
      while (top) {
        const p = stack[--top],
          py = (p / S) | 0,
          px = p - py * S;
        cnt++;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx,
              ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
            const q = ny * S + nx;
            if (!lab[q] && m[q] > CFG.dewarp.maskThresh) {
              lab[q] = cur;
              stack[top++] = q;
            }
          }
      }
      if (cnt > bestN) bestN = cnt;
    }
    const coverage = bestN / (S * S),
      info = { coverage: Math.round(coverage * 1000) / 1000, applied: false };
    if (coverage >= CFG.dewarp.skipCoverage || coverage < 0.05) return { canvas, info };
    if (onStatus) onStatus('กำลังแก้ภาพโค้งจากภาพถ่าย', 0.08);
    let W = canvas.width,
      H = canvas.height;
    const f = Math.min(1, Math.sqrt(CFG.dewarp.maxPixels / (W * H)));
    W = Math.max(1, Math.round(W * f));
    H = Math.max(1, Math.round(H * f));
    const src = makeCanvas(W, H),
      sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas, 0, 0, W, H);
    const px = sctx.getImageData(0, 0, W, H).data,
      plane = W * H,
      xin = new Float32Array(3 * plane);
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      xin[i] = px[j] / 255;
      xin[plane + i] = px[j + 1] / 255;
      xin[2 * plane + i] = px[j + 2] / 255;
    }
    const y = await run('uvdoc', xin, [1, 3, H, W]);
    const oh = y.dims[2],
      ow = y.dims[3],
      op = oh * ow,
      out = makeCanvas(ow, oh),
      octx = out.getContext('2d', { willReadFrequently: true });
    const img = octx.createImageData(ow, oh);
    for (let i = 0, j = 0; i < op; i++, j += 4) {
      img.data[j] = Math.max(0, Math.min(255, y.data[i] * 255));
      img.data[j + 1] = Math.max(0, Math.min(255, y.data[op + i] * 255));
      img.data[j + 2] = Math.max(0, Math.min(255, y.data[2 * op + i] * 255));
      img.data[j + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    info.applied = true;
    return { canvas: out, info };
  }

  // Word boxes along a line from the CTC character places (split at spaces).
  function words(rec, box, text, conf) {
    const whole = () => [{ text, conf, min: conf, weak: conf < CFG.review ? [0] : [], box }];
    if (!rec.chars || !rec.chars.length) return whole();
    const groups = [];
    let cur = null;
    for (const c of rec.chars) {
      if (c[0] === ' ') {
        cur = null;
        continue;
      }
      if (!cur) {
        cur = { s: '', x0: c[1], x1: c[2], p: [], min: 1, weak: [], at: [] };
        groups.push(cur);
      }
      cur.s += c[0];
      cur.x1 = c[2];
      cur.at.push((c[1] + c[2]) / 2);
      cur.p.push(c[3]);
      {
        const sure = c[4] == null ? c[3] : c[4];
        if (sure < CFG.review) cur.weak.push(cur.s.length - 1);
        cur.min = Math.min(cur.min, sure);
      }
    }
    if (!groups.length) return whole();
    const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    return groups
      .map((g) => {
        const t = finish(g.s);
        g.at = g.at.map((v) => (v - g.x0) / Math.max(1e-6, g.x1 - g.x0));
        return {
          text: t,
          conf: g.p.reduce((s, v) => s + v, 0) / g.p.length,
          min: g.min,
          weak: t === g.s ? g.weak : g.min < CFG.review ? [0] : [],
          at: t === g.s ? g.at : null,
          box: [lerp(box[0], box[1], g.x0), lerp(box[0], box[1], g.x1), lerp(box[3], box[2], g.x1), lerp(box[3], box[2], g.x0)],
        };
      })
      .filter((w) => w.text);
  }
  // ---------- page ----------
  const pageOf = (canvas) => ({
    width: canvas.width,
    height: canvas.height,
    gray: toGray(canvasPixels(canvas), canvas.width * canvas.height),
  });
  // _page: recognition, then reading order. Pieces of a split line replace it only if they all read well and keep
  // >= 90% of its characters.
  async function buildPage(page, boxes, isCancelled) {
    const groups = boxes.map((b) => splitOne(page, b));
    const changed = groups.map((g, i) => g.length > 1 || g[0] !== boxes[i]);
    const pieces = [].concat(...groups),
      whole = boxes.filter((b, i) => changed[i]);
    const res = await readBoxes(page, pieces.concat(whole), isCancelled);
    const final = [],
      rec = [];
    let k = 0,
      e = pieces.length;
    groups.forEach((g, i) => {
      const r = res.slice(k, k + g.length);
      k += g.length;
      if (changed[i]) {
        const alt = res[e++];
        const n = r.reduce((s, x) => s + x.text.replace(/ /g, '').length, 0);
        if (Math.min(...r.map((x) => x.conf)) < CFG.rec.dropBelow || n < 0.9 * alt.text.replace(/ /g, '').length) {
          final.push(boxes[i]);
          rec.push(alt);
          return;
        }
      }
      final.push(...g);
      rec.push(...r);
    });
    if (models.symbols) await addSymbols(page, final, rec);
    await numberColumns(page, final, rec, isCancelled);
    if (models.symbols) await looseSymbols(page, final, rec);
    return {
      boxes: final,
      rec,
      rows: readingOrder(
        final,
        pageSkew(final),
        rec.map((r) => r.text),
      ),
    };
  }
  // Item numbers and quantities: a column of short numbers. Members that were read with little confidence take their
  // best digit reading, and rows where the detector saw nothing are searched for ink and read.
  async function numberColumns(page, boxes, rec, isCancelled) {
    if (boxes.length < 6) return;
    const isNum = (t) => /^[0-9๐-๙]{1,4}$/.test(t),
      hmed = lineHeight(boxes),
      a = (pageSkew(boxes) * Math.PI) / 180,
      sin = Math.sin(a),
      cos = Math.cos(a);
    const flat = (b) => {
      const c = [(b[0][0] + b[2][0]) / 2, (b[0][1] + b[2][1]) / 2];
      return { x: c[0] * cos + c[1] * sin, y: -c[0] * sin + c[1] * cos, w: dist(b[0], b[1]), h: dist(b[0], b[3]) };
    };
    // On a page written with 1 2 3 a lone Thai digit in a box is a misreading
    const digits = rec.map((r) => r.text).join(''),
      plain = (digits.match(/[0-9]/g) || []).length > 4 * (digits.match(/[๐-๙]/g) || []).length;
    const latin = (r) => {
      if (plain && /^[๐-๙]{1,3}$/.test(canonical(r.text))) {
        r.doubt = r.keep = true;
        r.text = r.arabic || r.text.replace(/[๐-๙]/g, (d) => d.charCodeAt(0) - 0x0e50);
        r.conf = 0.62;
        r.chars = null;
      }
      if (plain && /[๐-๙]/.test(r.digit || '')) {
        r.guess = !r.arabic;
        r.digit = r.arabic || r.digit.replace(/[๐-๙]/g, (d) => d.charCodeAt(0) - 0x0e50);
      }
      return r;
    };
    rec.forEach(latin);
    const at = boxes.map(flat),
      text = rec.map((r) => canonical(r.text));
    const seeds = at
      .map((p, i) => i)
      .filter((i) => isNum(text[i]) && (rec[i].doubt || rec[i].conf >= CFG.rec.dropBelow) && at[i].w < 3 * at[i].h);
    const used = new Set(),
      found = [],
      cols = [];
    for (const s of seeds) {
      if (used.has(s)) continue;
      const col = seeds.filter((i) => Math.abs(at[i].x - at[s].x) <= 0.7 * hmed);
      col.forEach((i) => used.add(i));
      const cx = median(col.map((i) => at[i].x)),
        ch = median(col.map((i) => at[i].h)),
        ys = col.map((i) => at[i].y).sort((p, q) => p - q);
      let pitch = Infinity;
      for (let k = 1; k < ys.length; k++) pitch = Math.min(pitch, ys[k] - ys[k - 1]);
      if (col.length === 1) {
        // a single number: take the row spacing from the boxes beside it
        const side = [
          ...new Set(
            at
              .filter((p) => Math.abs(p.x - cx) > 1.5 * hmed && Math.abs(p.y - ys[0]) < 4 * hmed)
              .map((p) => Math.round(Math.abs(p.y - ys[0]))),
          ),
        ]
          .filter((d) => d > 0.8 * ch)
          .sort((p, q) => p - q);
        if (side.length < 2 || !at.some((p, i) => i !== s && Math.abs(p.y - ys[0]) < 0.5 * ch)) continue;
        pitch = side[0];
      }
      if (!(pitch > 0.8 * ch)) continue;
      cols.push({ cx, ch, pitch, ids: col });
      const near = (y) => y >= ys[0] - 3.4 * pitch && y <= ys[ys.length - 1] + 3.4 * pitch;
      // doubtful members of the column
      at.forEach((p, i) => {
        if (
          !isNum(text[i]) &&
          (rec[i].digit = rec[i].digit || (/^[|Il!\]\[]$/.test(text[i]) ? '1' : '')) &&
          Math.abs(p.x - cx) <= 0.9 * hmed &&
          near(p.y) &&
          p.w < 2.6 * p.h &&
          text[i].length <= 2
        ) {
          rec[i] = { text: rec[i].digit, conf: rec[i].guess ? 0.62 : Math.max(rec[i].conf, 0.82), chars: null, keep: true };
          col.push(i);
        } else if (isNum(text[i]) && !rec[i].doubt && rec[i].conf < 0.82 && Math.abs(p.x - cx) <= 0.9 * hmed && near(p.y)) {
          rec[i] = { text: rec[i].text, conf: 0.82, chars: null };
        }
      });
      col.forEach((i) => {
        if (col.length >= 3) rec[i].keep = true;
      });
      // rows of the table without a box in this column
      const rowsY = [];
      at.forEach((p, i) => {
        if (Math.abs(p.x - cx) > 1.5 * hmed && near(p.y) && p.h > 0.5 * ch && !rowsY.some((y) => Math.abs(y.y - p.y) < 0.45 * ch))
          rowsY.push(p);
      });
      for (const r of rowsY) {
        if (at.some((p) => Math.abs(p.x - cx) < p.w / 2 + 0.8 * ch && Math.abs(p.y - r.y) < 0.6 * ch)) continue;
        const x = cx * cos - r.y * sin,
          y = cx * sin + r.y * cos,
          half = Math.min(1.05 * ch, 0.62 * pitch);
        const ink = inkBox(page, x - 1.1 * ch, y - half, x + 1.1 * ch, y + half, ch);
        if (!ink) continue;
        const f = flat(ink);
        if (
          at.some((p) => Math.abs(p.x - f.x) < (p.w + f.w) / 2 && Math.abs(p.y - f.y) < 0.6 * ch) ||
          found.some((q) => Math.abs(q.x - f.x) < ch && Math.abs(q.y - f.y) < 0.6 * ch)
        )
          continue;
        found.push({ x: f.x, y: f.y, box: ink });
      }
    }
    const extra = found.length
      ? await readBoxes(
          page,
          found.map((f) => f.box),
          isCancelled,
        )
      : [];
    extra.forEach((r, k) => {
      latin(r);
      const t = isNum(canonical(r.text)) ? canonical(r.text) : r.digit;
      if (t && (r.doubt || r.conf >= 0.7)) {
        boxes.push(found[k].box);
        rec.push({ text: t, conf: r.doubt ? r.conf : Math.max(r.conf, 0.82), chars: null, keep: true });
        found[k].id = boxes.length - 1;
      }
    });
    // Item numbers count 1 2 3 down the first column: a member that breaks the count between two that keep it is a misreading
    for (const c of cols) {
      const near = (p) => Math.abs(p.x - c.cx) <= 0.9 * hmed;
      const list = c.ids
        .map((i) => ({ y: at[i].y, id: i }))
        .concat(found.filter(near).map((f) => ({ y: f.y, id: f.id, box: f.box })))
        .sort((p, q) => p.y - q.y)
        .filter((m, k, all) => !k || m.id !== all[k - 1].id || m.box);
      list.forEach((m) => {
        m.v = m.id != null && /^[0-9]+$/.test(rec[m.id].text) ? +rec[m.id].text : NaN;
      });
      const tally = new Map();
      list.forEach((m, k) => {
        if (!isNaN(m.v)) tally.set(m.v - k, (tally.get(m.v - k) || 0) + 1);
      });
      const [shift, n] = [...tally].sort((p, q) => q[1] - p[1])[0] || [0, 0];
      if (n < 3 || n < 0.6 * list.length || shift < 0) continue;
      const beside = list.filter((m) => at.some((p) => p.x < c.cx - 1.2 * hmed && Math.abs(p.y - m.y) < 0.5 * c.ch)).length;
      if (beside > 0.2 * list.length) continue;
      list.forEach((m, k) => {
        if (
          m.v === k + shift ||
          !list.slice(0, k).some((q, j) => q.v === j + shift) ||
          !list.slice(k + 1).some((q, j) => q.v === k + 1 + j + shift)
        )
          return;
        const r = { text: String(k + shift), conf: 0.6, chars: null, keep: true };
        if (m.id != null) rec[m.id] = r;
        else {
          boxes.push(m.box);
          rec.push(r);
        }
      });
    }
  }
  // Box of the ink inside a window; null when it is empty, or when the ink runs out of the window (a line, a neighbour).
  function inkBox(page, x0, y0, x1, y1, h) {
    x0 = Math.max(0, Math.round(x0));
    y0 = Math.max(0, Math.round(y0));
    x1 = Math.min(page.width, Math.round(x1));
    y1 = Math.min(page.height, Math.round(y1));
    const w = x1 - x0,
      hh = y1 - y0;
    if (w < 6 || hh < 6) return null;
    const v = new Float32Array(w * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) v[y * w + x] = page.gray[(y0 + y) * page.width + x0 + x];
    const sorted = Array.from(v).sort((p, q) => p - q),
      bg = sorted[Math.floor(sorted.length * 0.6)],
      dark = sorted[Math.floor(sorted.length * 0.01)];
    if (bg - dark < 40) return null;
    const cut = bg - 0.45 * (bg - dark),
      seen = new Uint8Array(w * hh),
      keep = [];
    for (let s = 0; s < v.length; s++) {
      if (seen[s] || v[s] > cut) continue;
      const stack = [s];
      seen[s] = 1;
      let a = w,
        b = 0,
        c = hh,
        d = 0,
        n = 0;
      while (stack.length) {
        const p = stack.pop(),
          py = (p / w) | 0,
          px = p - py * w;
        n++;
        if (px < a) a = px;
        if (px > b) b = px;
        if (py < c) c = py;
        if (py > d) d = py;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = px + dx,
            ny = py + dy,
            q = ny * w + nx;
          if (nx >= 0 && ny >= 0 && nx < w && ny < hh && !seen[q] && v[q] <= cut) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
      if (n < 0.004 * h * h) continue;
      if (a === 0 || c === 0 || b === w - 1 || d === hh - 1) continue;
      keep.push([a, b, c, d]);
    }
    if (!keep.length) return null;
    const a = Math.min(...keep.map((k) => k[0])),
      b = Math.max(...keep.map((k) => k[1])),
      c = Math.min(...keep.map((k) => k[2])),
      d = Math.max(...keep.map((k) => k[3])),
      ih = d - c + 1;
    if (ih < 0.28 * h || ih > 1.1 * h || b - a > 2 * h) return null;
    const m = 0.3 * ih,
      l = Math.max(0, x0 + a - m),
      r = Math.min(page.width - 1, x0 + b + m),
      t = Math.max(0, y0 + c - m),
      u = Math.min(page.height - 1, y0 + d + m);
    return [
      [l, t],
      [r, t],
      [r, u],
      [l, u],
    ];
  }
  async function readPage(sourceCanvas, opts) {
    opts = opts || {};
    const isCancelled = opts.isCancelled || (() => false),
      status = opts.onStatus || (() => {});
    const check = () => {
      if (isCancelled()) throw new Error('__OCR_CANCELLED__');
    };
    await load(opts.onStatus);
    let canvas = sourceCanvas,
      dewarpInfo = null;
    if (opts.dewarp) {
      const d = await dewarp(canvas, opts.onStatus);
      canvas = d.canvas;
      dewarpInfo = d.info;
      check();
    }
    status('OpenThai กำลังหาบรรทัดข้อความ', 0.1);
    let page = pageOf(canvas),
      boxes = await detect(canvas),
      rotation = 0;
    if (!boxes.length && page.height <= 200 && page.width >= 1.5 * page.height)
      boxes = [
        [
          [0, 0],
          [page.width - 1, 0],
          [page.width - 1, page.height - 1],
          [0, page.height - 1],
        ],
      ];
    const ops = [],
      turned = (from, to, angle) => ops.push({ angle, sw: from.width, sh: from.height, ow: to.width, oh: to.height });
    const turn = async (k) => {
      const from = canvas;
      canvas = rot90Canvas(canvas, k);
      turned(from, canvas, k === 1 ? -Math.PI / 2 : k === -1 ? Math.PI / 2 : Math.PI);
      page = pageOf(canvas);
      boxes = await detect(canvas);
    };
    const k = await sideways(page, boxes, isCancelled);
    if (k) {
      status('OpenThai กำลังหมุนหน้าที่ตะแคงให้ตั้งตรง', 0.15);
      await turn(k);
      rotation = k === -1 ? 90 : 270;
    }
    let skew = pageSkew(boxes);
    if (Math.abs(skew) >= CFG.deskewAbove) {
      const from = canvas;
      canvas = rotateCanvas(canvas, skew);
      turned(from, canvas, (-skew * Math.PI) / 180);
      page = pageOf(canvas);
      boxes = await detect(canvas);
    } else skew = 0;
    check();
    status(`OpenThai กำลังอ่าน ${boxes.length} บรรทัด`, 0.35);
    let pg = await buildPage(page, boxes, isCancelled);
    if (!rotation && (await upsideDown(page, pg.boxes, pg.rec, isCancelled))) {
      status('OpenThai กำลังหมุนหน้าที่กลับหัว', 0.6);
      await turn(2);
      rotation = 180;
      pg = await buildPage(page, boxes, isCancelled);
    }
    const frag = fragments(pg.boxes, pg.rec);
    for (const j of await attachMarks(page, pg, frag, isCancelled)) frag.add(j);
    const final = pg.boxes,
      rec = pg.rec;
    await ninePass(page, final, rec, frag);
    await letterPass(page, final, rec, frag);
    const hmed = final.length ? lineHeight(final) : 1;
    // quads are given twice: q on the upright page (canvas), src on the page as it came in; both 0..1
    const norm = (quad, w, h) => quad.map((p) => [p[0] / w, p[1] / h]);
    const toSource = (p) => {
      for (let i = ops.length - 1; i >= 0; i--) {
        const o = ops[i],
          x = p[0] - o.ow / 2,
          y = p[1] - o.oh / 2,
          c = Math.cos(-o.angle),
          s = Math.sin(-o.angle);
        p = [x * c - y * s + o.sw / 2, x * s + y * c + o.sh / 2];
      }
      return p;
    };
    const sw = ops.length ? ops[0].sw : canvas.width,
      sh = ops.length ? ops[0].sh : canvas.height,
      mapped = !(dewarpInfo && dewarpInfo.applied);
    const lines = [],
      rowTexts = [],
      dropped = [];
    pg.rows.forEach((r) => {
      const parts = [];
      for (const i of r) {
        if (frag.has(i)) continue;
        const text = finish(rec[i].text),
          conf = rec[i].conf;
        const reason = rec[i].keep && text ? null : dropReason(text, conf, dist(final[i][0], final[i][3]) / hmed);
        if (reason) {
          dropped.push({
            text,
            confidence: conf,
            reason,
            q: norm(final[i], canvas.width, canvas.height),
            wide: dist(final[i][0], final[i][1]) / hmed,
          });
          continue;
        }
        parts.push(text);
        lines.push({
          text,
          conf,
          row: rowTexts.length,
          q: norm(final[i], canvas.width, canvas.height),
          words: words(rec[i], final[i], text, conf).map((w) => ({
            text: w.text,
            conf: w.conf,
            sure: w.min,
            weak: w.weak,
            at: w.at,
            q: norm(w.box, canvas.width, canvas.height),
            src: mapped ? norm(w.box.map(toSource), sw, sh) : null,
          })),
        });
      }
      if (parts.length) rowTexts.push(parts.join(' '));
    });
    let tables = opts.tables === false ? [] : findTables(lines, page, opts.tables);
    if (sameRow(lines, tables, rowTexts)) tables = findTables(lines, page, opts.tables);
    rowTexts.forEach((t, i) => {
      rowTexts[i] = t.replace(/\.{4}(?:\s*\.{2,})+/g, '....');
    });
    return { text: rowTexts.join('\n'), rows: rowTexts, lines, tables, dropped, skew, rotation, dewarp: dewarpInfo, canvas };
  }

  // Cells of one ruled row may be printed at different heights ("position 1" lower than its values) and come out as two
  // text rows: they are put on one, left to right, when nothing in them stands above or below the rest.
  function sameRow(lines, tables, rowTexts) {
    const into = new Map();
    for (const t of tables)
      if (t.method === 'lines')
        for (const g of t.of) {
          if (g.length < 2) continue;
          const own = lines
            .filter((l) => g.includes(l.row))
            .map((l) => ({
              x0: Math.min(l.q[0][0], l.q[3][0]),
              x1: Math.max(l.q[1][0], l.q[2][0]),
              y: (l.q[0][1] + l.q[2][1]) / 2,
              h: Math.abs(l.q[3][1] - l.q[0][1]),
            }))
            .sort((a, b) => a.x0 - b.x0);
          if (
            own.some((c, i) => i && c.x0 < own[i - 1].x1) ||
            Math.max(...own.map((c) => c.y)) - Math.min(...own.map((c) => c.y)) > 1.1 * median(own.map((c) => c.h))
          )
            continue;
          g.forEach((r) => into.set(r, g[0]));
        }
    if (!into.size) return false;
    lines.forEach((l) => {
      if (into.has(l.row)) l.row = into.get(l.row);
    });
    lines.sort((a, b) => a.row - b.row || (into.has(a.row) ? a.q[0][0] - b.q[0][0] : 0));
    const old = [...new Set(lines.map((l) => l.row))],
      num = new Map(old.map((r, i) => [r, i]));
    lines.forEach((l) => {
      l.row = num.get(l.row);
    });
    rowTexts.length = 0;
    lines.forEach((l) => {
      rowTexts[l.row] = rowTexts[l.row] ? rowTexts[l.row] + ' ' + l.text : l.text;
    });
    return true;
  }

  // ---------- tables ----------
  // lines: { text, row, q, words } in reading order, page: { width, height, gray } or null (no ruled lines then).
  // A table is a run of rows with several pieces side by side whose gaps line up. Ruled lines, when there are any,
  // decide the columns and rows. Returns [{ rows, from, to, box, method, confidence }], from..to being row numbers.
  function findTables(lines, page, mode) {
    const W = page ? page.width : 1000,
      H = page ? page.height : 1414,
      ruled = page && mode !== 'positions';
    const tilt = (pageSkew(lines.map((l) => l.q.map((p) => [p[0] * W, p[1] * H]))) * Math.PI) / 180,
      ct = Math.cos(tilt),
      st = Math.sin(tilt);
    const cell = (l) => {
      const xs = l.q.map((p) => p[0] * W * ct + p[1] * H * st),
        ys = l.q.map((p) => -p[0] * W * st + p[1] * H * ct);
      return { l, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    };
    const rows = [];
    for (const l of lines) (rows[l.row] = rows[l.row] || []).push(cell(l));
    if (rows.length < 2) return [];
    const info = rows.map((r) => ({
      c: r.sort((a, b) => a.x0 - b.x0),
      y: mean(r.map((c) => (c.y0 + c.y1) / 2)),
      h: median(r.map((c) => c.y1 - c.y0)),
      y0: Math.min(...r.map((c) => c.y0)),
      y1: Math.max(...r.map((c) => c.y1)),
    }));
    const hmed = median(info.map((r) => r.h)),
      out = [];
    const spans = [[0, info.length, false]]; // rows still to be looked at
    while (spans.length) {
      const [from, stop, rest] = spans.shift();
      let i = from;
      while (i < stop && info[i].c.length < 2) i++;
      if (i >= stop) continue;
      // grow: rows with 2+ pieces; a lone piece in between may be the wrapped rest of a cell
      let end = i,
        k = i + 1,
        lone = 0;
      for (; k < stop; k++) {
        const gap = info[k].y0 - info[k - 1].y1,
          down = info[k].y > info[k - 1].y;
        if (!down || gap > 3.2 * hmed) break;
        if (info[k].c.length >= 2) {
          end = k;
          lone = 0;
        } else if (++lone > 2) break;
      }
      const seg = info.slice(i, end + 1),
        multi = seg.filter((r) => r.c.length >= 2);
      let t =
        multi.length >= 2
          ? buildTable(seg, multi, i, hmed, ruled && Math.abs(tilt) < 0.02 ? page : null, (p) => p[0] * W * ct + p[1] * H * st)
          : null;
      if (rest && t && !t.ruled) t = null; // a drawing with a few lines is not one
      if (t) out.push(t);
      // tables close under each other come as one run: what a ruled table left over is searched for more ruled ones
      if (t && t.method === 'lines' && t.from > i) spans.push([i, t.from, true]);
      if (t && t.method === 'lines' && t.to < end) spans.push([t.to + 1, end + 1, true]);
      spans.push([end + 1, stop, rest]);
    }
    return out.sort((a, b) => a.from - b.from);
  }
  function buildTable(seg, multi, offset, hmed, page, across) {
    const all = [].concat(...multi.map((r) => r.c));
    let x0 = Math.min(...all.map((c) => c.x0)),
      x1 = Math.max(...all.map((c) => c.x1));
    // columns: vertical bands no piece (or hardly any) reaches into
    const n = Math.ceil(x1 - x0) + 1,
      cover = new Uint16Array(n),
      pieces = multi.filter((r) => r.c.length >= Math.max(2, median(multi.map((q) => q.c.length)) - 1));
    for (const r of pieces)
      for (const c of r.c) for (let x = Math.max(0, Math.floor(c.x0 - x0)); x <= Math.min(n - 1, Math.ceil(c.x1 - x0)); x++) cover[x]++;
    const limit = pieces.length >= 8 ? Math.floor(pieces.length * 0.12) : 0,
      seps = [];
    let s = -1;
    for (let x = 0; x <= n; x++) {
      const free = x < n && cover[x] <= limit;
      if (free && s < 0) s = x;
      else if (!free && s >= 0) {
        if (s > 0 && x < n && x - s >= 0.25 * hmed) seps.push(x0 + (s + x) / 2);
        s = -1;
      }
    }
    let first = 0,
      last = seg.length - 1,
      method = 'positions',
      cuts = seps,
      bands = null;
    // rows at the edges that do not follow the columns (a heading line that happens to have two pieces) are left out
    const colOf = (x, list) => {
      let c = 0;
      while (c < list.length && x > list[c]) c++;
      return c;
    };
    const fits = (r) => {
      if (r.c.length < 2) return true;
      const cols = r.c.map((c) => [colOf(c.x0 + 0.2 * hmed, cuts), colOf(c.x1 - 0.2 * hmed, cuts)]);
      return (
        new Set(cols.map((c) => c[0])).size >= Math.min(2, cuts.length + 1) && cols.filter((c) => c[0] === c[1]).length >= 0.6 * cols.length
      );
    };
    const grid = page && ruledLines(page, x0 - 2 * hmed, seg[0].y0 - 1.5 * hmed, x1 + 2 * hmed, seg[seg.length - 1].y1 + 1.5 * hmed, hmed);
    if (grid && grid.v.length >= 3) {
      // the lines with text on both sides; the outer frame may lie outside the window that was searched
      const own = [].concat(...seg.filter((r) => r.y >= grid.top && r.y <= grid.bottom).map((r) => r.c)),
        a0 = Math.min(...own.map((c) => c.x0)),
        a1 = Math.max(...own.map((c) => c.x1));
      cuts = own.length ? grid.v.filter((v) => v > a0 + 0.3 * hmed && v < a1 - 0.3 * hmed) : grid.v.slice(1, -1);
      method = 'lines';
      while (first < last && (seg[first].y < grid.top || seg[first].y > grid.bottom)) first++;
      while (last > first && seg[last].y > grid.bottom) last--;
      if (grid.h.length >= 3) bands = grid.h;
    } else {
      if (!cuts.length) return null;
      while (first < last && !fits(seg[first])) first++;
      while (last > first && (!fits(seg[last]) || seg[last].c.length < 2)) last--;
    }
    const used = seg.slice(first, last + 1),
      cols = cuts.length + 1;
    if (used.length < 2 || cols < 2 || used.filter((r) => r.c.length >= 2).length < 2) return null;
    if (method === 'positions' && cols === 2 && used.length < 3) return null;
    const table = [],
      lastY = [],
      of = []; // of: the text rows each table row came from
    used.forEach((r, ri) => {
      const row = Array.from({ length: cols }, () => []);
      for (const c of r.c) {
        // a piece running over a column edge is cut at its words
        const a = colOf(c.x0 + 0.2 * hmed, cuts),
          b = colOf(c.x1 - 0.2 * hmed, cuts);
        if (a === b || !c.l.words || !c.l.words.length) {
          row[a === b ? a : colOf((c.x0 + c.x1) / 2, cuts)].push(c.l.text);
          continue;
        }
        for (const w of c.l.words) {
          const l = (across(w.q[0]) + across(w.q[3])) / 2,
            r = (across(w.q[1]) + across(w.q[2])) / 2,
            from = colOf(l + 0.2 * hmed, cuts),
            to = colOf(r - 0.2 * hmed, cuts),
            mid = colOf((l + r) / 2, cuts);
          if (from === to || !w.at || !segmenter) {
            row[mid].push(w.text);
            continue;
          }
          // headings run together without a space (จำนวนหน่วยราคา): every Thai word goes to the column it stands in
          let last = -1,
            open = false;
          for (const s of segmenter.segment(w.text)) {
            const at = w.at.slice(s.index, s.index + s.segment.length),
              c2 = s.isWordLike ? colOf(l + (r - l) * mean(at), cuts) : Math.max(0, last);
            if (c2 === last && open) row[c2][row[c2].length - 1] += s.segment;
            else row[c2].push(s.segment);
            last = c2;
            open = true;
          }
        }
      }
      const text = row.map((v) => v.join(' ').trim()),
        filled = text.filter(Boolean).length,
        prev = table[table.length - 1];
      let join = false;
      if (prev) {
        if (bands) join = colOf(r.y, bands) === colOf(lastY[lastY.length - 1], bands);
        else if (filled === 1 && cols > 2) {
          const at = text.findIndex(Boolean);
          join = at > 0 && !!prev[at] && r.y0 - used[ri - 1].y1 < 0.6 * hmed;
        }
      }
      if (join)
        text.forEach((v, c) => {
          if (v) prev[c] = prev[c] ? joinWrapped(prev[c], v) : v;
        });
      else {
        table.push(text);
        lastY.push(r.y);
        of.push([]);
      }
      of[of.length - 1].push(offset + first + ri);
    });
    // columns nothing fell into
    const keep = Array.from({ length: cols }, (_, c) => table.some((r) => r[c]));
    const clean = table.map((r) => r.filter((_, c) => keep[c]));
    if (clean.length < 2 || clean[0].length < 2) return null;
    // item numbers that stand so close to the description that they were read as one piece
    const lead = clean.map((r) => /^(\d{1,3}) +(\S.*)$/.exec(r[0]));
    if (
      clean.length >= 3 &&
      lead.filter((m, k) => m && (!k || !lead[k - 1] || +m[1] === +lead[k - 1][1] + 1)).length >= 0.75 * clean.length
    )
      clean.forEach((r, k) => {
        const m = lead[k];
        r.splice(0, 1, ...(m ? [m[1], m[2]] : /^\d{1,3}$/.test(r[0]) ? [r[0], ''] : ['', r[0]]));
      });
    const fill = clean.reduce((v, r) => v + r.filter(Boolean).length, 0) / (clean.length * clean[0].length);
    if (fill < 0.35) return null;
    return {
      rows: clean,
      of,
      ruled: !!bands,
      from: offset + first,
      to: offset + last,
      method,
      confidence: Math.min(0.99, 0.4 + 0.5 * fill + (method === 'lines' ? 0.1 : 0)),
      box: [x0, used[0].y0, x1, used[used.length - 1].y1],
    };
  }
  const joinWrapped = (a, b) => a + (isThai(a[a.length - 1]) && isThai(b[0]) ? '' : ' ') + b;
  // Ruled lines inside a window: x of the vertical ones, y of the horizontal ones.
  function ruledLines(page, x0, y0, x1, y1, h) {
    x0 = Math.max(0, Math.round(x0));
    y0 = Math.max(0, Math.round(y0));
    x1 = Math.min(page.width, Math.round(x1));
    y1 = Math.min(page.height, Math.round(y1));
    const w = x1 - x0,
      hh = y1 - y0,
      step = Math.max(1, Math.round(h / 24)),
      far = Math.max(3, Math.round(h * 0.22)),
      g = page.gray,
      P = page.width;
    if (w < 4 * h || hh < 2 * h) return null;
    // a line pixel is darker than the paper on both sides of it
    const darkV = (x, y) => {
      const v = g[y * P + x];
      return x - far >= 0 && x + far < P && g[y * P + x - far] - v > 28 && g[y * P + x + far] - v > 28;
    };
    const darkH = (x, y) => {
      const v = g[y * P + x];
      return y - far >= 0 && y + far < page.height && g[(y - far) * P + x] - v > 28 && g[(y + far) * P + x] - v > 28;
    };
    // longest run along the line, allowing it to drift by a pixel or two (slight skew)
    const drift = Math.max(1, Math.round(h / 16));
    const runV = (x) => {
      let best = 0,
        from = 0,
        a = y0,
        miss = 0,
        cur = x;
      for (let y = y0; y < y1; y += step) {
        let hit = false;
        for (let d = 0; d <= drift && !hit; d++)
          for (const s of d ? [1, -1] : [1])
            if (cur + s * d > 0 && cur + s * d < P - 1 && darkV(cur + s * d, y)) {
              hit = true;
              cur += s * d;
              break;
            }
        if (hit) miss = 0;
        else if (++miss * step > 0.35 * h) {
          a = y + step;
          miss = 0;
          cur = x;
          continue;
        }
        if (y - a > best) {
          best = y - a;
          from = a;
        }
      }
      return [best, from];
    };
    const runH = (y) => {
      let best = 0,
        a = x0,
        miss = 0,
        cur = y;
      for (let x = x0; x < x1; x += step) {
        let hit = false;
        for (let d = 0; d <= drift && !hit; d++)
          for (const s of d ? [1, -1] : [1])
            if (cur + s * d > 0 && cur + s * d < page.height - 1 && darkH(x, cur + s * d)) {
              hit = true;
              cur += s * d;
              break;
            }
        if (hit) miss = 0;
        else if (++miss * step > 0.5 * h) {
          a = x + step;
          miss = 0;
          cur = y;
          continue;
        }
        if (x - a > best) best = x - a;
      }
      return best;
    };
    const group = (list) => {
      const r = [];
      for (const v of list) {
        const p = r[r.length - 1];
        if (p && v.at - p[p.length - 1].at <= 0.4 * h) p.push(v);
        else r.push([v]);
      }
      return r.map((p) => p.reduce((s, v) => (v.len > s.len ? v : s)));
    };
    const vs = [],
      hs = [];
    for (let x = x0; x < x1; x += Math.max(1, drift)) {
      const [len, from] = runV(x);
      if (len > 2.4 * h) vs.push({ at: x, len, from });
    }
    if (vs.length < 3) return null;
    const v = group(vs),
      longest = Math.max(...v.map((q) => q.len));
    let keep = v.filter((q) => q.len >= 0.55 * longest);
    if (keep.length >= 4) {
      // lines of one table stand side by side: a stroke of a logo above it does not
      const a = median(keep.map((q) => q.from)),
        b = median(keep.map((q) => q.from + q.len));
      keep = keep.filter((q) => Math.min(b, q.from + q.len) - Math.max(a, q.from) >= 0.5 * (b - a));
    }
    if (keep.length < 3) return null;
    for (let y = y0; y < y1; y += Math.max(1, drift)) {
      const len = runH(y);
      if (len >= 0.6 * (keep[keep.length - 1].at - keep[0].at)) hs.push({ at: y, len });
    }
    const top = Math.min(...keep.map((q) => q.from)) - 0.3 * h,
      bottom = Math.max(...keep.map((q) => q.from + q.len)) + 0.3 * h;
    return { v: keep.map((q) => q.at), h: group(hs).map((q) => q.at), top, bottom };
  }

  // The upright page as a JPEG, for showing beside the text and for the searchable PDF.
  async function picture(canvas, side) {
    const k = Math.min(1, (side || 2200) / Math.max(canvas.width, canvas.height));
    let c = canvas;
    if (k < 1) {
      c = makeCanvas(Math.round(canvas.width * k), Math.round(canvas.height * k));
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(canvas, 0, 0, c.width, c.height);
    }
    return c.convertToBlob
      ? c.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
      : new Promise((done) => c.toBlob(done, 'image/jpeg', 0.82));
  }
  const order = (quads, texts) => readingOrder(quads, 0, texts);

  return {
    load,
    loadDewarp,
    fetchModels,
    fetchDewarp,
    findTables,
    order,
    picture,
    pageOf,
    readPage,
    isLoaded: () => !!models,
    version: VERSION,
    canonical,
    finish,
    textCost,
    invalidShare,
  };
};
const OpenThaiOCR = createOpenThaiOCR();
