/* PDF preview for every tab + reliable new-tab handling. */
(() => {
  const overlay = document.getElementById('pdfPreviewOverlay');
  const frame = document.getElementById('pdfPreviewFrame');
  const pages = document.getElementById('pdfPreviewPages');
  const loading = document.getElementById('pdfPreviewLoading');
  const title = document.getElementById('pdfPreviewTitle');
  const openBtn = document.getElementById('pdfPreviewOpenBtn');
  const downloadBtn = document.getElementById('pdfPreviewDownloadBtn');
  const closeBtn = document.getElementById('pdfPreviewCloseBtn');
  let current = null,
    turn = 0;
  const ownedUrls = new Set();

  const EYE = '<svg class="ic" aria-hidden="true"><use href="#i-eye"/></svg>';
  function syncLabels(filename = '') {
    title.textContent = filename || 'PDF';
    title.title = filename;
  }
  function keepBlob(blob) {
    const url = URL.createObjectURL(blob);
    ownedUrls.add(url);
    return url;
  }
  async function makeStablePdfUrl(source) {
    if (source instanceof Blob) return keepBlob(source);
    const href = String(source || '');
    if (!href) throw new Error('PDF URL is missing');
    // Duplicate blob/data URLs, so source code may safely revoke its temporary URL.
    if (/^(blob:|data:)/i.test(href)) {
      const response = await fetch(href);
      if (!response.ok) throw new Error(`Cannot read PDF (${response.status})`);
      return keepBlob(await response.blob());
    }
    return href;
  }
  // ---- ตัวแสดงสำรอง ----
  // บางเบราว์เซอร์ไม่มีตัวอ่าน PDF ในตัว iframe จะว่างเปล่า จึงวาดหน้าด้วย pdf.js แทน
  // iPhone และ iPad บอกว่ามีตัวอ่าน แต่ใน iframe แสดงแค่หน้าแรก มือถือและแท็บเล็ตจึงใช้ตัวสำรองทั้งหมด (iPad แจ้งชื่อเครื่องเป็น Mac)
  const handheld =
    /Android|iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const hasPdfViewer = () => !handheld && (navigator.pdfViewerEnabled ?? !!navigator.mimeTypes?.['application/pdf']);
  let pagesDoc = null,
    pagesWatch = null;
  function clearPages() {
    pagesWatch?.disconnect();
    pagesDoc?.destroy();
    pagesWatch = pagesDoc = null;
    pages.replaceChildren();
    pages.hidden = true;
  }
  async function showPages(href, mine) {
    let doc = null;
    try {
      doc = await pdfOpen(await (await fetch(href)).arrayBuffer());
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (mine !== turn) {
        doc.destroy();
        return;
      }
      pagesDoc = doc;
      pages.append(
        ...Array.from({ length: doc.numPages }, (_, i) => {
          const slot = document.createElement('div');
          slot.className = 'pdf-preview-page';
          slot.dataset.page = i + 1;
          slot.setAttribute('role', 'img');
          slot.setAttribute('aria-label', `หน้า ${i + 1}`);
          slot.style.aspectRatio = `${first.width} / ${first.height}`;
          return slot;
        }),
      );
      pages.hidden = false;
      pages.scrollTop = 0;
      watchPages(doc);
    } catch (err) {
      doc?.destroy();
      if (mine !== turn) return;
      console.error(err);
      const note = document.createElement('p');
      note.className = 'pdf-preview-note';
      note.textContent = loadErrorText(err);
      pages.replaceChildren(note);
      pages.hidden = false;
    }
    loading.hidden = true;
  }
  // วาดเฉพาะหน้าที่อยู่ใกล้จอ และคืนหน่วยความจำเมื่อเลื่อนผ่านไป ไฟล์หลายร้อยหน้าจึงไม่ค้าง
  function watchPages(doc) {
    const jobs = new Map();
    pagesWatch = new IntersectionObserver(
      (entries) =>
        entries.forEach(({ target, isIntersecting }) => {
          const job = jobs.get(target);
          if (isIntersecting && !job) {
            const fresh = { gone: false, task: null };
            jobs.set(target, fresh);
            drawPage(doc, target, fresh).catch((err) => {
              if (!fresh.gone && pagesDoc === doc) console.error(err);
            });
          } else if (!isIntersecting && job) {
            job.gone = true;
            job.task?.cancel();
            jobs.delete(target);
            target.replaceChildren();
          }
        }),
      { root: pages, rootMargin: '100% 0px' },
    );
    [...pages.children].forEach((slot) => pagesWatch.observe(slot));
  }
  async function drawPage(doc, slot, job) {
    const page = await doc.getPage(+slot.dataset.page);
    if (job.gone) return;
    const base = page.getViewport({ scale: 1 });
    slot.style.aspectRatio = `${base.width} / ${base.height}`;
    const sharp = Math.min(2, window.devicePixelRatio || 1),
      viewport = page.getViewport({
        scale: Math.min((slot.clientWidth * sharp) / base.width, Math.sqrt(16e6 / (base.width * base.height))), // ใหญ่กว่านี้มือถือให้ภาพว่าง
      }),
      canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    job.task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    await job.task.promise;
    slot.replaceChildren(canvas);
  }
  function closePreview() {
    turn++;
    overlay.hidden = true;
    frame.removeAttribute('src');
    clearPages();
    if (current && !current.shared && ownedUrls.delete(current.href)) {
      const href = current.href;
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    }
    current = null;
  }
  async function showPreview(source, filename = 'document.pdf') {
    const mine = ++turn;
    clearPages();
    loading.hidden = false;
    overlay.hidden = false;
    syncLabels(filename);
    closeBtn.focus();
    try {
      const href = await makeStablePdfUrl(source);
      if (mine !== turn) {
        if (ownedUrls.delete(href)) URL.revokeObjectURL(href);
        return;
      } // ปิดไปก่อนเปิดเสร็จ
      current = { href, filename };
      frame.hidden = !hasPdfViewer();
      if (frame.hidden) await showPages(href, mine);
      else {
        frame.src = href + '#toolbar=1&navpanes=1&view=FitH';
        // เบราว์เซอร์ที่ใช้ WebKitGTK ไม่แจ้ง load เมื่อเปิด PDF ป้ายกำลังโหลดจะบังเอกสารอยู่ตลอด
        setTimeout(() => {
          if (mine === turn) loading.hidden = true;
        }, 1200);
      }
    } catch (err) {
      if (mine !== turn) return;
      closePreview();
      console.error(err);
      showToast('เปิดตัวอย่าง PDF ไม่ได้: ' + err.message, 'error', 5200);
    }
  }
  frame.addEventListener('load', () => {
    loading.hidden = true;
  });
  closeBtn.addEventListener('click', closePreview);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePreview();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !overlay.hidden) {
      e.preventDefault();
      closePreview();
    }
  });

  openBtn.addEventListener('click', () => {
    if (!current) return;
    // Open synchronously from the user gesture. This avoids popup blockers and blank blob tabs.
    const a = document.createElement('a');
    current.shared = true;
    a.href = current.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.dataset.pdfPreviewBypass = '1';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  downloadBtn.addEventListener('click', () => {
    if (!current) return;
    const a = document.createElement('a');
    a.href = current.href;
    a.download = current.filename;
    a.dataset.pdfPreviewBypass = '1';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  function isPdfLink(a) {
    const href = a.getAttribute('href') || a.href || '',
      name = a.download || '';
    return /\.pdf(?:$|[?#])/i.test(name || href) || (/^(blob:|data:application\/pdf)/i.test(href) && /\.pdf$/i.test(name));
  }
  function addPreviewButtons(root = document) {
    if (!root) return; // ลิงก์ชั่วคราวที่ถูกเอาออกไปแล้ว
    root.querySelectorAll('a[download]').forEach((a) => {
      if (!isPdfLink(a) || a.dataset.previewCompanion === '1' || a.style.display === 'none') return;
      a.dataset.previewCompanion = '1';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pdf-preview-trigger';
      b.innerHTML = EYE + 'เปิดดู';
      b.addEventListener('click', (e) => {
        e.preventDefault();
        showPreview(a.href, a.download || 'document.pdf');
      });
      a.insertAdjacentElement('beforebegin', b);
    });
  }
  window.openPdfPreview = showPreview;

  // Rotate and e-Signature outputs open in the preview first. A link that already has its own preview button downloads directly.
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a || a.dataset.pdfPreviewBypass === '1' || a.dataset.previewCompanion === '1' || !isPdfLink(a)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      showPreview(a.href, a.download || 'document.pdf');
    },
    true,
  );

  const observer = new MutationObserver((m) => {
    for (const x of m)
      for (const n of x.addedNodes) if (n.nodeType === 1) addPreviewButtons(n.matches?.('a[download]') ? n.parentElement : n);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  addPreviewButtons();
  window.addEventListener('beforeunload', () => ownedUrls.forEach(URL.revokeObjectURL));
})();
