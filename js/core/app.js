// ส่วนที่ทุกเครื่องมือใช้ร่วมกัน: ค่าที่จำไว้ ธีม ข้อความแจ้ง หน้าต่างยืนยัน สลับเครื่องมือ เปิดไฟล์ PDF
if (typeof PDFLib === 'undefined' || typeof pdfjsLib === 'undefined') {
  alert('ไม่สามารถโหลดไลบรารีที่จำเป็นได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต');
  throw new Error('PDFLib / pdf.js not loaded');
}
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const PREFS_KEY = 'pdfToolsPrefs.v1';
function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch (e) {
    return {};
  }
}
function savePrefs(patch) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(Object.assign(loadPrefs(), patch)));
  } catch (e) {}
}

// ---- UI helpers ----
function ic(name) {
  return `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}
// แต่ละเครื่องมือมี 2 สภาพ: ยังไม่มีไฟล์ (พื้นที่วางไฟล์ใหญ่) กับมีไฟล์แล้ว (พื้นที่ทำงาน + แผงตัวเลือก)
function markLoaded(tab, loaded) {
  const section = document.getElementById(tab + '-tab');
  const value = loaded ? '1' : '0';
  if (section.dataset.loaded === value) return;
  section.dataset.loaded = value;
  document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.classList.toggle('has-file', loaded);
  if (loaded) setLoadError(tab, '');
}
// ไฟล์ล่าสุด (ที่เปิดหรือที่เพิ่งสร้าง) ใช้ต่อในเครื่องมืออื่นได้โดยไม่ต้องเลือกใหม่
let recentFile = null;
function setRecent(file) {
  recentFile = file;
  document.querySelectorAll('.dz-recent').forEach((b) => {
    b.hidden = false;
    b.innerHTML = `<span>ใช้ไฟล์ล่าสุด</span> <b data-i18n-ignore>${escapeHtml(file.name)}</b>`;
  });
}
document.querySelectorAll('.dz-recent').forEach((b) =>
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (recentFile) tabLoaders[b.closest('.tab-content').id.replace('-tab', '')]([recentFile]);
  }),
);
function setLoadError(tab, message) {
  document.querySelector(`#${tab}-dropZone .dz-error`).textContent = message;
  if (message) showToast(message, 'error', 5200);
}
const PDF_EMPTY = 'ไฟล์นี้ไม่มีหน้าเอกสาร';
function loadErrorText(err) {
  if (err && (err.message === PDF_LOCKED || err.message === PDF_EMPTY)) return err.message;
  return err && err.name === 'PasswordException' ? 'เปิดไฟล์นี้ไม่ได้เพราะมีรหัสผ่าน ปลดรหัสผ่านก่อนแล้วลองใหม่' : 'เปิดไฟล์นี้ไม่ได้ ไฟล์อาจเสียหายหรือไม่ใช่ PDF';
}
// ฟอนต์สัญลักษณ์และตารางอักษรที่ไฟล์ไม่ได้ฝังมา โหลดเฉพาะเมื่อไฟล์ต้องใช้
const PDFJS_DATA = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
const pdfOpen = async (data) => {
  const task = pdfjsLib.getDocument({
    data,
    cMapUrl: PDFJS_DATA + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: PDFJS_DATA + 'standard_fonts/',
  });
  try {
    const pdfDoc = await task.promise;
    if (!pdfDoc.numPages) throw new Error(PDF_EMPTY);
    return pdfDoc;
  } catch (err) {
    task.destroy().catch(() => {}); // เปิดไม่สำเร็จก็ยังมีตัวอ่านค้างอยู่
    throw err;
  }
};
// ไฟล์ที่เปิดไว้มีตัวอ่าน (Web Worker) ของตัวเองและเก็บไฟล์ไว้ทั้งก้อน เลิกใช้แล้วต้องสั่งปิด ไม่อย่างนั้นค้างจนปิดหน้าเว็บ
const pdfClosed = new WeakSet();
function pdfClose(pdfDoc) {
  if (!pdfDoc || pdfClosed.has(pdfDoc)) return;
  pdfClosed.add(pdfDoc);
  thumbCache.delete(pdfDoc);
  pdfDoc.destroy().catch(() => {});
}
// กำลังพิมพ์อยู่ในช่องข้อความ ช่องติ๊ก แถบเลื่อน และปุ่มเลือกสีเป็น input เหมือนกันแต่ไม่ได้พิมพ์อะไร คีย์ลัดจึงยังใช้ได้
const isTyping = (el) =>
  !!el?.closest?.(
    'textarea, [contenteditable], input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file])',
  );
function isPdfFile(file) {
  return !!file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));
}
function baseName(file) {
  return ((file && file.name) || 'document').replace(/\.[^.]+$/, '');
}
function fileBar(file, pages) {
  const bar = document.createElement('div');
  bar.className = 'file-bar';
  bar.innerHTML = `${ic(isPdfFile(file) ? 'file-text' : 'image')}<div class="file-detail"><div class="file-name" data-i18n-ignore title="${escapeAttr(file.name)}">${escapeHtml(file.name)}</div><div class="file-size">${formatSize(file.size)} • ${pages} หน้า</div></div>`;
  if (isPdfFile(file)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost btn-sm';
    btn.innerHTML = `${ic('eye')}เปิดดู`;
    btn.addEventListener('click', () => window.openPdfPreview(file, file.name));
    bar.appendChild(btn);
  }
  return bar;
}
function revealResult(el) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.top >= 0 && r.bottom <= window.innerHeight - (window.innerWidth < 900 ? 130 : 8)) return;
  const side = window.innerWidth >= 900 && el.closest('.inspector');
  if (side) side.scrollTo({ top: side.scrollHeight, behavior: 'smooth' });
  else el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
// <select data-seg> แสดงเป็นปุ่มที่เห็นตัวเลือกครบ ค่าจริงยังอยู่ใน select เดิม
const segSyncers = [];
function enhanceSelect(select) {
  const box = document.createElement('div');
  box.className = 'seg' + (select.dataset.seg === 'rows' ? ' rows' : '') + (select.querySelector('[data-art]') ? ' shapes' : '');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', select.getAttribute('aria-label') || select.labels?.[0]?.textContent || '');
  const buttons = [...select.options].map((option) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.value = option.value;
    if (option.dataset.art) {
      b.innerHTML = `<svg class="shape" aria-hidden="true"><use href="#${option.dataset.art}"/></svg>`;
      b.title = option.textContent;
      b.setAttribute('aria-label', option.textContent);
    } else
      b.innerHTML = `<span>${escapeHtml(option.textContent)}</span>${option.dataset.sub ? `<small>${escapeHtml(option.dataset.sub)}</small>` : ''}`;
    b.addEventListener('click', () => {
      if (select.value !== option.value) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    box.appendChild(b);
    return b;
  });
  const sync = () =>
    buttons.forEach((b) => {
      const on = b.dataset.value === select.value;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.disabled = select.disabled;
    });
  box.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = buttons[(buttons.findIndex((b) => b.dataset.value === select.value) + step + buttons.length) % buttons.length];
    next.click();
    next.focus();
  });
  select.addEventListener('change', sync);
  new MutationObserver(sync).observe(select, { attributes: true, attributeFilter: ['disabled'] });
  select.hidden = true;
  select.insertAdjacentElement('afterend', box);
  segSyncers.push(sync);
  sync();
}
// ลากเรียงลำดับด้วยนิ้ว/ปากกา (เมาส์ใช้ drag & drop เดิม)
function enableTouchReorder(container, cardSelector, indexKey, onMove) {
  container.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.grip');
    if (!grip || e.pointerType === 'mouse') return;
    const card = grip.closest(cardSelector);
    if (!card) return;
    e.preventDefault();
    const from = Number(card.dataset[indexKey]);
    let target = null,
      lastY = e.clientY,
      timer = 0;
    grip.setPointerCapture(e.pointerId);
    card.classList.add('dragging');
    const find = (x, y) => {
      const hit = document.elementFromPoint(x, y)?.closest(cardSelector);
      const next = hit && hit !== card && container.contains(hit) ? hit : null;
      if (next !== target) {
        target?.classList.remove('drag-over');
        next?.classList.add('drag-over');
        target = next;
      }
    };
    const move = (ev) => {
      lastY = ev.clientY;
      find(ev.clientX, ev.clientY);
    };
    timer = setInterval(() => {
      // รายการถูกวาดใหม่ระหว่างลาก (ไฟล์อื่นโหลดเสร็จ) การ์ดนี้ไม่ได้รับการปล่อยนิ้วอีก ถ้าไม่หยุดเองหน้าจะเลื่อนไม่เลิก
      if (!grip.isConnected) return end({ type: 'pointercancel' });
      const edge = 110;
      if (lastY < edge) window.scrollBy(0, -12);
      else if (lastY > window.innerHeight - edge - 40) window.scrollBy(0, 12);
    }, 16);
    const end = (ev) => {
      clearInterval(timer);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      card.classList.remove('dragging');
      target?.classList.remove('drag-over');
      if (target && ev.type === 'pointerup') onMove(from, Number(target.dataset[indexKey]));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
}

const themeToggleBtn = document.getElementById('themeToggleBtn');
function applyTheme(theme, chosen) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  if (themeToggleBtn) {
    themeToggleBtn.innerHTML = ic(isDark ? 'sun' : 'moon');
    themeToggleBtn.setAttribute('aria-label', isDark ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด');
  }
  if (chosen) savePrefs({ theme: isDark ? 'dark' : 'light' });
}
if (themeToggleBtn)
  themeToggleBtn.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    applyTheme(isDark ? 'light' : 'dark', true);
  });
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', (e) => {
  if (!loadPrefs().theme) applyTheme(e.matches ? 'dark' : 'light');
});

const toastWrap = document.getElementById('toastWrap');
function showToast(message, type = 'info', timeout = 3000) {
  if (!toastWrap) return;
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.textContent = message;
  toastWrap.replaceChildren(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, timeout);
}

const confirmOverlay = document.getElementById('confirmOverlay');
const confirmTitle = document.getElementById('confirmTitle');
const confirmMessage = document.getElementById('confirmMessage');
const confirmOkBtn = document.getElementById('confirmOkBtn');
const confirmCancelBtn = document.getElementById('confirmCancelBtn');
function showConfirm({ title, message, okLabel = 'ตกลง', cancelLabel = 'ยกเลิก' }) {
  return new Promise((resolve) => {
    confirmTitle.textContent = title || 'ยืนยันการดำเนินการ';
    confirmMessage.textContent = message || '';
    confirmOkBtn.textContent = okLabel;
    confirmCancelBtn.textContent = cancelLabel;
    confirmOverlay.hidden = false;
    const cleanup = () => {
      confirmOverlay.hidden = true;
      confirmOkBtn.removeEventListener('click', onOk);
      confirmCancelBtn.removeEventListener('click', onCancel);
      document.removeEventListener('keydown', onKey);
    };
    const onOk = () => {
      cleanup();
      resolve(true);
    };
    const onCancel = () => {
      cleanup();
      resolve(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
    };
    confirmOkBtn.addEventListener('click', onOk);
    confirmCancelBtn.addEventListener('click', onCancel);
    document.addEventListener('keydown', onKey);
    confirmOkBtn.focus();
  });
}

const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
function switchTab(tabName) {
  tabBtns.forEach((b) => {
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
    b.tabIndex = active ? 0 : -1;
  });
  tabContents.forEach((c) => c.classList.toggle('active', c.id === tabName + '-tab'));
  document.body.dataset.tool = tabName;
  if (tabName === 'scan') scanNet();
  if (tabName === 'qr') qrOpen();
  else codeStop();
  // วาดไว้ตอนที่เครื่องมือนี้ซ่อนอยู่หรือจอขนาดอื่น จัดให้พอดีเมื่อกลับมา
  if (tabName === 'compress') compressRefit();
  if (tabName === 'signature') signatureRefit();
  window.scrollTo(0, 0);
  if (tabName) savePrefs({ lastTab: tabName });
}
tabBtns.forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
document.querySelector('.tabs')?.addEventListener('keydown', (e) => {
  const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
  if (!forward && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return;
  const btns = Array.from(tabBtns);
  const idx = btns.findIndex((b) => b.classList.contains('active'));
  const next = forward ? (idx + 1) % btns.length : (idx - 1 + btns.length) % btns.length;
  btns[next].focus();
  switchTab(btns[next].dataset.tab);
  e.preventDefault();
});
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey) return;
  if (/^Numpad/.test(e.code) && isTyping(e.target)) return; // Alt + แป้นตัวเลขใน Windows ใช้พิมพ์อักขระพิเศษ
  const names = Array.from(tabBtns, (b) => b.dataset.tab);
  const idx = parseInt((/^(?:Digit|Numpad)(\d)$/.exec(e.code) || [])[1] || e.key, 10) - 1; // ดูตำแหน่งปุ่ม แป้นพิมพ์ไทยจึงใช้ได้ด้วย
  if (idx >= 0 && idx < names.length && !document.querySelector('.overlay:not([hidden])')) {
    e.preventDefault();
    switchTab(names[idx]);
  }
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
function formatSize(bytes) {
  if (bytes === 0) return '0 KB';
  const k = 1024,
    sizes = ['B', 'KB', 'MB', 'GB'];
  let i = Math.floor(Math.log(bytes) / Math.log(k));
  if (+(bytes / Math.pow(k, i)).toFixed(1) >= k) i++; // ปัดแล้วครบหน่วยถัดไป ไม่ใช่ "1024 KB"
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
// edit: จะแก้ไขไฟล์ ไฟล์ที่ล็อกการแก้ไขจึงบอกตั้งแต่ตอนเปิด ไม่ใช่ตอนบันทึก
async function loadPdfForPreview(file, callback, edit = true) {
  let pdfDoc;
  try {
    pdfDoc = await pdfOpen(await file.arrayBuffer());
    if (edit && (await pdfDoc.getPermissions())) throw new Error(PDF_LOCKED);
  } catch (err) {
    pdfClose(pdfDoc);
    callback(err, null);
    return;
  }
  callback(null, pdfDoc);
}
// ภาพย่อถูกเก็บไว้ใช้ซ้ำ รายการจึงไม่กระพริบเมื่อเรียงหรือเลือกหน้าใหม่
const THUMB_CACHE_MAX = 240;
const thumbCache = new WeakMap();
async function renderPageThumbnail(pdfDoc, pageNum, scale = 0.3, extraRotation = 0) {
  if (!pdfDoc || pdfClosed.has(pdfDoc)) return null;
  try {
    let cache = thumbCache.get(pdfDoc);
    if (!cache) thumbCache.set(pdfDoc, (cache = new Map()));
    const sharp = pdfDoc.numPages <= 60 ? Math.min(1.6, Math.max(1, window.devicePixelRatio || 1)) : 1;
    const key = `${pageNum}|${scale * sharp}|${extraRotation}`;
    const hit = cache.get(key);
    if (hit && !hit.isConnected) return hit;
    const page = await pdfDoc.getPage(pageNum);
    const totalRotation = ((page.rotate || 0) + extraRotation) % 360;
    const viewport = page.getViewport({ scale: scale * sharp, rotation: totalRotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
    cache.set(key, canvas);
    if (cache.size > THUMB_CACHE_MAX) cache.delete(cache.keys().next().value);
    return canvas;
  } catch (err) {
    if (!pdfClosed.has(pdfDoc)) console.error('Error rendering page', pageNum, err);
    return null;
  }
}
// หนึ่งหน้ามีภาพย่อได้ภาพเดียว ถ้ามีอยู่แล้วให้แทนที่ ไม่ใช่เพิ่มซ้อน
function putThumbnail(mount, canvas, before) {
  const old = mount.querySelector('canvas');
  if (old) old.replaceWith(canvas);
  else mount.insertBefore(canvas, before || null);
}
// คลิกที่ภาพหน้าเพื่อเลือก Shift + คลิก เพื่อเลือกเป็นช่วง
function togglePageItem(item, grid, shift) {
  const box = item.querySelector('.page-checkbox');
  if (!box) return;
  const boxes = [...grid.querySelectorAll('.page-checkbox')];
  const at = boxes.indexOf(box),
    last = Number(grid.dataset.last ?? -1),
    value = !box.checked;
  const [a, b] = shift && last >= 0 && last < boxes.length ? [Math.min(at, last), Math.max(at, last)] : [at, at];
  for (let i = a; i <= b; i++)
    if (boxes[i].checked !== value) {
      boxes[i].checked = value;
      boxes[i].dispatchEvent(new Event('change', { bubbles: true }));
    }
  grid.dataset.last = at;
}
function renderThumbsParallel(pdfDoc, items, options = {}) {
  const { scale = 0.3, concurrency = 3, getRotation, isCancelled } = options;
  let next = 0;
  async function worker() {
    while (next < items.length) {
      if (isCancelled && isCancelled()) return;
      const i = next++;
      const item = items[i];
      if (!item || !item.mount || !item.mount.isConnected) continue;
      const angle = getRotation ? getRotation(i) : 0;
      const canvas = await renderPageThumbnail(pdfDoc, item.pageNum, scale, angle);
      if (isCancelled && isCancelled()) return;
      if (getRotation && getRotation(i) !== angle) continue; // หมุนไประหว่างโหลด ปุ่มหมุนวาดภาพใหม่ให้แล้ว
      if (canvas && item.mount.isConnected) putThumbnail(item.mount, canvas, item.before);
    }
  }
  const n = Math.max(1, Math.min(concurrency, items.length));
  return Promise.all(Array.from({ length: n }, () => worker()));
}
