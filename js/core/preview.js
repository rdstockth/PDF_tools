/* PDF preview for every tab + reliable new-tab handling. */
(() => {
  const overlay = document.getElementById('pdfPreviewOverlay');
  const frame = document.getElementById('pdfPreviewFrame');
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
  function closePreview() {
    turn++;
    overlay.hidden = true;
    frame.removeAttribute('src');
    if (current && !current.shared && ownedUrls.delete(current.href)) {
      const href = current.href;
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    }
    current = null;
  }
  async function showPreview(source, filename = 'document.pdf') {
    const mine = ++turn;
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
      frame.src = href + '#toolbar=1&navpanes=1&view=FitH';
    } catch (err) {
      if (mine !== turn) return;
      closePreview();
      console.error(err);
      alert('เปิดตัวอย่าง PDF ไม่ได้: ' + err.message);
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
