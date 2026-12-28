// ลงลายเซ็น
// ========== Signature ==========
const signatureState = {
  file: null,
  pdfDoc: null,
  pageCount: 0,
  currentPage: 0,
  mode: 'typed',
  drawHasInk: false,
  imageDataUrl: null,
  imageName: '',
  placements: [],
  selectedId: null,
  nextId: 1,
  renderToken: 0,
  pageRatio: 1,
  shownPage: null, // หน้าที่เห็นบนจอจริง ระหว่างเปลี่ยนหน้าเป็น null จนกว่าหน้าใหม่จะวาดเสร็จ
  saving: null, // ไฟล์ที่กำลังบันทึก
};
const signatureDropZone = document.getElementById('signature-dropZone');
const signatureFileInput = document.getElementById('signature-fileInput');
const signatureWorkspace = document.getElementById('signature-workspace');
const signatureModeTyped = document.getElementById('signature-modeTyped');
const signatureModeDraw = document.getElementById('signature-modeDraw');
const signatureModeImage = document.getElementById('signature-modeImage');
const signatureTypedPanel = document.getElementById('signature-typedPanel');
const signatureDrawPanel = document.getElementById('signature-drawPanel');
const signatureImagePanel = document.getElementById('signature-imagePanel');
const signatureImageInput = document.getElementById('signature-imageInput');
const signatureImageName = document.getElementById('signature-imageName');
const signatureClearImage = document.getElementById('signature-clearImage');
const signatureText = document.getElementById('signature-text');
const signatureFont = document.getElementById('signature-font');
const signatureColor = document.getElementById('signature-color');
const signatureColorText = document.getElementById('signature-colorText');
const signatureOpacity = document.getElementById('signature-opacity');
const signatureOpacityValue = document.getElementById('signature-opacityValue');
const signatureSize = document.getElementById('signature-size');
const signatureSizeValue = document.getElementById('signature-sizeValue');
const signatureDrawCanvas = document.getElementById('signature-drawCanvas');
const signatureClearDrawing = document.getElementById('signature-clearDrawing');
const signaturePreviewBox = document.getElementById('signature-previewBox');
const signaturePageCanvas = document.getElementById('signature-pageCanvas');
const signaturePageStage = document.getElementById('signature-pageStage');
const signaturePageThumbs = document.getElementById('signature-pageThumbs');
const signaturePrevPage = document.getElementById('signature-prevPage');
const signatureNextPage = document.getElementById('signature-nextPage');
const signaturePageIndicator = document.getElementById('signature-pageIndicator');
const signatureDeleteSelected = document.getElementById('signature-deleteSelected');
const signatureClearPage = document.getElementById('signature-clearPage');
const signatureClearAll = document.getElementById('signature-clearAll');
const signaturePlacementCount = document.getElementById('signature-placementCount');
const signatureSaveBtn = document.getElementById('signature-saveBtn');
const signatureClearBtn = document.getElementById('signature-clearBtn');
const signatureStatus = document.getElementById('signature-status');

function signatureSetMode(mode) {
  signatureState.mode = mode;
  const typed = mode === 'typed',
    draw = mode === 'draw',
    image = mode === 'image';
  signatureModeTyped.classList.toggle('active', typed);
  signatureModeTyped.setAttribute('aria-checked', String(typed));
  signatureModeDraw.classList.toggle('active', draw);
  signatureModeDraw.setAttribute('aria-checked', String(draw));
  signatureModeImage.classList.toggle('active', image);
  signatureModeImage.setAttribute('aria-checked', String(image));
  signatureTypedPanel.hidden = !typed;
  signatureDrawPanel.hidden = !draw;
  signatureImagePanel.hidden = !image;
  document.getElementById('signature-colorRow').hidden = image;
  if (draw) signatureSetupDrawCanvas(true);
  signatureUpdatePreview();
}

function signatureSetupDrawCanvas(preserve = true) {
  const rect = signatureDrawCanvas.getBoundingClientRect();
  if (!rect.width) return;
  let previous = null;
  if (preserve && signatureState.drawHasInk) {
    previous = document.createElement('canvas');
    previous.width = signatureDrawCanvas.width;
    previous.height = signatureDrawCanvas.height;
    previous.getContext('2d').drawImage(signatureDrawCanvas, 0, 0);
  }
  const cssW = Math.max(280, Math.round(rect.width));
  const cssH = 170;
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  signatureDrawCanvas.width = Math.round(cssW * dpr);
  signatureDrawCanvas.height = Math.round(cssH * dpr);
  const ctx = signatureDrawCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = signatureColor.value;
  if (previous) {
    const k = Math.min(cssW / previous.width, cssH / previous.height),
      w = previous.width * k;
    ctx.drawImage(previous, 0, 0, w, previous.height * k);
  }
}

let signatureDrawing = false,
  signaturePen = null,
  signaturePreviewTimer = 0;
let signatureLastPoint = null,
  signatureLastMid = null;
function signaturePointerPos(e) {
  const rect = signatureDrawCanvas.getBoundingClientRect(),
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  return {
    x: ((e.clientX - rect.left) * signatureDrawCanvas.width) / dpr / rect.width,
    y: ((e.clientY - rect.top) * signatureDrawCanvas.height) / dpr / rect.height,
  };
}

signatureDrawCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (signatureDrawing) return; // นิ้วที่สองหรือฝ่ามือที่แตะจอ ไม่ต่อเส้น
  signatureDrawing = true;
  signaturePen = e.pointerId;
  signatureLastPoint = signatureLastMid = signaturePointerPos(e);
  signatureDrawCanvas.setPointerCapture(e.pointerId);
  const ctx = signatureDrawCanvas.getContext('2d'); // จุด เช่น สระอิหรือจุดบนตัว i
  ctx.fillStyle = signatureColor.value;
  ctx.beginPath();
  ctx.arc(signatureLastPoint.x, signatureLastPoint.y, 1.6, 0, 7);
  ctx.fill();
  signatureState.drawHasInk = true;
  signaturePreviewSoon();
});

// ทำภาพตัวอย่างใหม่ทุกครั้งที่ปากกาขยับแล้วมือถือวาดเส้นไม่ทัน ระหว่างเขียนจึงทำเป็นระยะ
function signaturePreviewSoon() {
  signaturePreviewTimer =
    signaturePreviewTimer ||
    setTimeout(() => {
      signaturePreviewTimer = 0;
      signatureUpdatePreview();
    }, 250);
}
signatureDrawCanvas.addEventListener('pointermove', (e) => {
  if (!signatureDrawing || e.pointerId !== signaturePen) return;
  e.preventDefault();
  // เขียนเร็ว เบราว์เซอร์รวมหลายจุดมาในครั้งเดียว ใช้ครบทุกจุดและลากโค้งผ่านกึ่งกลาง เส้นจึงไม่เป็นเหลี่ยม
  const points = e.getCoalescedEvents?.() || [],
    ctx = signatureDrawCanvas.getContext('2d');
  ctx.strokeStyle = signatureColor.value;
  ctx.beginPath();
  ctx.moveTo(signatureLastMid.x, signatureLastMid.y);
  (points.length ? points : [e]).map(signaturePointerPos).forEach((p) => {
    signatureLastMid = { x: (signatureLastPoint.x + p.x) / 2, y: (signatureLastPoint.y + p.y) / 2 };
    ctx.quadraticCurveTo(signatureLastPoint.x, signatureLastPoint.y, signatureLastMid.x, signatureLastMid.y);
    signatureLastPoint = p;
  });
  ctx.stroke();
  signaturePreviewSoon();
});

const signatureEndDrawing = (e) => {
  if (!signatureDrawing || e.pointerId !== signaturePen) return;
  signatureDrawing = false;
  const ctx = signatureDrawCanvas.getContext('2d'); // ช่วงสุดท้ายจากกึ่งกลางถึงจุดที่ยกปากกา
  ctx.strokeStyle = signatureColor.value;
  ctx.beginPath();
  ctx.moveTo(signatureLastMid.x, signatureLastMid.y);
  ctx.lineTo(signatureLastPoint.x, signatureLastPoint.y);
  ctx.stroke();
  try {
    signatureDrawCanvas.releasePointerCapture(e.pointerId);
  } catch (_) {}
  signatureUpdatePreview();
  signatureUpdateUI();
};
signatureDrawCanvas.addEventListener('pointerup', signatureEndDrawing);
signatureDrawCanvas.addEventListener('pointercancel', signatureEndDrawing);

function signatureMakeTypedDataUrl() {
  const value = (signatureText.value || '').trim();
  if (!value) return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let fontSize = 176;
  const family = signatureFont.value;
  ctx.font = `italic ${fontSize}px ${family}`;
  const maxW = 1280;
  const measured = ctx.measureText(value).width || 1;
  if (measured > maxW) fontSize = Math.max(62, (fontSize * maxW) / measured);
  // ชื่อที่ยาวมากย่อต่อไปอีกจะไม่คมชัด จึงขยายผืนให้กว้างพอแทน
  canvas.width = Math.max(1400, Math.ceil((measured * fontSize) / 176) + 120);
  canvas.height = 320;
  ctx.fillStyle = signatureColor.value;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `italic ${fontSize}px ${family}`;
  ctx.fillText(value, canvas.width / 2, canvas.height / 2 + 8);
  return signatureTrimCanvas(canvas).toDataURL('image/png');
}

function signatureTrimCanvas(source) {
  const ctx = source.getContext('2d');
  const data = ctx.getImageData(0, 0, source.width, source.height).data;
  let minX = source.width,
    minY = source.height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (data[(y * source.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return source;
  const pad = 16;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(source.width - 1, maxX + pad);
  maxY = Math.min(source.height - 1, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext('2d').drawImage(source, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

function signatureMakeDrawDataUrl() {
  if (!signatureState.drawHasInk) return null;
  return signatureTrimCanvas(signatureDrawCanvas).toDataURL('image/png');
}

function signatureCurrentDataUrl() {
  return signatureState.mode === 'typed'
    ? signatureMakeTypedDataUrl()
    : signatureState.mode === 'draw'
      ? signatureMakeDrawDataUrl()
      : signatureState.imageDataUrl;
}

function signatureImageMeta(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        aspect: (img.naturalWidth || img.width) / Math.max(1, img.naturalHeight || img.height),
      });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function signatureUpdatePreview() {
  const dataUrl = signatureCurrentDataUrl();
  signaturePreviewBox.innerHTML = '';
  if (!dataUrl)
    signaturePreviewBox.innerHTML = `<span>${signatureState.mode === 'typed' ? 'พิมพ์ชื่อเพื่อดูตัวอย่าง' : signatureState.mode === 'draw' ? 'เขียนลายเซ็นในกรอบด้านบน' : 'เลือกรูปเพื่อดูตัวอย่าง'}</span>`;
  else {
    const img = new Image();
    img.src = dataUrl;
    img.alt = 'ตัวอย่างลายเซ็น';
    signaturePreviewBox.appendChild(img);
  }
  signatureUpdateUI();
}

function signatureCurrentHasInk() {
  return signatureState.mode === 'typed'
    ? !!signatureText.value.trim()
    : signatureState.mode === 'draw'
      ? signatureState.drawHasInk
      : !!signatureState.imageDataUrl;
}
function signatureUpdateUI() {
  const hasFile = !!signatureState.pdfDoc;
  markLoaded('signature', hasFile);
  const count = signatureState.placements.length;
  const pageCount = signatureState.placements.filter((p) => p.pageIndex === signatureState.currentPage).length;
  const saving = hasFile && signatureState.saving === signatureState.file;
  signatureWorkspace.hidden = !hasFile;
  signatureSaveBtn.disabled = !hasFile || count === 0 || saving;
  signatureDeleteSelected.disabled = signatureState.selectedId == null;
  signaturePlacementCount.textContent = count ? `วางแล้ว ${count} จุด • หน้านี้ ${pageCount}` : '';
  signaturePageIndicator.textContent = hasFile ? `หน้า ${signatureState.currentPage + 1} / ${signatureState.pageCount}` : 'หน้า 0 / 0';
  signaturePrevPage.disabled = !hasFile || signatureState.currentPage <= 0;
  signatureNextPage.disabled = !hasFile || signatureState.currentPage >= signatureState.pageCount - 1;
  if (saving) return; // แก้ลายเซ็นต่อได้ แต่คงข้อความความคืบหน้าไว้
  if (!hasFile) signatureStatus.textContent = 'เลือกไฟล์ PDF 1 ไฟล์';
  else if (!count)
    signatureStatus.textContent = signatureCurrentHasInk() ? 'คลิกบนเอกสารเพื่อวางลายเซ็น' : 'สร้างลายเซ็นก่อน แล้วคลิกบนเอกสารเพื่อวาง';
  else signatureStatus.textContent = 'วางเพิ่มได้หลายจุดและหลายหน้า';
}

async function signatureLoadFile(file) {
  if (!validateInputFile(file, 'pdf')) return;
  signatureClear(false);
  signatureState.file = file;
  signatureStatus.textContent = 'กำลังโหลด PDF...';
  loadPdfForPreview(file, async (err, pdfDoc) => {
    if (signatureState.file !== file || signatureState.pdfDoc) {
      pdfClose(pdfDoc); // เปลี่ยนไฟล์ไประหว่างโหลด
      return;
    }
    if (err) {
      console.error(err);
      signatureState.file = null;
      signatureUpdateUI();
      setLoadError('signature', loadErrorText(err));
      return;
    }
    signatureState.pdfDoc = pdfDoc;
    setRecent(file);
    signatureState.pageCount = pdfDoc.numPages;
    signatureState.currentPage = 0;
    signatureWorkspace.hidden = false;
    markLoaded('signature', true);
    await signatureRenderCurrentPage();
    if (signatureState.pdfDoc !== pdfDoc) return;
    signatureRenderThumbs();
    signatureSetupDrawCanvas(true);
    signatureUpdatePreview();
    signatureUpdateUI();
  });
}

async function signatureRenderCurrentPage() {
  if (!signatureState.pdfDoc) return;
  const token = ++signatureState.renderToken,
    pageIndex = signatureState.currentPage;
  let page;
  try {
    page = await signatureState.pdfDoc.getPage(pageIndex + 1);
  } catch (err) {
    if (token !== signatureState.renderToken) return;
    console.error(err);
    showToast(`เปิดหน้า ${pageIndex + 1} ไม่ได้`, 'error', 5200);
    return;
  }
  if (token !== signatureState.renderToken) return;
  const base = page.getViewport({ scale: 1 });
  signatureState.pageRatio = base.width / base.height;
  const scroller = signaturePageStage.parentElement,
    pad = parseFloat(getComputedStyle(scroller).paddingLeft) * 2;
  signatureState.fitWidth = scroller.clientWidth;
  const viewport = page.getViewport({ scale: Math.max(0.2, Math.min(1.5, (scroller.clientWidth - pad) / base.width)) });
  // หน้าเว็บที่บันทึกเป็น PDF หน้าเดียวยาวมาก ภาพใหญ่กว่านี้มือถือให้ภาพว่าง
  const dpr = Math.min(Math.max(1, Math.min(2, window.devicePixelRatio || 1)), Math.sqrt(16e6 / (viewport.width * viewport.height)));
  signaturePageCanvas.width = Math.round(viewport.width * dpr);
  signaturePageCanvas.height = Math.round(viewport.height * dpr);
  signaturePageCanvas.style.width = `${Math.round(viewport.width)}px`;
  signaturePageCanvas.style.height = `${Math.round(viewport.height)}px`;
  signaturePageStage.style.width = `${Math.round(viewport.width)}px`;
  signaturePageStage.style.height = `${Math.round(viewport.height)}px`;
  const ctx = signaturePageCanvas.getContext('2d');
  signatureState.renderTask?.cancel();
  signatureState.renderTask = page.render({ canvasContext: ctx, viewport, transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0] });
  try {
    await signatureState.renderTask.promise;
  } catch (err) {
    if (token !== signatureState.renderToken || (err && err.name === 'RenderingCancelledException')) return;
    console.error(err); // วาดได้ไม่ครบก็ยังวางลายเซ็นได้
  }
  if (token !== signatureState.renderToken) return;
  signatureState.shownPage = pageIndex;
  signaturePageStage.classList.remove('is-loading');
  signatureRenderPlacements();
  signatureUpdateUI();
}

// เลขหน้าเปลี่ยนทันที ส่วนกระดาษบนจอยังเป็นหน้าเดิมจนกว่าหน้าใหม่จะวาดเสร็จ ระหว่างนั้นจึงยังไม่ให้วางหรือลากลายเซ็น
function signatureShowPage(index) {
  if (index === signatureState.currentPage) return;
  signatureState.currentPage = index;
  signatureState.selectedId = null;
  signatureState.shownPage = null;
  signaturePageStage.classList.add('is-loading');
  signatureRenderPlacements();
  signatureRenderCurrentPage();
}

// วาดหน้าใหม่ให้พอดีเมื่อขนาดจอเปลี่ยน หรือเมื่อกลับมาหลังไฟล์โหลดเสร็จตอนเปิดเครื่องมืออื่นอยู่
function signatureRefit() {
  const width = signaturePageStage.parentElement.clientWidth;
  if (!width) return;
  if (signatureState.pdfDoc && Math.abs(width - signatureState.fitWidth) > 8) signatureRenderCurrentPage();
  if (signatureState.mode === 'draw' && !signatureDrawing) signatureSetupDrawCanvas(true);
}
let signatureFitTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(signatureFitTimer);
  signatureFitTimer = setTimeout(signatureRefit, 180);
});
async function signatureRenderThumbs() {
  if (!signatureState.pdfDoc) return;
  signaturePageThumbs.innerHTML = '<div class="loading">กำลังสร้างตัวอย่างหน้า...</div>';
  const frag = document.createDocumentFragment();
  const items = [];
  for (let pageNum = 1; pageNum <= signatureState.pageCount; pageNum++) {
    const idx = pageNum - 1;
    const item = document.createElement('button');
    item.type = 'button';
    item.className =
      'signature-thumb' +
      (idx === signatureState.currentPage ? ' active' : '') +
      (signatureState.placements.some((p) => p.pageIndex === idx) ? ' has-signature' : '');
    item.dataset.pageIndex = idx;
    const label = document.createElement('div');
    label.className = 'signature-thumb-label';
    label.textContent = `หน้า ${pageNum}`;
    item.appendChild(label);
    frag.appendChild(item);
    items.push({ pageNum, mount: item, before: label });
  }
  signaturePageThumbs.innerHTML = '';
  signaturePageThumbs.appendChild(frag);
  await renderThumbsParallel(signatureState.pdfDoc, items, { scale: 0.18 });
}

function signatureRefreshThumbClasses() {
  signaturePageThumbs.querySelectorAll('.signature-thumb').forEach((el) => {
    const idx = parseInt(el.dataset.pageIndex, 10);
    el.classList.toggle('active', idx === signatureState.currentPage);
    if (idx === signatureState.currentPage && signaturePageThumbs.scrollWidth > signaturePageThumbs.clientWidth)
      signaturePageThumbs.scrollTo({
        left: el.offsetLeft - signaturePageThumbs.offsetLeft - signaturePageThumbs.clientWidth / 2 + el.offsetWidth / 2,
        behavior: 'smooth',
      });
    el.classList.toggle(
      'has-signature',
      signatureState.placements.some((p) => p.pageIndex === idx),
    );
  });
}

// ให้ลายเซ็นอยู่ในกระดาษทั้งอัน ถ้าใหญ่กว่าหน้าจะย่อโดยคงสัดส่วนเดิม
// ตำแหน่งและขนาดเป็นสัดส่วนของหน้า (0-1) pageRatio = ความกว้าง / ความสูงของหน้า
function signatureFit(p, pageRatio) {
  const width = Math.min(p.width, 1, p.aspect / pageRatio),
    height = (width * pageRatio) / p.aspect;
  return { width, height, x: Math.max(0, Math.min(1 - width, p.x)), y: Math.max(0, Math.min(1 - height, p.y)) };
}
function signatureClampPlacement(p, pageRatio = signatureState.pageRatio) {
  const { width, x, y } = signatureFit(p, pageRatio);
  Object.assign(p, { width, x, y });
}
function signatureShowSize(p) {
  signatureSize.value = Math.round(p.width * 100);
  signatureSizeValue.textContent = `${Math.round(p.width * 100)}% ของความกว้างหน้า`;
}

function signatureRenderPlacements() {
  signaturePageStage.querySelectorAll('.signature-placement').forEach((el) => el.remove());
  const pagePlacements = signatureState.placements.filter((p) => p.pageIndex === signatureState.shownPage);
  pagePlacements.forEach((p) => {
    const el = document.createElement('div');
    el.className = 'signature-placement' + (p.id === signatureState.selectedId ? ' selected' : '');
    el.dataset.signatureId = p.id;
    el.style.left = `${p.x * 100}%`;
    el.style.top = `${p.y * 100}%`;
    el.style.width = `${p.width * 100}%`;
    el.style.opacity = p.opacity;
    const img = new Image();
    img.src = p.dataUrl;
    img.draggable = false;
    img.alt = 'e-Signature';
    el.appendChild(img);
    el.tabIndex = 0;
    el.setAttribute('aria-label', 'ลายเซ็น ลากเพื่อย้าย หรือใช้ลูกศร');
    if (p.id === signatureState.selectedId) {
      el.insertAdjacentHTML(
        'beforeend',
        `<button type="button" class="sig-del" aria-label="ลบลายเซ็นที่เลือก" title="ลบลายเซ็นที่เลือก">${ic('x')}</button><span class="sig-size" title="ลากเพื่อปรับขนาด">${ic('move-diagonal-2')}</span>`,
      );
      el.querySelector('.sig-del').addEventListener('pointerdown', (e) => e.stopPropagation());
      el.querySelector('.sig-del').addEventListener('click', (e) => {
        e.stopPropagation();
        signatureDeleteSelected.click();
      });
      el.querySelector('.sig-size').addEventListener('pointerdown', (e) => signatureStartResize(e, p, el));
    }
    el.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!step) return;
      e.preventDefault();
      p.x += step[0] * 0.005;
      p.y += step[1] * 0.005;
      signatureClampPlacement(p);
      el.style.left = `${p.x * 100}%`;
      el.style.top = `${p.y * 100}%`;
    });
    el.addEventListener('focus', () => {
      if (signatureState.selectedId !== p.id) {
        signatureSelect(p);
        signaturePageStage.querySelector(`.signature-placement[data-signature-id="${p.id}"]`)?.focus();
      }
    });
    el.addEventListener('pointerdown', (e) => signatureStartPlacementDrag(e, p, el));
    signaturePageStage.appendChild(el);
  });
  signatureRefreshThumbClasses();
  signatureUpdateUI();
}

function signatureStartResize(e, p, el) {
  e.preventDefault();
  e.stopPropagation();
  const handle = e.currentTarget,
    rect = signaturePageStage.getBoundingClientRect(),
    startX = e.clientX,
    startWidth = p.width;
  handle.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const fitX = 1 - p.x,
      fitY = ((1 - p.y) * rect.height * p.aspect) / rect.width;
    p.width = Math.min(fitX, fitY, Math.max(0.1, Math.min(0.55, startWidth + (ev.clientX - startX) / rect.width)));
    el.style.width = `${p.width * 100}%`;
    signatureShowSize(p);
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}
document.addEventListener('keydown', (e) => {
  if (
    (e.key !== 'Delete' && e.key !== 'Backspace') ||
    signatureState.selectedId == null ||
    !document.getElementById('signature-tab').classList.contains('active')
  )
    return;
  if (isTyping(document.activeElement) || document.querySelector('.overlay:not([hidden])')) return;
  e.preventDefault();
  signatureDeleteSelected.click();
});
function signatureStartPlacementDrag(e, p, el) {
  e.preventDefault();
  e.stopPropagation();
  signatureSelect(p);
  const activeEl = signaturePageStage.querySelector(`.signature-placement[data-signature-id="${p.id}"]`);
  if (!activeEl) return;
  activeEl.focus({ preventScroll: true });
  signatureTrackDrag(e, p, activeEl);
}
function signatureSelect(p) {
  signatureState.selectedId = p.id;
  signatureShowSize(p);
  signatureOpacity.value = Math.round(p.opacity * 100);
  signatureOpacityValue.textContent = `${Math.round(p.opacity * 100)}%`;
  signatureRenderPlacements();
}
function signatureTrackDrag(e, p, activeEl) {
  const startX = e.clientX,
    startY = e.clientY,
    startPX = p.x,
    startPY = p.y;
  const rect = signaturePageStage.getBoundingClientRect();
  activeEl.setPointerCapture(e.pointerId);
  const move = (ev) => {
    p.x = startPX + (ev.clientX - startX) / rect.width;
    p.y = startPY + (ev.clientY - startY) / rect.height;
    signatureClampPlacement(p);
    activeEl.style.left = `${p.x * 100}%`;
    activeEl.style.top = `${p.y * 100}%`;
  };
  const end = (ev) => {
    activeEl.removeEventListener('pointermove', move);
    activeEl.removeEventListener('pointerup', end);
    activeEl.removeEventListener('pointercancel', end);
    try {
      activeEl.releasePointerCapture(ev.pointerId);
    } catch (_) {}
  };
  activeEl.addEventListener('pointermove', move);
  activeEl.addEventListener('pointerup', end);
  activeEl.addEventListener('pointercancel', end);
}

signaturePageStage.addEventListener('click', async (e) => {
  if (!signatureState.file || e.target.closest('.signature-placement')) return;
  const pageIndex = signatureState.shownPage,
    { file, pageRatio } = signatureState;
  if (pageIndex == null) {
    showToast('กำลังเปิดหน้านี้ รอสักครู่แล้วคลิกอีกครั้ง');
    return;
  }
  const dataUrl = signatureCurrentDataUrl();
  if (!dataUrl) {
    const field = signatureState.mode === 'typed' ? signatureText : null;
    if (field) field.focus();
    showToast(
      signatureState.mode === 'typed'
        ? 'พิมพ์ชื่อในช่องลายเซ็นก่อน แล้วคลิกวางอีกครั้ง'
        : signatureState.mode === 'draw'
          ? 'เขียนลายเซ็นก่อน แล้วคลิกวางอีกครั้ง'
          : 'เลือกรูปลายเซ็นก่อน แล้วคลิกวางอีกครั้ง',
      'info',
    );
    signatureStatus.textContent =
      signatureState.mode === 'typed'
        ? 'กรุณาพิมพ์ชื่อ/ข้อความลายเซ็นก่อนวาง'
        : signatureState.mode === 'draw'
          ? 'กรุณาเขียนลายเซ็นก่อนวาง'
          : 'กรุณาเลือกรูปลายเซ็นก่อนวาง';
    return;
  }
  const rect = signaturePageStage.getBoundingClientRect();
  const meta = await signatureImageMeta(dataUrl);
  if (signatureState.file !== file) return;
  const width = parseInt(signatureSize.value, 10) / 100;
  const opacity = parseInt(signatureOpacity.value, 10) / 100;
  const placement = { id: signatureState.nextId++, pageIndex, x: 0, y: 0, width, aspect: meta.aspect, opacity, dataUrl };
  const fit = signatureFit(placement, pageRatio); // จุดที่คลิกคือกึ่งกลางของขนาดที่วางจริง
  placement.x = (e.clientX - rect.left) / rect.width - fit.width / 2;
  placement.y = (e.clientY - rect.top) / rect.height - fit.height / 2;
  signatureClampPlacement(placement, pageRatio);
  signatureState.placements.push(placement);
  // เปลี่ยนหน้าไปแล้วก็วางไว้ที่หน้าซึ่งคลิก แต่ไม่เลือกไว้ ปุ่มลบและแถบขนาดจะได้ไม่ไปแก้อันที่มองไม่เห็น
  if (signatureState.shownPage === pageIndex) {
    signatureState.selectedId = placement.id;
    signatureShowSize(placement);
  }
  signatureRenderPlacements();
});

signaturePageThumbs.addEventListener('click', (e) => {
  const item = e.target.closest('.signature-thumb');
  if (item) signatureShowPage(+item.dataset.pageIndex);
});

function signatureGoPage(delta) {
  signatureShowPage(Math.max(0, Math.min(signatureState.pageCount - 1, signatureState.currentPage + delta)));
}
signaturePrevPage.addEventListener('click', () => signatureGoPage(-1));
signatureNextPage.addEventListener('click', () => signatureGoPage(1));

signatureDeleteSelected.addEventListener('click', () => {
  if (signatureState.selectedId == null) return;
  signatureState.placements = signatureState.placements.filter((p) => p.id !== signatureState.selectedId);
  signatureState.selectedId = null;
  signatureRenderPlacements();
});

signatureClearPage.addEventListener('click', () => {
  signatureState.placements = signatureState.placements.filter((p) => p.pageIndex !== signatureState.currentPage);
  signatureState.selectedId = null;
  signatureRenderPlacements();
});

signatureClearAll.addEventListener('click', async () => {
  if (signatureState.placements.length) {
    const ok = await showConfirm({
      title: 'ล้างลายเซ็นทั้งหมด',
      message: `ต้องการลบลายเซ็น ${signatureState.placements.length} จุดใช่หรือไม่`,
      okLabel: 'ล้างทั้งหมด',
    });
    if (!ok) return;
  }
  signatureState.placements = [];
  signatureState.selectedId = null;
  signatureRenderPlacements();
});

signatureModeTyped.addEventListener('click', () => signatureSetMode('typed'));
signatureModeDraw.addEventListener('click', () => signatureSetMode('draw'));
signatureModeImage.addEventListener('click', () => signatureSetMode('image'));
signatureImageInput.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  signatureImageInput.value = '';
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '') && !/\.(png|jpe?g|webp)$/i.test(file.name || '')) {
    showToast('รองรับเฉพาะ PNG, JPEG และ WebP', 'error');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast('รูปลายเซ็นต้องไม่เกิน 20 MB', 'error');
    return;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => {
      const x = new Image();
      x.onload = () => ok(x);
      x.onerror = no;
      x.src = url;
    });
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    signatureState.imageDataUrl = c.toDataURL('image/png');
    signatureState.imageName = file.name;
    signatureImageName.textContent = file.name;
    signatureClearImage.disabled = false;
    signatureUpdatePreview();
    showToast('เพิ่มรูปลายเซ็นแล้ว', 'success');
  } catch (err) {
    showToast('ไม่สามารถอ่านรูปลายเซ็นได้', 'error');
  } finally {
    URL.revokeObjectURL(url);
  }
});
signatureClearImage.addEventListener('click', () => {
  signatureState.imageDataUrl = null;
  signatureState.imageName = '';
  signatureImageName.textContent = 'แนะนำ PNG พื้นหลังโปร่งใส';
  signatureClearImage.disabled = true;
  signatureUpdatePreview();
});
signatureText.addEventListener('input', signatureUpdatePreview);
signatureFont.addEventListener('change', signatureUpdatePreview);
const signatureInks = document.querySelectorAll('.ink[data-ink]');
signatureInks.forEach((b) =>
  b.addEventListener('click', () => {
    signatureColor.value = b.dataset.ink;
    signatureColor.dispatchEvent(new Event('input'));
  }),
);
function signatureSyncInks() {
  signatureInks.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ink === signatureColor.value)));
}
signatureSyncInks();
signatureColor.addEventListener('input', () => {
  signatureSyncInks();
  if (signatureState.drawHasInk) {
    const c = signatureDrawCanvas.getContext('2d');
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = signatureColor.value;
    c.fillRect(0, 0, signatureDrawCanvas.width, signatureDrawCanvas.height);
    c.restore();
  }
  signatureColorText.textContent = signatureColor.value.toUpperCase();
  signatureUpdatePreview();
});
signatureOpacity.addEventListener('input', () => {
  signatureOpacityValue.textContent = `${signatureOpacity.value}%`;
  const p = signatureState.placements.find((p) => p.id === signatureState.selectedId);
  if (p) {
    p.opacity = parseInt(signatureOpacity.value, 10) / 100;
    signatureRenderPlacements();
  }
});
signatureSize.addEventListener('input', () => {
  signatureSizeValue.textContent = `${signatureSize.value}% ของความกว้างหน้า`;
  const p = signatureState.placements.find((p) => p.id === signatureState.selectedId);
  if (p) {
    p.width = parseInt(signatureSize.value, 10) / 100;
    signatureClampPlacement(p);
    signatureShowSize(p);
    signatureRenderPlacements();
  }
});
signatureClearDrawing.addEventListener('click', () => {
  signatureState.drawHasInk = false;
  signatureSetupDrawCanvas(false);
  signatureUpdatePreview();
});

signatureDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  signatureDropZone.classList.add('dragover');
});
signatureDropZone.addEventListener('dragleave', () => signatureDropZone.classList.remove('dragover'));
signatureDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  signatureDropZone.classList.remove('dragover');
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) signatureLoadFile(file);
});
signatureFileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) signatureLoadFile(file);
  signatureFileInput.value = '';
});

function signatureClear(resetBuilder = true) {
  signatureState.file = null;
  pdfClose(signatureState.pdfDoc);
  signatureState.pdfDoc = null;
  signatureState.renderTask = null;
  signatureState.pageCount = 0;
  signatureState.currentPage = 0;
  signatureState.shownPage = null;
  signaturePageStage.classList.remove('is-loading');
  signatureState.placements = [];
  signatureState.selectedId = null;
  signatureState.nextId = 1;
  signatureState.renderToken++;
  signatureWorkspace.hidden = true;
  signaturePageThumbs.innerHTML = '';
  signaturePageStage.querySelectorAll('.signature-placement').forEach((el) => el.remove());
  const ctx = signaturePageCanvas.getContext('2d');
  ctx.clearRect(0, 0, signaturePageCanvas.width, signaturePageCanvas.height);
  if (resetBuilder) {
    signatureText.value = '';
    signatureState.drawHasInk = false;
    signatureState.imageDataUrl = null;
    signatureState.imageName = '';
    signatureImageName.textContent = 'แนะนำ PNG พื้นหลังโปร่งใส';
    signatureClearImage.disabled = true;
    signatureSetMode('typed');
    signatureSetupDrawCanvas(false);
  }
  signatureUpdatePreview();
  signatureUpdateUI();
}

signatureClearBtn.addEventListener('click', async () => {
  if (signatureState.file) {
    const ok = await showConfirm({ title: 'ล้างไฟล์', message: 'ต้องการล้างไฟล์และลายเซ็นทั้งหมดใช่หรือไม่', okLabel: 'ล้าง' });
    if (!ok) return;
  }
  signatureClear(true);
});

// กรอบที่โปรแกรมอ่าน PDF แสดงจริง ไฟล์ที่ครอปมาหรือจุดเริ่มไม่ใช่ศูนย์จะต่างจากขนาดหน้า
function signatureVisibleBox(page) {
  const m = page.getMediaBox(),
    c = page.getCropBox(),
    x = Math.max(m.x, c.x),
    y = Math.max(m.y, c.y),
    r = Math.min(m.x + m.width, c.x + c.width),
    t = Math.min(m.y + m.height, c.y + c.height);
  return r > x && t > y ? { x, y, width: r - x, height: t - y } : m;
}
function signatureVisualToPdfOrigin(rotation, pageW, pageH, visualX, visualBottomY) {
  const r = ((rotation % 360) + 360) % 360;
  if (r === 90) return { x: visualBottomY, y: visualX };
  if (r === 180) return { x: pageW - visualX, y: visualBottomY };
  if (r === 270) return { x: pageW - visualBottomY, y: pageH - visualX };
  return { x: visualX, y: pageH - visualBottomY };
}

/* ช่องฟอร์มถูกวาดทับเนื้อหน้าเสมอ ลายเซ็นที่วางบนช่องที่มีพื้นทึบจึงถูกบังทั้งที่บนจอเห็นอยู่ด้านบน
 * พิมพ์หน้าตาของช่องนั้นลงเป็นเนื้อหน้าก่อนวาดลายเซ็น แล้วเอาช่องออก ช่องอื่นยังกรอกได้ตามเดิม box = กรอบของลายเซ็น [x0, y0, x1, y1] */
function signatureFreezeFields(pdfDoc, page, box) {
  const { PDFName, PDFDict, PDFArray, PDFStream, PDFRef, PDFString, PDFHexString } = PDFLib,
    N = (k) => PDFName.of(k),
    ctx = pdfDoc.context,
    list = page.node.lookup(N('Annots')),
    annots = list instanceof PDFArray ? list : null,
    form = pdfDoc.catalog.lookup(N('AcroForm')),
    dict = (o) => (o instanceof PDFDict ? o : null),
    nums = (a) => (a instanceof PDFArray ? a.asArray().map((v) => pdfNum(ctx.lookup(v))) : []),
    drop = (list, ref) => {
      const at = list instanceof PDFArray ? list.asArray().findIndex((o) => o === ref) : -1;
      if (at >= 0) list.remove(at);
      return at >= 0 && !list.size();
    };
  for (const ref of annots ? annots.asArray().slice() : []) {
    const w = dict(ctx.lookup(ref));
    if (!w || w.lookup(N('Subtype')) !== N('Widget') || pdfNum(w.lookup(N('F'))) & 34) continue; // 34 = ช่องที่ซ่อนอยู่
    const r = nums(w.lookup(N('Rect'))),
      [x0, x1] = [Math.min(r[0], r[2]), Math.max(r[0], r[2])],
      [y0, y1] = [Math.min(r[1], r[3]), Math.max(r[1], r[3])];
    if (!(x0 < box[2] && x1 > box[0] && y0 < box[3] && y1 > box[1])) continue;
    const of = (k) => w.lookup(N(k)) || dict(w.lookup(N('Parent')))?.lookup(N(k));
    const value = of('V');
    if (of('FT') === N('Sig') && value) continue; // ลงลายเซ็นดิจิทัลไว้แล้ว
    const mk = dict(w.lookup(N('MK'))),
      ground = mk && nums(mk.lookup(N('BG'))).length > 0;
    let looks = dict(w.lookup(N('AP')))?.get(N('N')),
      face = ctx.lookup(looks);
    if (face instanceof PDFDict) {
      looks = face.get(w.lookup(N('AS')) || N('Off'));
      face = ctx.lookup(looks);
    }
    const drawn = face instanceof PDFStream && looks instanceof PDFRef;
    let ops = '';
    try {
      if (drawn) ops = compressBytesToLatin1(compressStreamBytes(face));
    } catch (_) {}
    const solid = /\bre\s+(W\s+n\s+)?f/.test(ops.slice(0, 400));
    if (!ground && !solid) continue; // พื้นโปร่ง ลายเซ็นมองเห็นอยู่แล้ว
    if (!drawn || ((value instanceof PDFString || value instanceof PDFHexString) && value.decodeText().trim() && !/T[jJ]\b/.test(ops))) {
      // ข้อความในช่องไม่มีอยู่ในไฟล์ โปรแกรมอ่านวาดให้เอง จึงคงช่องไว้และบอกเพียงว่าไม่ต้องลงพื้น
      if (ground) mk.delete(N('BG'));
      if (solid) w.delete(N('AP'));
      continue;
    }
    const b = nums(face.dict.lookup(N('BBox'))),
      m = nums(face.dict.lookup(N('Matrix'))),
      [a, c, d, e, f, g] = m.length === 6 ? m : [1, 0, 0, 1, 0, 0],
      xs = [b[0], b[2]].flatMap((x) => [b[1], b[3]].map((y) => a * x + d * y + f)),
      ys = [b[0], b[2]].flatMap((x) => [b[1], b[3]].map((y) => c * x + e * y + g)),
      [u, v] = [Math.min(...xs), Math.min(...ys)],
      sx = (x1 - x0) / (Math.max(...xs) - u),
      sy = (y1 - y0) / (Math.max(...ys) - v);
    if (Number.isFinite(sx) && Number.isFinite(sy)) {
      face.dict.set(N('Type'), N('XObject'));
      face.dict.set(N('Subtype'), N('Form'));
      const shared = dict(form)?.get(N('DR'));
      if (!face.dict.has(N('Resources')) && shared) face.dict.set(N('Resources'), shared);
      page.pushOperators(
        PDFLib.pushGraphicsState(),
        PDFLib.concatTransformationMatrix(sx, 0, 0, sy, x0 - u * sx, y0 - v * sy),
        PDFLib.drawObject(page.node.newXObject('Field', looks)),
        PDFLib.popGraphicsState(),
      );
    }
    drop(annots, ref);
    // เอาออกจากรายชื่อช่องของฟอร์มด้วย กลุ่มที่ไม่เหลือช่องแล้วก็เอาออกทั้งกลุ่ม
    for (let node = w, own = ref; node;) {
      const up = node.get(N('Parent')),
        parent = dict(ctx.lookup(up));
      if (!drop(parent ? parent.lookup(N('Kids')) : dict(form)?.lookup(N('Fields')), own) || !parent) break;
      node = parent;
      own = up;
    }
  }
}

signatureSaveBtn.addEventListener('click', async () => {
  const { file } = signatureState,
    placements = signatureState.placements.map((p) => ({ ...p })), // บันทึกตามที่เห็นตอนกด แม้จะแก้ต่อระหว่างนี้
    // เปิดไฟล์อื่นไปแล้ว ไม่เขียนทับสถานะของไฟล์ใหม่
    say = (text) => {
      if (signatureState.file === file) signatureStatus.textContent = text;
    };
  if (!file || !placements.length || signatureState.saving === file) return;
  signatureState.saving = file;
  signatureUpdateUI();
  say('กำลังฝัง e-Signature ลงใน PDF...');
  let failed = '';
  try {
    const pdfDoc = await pdfLoad(await file.arrayBuffer());
    const pages = pdfDoc.getPages();
    const imageCache = new Map();
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      const page = pages[p.pageIndex];
      if (!page) continue;
      let image = imageCache.get(p.dataUrl);
      if (!image) {
        image = await pdfDoc.embedPng(p.dataUrl);
        imageCache.set(p.dataUrl, image);
      }
      const { x: boxX, y: boxY, width: pageW, height: pageH } = signatureVisibleBox(page);
      const rotation = (((page.getRotation().angle || 0) % 360) + 360) % 360;
      const visualW = rotation === 90 || rotation === 270 ? pageH : pageW;
      const visualH = rotation === 90 || rotation === 270 ? pageW : pageH;
      const fit = signatureFit(p, visualW / visualH);
      const drawW = fit.width * visualW;
      const drawH = fit.height * visualH;
      const visualX = fit.x * visualW;
      const visualTopY = fit.y * visualH;
      const origin = signatureVisualToPdfOrigin(rotation, pageW, pageH, visualX, visualTopY + drawH);
      const x = boxX + origin.x,
        y = boxY + origin.y,
        [across, along] = { 0: [drawW, drawH], 90: [-drawH, drawW], 180: [-drawW, -drawH], 270: [drawH, -drawW] }[rotation] || [
          drawW,
          drawH,
        ];
      signatureFreezeFields(pdfDoc, page, [
        Math.min(x, x + across),
        Math.min(y, y + along),
        Math.max(x, x + across),
        Math.max(y, y + along),
      ]);
      page.drawImage(image, {
        x,
        y,
        width: drawW,
        height: drawH,
        opacity: p.opacity,
        rotate: PDFLib.degrees(rotation),
      });
      say(`กำลังฝัง e-Signature ${i + 1}/${placements.length}...`);
    }
    const outBytes = await pdfDoc.save();
    const blob = new Blob([outBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const original = (file.name || 'document.pdf').replace(/\.pdf$/i, '');
    a.download = `${original}_signed.pdf`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setRecent(new File([blob], a.download, { type: 'application/pdf' }));
  } catch (err) {
    console.error(err);
    failed = '✕ เกิดข้อผิดพลาด: ' + err.message;
    showToast('บันทึก PDF ไม่สำเร็จ', 'error');
  }
  if (signatureState.saving === file) signatureState.saving = null;
  if (signatureState.file === file) signatureUpdateUI();
  if (failed) say(failed);
});
