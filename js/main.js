// เริ่มแอป: คืนค่าที่จำไว้ แล้ววาดหน้าจอครั้งแรก ต้องโหลดหลังทุกไฟล์ด้านบน
// ========== ตัวเลือกแบบปุ่ม ==========
document.querySelectorAll('select[data-seg]').forEach(enhanceSelect);

// ========== Restore prefs ==========
jpegScaleSelect.addEventListener('change', () => savePrefs({ jpegScale: jpegScaleSelect.value }));
(function restorePrefs() {
  const p = loadPrefs();
  if (p.jpegScale) jpegScaleSelect.value = p.jpegScale;
  if (p.compressTarget) compressTarget.value = p.compressTarget;
  if (p.compressLevel && [...compressLevelSelect.options].some((o) => o.value === p.compressLevel))
    compressLevelSelect.value = p.compressLevel;
  if (p.compressGray === '1') compressGrayscale.checked = true;
  if (p.scanLook && [...scanLook.options].some((o) => o.value === p.scanLook)) scanLook.value = p.scanLook;
  if (p.scanText === '1') scanText.checked = true;
  if (p.ocrDewarp === '1') ocrDewarp.checked = true;
  qrRestore(p.qr);
  if (p.qrMode === 'read') qrMode.value = 'read';
  if ([...tabBtns].some((b) => b.dataset.tab === p.lastTab)) switchTab(p.lastTab);
})();

segSyncers.forEach((sync) => sync());

// ========== Init ==========
mergeUpdateUI();
splitUpdateUI();
jpegUpdateUI();
compressUpdateUI();
rotateUpdateUI();
ocrUpdateUI();
scanUpdateUI();
signatureUpdateUI();
signatureUpdatePreview();
qrColors();
qrFrameSync();
qrPanes();
qrRender();
codeSync();
applyTheme(loadPrefs().theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
setUiLanguage(loadPrefs().lang || 'th');
