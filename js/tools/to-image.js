// แปลงเป็นรูป
// ========== JPEG ==========
const jpegState = { file: null, pdfDoc: null, pageCount: 0, run: 0, busy: false, urls: [] };
const JPEG_MAX_PIXELS = matchMedia('(pointer: coarse)').matches ? 16e6 : 100e6; // เกินนี้เบราว์เซอร์ให้ภาพว่าง
const jpegDropZone = document.getElementById('jpeg-dropZone');
const jpegFileInput = document.getElementById('jpeg-fileInput');
const jpegPreviewContainer = document.getElementById('jpeg-previewContainer');
const jpegConvertBtn = document.getElementById('jpeg-convertBtn');
const jpegClearBtn = document.getElementById('jpeg-clearBtn');
const jpegStatus = document.getElementById('jpeg-status');
const jpegResultArea = document.getElementById('jpeg-resultArea');
const jpegScaleSelect = document.getElementById('jpeg-scale');

function jpegShowResult(on) {
  document.getElementById('jpeg-results').hidden = !on;
  jpegPreviewContainer.hidden = on;
}
jpegScaleSelect.addEventListener('change', () => {
  if (jpegState.busy || jpegResultArea.children.length) jpegUpdateUI();
});
function jpegUpdateUI() {
  jpegState.run++;
  jpegState.busy = false;
  jpegState.urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const hasFile = jpegState.pdfDoc != null;
  markLoaded('jpeg', hasFile);
  jpegConvertBtn.disabled = !hasFile;
  if (!hasFile) jpegStatus.textContent = 'เลือกไฟล์ PDF 1 ไฟล์';
  else jpegStatus.textContent = `${jpegState.pageCount} หน้า`;
  jpegResultArea.innerHTML = '';
  jpegShowResult(false);
}

async function jpegLoadFile(file) {
  if (!validateInputFile(file, 'pdf')) return;
  jpegClear();
  jpegState.file = file;
  loadPdfForPreview(
    file,
    (err, pdfDoc) => {
      if (jpegState.file !== file || jpegState.pdfDoc) {
        pdfClose(pdfDoc); // เปลี่ยนไฟล์ไประหว่างโหลด
        return;
      }
      if (err) {
        console.error(err);
        jpegClear();
        setLoadError('jpeg', loadErrorText(err));
        return;
      }
      setRecent(file);
      jpegState.pdfDoc = pdfDoc;
      jpegState.pageCount = pdfDoc.numPages;
      jpegRenderPreviews();
      jpegUpdateUI();
    },
    false,
  );
}

async function jpegRenderPreviews() {
  jpegPreviewContainer.innerHTML = '';
  if (!jpegState.file || !jpegState.pdfDoc) return;
  const wrap = document.createElement('div');
  wrap.className = 'pages-container';
  const grid = document.createElement('div');
  grid.className = 'page-grid';
  wrap.appendChild(grid);
  jpegPreviewContainer.append(fileBar(jpegState.file, jpegState.pageCount), wrap);
  const items = [];
  for (let pageNum = 1; pageNum <= jpegState.pageCount; pageNum++) {
    const pageItem = document.createElement('div');
    pageItem.className = 'page-item';
    const label = document.createElement('div');
    label.className = 'page-label';
    label.textContent = `หน้า ${pageNum}`;
    pageItem.appendChild(label);
    grid.appendChild(pageItem);
    items.push({ pageNum, mount: pageItem, before: label });
  }
  await renderThumbsParallel(jpegState.pdfDoc, items, { scale: 0.3 });
}

jpegDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  jpegDropZone.classList.add('dragover');
});
jpegDropZone.addEventListener('dragleave', () => jpegDropZone.classList.remove('dragover'));
jpegDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  jpegDropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length) jpegLoadFile(e.dataTransfer.files[0]);
});
jpegFileInput.addEventListener('change', (e) => {
  if (e.target.files.length) jpegLoadFile(e.target.files[0]);
  jpegFileInput.value = '';
});

jpegClearBtn.addEventListener('click', async () => {
  if (jpegState.file) {
    const ok = await showConfirm({ title: 'ล้างไฟล์', message: 'ต้องการล้างไฟล์และภาพที่แปลงไว้ใช่หรือไม่', okLabel: 'ล้าง' });
    if (!ok) return;
  }
  jpegClear();
});

function jpegClear() {
  jpegState.file = null;
  pdfClose(jpegState.pdfDoc);
  jpegState.pdfDoc = null;
  jpegState.pageCount = 0;
  jpegPreviewContainer.innerHTML = '';
  jpegResultArea.innerHTML = '';
  jpegUpdateUI();
}

jpegConvertBtn.addEventListener('click', async () => {
  if (!jpegState.pdfDoc) return;
  const scale = parseFloat(jpegScaleSelect.value),
    run = ++jpegState.run,
    live = () => run === jpegState.run,
    { pdfDoc, pageCount, file } = jpegState;
  jpegState.busy = true;
  jpegState.urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  jpegConvertBtn.disabled = true;
  jpegStatus.textContent = 'กำลังแปลง...';
  jpegResultArea.innerHTML = '';
  jpegShowResult(false);
  try {
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      jpegStatus.textContent = `กำลังแปลงหน้า ${pageNum}/${pageCount}`;
      const page = await pdfDoc.getPage(pageNum),
        base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(scale, Math.sqrt(JPEG_MAX_PIXELS / (base.width * base.height))) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext('2d');
      await page.render({ canvasContext: context, viewport: viewport }).promise;
      if (!live()) return;
      const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
      canvas.width = canvas.height = 0;
      if (!live()) return;
      if (!blob) throw new Error('หน้านี้ใหญ่เกินกว่าที่เบราว์เซอร์แปลงได้ ลองลดความละเอียด');
      const dataUrl = URL.createObjectURL(blob);
      jpegState.urls.push(dataUrl);
      const item = document.createElement('div');
      item.className = 'result-item';
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = `หน้า ${pageNum}`;
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${baseName(file)}_page-${pageNum}.jpg`;
      link.innerHTML = `<span>หน้า ${pageNum}</span>${ic('download')}`;
      link.title = 'ดาวน์โหลด';
      link.className = 'btn-download';
      item.appendChild(img);
      item.appendChild(link);
      item.hidden = true;
      jpegResultArea.appendChild(item);
    }
    jpegStatus.textContent = '';
    [...jpegResultArea.children].forEach((c) => {
      c.hidden = false;
    });
    document.querySelector('#jpeg-downloadAllBtn span').textContent = pageCount > 1 ? 'ดาวน์โหลดทั้งหมด (.zip)' : 'ดาวน์โหลด';
    jpegShowResult(true);
    revealResult(document.getElementById('jpeg-results'));
  } catch (err) {
    if (!live()) return;
    console.error(err);
    jpegResultArea.innerHTML = '';
    jpegStatus.textContent = '✕ เกิดข้อผิดพลาด: ' + err.message;
    showToast('แปลงเป็น JPEG ไม่สำเร็จ', 'error');
  } finally {
    if (live()) {
      jpegState.busy = false;
      jpegConvertBtn.disabled = false;
    }
  }
});
