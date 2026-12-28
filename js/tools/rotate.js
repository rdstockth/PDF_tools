// หมุนหน้า
// ========== Rotate ==========
const rotateState = { file: null, pdfDoc: null, pageCount: 0, rotations: [], selectedPages: [], saving: null }; // saving = ไฟล์ที่กำลังบันทึก
const rotateDropZone = document.getElementById('rotate-dropZone');
const rotateFileInput = document.getElementById('rotate-fileInput');
const rotatePreviewContainer = document.getElementById('rotate-previewContainer');
const rotateDownloadBtn = document.getElementById('rotate-downloadBtn');
const rotateClearBtn = document.getElementById('rotate-clearBtn');
const rotateStatus = document.getElementById('rotate-status');

const rotateControls = document.getElementById('rotate-controls'),
  rotateScope = document.getElementById('rotate-scope');
function rotateSelectedCount() {
  return rotateState.selectedPages.filter(Boolean).length;
}
function rotateUpdateUI() {
  const chosen = rotateSelectedCount();
  rotateScope.textContent = chosen && chosen < rotateState.pageCount ? `หมุนเฉพาะ ${chosen} หน้าที่เลือก` : 'หมุนทุกหน้า';
  rotateControls.querySelector('[data-action=deselect-all]').hidden = !chosen;
  rotateControls.querySelector('[data-action=reset-rotations]').hidden = !rotateState.rotations.some(Boolean);
  const hasFile = rotateState.pdfDoc != null;
  markLoaded('rotate', hasFile);
  const hasChanges = rotateState.rotations.some((r) => r && r % 360 !== 0),
    saving = hasFile && rotateState.saving === rotateState.file;
  rotateDownloadBtn.disabled = !hasFile || !hasChanges || saving;
  if (saving) return; // หมุนต่อได้ แต่คงข้อความว่ากำลังสร้างไฟล์ไว้
  if (!hasFile) rotateStatus.textContent = 'เลือกไฟล์ PDF 1 ไฟล์';
  else if (!hasChanges) rotateStatus.textContent = '';
  else {
    const count = rotateState.rotations.filter((r) => r && r % 360 !== 0).length;
    rotateStatus.textContent = `หมุนแล้ว ${count} หน้า`;
  }
}

async function rotateLoadFile(file) {
  if (!validateInputFile(file, 'pdf')) return;
  rotateClear();
  rotateState.file = file;
  loadPdfForPreview(file, (err, pdfDoc) => {
    if (rotateState.file !== file || rotateState.pdfDoc) {
      pdfClose(pdfDoc); // เปลี่ยนไฟล์ไประหว่างโหลด
      return;
    }
    if (err) {
      console.error(err);
      rotateClear();
      setLoadError('rotate', loadErrorText(err));
      return;
    }
    setRecent(file);
    rotateState.pdfDoc = pdfDoc;
    rotateState.pageCount = pdfDoc.numPages;
    rotateState.rotations = Array(pdfDoc.numPages).fill(0);
    rotateState.selectedPages = Array(pdfDoc.numPages).fill(false);
    rotateRenderPreviews();
    rotateUpdateUI();
  });
}

function rotateRenderPreviews() {
  rotatePreviewContainer.innerHTML = '';
  if (!rotateState.file || !rotateState.pdfDoc) return;
  const pages = document.createElement('div');
  pages.id = 'rotate-pages';
  pages.className = 'pages-container';
  rotatePreviewContainer.append(fileBar(rotateState.file, rotateState.pageCount), pages);
  rotateRenderPages();
}
function rotateSelectPages(value) {
  rotateState.selectedPages.fill(value);
  document.querySelectorAll('#rotate-pages .page-item').forEach((item) => {
    item.classList.toggle('selected', value);
    item.querySelector('.page-checkbox').checked = value;
  });
  rotateUpdateUI();
}

async function rotateRenderPages() {
  const container = document.getElementById('rotate-pages');
  if (!container || !rotateState.pdfDoc) return;
  const grid = document.createElement('div');
  grid.className = 'page-grid';
  const items = [];
  for (let pageNum = 1; pageNum <= rotateState.pageCount; pageNum++) {
    const idx = pageNum - 1;
    const angle = rotateState.rotations[idx] || 0;
    const pageItem = document.createElement('div');
    pageItem.className = 'page-item' + (rotateState.selectedPages[idx] ? ' selected' : '');
    pageItem.dataset.pageIndex = idx;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'page-checkbox';
    checkbox.checked = rotateState.selectedPages[idx];
    checkbox.dataset.pageIndex = idx;
    const rotateControls = document.createElement('div');
    rotateControls.className = 'rotate-controls';
    rotateControls.innerHTML = `
<button data-rotate="ccw" data-page-index="${idx}" title="หมุนทวนเข็มนาฬิกา 90° (เฉพาะหน้านี้)">${ic('rotate-ccw')}</button>
<button data-rotate="cw" data-page-index="${idx}" title="หมุนตามเข็มนาฬิกา 90° (เฉพาะหน้านี้)">${ic('rotate-cw')}</button>
`;
    const label = document.createElement('div');
    label.className = 'page-label';
    label.textContent = `หน้า ${pageNum}` + (angle ? ` · หมุน ${angle}°` : '');
    pageItem.appendChild(checkbox);
    pageItem.appendChild(rotateControls);
    pageItem.appendChild(label);
    grid.appendChild(pageItem);
    items.push({ pageNum, mount: pageItem, before: label });
  }
  container.innerHTML = '';
  container.appendChild(grid);
  await renderThumbsParallel(rotateState.pdfDoc, items, { scale: 0.3, getRotation: (i) => rotateState.rotations[i] || 0 });
}

// ป้ายองศาเปลี่ยนทันทีทุกหน้า ส่วนภาพย่อช่วยกันวาดทีละ 3 หน้า กดหมุนซ้ำระหว่างนั้นก็ไม่วาดหน้าเดิมซ้อนกัน
const rotateStale = new Set();
let rotatePainters = 0;
function rotateRefreshPages(list) {
  const items = document.querySelectorAll('#rotate-pages .page-item');
  list.forEach((idx) => {
    const angle = rotateState.rotations[idx] || 0,
      label = items[idx]?.querySelector('.page-label');
    if (label) label.textContent = `หน้า ${idx + 1}` + (angle ? ` · หมุน ${angle}°` : '');
    rotateStale.add(idx);
  });
  while (rotatePainters < 3 && rotateStale.size) rotatePaintStale();
}
async function rotatePaintStale() {
  rotatePainters++;
  for (const idx of rotateStale) {
    rotateStale.delete(idx);
    await rotateRefreshPageThumbnail(idx);
  }
  rotatePainters--;
}
async function rotateRefreshPageThumbnail(idx) {
  const pageItem = document.querySelector(`#rotate-pages .page-item[data-page-index="${idx}"]`);
  if (!pageItem) return;
  const angle = rotateState.rotations[idx] || 0;
  const newCanvas = await renderPageThumbnail(rotateState.pdfDoc, idx + 1, 0.3, angle);
  if (angle !== (rotateState.rotations[idx] || 0)) return;
  if (newCanvas) putThumbnail(pageItem, newCanvas, pageItem.querySelector('.page-label'));
}

rotateDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  rotateDropZone.classList.add('dragover');
});
rotateDropZone.addEventListener('dragleave', () => rotateDropZone.classList.remove('dragover'));
rotateDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  rotateDropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length) rotateLoadFile(e.dataTransfer.files[0]);
});
rotateFileInput.addEventListener('change', (e) => {
  if (e.target.files.length) rotateLoadFile(e.target.files[0]);
  rotateFileInput.value = '';
});

rotatePreviewContainer.addEventListener('click', (e) => {
  const rotateBtn = e.target.closest('button[data-rotate]');
  if (rotateBtn) {
    const idx = parseInt(rotateBtn.dataset.pageIndex, 10);
    if (isNaN(idx)) return;
    const dir = rotateBtn.dataset.rotate === 'cw' ? 90 : -90;
    rotateState.rotations[idx] = (((rotateState.rotations[idx] + dir) % 360) + 360) % 360;
    rotateUpdateUI();
    rotateRefreshPages([idx]);
    return;
  }
  const item = e.target.closest('.page-item');
  if (item && !e.target.closest('input')) togglePageItem(item, item.parentElement, e.shiftKey);
});
rotateControls.addEventListener('click', (e) => {
  const action = e.target.closest('button[data-action]')?.dataset.action;
  if (!action || !rotateState.pdfDoc) return;
  if (action === 'deselect-all') rotateSelectPages(false);
  else {
    const any = rotateSelectedCount() > 0,
      dir = action === 'rotate-selected-cw' ? 90 : -90,
      changed = [];
    rotateState.rotations.forEach((angle, idx) => {
      if (action === 'reset-rotations') {
        if (!angle) return;
        rotateState.rotations[idx] = 0;
      } else {
        if (any && !rotateState.selectedPages[idx]) return;
        rotateState.rotations[idx] = (((angle + dir) % 360) + 360) % 360;
      }
      changed.push(idx);
    });
    rotateUpdateUI();
    rotateRefreshPages(changed);
  }
});

rotatePreviewContainer.addEventListener('change', (e) => {
  if (e.target.classList.contains('page-checkbox')) {
    const idx = parseInt(e.target.dataset.pageIndex, 10);
    if (!isNaN(idx)) {
      rotateState.selectedPages[idx] = e.target.checked;
      const pageItem = e.target.closest('.page-item');
      if (pageItem) pageItem.classList.toggle('selected', e.target.checked);
      rotateUpdateUI();
    }
  }
});

rotateClearBtn.addEventListener('click', async () => {
  if (rotateState.file) {
    const ok = await showConfirm({ title: 'ล้างไฟล์', message: 'ต้องการล้างไฟล์และการหมุนที่ตั้งไว้ใช่หรือไม่', okLabel: 'ล้าง' });
    if (!ok) return;
  }
  rotateClear();
});

function rotateClear() {
  rotateStale.clear();
  rotateState.file = null;
  pdfClose(rotateState.pdfDoc);
  rotateState.pdfDoc = null;
  rotateState.pageCount = 0;
  rotateState.rotations = [];
  rotateState.selectedPages = [];
  rotatePreviewContainer.innerHTML = '';
  rotateUpdateUI();
}

rotateDownloadBtn.addEventListener('click', async () => {
  const { file } = rotateState,
    turns = rotateState.rotations.slice();
  if (!file || rotateState.saving === file) return;
  rotateState.saving = file;
  rotateUpdateUI();
  let rotateMessage = '';
  rotateStatus.textContent = 'กำลังสร้างไฟล์...';
  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdfDoc = await pdfLoad(arrayBuffer);
    const pages = pdfDoc.getPages();
    pages.forEach((page, idx) => {
      const delta = turns[idx] || 0;
      if (delta % 360 === 0) return;
      const currentAngle = page.getRotation().angle;
      const newAngle = (((currentAngle + delta) % 360) + 360) % 360;
      page.setRotation(PDFLib.degrees(newAngle));
    });
    const bytes = await pdfDoc.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName(file)}_rotated.pdf`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setRecent(new File([blob], a.download, { type: 'application/pdf' }));
  } catch (err) {
    console.error(err);
    rotateMessage = '✕ เกิดข้อผิดพลาด: ' + err.message;
    showToast('หมุน PDF ไม่สำเร็จ', 'error');
  }
  if (rotateState.saving === file) rotateState.saving = null;
  if (rotateState.file !== file) return; // เปิดไฟล์อื่นไปแล้ว ไม่เขียนทับสถานะของไฟล์ใหม่
  rotateUpdateUI();
  if (rotateMessage) rotateStatus.textContent = rotateMessage;
});
