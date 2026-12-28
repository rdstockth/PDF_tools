// สแกนเอกสาร: รายการหน้าและการ์ด
// ========== Scan to PDF ==========
/* แต่ละหน้า: { file, url, thumb, view, edit }
 * edit = { quad: 4 มุม 0..1 หรือ null (ทั้งภาพ), curves: ขอบที่โค้ง 4 ด้าน หรือ null, found: มุมเป็นมุมกระดาษจริง, turn: หมุน, look, ink: ความเข้ม -1..1,
 *          own: ผู้ใช้กำหนดมุมเองแล้ว, turned: ผู้ใช้หมุนเองแล้ว } */
const scanState = { items: [], busy: false, dragIndex: null, lastUrl: null, run: 0 };
const sc = (id) => document.getElementById('scan-' + id),
  se = (id) => document.getElementById('scanEditor' + id);
const scanDropZone = sc('dropZone'),
  scanFileInput = sc('fileInput'),
  scanCameraInput = sc('cameraInput'),
  scanPreviewContainer = sc('previewContainer'),
  scanCreateBtn = sc('createBtn'),
  scanClearBtn = sc('clearBtn'),
  scanResult = sc('result'),
  scanStatus = sc('status'),
  scanDownloadLink = sc('downloadLink'),
  scanProgress = sc('progress'),
  scanProgressBar = sc('progressBar'),
  scanLook = sc('look'),
  scanText = sc('text'),
  scanPageSize = sc('pageSize'),
  scanMargin = sc('margin');
// iOS Safari refuses canvases above 16,777,216 px (they silently render blank), so stay under it.
const SCAN_MAX_PIXELS = 16_000_000,
  SCAN_VIEW = 900;
function scanIsImage(f) {
  if (!f) return false;
  const t = f.type || '';
  if (t) return /^image\//i.test(t) && !/svg/i.test(t);
  return /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name || '');
}
function scanLoadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ไม่สามารถอ่านภาพได้'));
    img.src = url;
  });
}
function scanDraw(img, side, pixels = SCAN_MAX_PIXELS) {
  // ย่อภาพลงแคนวาส
  const iw = img.naturalWidth || img.width,
    ih = img.naturalHeight || img.height,
    k = Math.min(1, side / Math.max(iw, ih), Math.sqrt(pixels / (iw * ih))),
    c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(iw * k));
  c.height = Math.max(1, Math.round(ih * k));
  const x = c.getContext('2d', { alpha: false, willReadFrequently: true });
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const scanPixels = (c) => ({
  type: 'rgba',
  bytes: c.getContext('2d').getImageData(0, 0, c.width, c.height).data,
  w: c.width,
  h: c.height,
  n: 4,
});
const scanFree = (c) => {
  if (c) c.width = c.height = 0;
};
const scanJob = (it, more) =>
  Object.assign(
    {
      job: 'scan',
      quad: it.edit.quad,
      curves: it.edit.curves,
      found: it.edit.found,
      turn: it.edit.turn,
      look: it.edit.look,
      ink: it.edit.ink,
    },
    more,
  );

// ตัวช่วยหามุม (1.7 MB) โหลดครั้งแรกครั้งเดียวแล้วเก็บไว้ในเบราว์เซอร์ ถ้าโหลดไม่ได้ก็ยังหามุมจากเส้นขอบได้
const SCAN_NET = {
  url: 'https://cdn.jsdelivr.net/npm/scanic-ml@0.3.0/dist/doccornernet_lean.bin',
  size: 1736228,
  sha: '88eb2562096d97df4640f68e8b181553d473319667477b9f44d0de750d12630a',
};
var scanNetWait = null;
function scanNet() {
  scanNetWait =
    scanNetWait ||
    (async () => {
      let cache = null;
      try {
        cache = self.caches ? await caches.open('pdf-tools-scan-v1') : null;
      } catch (e) {}
      const good = async (b) => {
        if (b.length !== SCAN_NET.size) return false;
        if (!(self.crypto && crypto.subtle)) return true;
        const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
        return Array.from(d, (v) => v.toString(16).padStart(2, '0')).join('') === SCAN_NET.sha;
      };
      const hit = cache && (await cache.match(SCAN_NET.url).catch(() => null));
      if (hit) {
        const b = new Uint8Array(await hit.arrayBuffer());
        if (await good(b)) return b;
      }
      const r = await fetch(SCAN_NET.url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = new Uint8Array(await r.arrayBuffer());
      if (!(await good(b))) throw new Error('corner network');
      if (cache) cache.put(SCAN_NET.url, new Response(b.slice())).catch(() => {});
      return b;
    })().catch((e) => {
      console.warn(e);
      scanNetWait = null;
      return null;
    });
  return scanNetWait;
}
async function scanFind(canvas, more) {
  let slow = setTimeout(() => {
    scanStatus.textContent = 'กำลังโหลดตัวช่วยหามุม ครั้งแรก 1.7 MB';
  }, 700);
  const net = await Promise.race([scanNet(), new Promise((ok) => setTimeout(ok, 12000, null))]);
  clearTimeout(slow);
  return imageWork(Object.assign({ job: 'find', im: scanPixels(canvas), net }, more));
}
async function scanAddFiles(files) {
  if (scanState.busy) {
    showToast('กรุณารอให้งานปัจจุบันเสร็จก่อน', 'info');
    return;
  }
  const valid = Array.from(files || []).filter(scanIsImage);
  scanFileInput.value = '';
  scanCameraInput.value = '';
  if (!valid.length) {
    showToast('กรุณาเลือกไฟล์รูปภาพ', 'error');
    return;
  }
  let failed = 0;
  const fresh = [];
  for (const file of valid) {
    if (file.size > MAX_RECOMMENDED_FILE_SIZE) {
      showToast(`ข้าม ${file.name}: ไฟล์ใหญ่เกิน 150 MB`, 'error');
      continue;
    }
    const it = {
      file,
      url: URL.createObjectURL(file),
      thumb: null,
      view: null,
      key: '',
      finding: true,
      edit: { quad: null, curves: null, found: false, turn: 0, look: scanLook.value, ink: 0, own: false, turned: false },
    };
    it.ready = new Promise((ok) => {
      it.found = ok;
    });
    fresh.push(it);
    scanState.items.push(it);
  }
  scanRender();
  // หามุมกระดาษทีละภาพ การ์ดเปลี่ยนเป็นหน้าที่ตัดแล้วเมื่อเสร็จ
  const one = async (it) => {
    try {
      const img = await scanLoadImage(it.url);
      if (it.gone) return; // ลบไประหว่างโหลด
      it.size = [img.naturalWidth, img.naturalHeight];
      it.thumb = scanDraw(img, SCAN_VIEW);
      const big = scanDraw(img, 1500);
      img.src = '';
      scanPaint(it);
      scanPageBar();
      const r = await scanFind(big, { way: true });
      scanFree(big);
      scanFound(it, r);
    } catch (err) {
      console.warn(err);
      if (!it.thumb && !it.gone) {
        failed++;
        const i = scanState.items.indexOf(it);
        if (i >= 0) scanState.items.splice(i, 1);
        scanDispose(it);
        scanRender();
      }
    }
    it.finding = false;
    if (!it.gone) scanPaint(it);
    scanUpdateUI();
  };
  const queue = fresh.slice();
  await Promise.all(
    Array.from({ length: Math.min(2, imageWorkers()) }, async () => {
      while (queue.length) {
        const it = queue.shift();
        if (!it.gone) await one(it);
        it.found();
      }
    }),
  );
  if (failed) showToast(`เปิดภาพไม่ได้ ${failed} ไฟล์ — เบราว์เซอร์นี้อาจไม่รองรับรูปแบบภาพนั้น (เช่น HEIC นอก Safari)`, 'error', 5200);
}
// มุมที่หาได้มาถึงทีหลัง: ไม่ทับมุมหรือการหมุนที่ผู้ใช้ปรับเองระหว่างรอ และใส่ในชุดที่จำไว้ด้วย กดยกเลิกในหน้าต่างปรับแล้วจึงไม่หาย
function scanFound(it, r) {
  const set = (e) => Object.assign(e, !e.own && { quad: r.quad, curves: r.curves, found: r.found }, !e.turned && { turn: r.turn || 0 }),
    was = scanEd.saved && scanEd.saved.get(it);
  set(it.edit);
  if (was) scanEd.saved.set(it, JSON.stringify(set(JSON.parse(was))));
  if (scanNow() === it) {
    scanLines();
    scanLive();
  }
}
function scanDispose(it) {
  it.found();
  URL.revokeObjectURL(it.url);
  scanFree(it.thumb);
  scanFree(it.view);
  it.thumb = it.view = null;
  it.gone = true;
}

// ---------- การ์ดหน้า ----------
function scanUpdateUI() {
  const n = scanState.items.length;
  markLoaded('scan', n > 0);
  scanCreateBtn.disabled = !n;
  scanCreateBtn.textContent = scanState.busy ? 'หยุด' : 'สร้าง PDF';
  scanClearBtn.disabled = !n || scanState.busy;
  [scanFileInput, scanCameraInput, scanLook, scanText, scanPageSize, scanMargin].forEach((x) => {
    x.disabled = scanState.busy;
  });
  scanPreviewContainer.classList.toggle('scan-busy', scanState.busy);
  if (!scanState.busy) scanStatus.textContent = n ? `${n} หน้า` : 'เลือกหรือถ่ายภาพเอกสารอย่างน้อย 1 ภาพ';
}
function scanRender() {
  scanResult.hidden = true;
  scanState.dragIndex = null; // การ์ดที่กำลังลากถูกวาดใหม่ เบราว์เซอร์จะไม่แจ้งว่าปล่อยแล้ว
  scanPreviewContainer.innerHTML = '';
  scanState.items.forEach((it, i) => {
    const card = document.createElement('article');
    card.className = 'scan-card';
    card.draggable = true;
    card.dataset.index = i;
    card.tabIndex = 0;
    card.setAttribute('aria-label', `หน้า ${i + 1} กดลูกศรเพื่อย้าย`);
    card.innerHTML = `<div class="scan-image-wrap" title="${escapeAttr(it.file.name)}"><span class="scan-page-num">${i + 1}</span><span class="grip" title="ลากเพื่อเรียงลำดับ">${ic('grip-vertical')}</span><span class="scan-far" title="จุดทศนิยมและตัวหนังสือเล็กอาจหาย ลองถ่ายให้กระดาษเต็มภาพ" hidden><span>ถ่ายไกลไป</span> <span>ตัว⁠เล็ก⁠อาจ⁠ไม่⁠ชัด</span></span></div><div class="scan-card-actions"><button type="button" data-action="edit">${ic('crop')}ปรับ</button><button type="button" data-action="rotate" title="หมุน 90°" aria-label="หมุน 90°">${ic('rotate-cw')}</button><button type="button" data-action="remove" class="danger-soft" title="ลบภาพ" aria-label="ลบภาพ">${ic('trash-2')}</button></div>`;
    scanPreviewContainer.appendChild(card);
    it.card = card;
    scanPaint(it);
  });
  scanPageBar();
  scanUpdateUI();
}
// กระดาษราว A4 ที่ละเอียดไม่ถึง 100 จุดต่อนิ้ว: จุดทศนิยมกับตัวเล็กเริ่มหายตั้งแต่ในภาพถ่าย
function scanFar(it) {
  if (!it.size || it.finding) return false;
  const q = it.edit.quad || [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    len = (a, b) => Math.hypot((q[a][0] - q[b][0]) * it.size[0], (q[a][1] - q[b][1]) * it.size[1]),
    w = [len(0, 1), len(3, 2)],
    h = [len(0, 3), len(1, 2)],
    land = w[0] + w[1] > h[0] + h[1],
    r = (w[0] + w[1]) / (h[0] + h[1]);
  if (Math.abs(Math.log((land ? 1 / r : r) * Math.SQRT2)) > 0.3) return false;
  return Math.min(...w.map((v) => v / (land ? 11.69 : 8.27)), ...h.map((v) => v / (land ? 8.27 : 11.69))) < 100;
}
function scanMount(it, canvas) {
  const wrap = it.card && it.card.firstChild;
  if (!wrap) return;
  wrap.querySelector('canvas')?.remove();
  if (canvas) {
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `ภาพเอกสารหน้า ${scanState.items.indexOf(it) + 1}`);
    wrap.prepend(canvas);
  }
  wrap.classList.toggle('finding', !!it.finding);
  wrap.querySelector('.scan-far').hidden = !scanFar(it);
}
async function scanView(it, side, src = it.thumb) {
  // วาดหน้าที่ปรับแล้วลงแคนวาส
  const r = await imageWork(scanJob(it, { im: scanPixels(src), side })),
    c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  c.getContext('2d').putImageData(new ImageData(r.pixels, r.w, r.h), 0, 0);
  return c;
}
async function scanSource(it, side) {
  const img = await scanLoadImage(it.url),
    c = scanDraw(img, side);
  img.src = '';
  return c;
}
// ย่อทีละครึ่ง เส้นบางและจุดไข่ปลาจึงจางลงตามจริง ไม่ขาดหาย
function scanShrink(from, w) {
  let c = from;
  const step = (W, H) => {
    const o = document.createElement('canvas');
    o.width = Math.max(1, W);
    o.height = Math.max(1, H);
    const x = o.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, o.width, o.height);
    if (c !== from) scanFree(c);
    c = o;
  };
  while (c.width > 2 * w) step(Math.round(c.width / 2), Math.round(c.height / 2));
  if (c.width > w) step(Math.round(w), Math.round((c.height * w) / c.width));
  return c;
}
// การ์ดขึ้นภาพหยาบก่อนเพื่อให้เห็นทันที แล้วทำภาพคมชัดจากรูปต้นฉบับตามหลังทีละหน้า
async function scanSharpen() {
  if (scanState.sharp) return;
  scanState.sharp = true;
  try {
    for (
      let it;
      !scanState.busy && scanEditorOverlay.hidden && (it = scanState.items.find((i) => i.view && !i.finding && i.fine !== i.key));
    ) {
      const key = it.key;
      let c = null;
      try {
        const src = await scanSource(it, 1800),
          big = await scanView(it, 1800, src);
        scanFree(src);
        c = scanShrink(big, 640 * Math.min(1, big.width / big.height));
        if (c !== big) scanFree(big);
      } catch (err) {
        console.warn(err);
      }
      if (it.gone || it.key !== key) {
        scanFree(c);
        continue;
      }
      it.fine = key;
      if (c) {
        it.view = c;
        scanMount(it, c);
      }
    }
  } finally {
    scanState.sharp = false;
  }
}
async function scanPaint(it) {
  if (it.gone || !it.thumb) {
    scanMount(it, null);
    return;
  }
  if (it.finding) {
    scanMount(it, it.thumb);
    return;
  }
  const key = JSON.stringify(it.edit);
  if (it.key === key && it.view) {
    scanMount(it, it.view);
    scanSharpen();
    return;
  }
  it.key = key;
  if (!it.view) scanMount(it, it.thumb);
  try {
    const c = await scanView(it, 640);
    if (it.gone || it.key !== key) return;
    it.view = c;
    scanMount(it, c);
    scanSharpen();
  } catch (err) {
    console.warn(err);
  }
}
function scanMove(from, to) {
  if (scanState.busy) return;
  const [m] = scanState.items.splice(from, 1);
  scanState.items.splice(to, 0, m);
  scanRender();
}
enableTouchReorder(scanPreviewContainer, '.scan-card', 'index', scanMove);
scanPreviewContainer.addEventListener('dragstart', (e) => {
  const c = e.target.closest('.scan-card');
  if (!c || scanState.busy || c.classList.contains('dragging') || e.target.closest('button')) {
    e.preventDefault();
    return;
  }
  scanState.dragIndex = +c.dataset.index;
  c.classList.add('dragging');
  e.dataTransfer.setData('text/plain', ''); // Safari ยกเลิกการลากที่ไม่มีข้อมูลแนบ
});
scanPreviewContainer.addEventListener('dragend', (e) => {
  e.target.closest('.scan-card')?.classList.remove('dragging');
  scanState.dragIndex = null;
});
scanPreviewContainer.addEventListener('dragover', (e) => {
  const c = e.target.closest('.scan-card');
  if (c && scanState.dragIndex != null) {
    e.preventDefault();
    c.classList.add('drag-over');
  }
});
scanPreviewContainer.addEventListener('dragleave', (e) => e.target.closest('.scan-card')?.classList.remove('drag-over'));
scanPreviewContainer.addEventListener('drop', (e) => {
  const c = e.target.closest('.scan-card'),
    from = scanState.dragIndex;
  if (!c || from == null) return;
  e.preventDefault();
  c.classList.remove('drag-over');
  if (+c.dataset.index !== from) scanMove(from, +c.dataset.index);
});
scanPreviewContainer.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (!e.target.classList.contains('scan-card')) return;
  if (e.key === 'Enter') {
    const i = +e.target.dataset.index;
    if (!scanState.busy && !scanState.items[i].finding) scanOpenEditor(i);
    return;
  }
  if (!step) return;
  e.preventDefault();
  const from = +e.target.dataset.index,
    to = from + step;
  if (to < 0 || to >= scanState.items.length) return;
  scanMove(from, to);
  scanPreviewContainer.querySelector(`.scan-card[data-index="${to}"]`)?.focus();
});
scanPreviewContainer.addEventListener('click', (e) => {
  const card = e.target.closest('.scan-card'),
    a =
      e.target.closest('button[data-action]')?.dataset.action ||
      (e.target.closest('.scan-image-wrap') && !e.target.closest('.grip') ? 'edit' : '');
  if (!card || !a || scanState.busy) return;
  const i = +card.dataset.index,
    it = scanState.items[i];
  if (a === 'remove') {
    scanDispose(it);
    scanState.items.splice(i, 1);
    scanRender();
  } else if (a === 'rotate') {
    it.edit.turned = true;
    it.edit.turn = (it.edit.turn + 90) % 360;
    scanResult.hidden = true;
    scanPaint(it);
  } else if (!it.finding) scanOpenEditor(i);
});
scanLook.addEventListener('change', () => {
  savePrefs({ scanLook: scanLook.value });
  scanResult.hidden = true;
  scanState.items.forEach((it) => {
    it.edit.look = scanLook.value;
    scanPaint(it);
  });
});
[scanText, scanPageSize, scanMargin].forEach((el) =>
  el.addEventListener('change', () => {
    scanResult.hidden = true;
  }),
);
scanText.addEventListener('change', () => savePrefs({ scanText: scanText.checked ? '1' : '0' }));
