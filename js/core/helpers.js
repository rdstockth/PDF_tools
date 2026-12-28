// สีสถานะ ตรวจไฟล์ ดาวน์โหลดเป็น ZIP ค้นหาเครื่องมือ และคีย์ลัด
// ========== UI/UX helpers ==========
[
  [mergeDropZone, mergeFileInput],
  [splitDropZone, splitFileInput],
  [jpegDropZone, jpegFileInput],
  [rotateDropZone, rotateFileInput],
  [ocrDropZone, ocrFileInput],
  [scanDropZone, scanFileInput],
  [compressDropZone, compressFileInput],
  [signatureDropZone, signatureFileInput],
  [document.getElementById('qr-dropZone'), document.getElementById('qr-fileInput')],
].forEach(([zone, input]) => {
  if (!zone || !input) return;
  zone.addEventListener('click', (e) => {
    if (e.target.closest('label, button') || e.target.tagName === 'INPUT') return;
    input.click();
  });
  zone.addEventListener('keydown', (e) => {
    if (e.target === zone && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      input.click();
    }
  });
});
const syncStatusTone = (el) => {
  const value = (el.textContent || '').trim();
  el.classList.remove('is-success', 'is-error', 'is-busy');
  if (value.startsWith('✓')) el.classList.add('is-success');
  else if (value.startsWith('✕')) el.classList.add('is-error');
  else if (
    value.includes('กำลัง') ||
    /\b(Loading|Processing|Merging|Creating|Converting|Compressing|Preparing|Running OCR|Opening|Analyzing|Placing|Splitting|Removing|Reading)\b/i.test(
      value,
    )
  )
    el.classList.add('is-busy');
};
document.querySelectorAll('.status').forEach((el) => {
  syncStatusTone(el);
  new MutationObserver(() => syncStatusTone(el)).observe(el, { childList: true, characterData: true, subtree: true });
});

// Large batch controls
mergeSearchInput.addEventListener('input', () => {
  mergeState.search = mergeSearchInput.value.trim();
  mergeRenderPreviews();
});
mergeSortSelect.addEventListener('change', () => {
  const v = mergeSortSelect.value;
  if (v === 'name-asc') mergeState.files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (v === 'name-desc') mergeState.files.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
  if (v === 'size-desc') mergeState.files.sort((a, b) => b.size - a.size);
  if (v === 'size-asc') mergeState.files.sort((a, b) => a.size - b.size);
  if (v === 'reverse') {
    mergeState.files.reverse();
    mergeSortSelect.value = 'manual';
  }
  mergeRenderPreviews();
});
document.getElementById('merge-expandAllBtn').addEventListener('click', () => {
  mergeState.files.forEach((f) => mergeState.expandedFiles.add(f));
  mergeRenderPreviews();
});
document.getElementById('merge-collapseAllBtn').addEventListener('click', () => {
  mergeState.expandedFiles.clear();
  mergeRenderPreviews();
});
mergeSelectAllFiles.addEventListener('change', () => {
  mergeState.checkedFiles.clear();
  const q = mergeState.search.toLowerCase();
  if (mergeSelectAllFiles.checked)
    mergeState.files.forEach((f) => {
      if (f.name.toLowerCase().includes(q)) mergeState.checkedFiles.add(f);
    });
  mergeRenderPreviews();
});
mergePreviewContainer.addEventListener('change', (e) => {
  if (e.target.classList.contains('batch-file-check')) {
    const f = mergeState.files[Number(e.target.dataset.fileIndex)];
    if (e.target.checked) mergeState.checkedFiles.add(f);
    else mergeState.checkedFiles.delete(f);
    mergeUpdateUI();
  }
});
mergeRemoveSelectedBtn.addEventListener('click', () => {
  const doomed = new Set(mergeState.checkedFiles);
  mergeState.files = mergeState.files.filter((f) => !doomed.has(f));
  doomed.forEach(mergeForget);
  mergeRenderPreviews();
  showToast(`ลบ ${doomed.size} ไฟล์ออกจากรายการแล้ว`, 'success');
});

// ========== Productivity, safety and batch downloads ==========
const MAX_RECOMMENDED_FILE_SIZE = 150 * 1024 * 1024;
function warnLargeFiles(files) {
  const big = files.find((f) => f.size > MAX_RECOMMENDED_FILE_SIZE);
  if (big) showToast(`ไฟล์ ${big.name} มีขนาดเกิน 150 MB อาจทำให้เบราว์เซอร์ค้าง`, 'info', 5200);
}
function validateInputFile(file, allowed) {
  if (!file) return false;
  if (allowed === 'pdf' && !isPdfFile(file)) {
    showToast('กรุณาเลือกไฟล์ PDF เท่านั้น', 'error');
    return false;
  }
  warnLargeFiles([file]);
  return true;
}
const splitDownloadAllBtn = document.getElementById('split-downloadAllBtn');
const jpegDownloadAllBtn = document.getElementById('jpeg-downloadAllBtn');
// ชื่อใน ZIP ต้องแตกบน Windows ได้ครบ: Windows ถือว่า Report.pdf กับ report.pdf เป็นไฟล์เดียวกัน แล้วเขียนทับหรือถามทุกครั้ง
// จึงเทียบแบบไม่สนตัวพิมพ์ หลังเปลี่ยนอักขระที่ใช้ไม่ได้และตัดจุดกับช่องว่างท้ายชื่อแล้ว
function zipEntryName(raw, index, used) {
  let name = String(raw || '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/[. ]+$/, '');
  if (!name) name = `file-${index}`;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name; // ชื่อที่ Windows สงวนไว้
  const key = () => name.toUpperCase().toLowerCase();
  while (used.has(key())) name = `${index}-${name}`;
  used.add(key());
  return name;
}
// live บอกว่าผลชุดนี้ยังอยู่บนจอ เปลี่ยนไฟล์ไประหว่างทำก็ยังได้ ZIP แต่ไม่เขียนทับสถานะของไฟล์ใหม่
async function downloadLinksAsZip(links, filename, statusEl, button, live) {
  if (typeof JSZip === 'undefined') {
    showToast('ไม่สามารถโหลดระบบ ZIP ได้', 'error');
    return;
  }
  const say = (text) => {
    if (live()) statusEl.textContent = text;
  };
  button.disabled = true;
  try {
    // เริ่มอ่านทุกไฟล์ตั้งแต่ตอนกด ลิงก์ที่ถูกยกเลิกเมื่อเปลี่ยนไฟล์จึงไม่ทำให้ ZIP ขาด
    const blobs = links.map((link) => fetch(link.href).then((r) => r.blob()));
    blobs.forEach((b) => b.catch(() => {}));
    const zip = new JSZip(),
      used = new Set();
    say(`กำลังเตรียม ZIP 0/${links.length}...`);
    for (let i = 0; i < links.length; i++) {
      zip.file(zipEntryName(links[i].download, i + 1, used), await blobs[i]);
      say(`กำลังเตรียม ZIP ${i + 1}/${links.length}...`);
    }
    const out = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const url = URL.createObjectURL(out);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('ดาวน์โหลดไฟล์ ZIP แล้ว', 'success');
  } catch (err) {
    console.error(err);
    showToast('สร้างไฟล์ ZIP ไม่สำเร็จ ลองดาวน์โหลดทีละไฟล์', 'error', 5200);
  } finally {
    button.disabled = false;
    say('');
  }
}
splitDownloadAllBtn.addEventListener('click', () => {
  const urls = splitState.downloadUrls;
  downloadLinksAsZip(
    [...splitDownloadArea.querySelectorAll('a[download]')],
    `${baseName(splitState.file)}_split.zip`,
    splitStatus,
    splitDownloadAllBtn,
    () => splitState.downloadUrls === urls,
  );
});
jpegDownloadAllBtn.addEventListener('click', () => {
  const links = [...jpegResultArea.querySelectorAll('a[download]')];
  if (links.length === 1) {
    links[0].click();
    return;
  }
  downloadLinksAsZip(links, `${baseName(jpegState.file)}_jpeg.zip`, jpegStatus, jpegDownloadAllBtn, () => links[0].isConnected);
});
const quickTools = [
  { tab: 'merge', icon: 'combine', name: 'รวมไฟล์', desc: 'รวมหลายไฟล์เป็นไฟล์เดียว' },
  { tab: 'split', icon: 'scissors', name: 'แยกไฟล์', desc: 'ดึงบางหน้า หรือแบ่งเป็นหลายไฟล์' },
  { tab: 'jpeg', icon: 'image', name: 'แปลงเป็นรูป', desc: 'PDF เป็น JPEG' },
  { tab: 'ocr', icon: 'scan-text', name: 'อ่านข้อความ', desc: 'OCR จากสแกนหรือรูปถ่าย เป็น Word หรือ Excel' },
  { tab: 'scan', icon: 'camera', name: 'สแกนเอกสาร', desc: 'รูปถ่ายเป็น PDF' },
  { tab: 'compress', icon: 'minimize-2', name: 'บีบอัดไฟล์', desc: 'ทำให้ไฟล์เล็กลง' },
  { tab: 'rotate', icon: 'rotate-cw', name: 'หมุนหน้า', desc: 'หมุนทั้งไฟล์หรือบางหน้า' },
  { tab: 'signature', icon: 'signature', name: 'ลงลายเซ็น', desc: 'พิมพ์ เขียน หรือใช้รูป' },
  { tab: 'qr', icon: 'qr-code', name: 'สร้าง QR Code', desc: 'ลิงก์ ข้อความ Wi-Fi เบอร์โทร หรืออีเมล', go: () => qrGo('make') },
  { tab: 'qr', icon: 'barcode', name: 'อ่าน QR และบาร์โค้ด', desc: 'จากรูป ไฟล์ PDF หรือกล้อง', go: () => qrGo('read') },
];
const quickPalette = document.getElementById('quickPalette'),
  quickSearchInput = document.getElementById('quickSearchInput'),
  quickResults = document.getElementById('quickResults');
let quickIndex = 0;
function renderQuickResults() {
  const q = quickSearchInput.value.trim().toLowerCase();
  const rows = quickTools.filter((x) =>
    (x.name + ' ' + x.desc + ' ' + x.tab + ' ' + i18nDynamic(x.name) + ' ' + i18nDynamic(x.desc)).toLowerCase().includes(q),
  );
  quickIndex = Math.min(quickIndex, Math.max(0, rows.length - 1));
  quickResults.innerHTML = '';
  rows.forEach((x, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quick-item' + (i === quickIndex ? ' active' : '');
    b.dataset.toolColor = x.tab;
    b.innerHTML = `${ic(x.icon)}<span><strong>${x.name}</strong><small>${x.desc}</small></span>`;
    b.onclick = () => {
      x.go?.();
      switchTab(x.tab);
      closeQuick();
    };
    quickResults.appendChild(b);
  });
}
function openQuick() {
  quickPalette.hidden = false;
  quickSearchInput.value = '';
  quickIndex = 0;
  renderQuickResults();
  setTimeout(() => quickSearchInput.focus(), 0);
}
function closeQuick() {
  quickPalette.hidden = true;
}
document.getElementById('quickToolsBtn').addEventListener('click', openQuick);
document.getElementById('quickCloseBtn').addEventListener('click', closeQuick);
quickPalette.addEventListener('click', (e) => {
  if (e.target === quickPalette) closeQuick();
});
quickSearchInput.addEventListener('input', () => {
  quickIndex = 0;
  renderQuickResults();
});
quickSearchInput.addEventListener('keydown', (e) => {
  const items = [...quickResults.children],
    step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) {
    e.preventDefault();
    quickIndex = Math.max(0, Math.min(items.length - 1, quickIndex + step));
    items.forEach((b, i) => b.classList.toggle('active', i === quickIndex));
    items[quickIndex]?.scrollIntoView({ block: 'nearest' }); // จอเตี้ยแสดงได้ไม่ครบทุกรายการ
  } else if (e.key === 'Enter') {
    items[quickIndex]?.click();
  }
});
const helpOverlay = document.getElementById('helpOverlay');
function closeHelp() {
  helpOverlay.hidden = true;
}
document.getElementById('helpBtn').onclick = () => {
  helpOverlay.hidden = false;
  document.getElementById('helpCloseBtn').focus();
};
document.getElementById('helpCloseBtn').onclick = closeHelp;
helpOverlay.addEventListener('click', (e) => {
  if (e.target === helpOverlay) closeHelp();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeQuick();
    closeHelp();
  }
  if (
    (e.code ? e.code === 'Slash' : e.key === '/') &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !isTyping(document.activeElement) &&
    !document.querySelector('.overlay:not([hidden])')
  ) {
    e.preventDefault();
    openQuick();
  }
});
