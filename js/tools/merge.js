// รวมไฟล์
// ========== Merge ==========
const mergeState = {
  files: [],
  pdfDocs: new Map(),
  selectedPages: new Map(),
  pageCounts: new Map(),
  rotations: new Map(),
  lastDownloadUrl: null,
  expandedFiles: new Set(),
  checkedFiles: new Set(),
  search: '',
  failed: new Map(),
  resultKey: null,
};
const mergeDropZone = document.getElementById('merge-dropZone');
const mergeFileInput = document.getElementById('merge-fileInput');
const mergePreviewContainer = document.getElementById('merge-previewContainer');
const mergeGlobalSelectAllBtn = document.getElementById('merge-globalSelectAllBtn');
const mergeGlobalSelectEvenBtn = document.getElementById('merge-globalSelectEvenBtn');
const mergeGlobalSelectOddBtn = document.getElementById('merge-globalSelectOddBtn');
const mergeMergeBtn = document.getElementById('merge-mergeBtn');
const mergeClearBtn = document.getElementById('merge-clearBtn');
const mergeResult = document.getElementById('merge-result');
const mergeExpandAllBtn = document.getElementById('merge-expandAllBtn'),
  mergeCollapseAllBtn = document.getElementById('merge-collapseAllBtn');
const mergeStatus = document.getElementById('merge-status');
const mergeDownloadLink = document.getElementById('merge-downloadLink');
const mergeCompressEnabled = document.getElementById('merge-compressEnabled');
const mergeCompressOptions = document.getElementById('merge-compress-options');
const mergeCompressLevelSelect = document.getElementById('merge-compress-level');
let mergeDragIndex = null;
const mergeBulkPanel = document.getElementById('merge-bulkPanel'),
  mergeSearchInput = document.getElementById('merge-searchInput'),
  mergeSortSelect = document.getElementById('merge-sortSelect');
const mergeSelectAllFiles = document.getElementById('merge-selectAllFiles'),
  mergeSelectedFileCount = document.getElementById('merge-selectedFileCount'),
  mergeRemoveSelectedBtn = document.getElementById('merge-removeSelectedBtn');
const mergeLoadProgress = document.getElementById('merge-loadProgress'),
  mergeLoadProgressBar = document.getElementById('merge-loadProgressBar'),
  mergeLoadProgressText = document.getElementById('merge-loadProgressText');

mergeCompressEnabled.addEventListener('change', () => {
  mergeCompressOptions.hidden = !mergeCompressEnabled.checked;
  mergeUpdateUI();
});
['level', 'grayscale', 'raster'].forEach((k) =>
  document.getElementById('merge-compress-' + k).addEventListener('change', () => mergeUpdateUI()),
);

// เอาไฟล์ออก: ลบทุกอย่างที่จำไว้ของไฟล์นั้นและปิดตัวอ่าน
function mergeForget(file) {
  pdfClose(mergeState.pdfDocs.get(file));
  ['pdfDocs', 'selectedPages', 'pageCounts', 'rotations', 'failed', 'expandedFiles', 'checkedFiles'].forEach((k) =>
    mergeState[k].delete(file),
  );
}
// ใช้เทียบว่าไฟล์ที่รวมไว้ยังตรงกับรายการปัจจุบันหรือไม่
function mergeKey() {
  return (
    mergeState.files
      .map(
        (f) =>
          `${f.name}|${f.size}|${f.lastModified}|${(mergeState.selectedPages.get(f) || []).map(Number).join('')}|${(mergeState.rotations.get(f) || []).join()}`,
      )
      .join('\n') +
    (mergeCompressEnabled.checked
      ? [
          mergeCompressLevelSelect.value,
          document.getElementById('merge-compress-grayscale').checked,
          document.getElementById('merge-compress-raster').checked,
        ].join()
      : '')
  );
}
function mergeUpdateUI() {
  const files = mergeState.files,
    totalFiles = files.length;
  const totalPages = files.reduce((sum, f) => sum + (mergeState.selectedPages.get(f) || []).filter(Boolean).length, 0);
  const loadedCount = files.filter((f) => mergeState.pageCounts.has(f)).length;
  const allFilesReady = totalFiles > 0 && loadedCount === totalFiles,
    usable = totalFiles - files.filter((f) => mergeState.failed.has(f)).length;
  markLoaded('merge', totalFiles > 0);
  [mergeGlobalSelectAllBtn, mergeGlobalSelectEvenBtn, mergeGlobalSelectOddBtn].forEach((btn) => {
    btn.disabled = !allFilesReady;
  });
  const resultFresh = !!mergeState.lastDownloadUrl && mergeState.resultKey === mergeKey();
  mergeResult.hidden = !resultFresh;
  // Pages of a file are only known once it has loaded: merging earlier would silently skip it.
  mergeMergeBtn.disabled = mergeState.busy || usable < 2 || !allFilesReady || totalPages === 0;
  if (mergeState.busy || resultFresh) {
    /* keep the text of the running or finished merge */
  } else if (totalFiles === 0) mergeStatus.textContent = 'เลือกไฟล์ PDF อย่างน้อย 2 ไฟล์';
  else if (totalFiles < 2) mergeStatus.textContent = 'เลือกไฟล์เพิ่มอีกอย่างน้อย 1 ไฟล์';
  else if (!allFilesReady) mergeStatus.textContent = `กำลังโหลดไฟล์ ${loadedCount}/${totalFiles}...`;
  else if (usable < 2) mergeStatus.textContent = 'มีไฟล์ที่เปิดไม่ได้ เลือกไฟล์เพิ่มอีกอย่างน้อย 1 ไฟล์';
  else if (totalPages === 0) mergeStatus.textContent = 'กรุณาเลือกอย่างน้อย 1 หน้า';
  else
    mergeStatus.textContent = `${usable} ไฟล์ ${totalPages} หน้า ${formatSize(files.reduce((a, f) => a + (mergeState.failed.has(f) ? 0 : f.size), 0))}`;
  mergeBulkPanel.hidden = totalFiles < 2;
  mergeBulkPanel.parentElement.classList.toggle('has-many', totalFiles >= 6 || mergeState.checkedFiles.size > 0 || !!mergeState.search);
  const checked = mergeState.checkedFiles.size;
  mergeSelectedFileCount.textContent = checked ? `เลือก ${checked} ไฟล์` : 'เลือกไฟล์ทั้งหมด';
  mergeRemoveSelectedBtn.hidden = checked === 0;
  const shown = files.filter((f) => f.name.toLowerCase().includes(mergeState.search.toLowerCase())),
    all = shown.length > 0 && shown.every((f) => mergeState.checkedFiles.has(f));
  mergeSelectAllFiles.checked = all;
  mergeSelectAllFiles.indeterminate = checked > 0 && !all;
  const allOpen = totalFiles > 0 && files.every((f) => mergeState.expandedFiles.has(f));
  mergeExpandAllBtn.hidden = allOpen;
  mergeCollapseAllBtn.hidden = !allOpen;
}

// แถบความคืบหน้าของการโหลด เพิ่มไฟล์ซ้อนกันหลายชุดก็นับรวมกันจนไฟล์สุดท้ายเสร็จ
const mergeLoads = { done: 0, total: 0, timer: 0 };
function mergeShowLoads() {
  const { done, total } = mergeLoads;
  clearTimeout(mergeLoads.timer);
  mergeLoadProgress.hidden = false;
  mergeLoadProgressBar.style.width = `${(done / total) * 100}%`;
  mergeLoadProgressText.textContent = `อ่านข้อมูลแล้ว ${done}/${total} ไฟล์`;
  if (done < total) return;
  mergeLoads.done = mergeLoads.total = 0;
  mergeLoads.timer = setTimeout(() => {
    mergeLoadProgress.hidden = true;
  }, 500);
}
async function mergeAddFiles(fileList) {
  const incoming = Array.from(fileList).filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  const existing = new Set(mergeState.files.map((f) => `${f.name}|${f.size}|${f.lastModified}`));
  const pdfFiles = incoming.filter((f) => !existing.has(`${f.name}|${f.size}|${f.lastModified}`));
  if (!pdfFiles.length) {
    showToast(incoming.length ? 'ไฟล์ที่เลือกอยู่ในรายการแล้ว' : 'กรุณาเลือกไฟล์ PDF เท่านั้น', 'error');
    return;
  }
  warnLargeFiles(pdfFiles);
  pdfFiles.forEach((f) => mergeState.files.push(f));
  mergeSortSelect.value = 'manual';
  mergeRenderPreviews();
  mergeLoads.total += pdfFiles.length;
  mergeShowLoads();
  const loadOne = (file) =>
    new Promise((resolve) =>
      loadPdfForPreview(file, (err, pdfDoc) => {
        if (err) {
          console.error(err);
          if (!mergeState.files.includes(file)) {
            resolve();
            return;
          }
          mergeState.failed.set(file, loadErrorText(err));
          showToast(`เปิด ${file.name} ไม่ได้`, 'error', 5200);
          mergeState.selectedPages.set(file, []);
          mergeState.pageCounts.set(file, 0);
          mergeState.rotations.set(file, []);
        } else if (!mergeState.files.includes(file) || mergeState.pdfDocs.has(file)) {
          pdfClose(pdfDoc);
          resolve();
          return;
        } else {
          mergeState.pdfDocs.set(file, pdfDoc);
          const count = pdfDoc.numPages;
          mergeState.pageCounts.set(file, count);
          mergeState.selectedPages.set(file, Array(count).fill(true));
          mergeState.rotations.set(file, Array(count).fill(0));
        }
        mergeRenderPreviews();
        resolve();
      }),
    );
  const queue = [...pdfFiles];
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const file = queue.shift();
      if (mergeState.files.includes(file)) await loadOne(file); // ไฟล์ที่ถูกเอาออกก่อนถึงคิวไม่ต้องเปิด
      mergeLoads.done++;
      mergeShowLoads();
    }
  });
  await Promise.all(workers);
  if (incoming.length !== pdfFiles.length) showToast(`ข้ามไฟล์ซ้ำ ${incoming.length - pdfFiles.length} ไฟล์`, 'success');
}

function mergeRenderPreviews() {
  mergeDragIndex = null; // การ์ดที่กำลังลากถูกวาดใหม่ เบราว์เซอร์จะไม่แจ้งว่าปล่อยแล้ว
  mergePreviewContainer.innerHTML = '';
  const q = mergeState.search.toLowerCase(),
    total = mergeState.files.length;
  const visible = mergeState.files.map((file, index) => ({ file, index })).filter((x) => x.file.name.toLowerCase().includes(q));
  if (!visible.length) {
    if (total) mergePreviewContainer.innerHTML = '<div class="batch-empty">ไม่พบไฟล์ที่ค้นหา</div>';
    mergeUpdateUI();
    return;
  }
  visible.forEach(({ file, index }) => {
    const count = mergeState.pageCounts.get(file),
      failed = mergeState.failed.has(file),
      ready = count != null && !failed;
    const chosen = (mergeState.selectedPages.get(file) || []).filter(Boolean).length,
      expanded = mergeState.expandedFiles.has(file) && ready;
    const card = document.createElement('div');
    card.className = 'file-card batch-card';
    card.draggable = !q;
    card.dataset.fileIndex = index;
    const meta = failed
      ? `<span class="fail">${mergeState.failed.get(file)}</span>`
      : `<span>${formatSize(file.size)}${count == null ? '' : ` • ${count} หน้า`}</span>${count == null ? '<span>กำลังอ่าน...</span>' : chosen < count ? `<span class="part">ใช้ ${chosen}/${count} หน้า</span>` : ''}`;
    card.innerHTML = `<div class="file-header"><button type="button" class="grip" data-index="${index}" title="ลากหรือกดลูกศรเพื่อเรียงลำดับ" aria-label="ลากหรือกดลูกศรเพื่อเรียงลำดับ" ${q ? 'hidden' : ''}>${ic('grip-vertical')}</button><input class="batch-file-check many" type="checkbox" data-file-index="${index}" ${mergeState.checkedFiles.has(file) ? 'checked' : ''} aria-label="เลือก ${escapeAttr(file.name)}"><button type="button" class="cover" data-action="preview" data-index="${index}" title="เปิดดู" aria-label="เปิดดู" ${ready ? '' : 'disabled'}></button><div class="file-detail"><div class="file-name" data-i18n-ignore title="${escapeAttr(file.name)}">${escapeHtml(file.name)}</div><div class="batch-meta">${meta}</div></div><div class="file-actions"><button type="button" class="btn btn-ghost btn-sm toggle-details" data-action="toggle-details" data-index="${index}" aria-expanded="${expanded}" ${ready ? '' : 'disabled'}>${expanded ? 'ซ่อนหน้า' : 'เลือกหน้า'}${ic(expanded ? 'chevron-up' : 'chevron-down')}</button><button type="button" class="icon-btn remove" data-action="remove" data-index="${index}" title="เอาออก" aria-label="เอาออก">${ic('x')}</button></div></div>`;
    if (expanded) {
      const section = document.createElement('div');
      section.className = 'page-section';
      section.innerHTML = `<div class="page-toolbar"><button type="button" data-action="select-all" data-index="${index}">ทุกหน้า</button><button type="button" data-action="select-odd" data-index="${index}">หน้าคี่</button><button type="button" data-action="select-even" data-index="${index}">หน้าคู่</button><button type="button" data-action="deselect-all" data-index="${index}">ไม่เลือก</button><span class="gap"></span><button type="button" data-action="rotate-selected-ccw" data-index="${index}">${ic('rotate-ccw')}หมุนซ้าย</button><button type="button" data-action="rotate-selected-cw" data-index="${index}">${ic('rotate-cw')}หมุนขวา</button></div><div id="merge-pages-${index}" class="pages-container"><div class="loading">กำลังโหลดตัวอย่าง...</div></div>`;
      card.appendChild(section);
    }
    mergePreviewContainer.appendChild(card);
    if (ready)
      renderPageThumbnail(mergeState.pdfDocs.get(file), 1, 0.15).then((c) => {
        const slot = card.querySelector('.cover');
        if (c && slot && !slot.firstChild) slot.appendChild(c);
      });
    if (expanded) mergeRenderPagesForFile(file, index, `merge-pages-${index}`);
  });
  mergeUpdateUI();
}

async function mergeRenderPagesForFile(file, index, containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const pdfDoc = mergeState.pdfDocs.get(file);
  const selectedPages = mergeState.selectedPages.get(file) || [];
  const rotations = mergeState.rotations.get(file) || [];
  if (!pdfDoc) return;
  const pageCount = mergeState.pageCounts.get(file) || 0;
  const grid = document.createElement('div');
  grid.className = 'page-grid';
  const items = [];
  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const pIdx = pageNum - 1;
    const angle = rotations[pIdx] || 0;
    const pageItem = document.createElement('div');
    pageItem.className = 'page-item' + (selectedPages[pIdx] ? ' selected' : '');
    pageItem.dataset.fileIndex = index;
    pageItem.dataset.pageIndex = pIdx;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'page-checkbox';
    checkbox.checked = selectedPages[pIdx];
    checkbox.dataset.fileIndex = index;
    checkbox.dataset.pageIndex = pIdx;
    const rotateControls = document.createElement('div');
    rotateControls.className = 'rotate-controls';
    rotateControls.innerHTML = `
<button data-rotate="ccw" data-file-index="${index}" data-page-index="${pIdx}" title="หมุนทวนเข็มนาฬิกา 90° (เฉพาะหน้านี้)">${ic('rotate-ccw')}</button>
<button data-rotate="cw" data-file-index="${index}" data-page-index="${pIdx}" title="หมุนตามเข็มนาฬิกา 90° (เฉพาะหน้านี้)">${ic('rotate-cw')}</button>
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
  await renderThumbsParallel(pdfDoc, items, { scale: 0.3, getRotation: (i) => rotations[i] || 0 });
}

async function mergeRefreshPageThumbnail(fileIndex, pageIndex) {
  const file = mergeState.files[fileIndex];
  if (!file) return;
  const pdfDoc = mergeState.pdfDocs.get(file);
  if (!pdfDoc) return;
  const rotations = mergeState.rotations.get(file) || [];
  const angle = rotations[pageIndex] || 0;
  const pageNum = pageIndex + 1;
  const pageItem = document.querySelector(`#merge-pages-${fileIndex} .page-item[data-page-index="${pageIndex}"]`);
  if (!pageItem) return;
  const label = pageItem.querySelector('.page-label');
  if (label) label.textContent = `หน้า ${pageNum}` + (angle ? ` · หมุน ${angle}°` : '');
  const newCanvas = await renderPageThumbnail(pdfDoc, pageNum, 0.3, angle);
  if (angle !== (rotations[pageIndex] || 0)) return; // หมุนต่อไปแล้ว ภาพขององศาล่าสุดกำลังมา
  if (newCanvas) putThumbnail(pageItem, newCanvas, label);
}

function mergeApplySelectionToAllFiles(mode) {
  const allFilesReady = mergeState.files.length > 0 && mergeState.files.every((f) => mergeState.pageCounts.has(f));
  if (!allFilesReady) return;
  mergeState.files.forEach((file) => {
    const sel = mergeState.selectedPages.get(file);
    if (!sel) return;
    if (mode === 'all') sel.fill(true);
    else if (mode === 'even')
      sel.forEach((_, pageIndex) => {
        sel[pageIndex] = (pageIndex + 1) % 2 === 0;
      });
    else if (mode === 'odd')
      sel.forEach((_, pageIndex) => {
        sel[pageIndex] = (pageIndex + 1) % 2 === 1;
      });
  });
  mergeRenderPreviews();
}
mergeGlobalSelectAllBtn.addEventListener('click', () => mergeApplySelectionToAllFiles('all'));
mergeGlobalSelectEvenBtn.addEventListener('click', () => mergeApplySelectionToAllFiles('even'));
mergeGlobalSelectOddBtn.addEventListener('click', () => mergeApplySelectionToAllFiles('odd'));

mergeDropZone.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return; // การ์ดที่ลากเรียงลำดับผ่านมา ไม่ใช่ไฟล์จากเครื่อง
  e.preventDefault();
  mergeDropZone.classList.add('dragover');
});
mergeDropZone.addEventListener('dragleave', () => mergeDropZone.classList.remove('dragover'));
mergeDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  mergeDropZone.classList.remove('dragover');
  mergeAddFiles(e.dataTransfer.files);
});
mergeFileInput.addEventListener('change', (e) => {
  mergeAddFiles(e.target.files);
  mergeFileInput.value = '';
});

mergePreviewContainer.addEventListener('dragstart', (e) => {
  const card = e.target.closest('.file-card');
  if (!card) return;
  if (
    card.classList.contains('dragging') || // นิ้วกำลังลากที่ปุ่มจับอยู่แล้ว
    e.target.closest('input,select,.page-section') ||
    (e.target.closest('button') && !e.target.closest('.grip,.cover'))
  ) {
    e.preventDefault();
    return;
  }
  mergeDragIndex = parseInt(card.dataset.fileIndex, 10);
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', ''); // Safari ยกเลิกการลากที่ไม่มีข้อมูลแนบ
});
mergePreviewContainer.addEventListener('dragend', (e) => {
  const card = e.target.closest('.file-card');
  if (card) card.classList.remove('dragging');
  mergeDragIndex = null;
});
mergePreviewContainer.addEventListener('dragover', (e) => {
  const card = e.target.closest('.file-card');
  if (!card || mergeDragIndex == null) return;
  e.preventDefault();
  card.classList.add('drag-over');
});
mergePreviewContainer.addEventListener('dragleave', (e) => {
  const card = e.target.closest('.file-card');
  if (card) card.classList.remove('drag-over');
});
mergePreviewContainer.addEventListener('drop', (e) => {
  const card = e.target.closest('.file-card');
  if (!card || mergeDragIndex == null) return;
  e.preventDefault();
  card.classList.remove('drag-over');
  const to = parseInt(card.dataset.fileIndex, 10);
  if (mergeDragIndex == null || mergeDragIndex === to || isNaN(to)) return;
  mergeMoveFile(mergeDragIndex, to);
  mergeDragIndex = null;
});
function mergeMoveFile(from, to) {
  const [moved] = mergeState.files.splice(from, 1);
  mergeState.files.splice(to, 0, moved);
  mergeSortSelect.value = 'manual';
  mergeRenderPreviews();
}
enableTouchReorder(mergePreviewContainer, '.file-card', 'fileIndex', mergeMoveFile);
mergePreviewContainer.addEventListener('keydown', (e) => {
  const grip = e.target.closest('.grip'),
    step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!grip || !step) return;
  e.preventDefault();
  const from = +grip.dataset.index,
    to = from + step;
  if (to < 0 || to >= mergeState.files.length) return;
  mergeMoveFile(from, to);
  mergePreviewContainer.querySelector(`.grip[data-index="${to}"]`)?.focus();
});

mergePreviewContainer.addEventListener('click', (e) => {
  const rotateBtn = e.target.closest('button[data-rotate]');
  if (rotateBtn) {
    const fileIndex = parseInt(rotateBtn.dataset.fileIndex, 10);
    const pageIndex = parseInt(rotateBtn.dataset.pageIndex, 10);
    if (isNaN(fileIndex) || isNaN(pageIndex)) return;
    const file = mergeState.files[fileIndex];
    const rot = file && mergeState.rotations.get(file);
    if (!rot) return;
    const dir = rotateBtn.dataset.rotate === 'cw' ? 90 : -90;
    rot[pageIndex] = (((rot[pageIndex] + dir) % 360) + 360) % 360;
    mergeUpdateUI(); // ผลที่รวมไว้ไม่ตรงแล้ว ซ่อนทันทีไม่ต้องรอภาพย่อ
    mergeRefreshPageThumbnail(fileIndex, pageIndex);
    return;
  }
  const btn = e.target.closest('button');
  if (!btn) {
    const item = e.target.closest('.page-item');
    if (item && !e.target.closest('input')) togglePageItem(item, item.parentElement, e.shiftKey);
    return;
  }
  if (!btn.dataset.action) return;
  const index = parseInt(btn.dataset.index, 10);
  const action = btn.dataset.action;
  if (action === 'preview') {
    window.openPdfPreview(mergeState.files[index], mergeState.files[index].name);
    return;
  }
  if (action === 'toggle-details') {
    const file = mergeState.files[index];
    if (mergeState.expandedFiles.has(file)) mergeState.expandedFiles.delete(file);
    else mergeState.expandedFiles.add(file);
    mergeRenderPreviews();
  } else if (action === 'remove') {
    mergeForget(mergeState.files.splice(index, 1)[0]);
    mergeRenderPreviews();
  } else if (action === 'select-all') {
    const sel = mergeState.selectedPages.get(mergeState.files[index]);
    if (sel) sel.fill(true);
    mergeRenderPreviews();
  } else if (action === 'select-odd') {
    const sel = mergeState.selectedPages.get(mergeState.files[index]);
    if (sel)
      sel.forEach((_, pageIndex) => {
        sel[pageIndex] = (pageIndex + 1) % 2 === 1;
      });
    mergeRenderPreviews();
  } else if (action === 'select-even') {
    const sel = mergeState.selectedPages.get(mergeState.files[index]);
    if (sel)
      sel.forEach((_, pageIndex) => {
        sel[pageIndex] = (pageIndex + 1) % 2 === 0;
      });
    mergeRenderPreviews();
  } else if (action === 'deselect-all') {
    const sel = mergeState.selectedPages.get(mergeState.files[index]);
    if (sel) sel.fill(false);
    mergeRenderPreviews();
  } else if (action === 'rotate-selected-cw' || action === 'rotate-selected-ccw') {
    const file = mergeState.files[index];
    const sel = mergeState.selectedPages.get(file);
    const rot = mergeState.rotations.get(file);
    if (!sel || !rot) return;
    const dir = action === 'rotate-selected-cw' ? 90 : -90;
    const indices = [];
    sel.forEach((s, idx) => {
      if (s) indices.push(idx);
    });
    if (indices.length === 0) {
      mergeStatus.textContent = 'กรุณาเลือกอย่างน้อย 1 หน้าในไฟล์นี้ก่อนหมุน';
      return;
    }
    indices.forEach((idx) => {
      rot[idx] = (((rot[idx] + dir) % 360) + 360) % 360;
    });
    mergeRenderPreviews();
  }
});

mergePreviewContainer.addEventListener('change', (e) => {
  if (e.target.classList.contains('page-checkbox')) {
    const fileIndex = parseInt(e.target.dataset.fileIndex, 10);
    const pageIndex = parseInt(e.target.dataset.pageIndex, 10);
    if (!isNaN(fileIndex) && !isNaN(pageIndex)) {
      const sel = mergeState.selectedPages.get(mergeState.files[fileIndex]);
      if (sel) {
        sel[pageIndex] = e.target.checked;
        const meta = e.target.closest('.batch-card')?.querySelector('.batch-meta'),
          used = sel.filter(Boolean).length;
        if (meta) {
          let part = meta.querySelector('.part');
          if (!part) {
            part = document.createElement('span');
            part.className = 'part';
            meta.appendChild(part);
          }
          part.textContent = `ใช้ ${used}/${sel.length} หน้า`;
          part.hidden = used === sel.length;
        }
        const pageItem = e.target.closest('.page-item');
        if (pageItem) pageItem.classList.toggle('selected', e.target.checked);
        mergeUpdateUI();
      }
    }
  }
});

mergeClearBtn.addEventListener('click', async () => {
  if (mergeState.files.length) {
    const ok = await showConfirm({
      title: 'ล้างรายการรวม PDF',
      message: `ต้องการล้าง ${mergeState.files.length} ไฟล์ออกจากรายการใช่หรือไม่`,
      okLabel: 'ล้างรายการ',
    });
    if (!ok) return;
  }
  mergeState.files.splice(0).forEach(mergeForget);
  mergeState.search = '';
  if (mergeSearchInput) mergeSearchInput.value = '';
  mergeState.resultKey = null;
  if (mergeState.lastDownloadUrl) {
    URL.revokeObjectURL(mergeState.lastDownloadUrl);
    mergeState.lastDownloadUrl = null;
  }
  mergeRenderPreviews();
  showToast('ล้างรายการเรียบร้อย', 'info');
});

mergeMergeBtn.addEventListener('click', async () => {
  if (mergeState.busy || !mergeState.files.every((f) => mergeState.pageCounts.has(f))) return;
  const mergeFiles = mergeState.files.filter((f) => !mergeState.failed.has(f)),
    skipped = mergeState.files.length - mergeFiles.length,
    key = mergeKey(),
    squeeze = mergeCompressEnabled.checked;
  const totalPages = mergeFiles.reduce((sum, file) => {
    const sel = mergeState.selectedPages.get(file) || [];
    return sum + sel.filter(Boolean).length;
  }, 0);
  if (totalPages === 0 || mergeFiles.length < 2) return;
  mergeState.busy = true;
  mergeState.resultKey = null;
  mergeUpdateUI();
  mergeStatus.textContent = 'กำลังรวมไฟล์...';
  try {
    if (mergeState.lastDownloadUrl) {
      URL.revokeObjectURL(mergeState.lastDownloadUrl);
      mergeState.lastDownloadUrl = null;
    }
    const mergedPdf = await PDFLib.PDFDocument.create();
    for (const file of mergeFiles) {
      const sel = mergeState.selectedPages.get(file) || [];
      const rot = mergeState.rotations.get(file) || [];
      const pageIndices = [];
      sel.forEach((selected, idx) => {
        if (selected) pageIndices.push(idx);
      });
      if (pageIndices.length === 0) continue;
      mergeStatus.textContent = `กำลังประมวลผล: ${file.name} (${pageIndices.length} หน้า)`;
      const arrayBuffer = await file.arrayBuffer();
      const srcDoc = await pdfLoad(arrayBuffer);
      const copiedPages = await pdfCopyPages(mergedPdf, srcDoc, pageIndices);
      copiedPages.forEach((page, i) => {
        const originalPageIndex = pageIndices[i];
        const delta = rot[originalPageIndex] || 0;
        if (delta % 360 !== 0) {
          const currentAngle = page.getRotation().angle;
          const newAngle = (((currentAngle + delta) % 360) + 360) % 360;
          page.setRotation(PDFLib.degrees(newAngle));
        }
        mergedPdf.addPage(page);
      });
    }
    mergeStatus.textContent = 'กำลังรวมรูปและฟอนต์ที่ซ้ำกัน...';
    const dedupe = pdfDedupeObjects(mergedPdf);
    const dedupeSummary =
      dedupe.savedBytes >= 1024 ? ` • ลบรูปและฟอนต์ที่ซ้ำกัน ${dedupe.removed} รายการ (เล็กลงราว ${formatSize(dedupe.savedBytes)})` : '';
    const mergedPdfBytes = await mergedPdf.save({ useObjectStreams: true });
    const mergedSize = mergedPdfBytes.length;
    let finalPdfBytes = mergedPdfBytes;
    let compressionSummary = '';
    if (squeeze) {
      const mode = compressModeOf('merge-compress');
      const level = mergeCompressLevelSelect.value;
      const stats = {};
      if (mode === 'structure') mergeStatus.textContent = 'รวมไฟล์แล้ว — กำลังบีบอัดโครงสร้างไฟล์...';
      finalPdfBytes = await compressPdfBytes({
        bytes: mergedPdfBytes,
        mode,
        level,
        stats,
        grayscale: document.getElementById('merge-compress-grayscale').checked,
        onProgress: (cur, total) => {
          mergeStatus.textContent = 'รวมไฟล์แล้ว — ' + compressProgressText(mode, cur, total);
        },
      });
      const finalSize = finalPdfBytes.length;
      const change = (1 - finalSize / mergedSize) * 100;
      compressionSummary = stats.keptOriginalFile
        ? ` • บีบอัดเพิ่มไม่ได้แล้ว ใช้ไฟล์ที่รวมแล้วตามเดิม (${formatSize(mergedSize)})`
        : change >= 0
          ? ` • หลังบีบอัด ${formatSize(mergedSize)} → ${formatSize(finalSize)} (ลดลง ${Math.abs(change).toFixed(1)}%)`
          : ` • หลังบีบอัด ${formatSize(mergedSize)} → ${formatSize(finalSize)} (เพิ่มขึ้น ${Math.abs(change).toFixed(1)}%)`;
    }
    const blob = new Blob([finalPdfBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    if (key !== mergeKey()) {
      // รายการหรือตัวเลือกเปลี่ยนไประหว่างรวม ผลนี้จึงไม่ตรงแล้ว
      URL.revokeObjectURL(url);
      mergeStatus.textContent = mergeState.files.length ? 'รายการเปลี่ยนระหว่างรวม กดรวมไฟล์อีกครั้ง' : '';
      return;
    }
    setRecent(new File([blob], squeeze ? 'merged-compressed.pdf' : 'merged.pdf', { type: 'application/pdf' }));
    mergeState.lastDownloadUrl = url;
    mergeDownloadLink.href = url;
    mergeDownloadLink.download = squeeze ? 'merged-compressed.pdf' : 'merged.pdf';
    mergeState.resultKey = key;
    mergeStatus.textContent =
      (squeeze
        ? `${mergeFiles.length} ไฟล์ ${totalPages} หน้า${compressionSummary}${dedupeSummary}`
        : `${mergeFiles.length} ไฟล์ ${totalPages} หน้า ${formatSize(blob.size)}${dedupeSummary}`) +
      (skipped ? ` • ข้าม ${skipped} ไฟล์ที่เปิดไม่ได้` : '');
  } catch (error) {
    console.error(error);
    mergeStatus.textContent = '✕ เกิดข้อผิดพลาด: ' + error.message;
    showToast('รวม PDF ไม่สำเร็จ', 'error');
  } finally {
    mergeState.busy = false;
    const message = mergeStatus.textContent;
    mergeUpdateUI();
    if (mergeState.files.length) mergeStatus.textContent = message;
    if (!mergeResult.hidden) revealResult(mergeResult);
  }
});
