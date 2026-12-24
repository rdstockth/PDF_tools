// ตั้งธีมสว่างหรือมืดก่อนหน้าเว็บขึ้น จอจึงไม่กะพริบ
try {
  var t = JSON.parse(localStorage.getItem('pdfToolsPrefs.v1') || '{}').theme;
  document.documentElement.dataset.theme = t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
} catch (e) {}
