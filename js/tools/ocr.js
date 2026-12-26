// อ่านข้อความ: ไฟล์ และการอ่าน
// ========== OCR ==========
// หน้าที่จะอ่านมาจากหลายไฟล์ได้ แต่ละหน้าเก็บผลของตัวเอง: page = { src, num, selected, status, frac, result, html }
const ocrState = {
  pages: [],
  running: false,
  runId: 0,
  loads: 0, // เพิ่มเมื่อล้างรายการ ชุดไฟล์ที่ยังเปิดค้างอยู่จึงรู้ว่าไม่ต้องใช้แล้ว
  loading: 0, // จำนวนชุดไฟล์ที่ยังเปิดไม่เสร็จ
  queue: Promise.resolve(),
  current: 0,
  mode: 'text',
  zoom: 1,
  mark: null,
  started: 0,
  nextId: 1,
};
const ocr$ = (id) => document.getElementById('ocr-' + id);
const ocrTab = ocr$('tab'),
  ocrDropZone = ocr$('dropZone'),
  ocrFileInput = ocr$('fileInput'),
  ocrGrid = ocr$('previewGrid'),
  ocrRunBtn = ocr$('runBtn'),
  ocrStatus = ocr$('status');
const ocrDewarp = ocr$('dewarp'),
  ocrEditor = ocr$('editor'),
  ocrImage = ocr$('image'),
  ocrImageInner = ocr$('imageInner'),
  ocrStrip = ocr$('strip'),
  ocrTables = ocr$('tables');
const ocrProgress = ocr$('progress'),
  ocrReview = ocr$('review'),
  ocrSaveMenu = ocr$('saveMenu');
const ocrIsImage = (f) =>
  !!f && (/^image\/(png|jpeg|webp|gif|bmp)$/i.test(f.type || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || ''));
const ocrDone = () => ocrState.pages.filter((p) => p.result);

function ocrUpdateUI() {
  const pages = ocrState.pages,
    chosen = pages.filter((p) => p.selected).length;
  markLoaded('ocr', pages.length > 0);
  ocrRunBtn.disabled = !chosen || ocrState.running || ocrState.loading > 0;
  ocr$('pageSummary').textContent = `เลือก ${chosen} / ${pages.length} หน้า`;
  ocr$('selectAllBtn').textContent = chosen === pages.length ? 'ไม่เลือก' : 'เลือกทุกหน้า';
  if (!ocrState.running)
    ocrStatus.textContent = ocrState.loading ? 'กำลังเปิดไฟล์...' : !pages.length ? 'เลือก PDF หรือรูปภาพ' : chosen ? '' : 'เลือกอย่างน้อย 1 หน้า';
}
function ocrSetView(view) {
  ocrTab.dataset.view = view;
}

// ---------- ไฟล์ ----------
async function ocrAddFiles(list) {
  if (ocrState.running) {
    showToast('กรุณารอให้งานปัจจุบันเสร็จก่อน');
    return;
  }
  const files = Array.from(list || []).filter((f) => isPdfFile(f) || ocrIsImage(f));
  if (!files.length) {
    showToast('รองรับเฉพาะ PDF, PNG, JPEG และ WebP', 'error', 5200);
    return;
  }
  if (ocrTab.dataset.view === 'result' && !(await ocrAskReset())) return;
  warnLargeFiles(files);
  // เปิดทีละชุดตามลำดับที่เพิ่ม ชุดหลังที่ไฟล์เล็กกว่าจึงไม่แซงชุดก่อน
  const loads = ocrState.loads;
  ocrState.loading++;
  ocrUpdateUI();
  ocrState.queue = ocrState.queue.then(() => ocrLoadFiles(files, () => loads === ocrState.loads)).catch(console.error);
  await ocrState.queue;
}
// live: ยังไม่ได้ล้างรายการตั้งแต่เพิ่มไฟล์ชุดนี้
async function ocrLoadFiles(files, live) {
  for (const file of files) {
    if (!live()) return;
    const src = { file, pdf: isPdfFile(file), doc: null, url: '' };
    let failed = null;
    try {
      if (src.pdf) src.doc = await pdfOpen(await file.arrayBuffer());
      else {
        src.url = URL.createObjectURL(file);
        await scanLoadImage(src.url);
      }
    } catch (err) {
      failed = err;
    }
    if (failed || !live()) {
      ocrCloseSource(src);
      if (!live()) return;
      console.error(failed);
      setLoadError('ocr', files.length > 1 ? `เปิด ${file.name} ไม่ได้` : loadErrorText(failed));
      continue;
    }
    const total = src.doc ? src.doc.numPages : 1;
    for (let num = 1; num <= total; num++)
      ocrState.pages.push({ id: ocrState.nextId++, src, num, selected: true, status: 'idle', frac: 0, result: null, html: '' });
  }
  ocrState.loading--;
  ocrRenderGrid();
  ocrUpdateUI();
}
function ocrCloseSource(src) {
  pdfClose(src.doc);
  if (src.url) URL.revokeObjectURL(src.url);
}
function ocrPageName(page) {
  return page.src.pdf ? `หน้า ${page.num}` : page.src.file.name;
}
function ocrRenderGrid() {
  ocrGrid.innerHTML = '';
  const byDoc = new Map();
  ocrState.pages.forEach((page, i) => {
    const card = document.createElement('div');
    card.className = 'page-item' + (page.selected ? ' selected' : '');
    card.dataset.index = i;
    card.innerHTML = `<input type="checkbox" class="page-checkbox" ${page.selected ? 'checked' : ''} aria-label="เลือกหน้า ${i + 1}"><div class="page-label"${page.src.pdf ? '' : ' data-i18n-ignore'}>${escapeHtml(ocrPageName(page))}</div>`;
    ocrGrid.appendChild(card);
    const label = card.lastElementChild;
    if (page.src.doc) {
      if (!byDoc.has(page.src.doc)) byDoc.set(page.src.doc, []);
      byDoc.get(page.src.doc).push({ pageNum: page.num, mount: card, before: label });
    } else {
      const img = new Image();
      img.src = page.src.url;
      img.alt = '';
      card.insertBefore(img, label);
    }
  });
  byDoc.forEach((items, doc) => renderThumbsParallel(doc, items, { scale: 0.3 }));
}
ocrGrid.addEventListener('change', (e) => {
  const card = e.target.closest('.page-item');
  if (!card) return;
  ocrState.pages[+card.dataset.index].selected = e.target.checked;
  card.classList.toggle('selected', e.target.checked);
  ocrUpdateUI();
});
ocrGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.page-item');
  if (card && !e.target.closest('input')) togglePageItem(card, ocrGrid, e.shiftKey);
});
ocr$('selectAllBtn').addEventListener('click', () => {
  const value = !ocrState.pages.every((p) => p.selected);
  ocrState.pages.forEach((p) => {
    p.selected = value;
  });
  ocrGrid.querySelectorAll('.page-item').forEach((c) => {
    c.classList.toggle('selected', value);
    c.querySelector('input').checked = value;
  });
  ocrUpdateUI();
});

// ---------- ตัวอ่าน: ทำงานเบื้องหลัง (Web Worker) หน้าจอจึงไม่ค้าง และอ่านหลายหน้าพร้อมกันได้ ----------
// ใช้ร่วมกับเครื่องมือสแกน: worker.owner = งานที่ใช้อยู่ ('ocr' หรือ 'scan') เป็น null เมื่อว่าง ยกเลิกงานหนึ่งจึงไม่กระทบอีกงาน
const ocrPool = { workers: [], idle: 0 };
// ไฟล์โมเดลโหลดครั้งเดียว เรียกซ้ำระหว่างโหลดก็รอชุดเดิม โหลดไม่สำเร็จครั้งหน้าจึงเริ่มใหม่ได้
const ocrModels = {};
function ocrModel(name, onLoad) {
  let m = ocrModels[name];
  if (!m) {
    m = ocrModels[name] = { hear: new Set() };
    m.files = OpenThaiOCR[name]((...a) => m.hear.forEach((f) => f(...a))).catch((err) => {
      delete ocrModels[name];
      throw err;
    });
  }
  m.hear.add(onLoad);
  return m.files.finally(() => m.hear.delete(onLoad));
}
function ocrWorkerCode() {
  return (
    `const OCR_SYMBOL_MODEL = '${OCR_SYMBOL_MODEL}', OCR_LETTER_MODEL = '${OCR_LETTER_MODEL}';
const OpenThaiOCR = (${createOpenThaiOCR})();` +
    `
self.onmessage = async ({ data: m }) => {
try {
if (m.type === 'init') { if (m.models) await OpenThaiOCR.load(null, m.models); if (m.dewarp) await OpenThaiOCR.loadDewarp(null, m.dewarp); self.postMessage({ id: m.id, done: true }); return; }
const canvas = new OffscreenCanvas(m.bitmap.width, m.bitmap.height);
canvas.getContext('2d', { willReadFrequently: true }).drawImage(m.bitmap, 0, 0); m.bitmap.close();
const result = await OpenThaiOCR.readPage(canvas, { dewarp: m.dewarp, onStatus: (text, frac) => self.postMessage({ id: m.id, frac }) });
const image = await OpenThaiOCR.picture(result.canvas), size = [result.canvas.width, result.canvas.height];
delete result.canvas;
self.postMessage({ id: m.id, done: true, result, image, size });
} catch (e) { self.postMessage({ id: m.id, done: true, error: String(e && e.message || e) }); }
};`
  );
}
function ocrAsk(worker, message, transfer, onFrac) {
  return new Promise((resolve, reject) => {
    const id = ocrState.nextId++;
    const stop = () => {
      worker.removeEventListener('message', hear);
      worker.removeEventListener('error', fail);
      worker.stopped = null;
    };
    const hear = ({ data }) => {
      if (data.id !== id) return;
      if (!data.done) {
        if (onFrac) onFrac(data.frac || 0);
        return;
      }
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    const fail = (e) => {
      stop();
      reject(new Error(e.message || 'worker'));
    };
    worker.addEventListener('message', hear);
    worker.addEventListener('error', fail);
    worker.stopped = () => {
      stop();
      reject(new Error('__OCR_CANCELLED__'));
    };
    worker.postMessage(Object.assign({ id }, message), transfer || []);
  });
}
// ปิดตัวอ่านของงานนี้ ไม่ระบุคือปิดตัวที่ว่างอยู่
function ocrKillPool(owner = null) {
  ocrPool.workers = ocrPool.workers.filter((w) => {
    if (w.owner !== owner) return true;
    w.stopped?.();
    w.terminate();
    return false;
  });
}
// งานเสร็จแล้ว ตัวอ่านว่างให้งานต่อไปใช้ ไม่มีใครใช้สักพักจึงปิดเพื่อคืนหน่วยความจำ
function ocrRestPool(owner) {
  ocrPool.workers.forEach((w) => {
    if (w.owner === owner) w.owner = null;
  });
  clearTimeout(ocrPool.idle);
  ocrPool.idle = setTimeout(() => ocrKillPool(), 90000);
}
// ใช้โดยตรงบนหน้าหลักเมื่อเบราว์เซอร์ไม่รองรับ OffscreenCanvas
const ocrDirect = {
  read: async (canvas, dewarp, onFrac, live) => {
    const result = await OpenThaiOCR.readPage(canvas, { dewarp, isCancelled: () => !live(), onStatus: (t, f) => onFrac(f || 0) });
    const image = await OpenThaiOCR.picture(result.canvas),
      size = [result.canvas.width, result.canvas.height];
    delete result.canvas;
    return { result, image, size };
  },
};
async function ocrReaders(owner, count, dewarp, onLoad, live) {
  const models = await ocrModel('fetchModels', onLoad),
    flat = dewarp ? await ocrModel('fetchDewarp', onLoad) : null;
  if (!live()) return []; // ยกเลิกไประหว่างโหลด
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && OffscreenCanvas.prototype.convertToBlob) {
    try {
      const fresh = [],
        mine = ocrPool.workers.filter((w) => !w.owner).slice(0, count);
      while (mine.length < count) {
        const url = URL.createObjectURL(new Blob([ocrWorkerCode()], { type: 'text/javascript' }));
        const worker = new Worker(url);
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        worker.hasDewarp = false;
        ocrPool.workers.push(worker);
        mine.push(worker);
        fresh.push(ocrAsk(worker, { type: 'init', models }));
      }
      mine.forEach((w) => {
        w.owner = owner;
      });
      await Promise.all(fresh);
      if (dewarp)
        await Promise.all(
          mine
            .filter((w) => !w.hasDewarp)
            .map((w) =>
              ocrAsk(w, { type: 'init', dewarp: flat }).then(() => {
                w.hasDewarp = true;
              }),
            ),
        );
      return mine.map((worker) => ({
        read: async (canvas, dew, onFrac) => {
          const bitmap = await createImageBitmap(canvas);
          return ocrAsk(worker, { type: 'page', bitmap, dewarp: dew }, [bitmap], onFrac);
        },
      }));
    } catch (err) {
      if (err.message === '__OCR_CANCELLED__') throw err;
      console.warn('OCR worker:', err);
      ocrKillPool(owner);
    }
  }
  await OpenThaiOCR.load(onLoad, models);
  if (dewarp) await OpenThaiOCR.loadDewarp(onLoad, flat);
  return [ocrDirect];
}
const ocrTouch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
function ocrReaderCount(pages) {
  const cores = navigator.hardwareConcurrency || 2;
  if (ocrTouch || (navigator.deviceMemory || 8) < 4) return 1;
  return Math.max(1, Math.min(pages, cores >= 8 ? 3 : cores >= 4 ? 2 : 1));
}
async function ocrPageCanvas(page) {
  const cap = ocrTouch ? 16e6 : 24e6,
    canvas = document.createElement('canvas');
  if (page.src.doc) {
    const pdfPage = await page.src.doc.getPage(page.num),
      base = pdfPage.getViewport({ scale: 1 }),
      scale = Math.min(4, Math.sqrt(cap / (base.width * base.height))),
      viewport = pdfPage.getViewport({ scale });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  }
  const img = await scanLoadImage(page.src.url),
    k = Math.min(1, Math.sqrt(cap / (img.naturalWidth * img.naturalHeight)));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// ---------- PDF ที่มีข้อความอยู่แล้ว: ใช้ข้อความในไฟล์ เร็วกว่าและไม่มีคำผิด ----------
async function ocrTextLayer(page) {
  const pdfPage = await page.src.doc.getPage(page.num),
    viewport = pdfPage.getViewport({ scale: 1 }),
    items = (await pdfPage.getTextContent()).items.filter((i) => i.str && (i.str.trim() || i.hasEOL));
  const all = items.map((i) => i.str + (i.hasEOL ? ' ' : '')).join('');
  if (all.replace(/\s/g, '').length < 12) return null;
  // ข้อความเพี้ยนจากฟอนต์ที่ฝังมาไม่ครบ อ่านจากภาพดีกว่า
  const clean = OpenThaiOCR.canonical(all.replace(/\s+/g, ' ')),
    letters = (clean.match(/[ก-ฮ]/g) || []).length;
  if (
    (all.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFD]/g) || []).length > 0.004 * all.length ||
    (all.match(/[\u0080-\u00FF\uE000-\uF6FF]/g) || []).length > 0.03 * all.length ||
    OpenThaiOCR.invalidShare(clean) > 0.03 ||
    (letters > 15 && OpenThaiOCR.textCost(clean) > 0.6 * letters)
  )
    return null;
  // ภาพสแกนเต็มหน้าที่มีข้อความซ่อนอยู่ ไม่เชื่อข้อความนั้น
  const ops = await pdfPage.getOperatorList(),
    O = pdfjsLib.OPS,
    stack = [];
  let m = [1, 0, 0, 1, 0, 0],
    picture = 0;
  ops.fnArray.forEach((fn, i) => {
    if (fn === O.save) stack.push(m);
    else if (fn === O.restore) m = stack.pop() || m;
    else if (fn === O.transform) m = pdfjsLib.Util.transform(m, ops.argsArray[i]);
    else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintJpegXObject)
      picture = Math.max(picture, Math.abs(m[0] * m[3] - m[1] * m[2]));
  });
  const [vx0, vy0, vx1, vy1] = pdfPage.view;
  if (picture > 0.5 * (vx1 - vx0) * (vy1 - vy0)) return null;
  const pieces = items
    .filter((i) => i.str.trim())
    .map((i) => {
      const t = pdfjsLib.Util.transform(viewport.transform, i.transform),
        h = Math.hypot(t[2], t[3]) || 1;
      return { text: i.str, x: t[4], y: t[5], w: i.width, h, flat: Math.abs(t[1]) < 0.05 * h && t[0] > 0 };
    });
  if (pieces.filter((p) => !p.flat).length > 0.1 * pieces.length) return null;
  // ต่อชิ้นส่วนที่ชิดกันบนบรรทัดเดียว
  const rows = [];
  pieces
    .filter((p) => p.flat)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .forEach((p) => {
      const r = rows[rows.length - 1];
      if (r && Math.abs(r.y - p.y) < 0.45 * Math.min(p.h, r.h)) r.list.push(p);
      else rows.push({ y: p.y, h: p.h, list: [p] });
    });
  const W = viewport.width,
    H = viewport.height,
    parts = [];
  for (const r of rows) {
    let cur = null;
    for (const p of r.list.sort((a, b) => a.x - b.x)) {
      const gap = cur ? p.x - cur.x1 : 0;
      if (!cur || gap > 1.15 * p.h) parts.push((cur = { words: [], x0: p.x, x1: p.x, y: p.y, h: p.h }));
      const glue = cur.words.length > 0 && gap <= 0.16 * p.h && !/^\s/.test(p.text) && !cur.space;
      let at = p.x;
      const step = p.w / Math.max(1, p.text.length);
      p.text.split(/(\s+)/).forEach((s, k) => {
        if (s.trim()) {
          const last = cur.words[cur.words.length - 1];
          if (glue && k === 0) {
            last.text += s;
            last.x1 = at + step * s.length;
          } else cur.words.push({ text: s, x0: at, x1: at + step * s.length });
        }
        at += step * s.length;
      });
      cur.space = /\s$/.test(p.text);
      cur.x1 = Math.max(cur.x1, p.x + p.w);
      cur.h = Math.max(cur.h, p.h);
    }
  }
  const quad = (x0, x1, y, h) => [
      [x0, y - 0.98 * h],
      [x1, y - 0.98 * h],
      [x1, y + 0.32 * h],
      [x0, y + 0.32 * h],
    ],
    unit = (q) => q.map(([x, y]) => [x / W, y / H]);
  parts.forEach((p) => {
    p.text = OpenThaiOCR.canonical(p.words.map((w) => w.text).join(' '));
    p.q = quad(p.x0, p.x1, p.y, p.h);
  });
  const good = parts.filter((p) => p.text),
    lines = [],
    texts = [];
  OpenThaiOCR.order(
    good.map((p) => p.q),
    good.map((p) => p.text),
  ).forEach((idx) => {
    idx.forEach((i) => {
      const p = good[i];
      lines.push({
        text: p.text,
        conf: 1,
        row: texts.length,
        q: unit(p.q),
        words: p.words.map((w) => {
          const q = unit(quad(w.x0, w.x1, p.y, p.h));
          return { text: OpenThaiOCR.canonical(w.text), conf: 1, weak: [], q, src: q };
        }),
      });
    });
    texts.push(idx.map((i) => good[i].text).join(' '));
  });
  const scale = Math.min(3, 1700 / Math.max(W, H)),
    view = pdfPage.getViewport({ scale }),
    canvas = document.createElement('canvas');
  canvas.width = Math.floor(view.width);
  canvas.height = Math.floor(view.height);
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await pdfPage.render({ canvasContext: ctx, viewport: view }).promise;
  const tables = OpenThaiOCR.findTables(lines, OpenThaiOCR.pageOf(canvas)),
    image = await OpenThaiOCR.picture(canvas);
  return {
    result: { text: texts.join('\n'), rows: texts, lines, tables, rotation: 0, skew: 0, fromFile: true },
    image,
    size: [canvas.width, canvas.height],
  };
}

// ---------- เริ่ม / ยกเลิก ----------
// again: อ่านหน้าเหล่านี้ใหม่จากภาพ เก็บผลเดิมกับข้อความที่แก้ไว้ (page.old) จนกว่าจะได้ผลใหม่
async function ocrRun(again) {
  const todo = again || ocrState.pages.filter((p) => p.selected);
  if (!todo.length || ocrState.running) return;
  const run = ++ocrState.runId,
    live = () => run === ocrState.runId;
  ocrState.running = true;
  if (again) ocrKeep();
  else
    ocrState.pages.forEach((p) => {
      p.status = 'idle';
      p.frac = 0;
      ocrDropResult(p);
    });
  todo.forEach((p) => {
    p.status = 'wait';
    p.frac = 0;
    if (again) Object.assign(p, { old: { result: p.result, html: p.html }, result: null, html: '' });
  });
  ocrEditor.dataset.page = '';
  ocrState.shown = null; // ข้อความเดิมบนจอไม่ใช่ของผลใหม่
  ocrState.current = ocrState.pages.indexOf(todo[0]);
  ocrState.mark = null;
  ocrState.mode = 'text';
  ocrState.started = performance.now();
  ocrSetView('result');
  ocrRenderStrip();
  ocrShowPage();
  ocrUpdateUI();
  ocrShowProgress('กำลังเตรียมไฟล์');
  const dewarp = ocrDewarp.checked,
    failed = [];
  try {
    let queue = todo.slice();
    const finish = (page, out) => {
      ocrDropResult(page);
      page.result = out.result;
      page.result.now = out.result.rows.slice();
      page.result.size = out.size;
      page.result.image = URL.createObjectURL(out.image);
      page.result.blob = out.image;
      page.status = 'done';
      page.frac = 1;
      ocrPaintStrip(page);
      if (ocrState.pages[ocrState.current] === page || !ocrState.pages[ocrState.current]?.result) {
        ocrState.current = ocrState.pages.indexOf(page);
        ocrShowPage();
      }
      ocrUpdateReview();
      ocrShowProgress();
    };
    if (!again) {
      const scans = [];
      for (const page of queue) {
        if (!live()) return;
        let out = null;
        if (page.src.doc) {
          try {
            out = await ocrTextLayer(page);
          } catch (err) {
            console.warn('text layer', err);
          }
        }
        if (!live()) return;
        if (out) finish(page, out);
        else scans.push(page);
      }
      queue = scans;
    }
    if (queue.length) {
      ocrState.started = performance.now();
      ocrState.scans = queue.slice();
      const readers = await ocrReaders(
        'ocr',
        ocrReaderCount(queue.length),
        dewarp,
        (text, frac) => {
          if (live()) ocrShowProgress(`ดาวน์โหลดตัวอ่านครั้งแรก ${Math.round((frac || 0) * 100)}%`, frac);
        },
        live,
      );
      if (!live()) return;
      ocrState.started = performance.now();
      ocrShowProgress();
      await Promise.all(
        readers.map(async (reader) => {
          while (queue.length && live()) {
            const page = queue.shift();
            page.status = 'run';
            ocrPaintStrip(page);
            ocrShowProgress();
            try {
              const canvas = await ocrPageCanvas(page);
              if (!live()) return;
              const out = await reader.read(
                canvas,
                dewarp,
                (f) => {
                  if (live()) {
                    page.frac = f;
                    ocrShowProgress();
                  }
                },
                live,
              );
              canvas.width = canvas.height = 1;
              if (!live()) return;
              finish(page, out);
            } catch (err) {
              if (!live() || err.message === '__OCR_CANCELLED__') return;
              console.error(err);
              page.status = 'error';
              page.frac = 1;
              failed.push(page);
              ocrPaintStrip(page);
            }
          }
        }),
      );
    }
    if (!live()) return;
    if (failed.length) showToast(`อ่านไม่สำเร็จ ${failed.length} หน้า`, 'error', 5200);
  } catch (err) {
    if (!live()) return;
    console.error(err);
    showToast('อ่านข้อความไม่สำเร็จ: ' + (err && err.message ? err.message : err), 'error', 6000);
    todo.forEach((p) => {
      if (!p.result) p.status = 'idle';
    });
  }
  ocrFinishRun();
}
function ocrFinishRun() {
  ocrState.running = false;
  ocrProgress.hidden = true;
  ocrRestPool('ocr');
  // ยกเลิก โหลดตัวอ่านไม่ได้ หรืออ่านไม่สำเร็จ หน้าที่ยังไม่ได้ผลใหม่กลับไปใช้ผลเดิม
  ocrState.pages.forEach((p) => {
    if (p.old) Object.assign(p, p.old, { old: null, status: 'done', frac: 1 });
  });
  if (!ocrDone().length) ocrSetView('pick');
  else if (ocr$('panes').hidden) {
    if (!ocrState.pages[ocrState.current]?.result) ocrState.current = ocrState.pages.indexOf(ocrDone()[0]);
    ocrShowPage();
  }
  ocrState.pages.forEach(ocrPaintStrip);
  ocrUpdateUI();
  ocrUpdateReview();
}
function ocrCancel() {
  if (!ocrState.running) return;
  ocrState.runId++;
  ocrKillPool('ocr');
  ocrState.pages.forEach((p) => {
    if (!p.result) {
      p.status = 'idle';
      p.frac = 0;
    }
  });
  ocrFinishRun();
}
function ocrShowProgress(label, frac) {
  const pages = ocrState.pages.filter((p) => p.selected),
    done = pages.filter((p) => p.status === 'done' || p.status === 'error').length,
    scans = (ocrState.scans || []).filter((p) => p.selected);
  const share = frac != null ? frac : pages.reduce((s, p) => s + (p.result ? 1 : p.frac), 0) / Math.max(1, pages.length);
  ocrProgress.hidden = !ocrState.running;
  ocr$('progressBar').style.width = `${Math.round(Math.min(1, share) * 100)}%`;
  let text = label || (pages.length === 1 ? 'กำลังอ่านข้อความ' : `กำลังอ่าน อ่านแล้ว ${done} จาก ${pages.length} หน้า`);
  const finished = scans.filter((p) => p.result).length;
  if (!label && finished && finished < scans.length) {
    const left =
      ((performance.now() - ocrState.started) / 1000 / scans.reduce((s, p) => s + (p.result ? 1 : p.frac), 0)) *
      scans.reduce((s, p) => s + (p.result ? 0 : 1 - p.frac), 0);
    if (left > 5) text += left > 90 ? ` เหลือราว ${Math.round(left / 60)} นาที` : ` เหลือราว ${Math.ceil(left / 5) * 5} วินาที`;
  }
  ocr$('progressLabel').textContent = text;
}
