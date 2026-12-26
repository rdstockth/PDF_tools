/* Mobile/iPhone interaction enhancements */
(() => {
  const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  document.addEventListener('focusin', (e) => {
    // เฉพาะช่องที่แป้นพิมพ์จะขึ้นมาบัง แตะช่องติ๊กหรือแถบเลื่อนแล้วหน้าจอต้องอยู่กับที่
    if (!isCoarse || !e.target.matches('input, select, textarea') || (e.target.tagName === 'INPUT' && !isTyping(e.target))) return;
    setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (window.innerWidth < 900) btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
  });

  const updateViewportHeight = () => {
    document.documentElement.style.setProperty('--app-height', `${window.innerHeight}px`);
  };
  updateViewportHeight();
  window.addEventListener('orientationchange', () => setTimeout(updateViewportHeight, 250));
  window.addEventListener('resize', updateViewportHeight, { passive: true });
})();
