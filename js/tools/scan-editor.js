// สแกนเอกสาร: หน้าต่างปรับมุม ดูผลลัพธ์ และสร้าง PDF
// ---------- หน้าต่างปรับมุมและสี ----------
const scanEd = {
  it: null, // หน้าที่กำลังปรับ
  saved: null, // ค่าก่อนเปิดหน้าต่าง
  run: 0, // เพิ่มเมื่อกดยกเลิก
  wait: false,
  again: false,
  drag: null,
  mode: 'crop',
  zoom: 1,
  src: null,
  big: null,
  bigKey: '',
  idle: 0,
  wake: null,
  nudge: null, // หน้าที่เพิ่งขยับมุมด้วยลูกศร
};
const scanEditorOverlay = se('Overlay'),
  scanStage = se('Stage'),
  scanEdCanvas = se('Canvas'),
  scanSvg = se('Lines'),
  scanOut = se('Result'),
  scanLoupe = se('Loupe'),
  scanEdLook = se('Look'),
  scanEdInk = se('Ink'),
  scanEdMode = se('Mode'),
  scanBig = se('Big'),
  scanBigCanvas = se('BigCanvas');
const scanSharpSide = matchMedia('(pointer: coarse)').matches ? 2400 : 2900;
const SCAN_WHOLE = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const scanNow = () => scanEd.it;
const scanCorners = (it) => JSON.stringify([it.edit.quad, it.edit.curves]);
function scanOpenEditor(i) {
  scanEd.saved = new Map(scanState.items.map((it) => [it, JSON.stringify(it.edit)]));
  scanEditorOverlay.hidden = false;
  scanShowPage(i);
}
// เลขหน้าและปุ่มเปลี่ยนหน้า กดได้เมื่อภาพของหน้านั้นโหลดเสร็จแล้ว
function scanPageBar() {
  const { items } = scanState,
    i = items.indexOf(scanEd.it);
  if (i < 0) return;
  se('Title').textContent = items.length > 1 ? `ปรับหน้า ${i + 1} จาก ${items.length}` : 'ปรับหน้านี้';
  se('Prev').disabled = !items[i - 1]?.thumb;
  se('Next').disabled = !items[i + 1]?.thumb;
  se('Prev').hidden = se('Next').hidden = items.length < 2;
}
function scanShowPage(i) {
  const it = scanState.items[i];
  if (!it || !it.thumb) return;
  scanSettle();
  scanEd.it = it;
  scanDropSharp();
  scanEd.zoom = 1;
  scanBig.scrollTop = scanBig.scrollLeft = 0;
  scanPageBar();
  scanEdCanvas.width = it.thumb.width;
  scanEdCanvas.height = it.thumb.height;
  scanEdCanvas.getContext('2d').drawImage(it.thumb, 0, 0);
  scanEdMode.value = scanEd.mode;
  scanEdLook.value = it.edit.look;
  scanEdInk.value = Math.round(it.edit.ink * 100);
  segSyncers.forEach((s) => s());
  se('InkRow').hidden = it.edit.look === 'photo';
  scanShowMode();
  scanLines();
  scanLive();
}
function scanFit() {
  // ภาพเต็มพื้นที่โดยไม่ต้องเลื่อน
  const it = scanNow();
  if (!it || scanEditorOverlay.hidden) return;
  if (scanEd.mode === 'see') {
    scanBigDraw();
    return;
  }
  const box = scanStage.parentElement,
    w = box.clientWidth - 28,
    h = Math.max(200, Math.min(window.innerWidth < 900 ? window.innerHeight - 500 : window.innerHeight * 0.62, 720)),
    k = Math.min(w / it.thumb.width, h / it.thumb.height);
  scanStage.style.width = `${Math.round(it.thumb.width * k)}px`;
  scanStage.style.height = `${Math.round(it.thumb.height * k)}px`;
}
function scanLines() {
  const it = scanNow(),
    q = it.edit.quad || SCAN_WHOLE,
    cv = it.edit.curves,
    line = cv ? cv.flatMap((s) => s.slice(0, -1)) : q,
    p = line.map((v) => `${(v[0] * 100).toFixed(2)},${(v[1] * 100).toFixed(2)}`).join(' ');
  scanSvg.innerHTML = `<path d="M0 0H100V100H0Z M${p.replace(/ /g, ' L').replace(/,/g, ' ')}Z" fill-rule="evenodd" class="shade"/><polygon points="${p}"/>`;
  scanStage.querySelectorAll('.pin').forEach((b, k) => {
    const v =
      k < 4 ? q[k] : cv ? cv[k - 4][cv[k - 4].length >> 1] : [(q[k - 4][0] + q[(k - 3) & 3][0]) / 2, (q[k - 4][1] + q[(k - 3) & 3][1]) / 2];
    b.style.left = `${v[0] * 100}%`;
    b.style.top = `${v[1] * 100}%`;
  });
}
// ---------- ดูผลลัพธ์ภาพใหญ่ ----------
function scanDropSharp() {
  clearTimeout(scanEd.idle);
  scanEd.wake?.(); // scanLive อาจรอตัวจับเวลานี้อยู่ ถ้าไม่ปลุก ภาพผลลัพธ์จะค้างไปตลอด
  scanFree(scanEd.src);
  scanFree(scanEd.big);
  scanEd.src = scanEd.big = null;
  scanEd.bigKey = '';
}
function scanShowMode() {
  const see = scanEd.mode === 'see';
  se('Photo').hidden = see;
  se('BigWrap').hidden = !see;
  se('Zoom').hidden = !see;
  scanFit();
}
function scanBigDraw() {
  // ภาพพอดีกว้างที่ 100% ซูมแล้วเลื่อนดูได้
  if (scanEd.mode !== 'see' || scanEditorOverlay.hidden) return;
  const c = scanEd.big || scanEd.rough;
  se('ZoomOut').disabled = scanEd.zoom <= 1;
  se('ZoomIn').disabled = scanEd.zoom >= 3.9;
  if (!c || !c.width) return;
  const room = scanBig.clientWidth - 24,
    w = Math.round(room * scanEd.zoom),
    o = scanShrink(c, Math.min(c.width, w * Math.min(3, window.devicePixelRatio || 1)));
  scanBigCanvas.width = o.width;
  scanBigCanvas.height = o.height;
  scanBigCanvas.getContext('2d').drawImage(o, 0, 0);
  scanBigCanvas.style.width = `${w}px`;
  scanBigCanvas.classList.toggle('in', scanEd.zoom > 1);
  if (o !== c) scanFree(o);
}
function scanZoom(z, x = scanBig.clientWidth / 2, y = scanBig.clientHeight / 2) {
  // จุดที่ชี้อยู่กับที่
  z = Math.max(1, Math.min(4, z));
  const k = z / scanEd.zoom,
    l = (scanBig.scrollLeft + x) * k - x,
    t = (scanBig.scrollTop + y) * k - y;
  scanEd.zoom = z;
  scanBigDraw();
  scanBig.scrollLeft = l;
  scanBig.scrollTop = t;
}
const scanShowOut = (c) => {
  const box = se('ResultBtn'),
    small = window.innerWidth < 900,
    o = scanShrink(
      c,
      Math.min(box.clientWidth - (small ? 12 : 24), ((small ? 108 : Math.min(0.46 * window.innerHeight, 430)) * c.width) / c.height) *
        Math.min(3, window.devicePixelRatio || 1),
    );
  scanOut.width = o.width;
  scanOut.height = o.height;
  scanOut.getContext('2d').drawImage(o, 0, 0);
  if (o !== c) scanFree(o);
};
async function scanLive() {
  // ผลลัพธ์สด ทำทีละงาน ข้ามค่าระหว่างทาง หยุดปรับแล้วจึงทำภาพคมชัด
  if (scanEd.wait) {
    scanEd.again = true;
    return;
  }
  scanEd.wait = true;
  clearTimeout(scanEd.idle);
  try {
    do {
      scanEd.again = false;
      const it = scanNow();
      if (!it) break;
      const key = JSON.stringify(it.edit);
      se('Wait').hidden = false;
      if (scanEd.bigKey === key) {
        se('Wait').hidden = true;
        break;
      }
      const c = await scanView(it, 900);
      if (scanNow() !== it) {
        scanFree(c);
        continue;
      }
      scanFree(scanEd.big);
      scanEd.big = null;
      scanEd.bigKey = '';
      scanFree(scanEd.rough);
      scanEd.rough = c;
      scanShowOut(c);
      scanBigDraw();
      await new Promise((ok) => {
        scanEd.wake = ok;
        scanEd.idle = setTimeout(ok, 250);
      });
      if (scanEd.again || scanNow() !== it) continue;
      if (!scanEd.src) {
        const src = await scanSource(it, scanSharpSide);
        if (scanNow() !== it) {
          scanFree(src);
          continue;
        }
        scanEd.src = src;
      }
      const big = await scanView(it, scanSharpSide, scanEd.src);
      if (scanNow() !== it || JSON.stringify(it.edit) !== key) {
        scanFree(big);
        continue;
      }
      scanFree(scanEd.big);
      scanEd.big = big;
      scanEd.bigKey = key;
      scanShowOut(big);
      scanBigDraw();
      se('Wait').hidden = true;
    } while (scanEd.again);
  } catch (err) {
    console.warn(err);
    se('Wait').hidden = true;
  } finally {
    scanEd.wait = false;
    if (scanEd.again) {
      scanEd.again = false;
      scanLive();
    }
  }
}
scanEdMode.addEventListener('change', () => {
  scanEd.mode = scanEdMode.value;
  scanShowMode();
});
const scanSee = () => {
  scanEd.mode = scanEdMode.value = 'see';
  segSyncers.forEach((f) => f());
  scanShowMode();
};
se('ResultBtn').addEventListener('click', scanSee);
se('ZoomIn').addEventListener('click', () => scanZoom(scanEd.zoom * 1.6));
se('ZoomOut').addEventListener('click', () => scanZoom(scanEd.zoom / 1.6));
scanBigCanvas.addEventListener('click', (e) => {
  const r = scanBig.getBoundingClientRect();
  scanZoom(scanEd.zoom > 1 ? 1 : 2.4, e.clientX - r.left, e.clientY - r.top);
});
function scanQuadOk(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      b = q[(i + 1) & 3],
      c = q[(i + 2) & 3],
      v = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (v <= 0.002) return false;
    s += v;
  }
  return s > 0.02;
}
const scanGrip = () => ({ from: scanNow().edit.quad || SCAN_WHOLE, bent: scanNow().edit.curves });
function scanMovePin(k, dx, dy, { from, bent }) {
  const it = scanNow(),
    q = from.map((v) => v.slice()),
    put = (i) => {
      q[i] = [Math.max(0, Math.min(1, from[i][0] + dx)), Math.max(0, Math.min(1, from[i][1] + dy))];
    };
  if (k < 4) put(k);
  else {
    put(k - 4);
    put((k - 3) & 3);
  }
  if (!scanQuadOk(q)) return;
  // ขอบที่โค้งอยู่แล้วขยับตามมุมที่ลาก
  const shift = q.map((v, i) => [v[0] - from[i][0], v[1] - from[i][1]]);
  it.edit.quad = q;
  it.edit.found = it.edit.own = true;
  it.edit.curves =
    bent &&
    bent.map((s, z) => {
      const a = shift[z],
        b = shift[(z + 1) & 3],
        n = s.length - 1;
      return s.map((p, i) => [p[0] + a[0] + ((b[0] - a[0]) * i) / n, p[1] + a[1] + ((b[1] - a[1]) * i) / n]);
    });
  scanLines();
  scanLive();
}
// งานหาขอบที่ยังไม่เสร็จของหน้านั้น กดสร้าง PDF ทันทีจะรอให้ครบก่อน
function scanHold(it, work) {
  it.jobs = (it.jobs || 0) + 1;
  it.ready = Promise.all([it.ready, work]).finally(() => it.jobs--);
}
// ผลที่มาช้ากว่าการปิดหน้าต่าง: ยกเลิกไปแล้วไม่ใช้ ตกลงไปแล้วยังใช้ได้และวาดการ์ดให้ตรงกัน
function scanLate(it, run, change) {
  if (it.gone || run !== scanEd.run) return;
  Object.assign(it.edit, change, { own: true });
  if (scanNow() === it) {
    scanLines();
    scanLive();
  } else if (scanEditorOverlay.hidden) {
    scanResult.hidden = true;
    scanPaint(it);
  }
}
// ปล่อยมุมแล้ว ขอบแต่ละด้านจะโค้งตามกระดาษให้เอง โดยมุมอยู่ตรงที่วางไว้
function scanCling(it) {
  if (!it || !it.thumb || !it.edit.quad) return;
  const { run } = scanEd,
    was = scanCorners(it);
  scanHold(
    it,
    imageWork({ job: 'find', im: scanPixels(it.thumb), from: it.edit.quad, bent: it.edit.curves })
      .then((r) => {
        if (r?.curves && !(scanEd.drag && scanNow() === it) && scanCorners(it) === was) scanLate(it, run, { curves: r.curves });
      })
      .catch(console.warn),
  );
}
// ขยับมุมด้วยลูกศร รอให้หยุดก่อนจึงหาขอบโค้ง เปลี่ยนหน้าหรือกดตกลงก่อนก็หาให้ทันที
function scanSettle() {
  clearTimeout(scanEd.later);
  const it = scanEd.nudge;
  scanEd.nudge = null;
  scanCling(it);
}
function scanShowLoupe(k) {
  const it = scanNow(),
    q = it.edit.quad || SCAN_WHOLE,
    v = k < 4 ? q[k] : null;
  scanLoupe.hidden = !v;
  if (!v) return;
  const S = scanLoupe.width,
    x = scanLoupe.getContext('2d'),
    W = it.thumb.width,
    H = it.thumb.height,
    r = Math.max(W, H) * 0.05;
  x.fillStyle = '#555';
  x.fillRect(0, 0, S, S);
  x.drawImage(it.thumb, v[0] * W - r, v[1] * H - r, 2 * r, 2 * r, 0, 0, S, S);
  x.strokeStyle = '#2740c2';
  x.lineWidth = 2.5;
  x.beginPath();
  [q[(k + 1) & 3], q[(k + 3) & 3]].forEach((o) => {
    x.moveTo(S / 2, S / 2);
    x.lineTo(S / 2 + ((((o[0] - v[0]) * W) / r) * S) / 2, S / 2 + ((((o[1] - v[1]) * H) / r) * S) / 2);
  });
  x.stroke();
  scanLoupe.style.left = v[0] < 0.5 ? 'auto' : '8px';
  scanLoupe.style.right = v[0] < 0.5 ? '8px' : 'auto';
  scanLoupe.style.top = v[1] < 0.5 ? 'auto' : '8px';
  scanLoupe.style.bottom = v[1] < 0.5 ? '8px' : 'auto';
}
scanStage.insertAdjacentHTML(
  'beforeend',
  Array.from(
    { length: 8 },
    (_, i) => `<button type="button" class="pin${i > 3 ? ' mid' : ''}" aria-label="${i < 4 ? 'มุมกระดาษ' : 'ขอบกระดาษ'}"></button>`,
  ).join(''),
);
scanStage.querySelectorAll('.pin').forEach((b, k) => {
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    b.focus();
    b.setPointerCapture(e.pointerId);
    scanEd.drag = { k, x: e.clientX, y: e.clientY, ...scanGrip() };
    scanShowLoupe(k);
  });
  b.addEventListener('pointermove', (e) => {
    const d = scanEd.drag;
    if (!d || d.k !== k) return;
    const r = scanStage.getBoundingClientRect();
    d.moved = true;
    scanMovePin(k, (e.clientX - d.x) / r.width, (e.clientY - d.y) / r.height, d);
    scanShowLoupe(k);
  });
  ['pointerup', 'pointercancel'].forEach((t) =>
    b.addEventListener(t, () => {
      if (!scanEd.drag) return;
      const moved = scanEd.drag.moved;
      scanEd.drag = null;
      scanLoupe.hidden = true;
      if (moved) scanCling(scanNow());
    }),
  );
  b.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const s = e.shiftKey ? 0.02 : 0.004;
    scanMovePin(k, d[0] * s, d[1] * s, scanGrip());
    clearTimeout(scanEd.later);
    scanEd.nudge = scanNow();
    scanEd.later = setTimeout(scanSettle, 500);
  });
});
se('Auto').addEventListener('click', () => scanHold(scanNow(), scanAuto(scanNow())));
async function scanAuto(it) {
  const { run } = scanEd,
    was = scanCorners(it),
    b = se('Auto');
  b.disabled = true;
  try {
    const img = await scanLoadImage(it.url),
      big = scanDraw(img, 1500);
    img.src = '';
    const r = await scanFind(big, { force: true });
    scanFree(big);
    if (scanCorners(it) !== was) return; // ลากมุมเองไประหว่างหา
    if (r.quad) scanLate(it, run, { quad: r.quad, curves: r.curves, found: true });
    else if (scanNow() === it) showToast('ไม่พบขอบกระดาษ ลากมุมเองได้เลย');
  } catch (err) {
    console.warn(err);
    if (scanNow() === it) showToast('หาขอบกระดาษไม่สำเร็จ ลากมุมเองได้เลย', 'error');
  } finally {
    b.disabled = false;
  }
}
se('Whole').addEventListener('click', () => {
  const e = scanNow().edit;
  e.quad = null;
  e.curves = null;
  e.found = false;
  e.own = true;
  scanLines();
  scanLive();
});
se('Rotate').addEventListener('click', () => {
  const e = scanNow().edit;
  e.turn = (e.turn + 90) % 360;
  e.turned = true;
  scanLive();
});
const scanGo = (step) => scanShowPage(scanState.items.indexOf(scanEd.it) + step);
se('Prev').addEventListener('click', () => scanGo(-1));
se('Next').addEventListener('click', () => scanGo(1));
scanEdLook.addEventListener('change', () => {
  scanNow().edit.look = scanEdLook.value;
  se('InkRow').hidden = scanEdLook.value === 'photo';
  scanLive();
});
scanEdInk.addEventListener('input', () => {
  scanNow().edit.ink = +scanEdInk.value / 100;
  scanLive();
});
function scanCloseEditor(keep) {
  if (scanEditorOverlay.hidden) return;
  scanEditorOverlay.hidden = true;
  scanLoupe.hidden = true;
  if (!keep) {
    scanEd.run++;
    scanEd.nudge = null;
    scanEd.saved.forEach((was, it) => {
      it.edit = JSON.parse(was);
    });
  } else if ([...scanEd.saved].some(([it, was]) => JSON.stringify(it.edit) !== was)) scanResult.hidden = true;
  scanSettle();
  const { it } = scanEd;
  scanEd.it = scanEd.saved = null;
  scanDropSharp();
  scanFree(scanEd.rough);
  scanEd.rough = null;
  scanState.items.forEach(scanPaint);
  it?.card?.focus({ preventScroll: true });
}
se('ApplyBtn').addEventListener('click', () => scanCloseEditor(true));
se('CancelBtn').addEventListener('click', () => scanCloseEditor(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !scanEditorOverlay.hidden) {
    e.preventDefault();
    scanCloseEditor(false);
  }
});
window.addEventListener('resize', scanFit);

// ---------- สร้าง PDF ----------
function scanSheetSize(ratio) {
  // ขนาดหน้า และกรอบที่วางภาพ
  const land = ratio > 1,
    m = +scanMargin.value,
    pick = scanPageSize.value,
    A = [595.28, 841.89],
    near = Math.abs(Math.log((land ? 1 / ratio : ratio) * Math.SQRT2)) < 0.045;
  let [w, h] = pick === 'letter' ? [612, 792] : A;
  if (land) [w, h] = [h, w];
  if (pick === 'auto' && !near) {
    if (land) h = w / ratio;
    else w = h * ratio;
    if (Math.min(w, h) < 72) {
      const k = 72 / Math.min(w, h);
      w *= k;
      h *= k;
    }
    return { w: w + 2 * m, h: h + 2 * m, x: m, y: m, iw: w, ih: h };
  }
  if (near && pick !== 'letter' && !m) return { w, h, x: 0, y: 0, iw: w, ih: h }; // A4 เต็มหน้าพอดี
  const k = Math.min((w - 2 * m) / ratio, h - 2 * m),
    iw = k * ratio,
    ih = k;
  return { w, h, x: (w - iw) / 2, y: (h - ih) / 2, iw, ih };
}
scanCreateBtn.addEventListener('click', async () => {
  if (scanState.busy) {
    scanState.run++;
    scanState.busy = false;
    ocrKillPool('scan');
    scanProgress.style.display = 'none';
    scanUpdateUI();
    scanSharpen();
    return;
  }
  const run = ++scanState.run,
    live = () => run === scanState.run,
    withText = scanText.checked;
  scanState.busy = true;
  scanResult.hidden = true;
  scanProgress.style.display = 'block';
  scanProgressBar.style.width = '0';
  scanUpdateUI();
  try {
    if (scanState.items.some((it) => it.finding || it.jobs)) {
      scanStatus.textContent = 'กำลังหาขอบกระดาษ...';
      await Promise.all(scanState.items.map((it) => it.ready));
      if (!live()) return;
    }
    // ใช้ค่าของแต่ละหน้าตอนกดสร้าง ผลหามุมที่มาช้าจึงไม่ทำให้บางหน้าต่างไป
    const items = scanState.items.map((it) => ({ url: it.url, edit: JSON.parse(JSON.stringify(it.edit)) })),
      n = items.length;
    if (!n) {
      scanState.busy = false;
      scanUpdateUI();
      return;
    }
    const doc = await PDFLib.PDFDocument.create(),
      ctx = doc.context,
      made = new Array(n);
    let next = 0,
      done = 0,
      font = null,
      reader = null;
    const tell = () => {
      scanStatus.textContent = n > 1 ? `กำลังประมวลผลหน้า ${Math.min(done + 1, n)}/${n}` : 'กำลังสร้างไฟล์...';
      scanProgressBar.style.width = `${Math.round((done / n) * 100)}%`;
    };
    tell();
    if (withText) {
      [reader] = await ocrReaders(
        'scan',
        1,
        false,
        (t, f) => {
          if (live()) scanStatus.textContent = `ดาวน์โหลดตัวอ่านครั้งแรก ${Math.round((f || 0) * 100)}%`;
        },
        live,
      );
      if (!live()) return;
      tell();
    }
    const make = async (it, turn) => {
      const img = await scanLoadImage(it.url),
        c = scanDraw(img, 1e5);
      img.src = '';
      const im = scanPixels(c);
      scanFree(c);
      return imageWork(scanJob(it, { im, turn: (it.edit.turn + turn) % 360, pixels: withText }));
    };
    // ภาพใหญ่กินหน่วยความจำ ทำพร้อมกันไม่เกินสองหน้า
    await Promise.all(
      Array.from({ length: withText ? 1 : Math.min(2, imageWorkers()) }, async () => {
        while (next < n && live()) {
          const i = next++;
          let r = await make(items[i], 0),
            lines = null;
          if (withText && live()) {
            const read = async () => {
              const c = document.createElement('canvas');
              c.width = r.w;
              c.height = r.h;
              c.getContext('2d', { willReadFrequently: true }).putImageData(new ImageData(r.pixels, r.w, r.h), 0, 0);
              r.pixels = null;
              const o = await reader.read(
                c,
                false,
                (f) => {
                  if (live()) scanProgressBar.style.width = `${Math.round(((done + 0.9 * f) / n) * 100)}%`;
                },
                live,
              );
              scanFree(c);
              return o.result;
            };
            let o = await read();
            if (o.rotation && live()) {
              r = await make(items[i], o.rotation);
              o = await read();
            } // กลับหัวหรือตะแคง หมุนให้ถูกทาง
            lines = o.lines.map((l) => ({ words: l.words.map((w) => ({ text: w.text, q: w.src || w.q })) }));
          }
          if (!live()) return;
          made[i] = { r: r.r, ratio: r.ratio, lines };
          done++;
          tell();
        }
      }),
    );
    if (!live()) return;
    for (const p of made) {
      const s = scanSheetSize(p.ratio),
        sheet = doc.addPage([s.w, s.h]),
        name = sheet.node.newXObject('Im', ctx.register(compressXObject(ctx, p.r)));
      sheet.node.addContentStream(ctx.register(ctx.flateStream(`q ${s.iw} 0 0 ${s.ih} ${s.x} ${s.y} cm ${name.toString()} Do Q`)));
      if (p.lines && p.lines.length) {
        font = font || ocrBlankFont(doc);
        ocrAddText(
          doc,
          sheet,
          p.lines.flatMap((l) => l.words.map((w) => ({ text: w.text, q: w.q.map((v) => [s.x + v[0] * s.iw, s.y + (1 - v[1]) * s.ih]) }))),
          font,
        );
      }
    }
    const bytes = await doc.save({ useObjectStreams: true });
    if (!live()) return;
    if (scanState.lastUrl) URL.revokeObjectURL(scanState.lastUrl);
    const d = new Date(),
      two = (v) => String(v).padStart(2, '0'),
      name = `scan_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}.pdf`,
      blob = new Blob([bytes], { type: 'application/pdf' });
    scanState.lastUrl = URL.createObjectURL(blob);
    setRecent(new File([blob], name, { type: 'application/pdf' }));
    scanDownloadLink.href = scanState.lastUrl;
    scanDownloadLink.download = name;
    scanState.busy = false;
    scanUpdateUI();
    scanStatus.textContent = `${n} หน้า ${formatSize(bytes.length)}`;
    scanResult.hidden = false;
    revealResult(scanResult);
  } catch (err) {
    if (!live()) return;
    console.error(err);
    scanState.busy = false;
    scanUpdateUI();
    scanStatus.textContent = '✕ สร้าง PDF ไม่สำเร็จ: ' + err.message;
    showToast('สร้าง Scan to PDF ไม่สำเร็จ', 'error');
  } finally {
    if (live()) {
      scanProgress.style.display = 'none';
      if (withText) ocrRestPool('scan');
    }
    if (!scanState.busy) scanSharpen();
  }
});
scanDropZone.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return; // การ์ดที่ลากเรียงลำดับผ่านมา ไม่ใช่ไฟล์จากเครื่อง
  e.preventDefault();
  scanDropZone.classList.add('dragover');
});
scanDropZone.addEventListener('dragleave', () => scanDropZone.classList.remove('dragover'));
scanDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  scanDropZone.classList.remove('dragover');
  scanAddFiles(e.dataTransfer.files);
});
scanFileInput.addEventListener('change', (e) => scanAddFiles(e.target.files));
scanCameraInput.addEventListener('change', (e) => scanAddFiles(e.target.files));
scanClearBtn.addEventListener('click', async () => {
  if (
    scanState.busy ||
    (scanState.items.length &&
      !(await showConfirm({ title: 'ล้างภาพสแกน', message: `ต้องการล้างภาพ ${scanState.items.length} หน้าใช่หรือไม่`, okLabel: 'ล้าง' })))
  )
    return;
  scanState.items.forEach(scanDispose);
  scanState.items = [];
  if (scanState.lastUrl) URL.revokeObjectURL(scanState.lastUrl);
  scanState.lastUrl = null;
  scanRender();
});
