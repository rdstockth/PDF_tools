// วางไฟล์ตรงไหนก็ได้ วางด้วย Ctrl + V และโฟกัสของหน้าต่างซ้อน
// ========== วางไฟล์ตรงไหนของหน้าก็ได้ ==========
const tabLoaders = {
  merge: (files) => mergeAddFiles(files),
  split: (files) => splitLoadFile(files[0]),
  jpeg: (files) => jpegLoadFile(files[0]),
  ocr: (files) => ocrAddFiles(files),
  scan: (files) => scanAddFiles(files),
  compress: (files) => compressAddFiles(files),
  rotate: (files) => rotateLoadFile(files[0]),
  signature: (files) => signatureLoadFile(files[0]),
  qr: (files) => (qrReading() ? codeFiles(files) : qrSetLogo(files[0])),
};
const dropOverlay = document.getElementById('dropOverlay'),
  dropOverlayText = document.getElementById('dropOverlayText');
const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
const modalOpen = () => !!document.querySelector('.overlay:not([hidden])');
let dropHideTimer = 0;
const hideDrop = () => dropOverlay.classList.remove('on');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  clearTimeout(dropHideTimer);
  dropHideTimer = setTimeout(hideDrop, 160);
  const section = document.querySelector('.tab-content.active');
  if (modalOpen() || (section.dataset.loaded === '0' && e.target.closest?.('.drop-zone'))) {
    hideDrop();
    return;
  }
  if (!dropOverlay.classList.contains('on')) {
    const tab = section.id.replace('-tab', ''),
      // เครื่องมือที่ทำทีละหลายไฟล์ วางแล้วเพิ่มต่อท้าย หน้าผลการอ่านข้อความเริ่มชุดใหม่
      adds = ['merge', 'compress'].includes(tab) || (tab === 'ocr' && section.dataset.view !== 'result') || (tab === 'qr' && qrReading());
    dropOverlayText.textContent =
      section.dataset.loaded !== '1'
        ? 'วางไฟล์เพื่อเปิด'
        : adds
          ? 'วางเพื่อเพิ่มไฟล์'
          : tab === 'scan'
            ? 'วางเพื่อเพิ่มรูป'
            : tab === 'qr'
              ? 'วางรูปเพื่อใช้เป็นโลโก้'
              : 'วางเพื่อเปลี่ยนไฟล์';
    dropOverlay.classList.add('on');
  }
});
window.addEventListener('drop', (e) => {
  hideDrop();
  if (e.defaultPrevented || !hasFiles(e)) return;
  e.preventDefault();
  if (!modalOpen() && e.dataTransfer.files.length)
    tabLoaders[document.querySelector('.tab-content.active').id.replace('-tab', '')](e.dataTransfer.files);
});

// ========== วางไฟล์หรือภาพที่คัดลอกไว้ (Ctrl + V) ==========
document.addEventListener('paste', (e) => {
  if (modalOpen() || isTyping(e.target)) return;
  const tab = document.querySelector('.tab-content.active').id.replace('-tab', '');
  const files = Array.from(e.clipboardData?.files || []).map((f, i) =>
    f.name && f.name !== 'image.png'
      ? f
      : new File(
          [f],
          `paste ${new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }).replace(':', '.')}${i ? ` (${i + 1})` : ''}.png`,
          { type: f.type },
        ),
  );
  if (!files.length || !(['ocr', 'scan', 'qr'].includes(tab) || files.some(isPdfFile))) return;
  e.preventDefault();
  tabLoaders[tab](files);
});

// ========== หน้าต่างซ้อน: กันโฟกัสหลุดไปด้านหลัง และคืนโฟกัสเมื่อปิด ==========
const appRoot = document.querySelector('.app');
let lastAppFocus = null;
appRoot.addEventListener('focusin', (e) => {
  lastAppFocus = e.target;
});
document.querySelectorAll('.overlay').forEach((overlay) =>
  new MutationObserver(() => {
    const open = modalOpen();
    if (appRoot.inert === open) return;
    appRoot.inert = open;
    if (!open && lastAppFocus?.isConnected) lastAppFocus.focus({ preventScroll: true });
  }).observe(overlay, { attributes: true, attributeFilter: ['hidden'] }),
);
