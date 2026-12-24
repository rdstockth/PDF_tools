// ตัวสลับภาษา
const i18nThaiPattern = /[\u0E00-\u0E7F]/;
const i18nOriginalText = new WeakMap();
const i18nOriginalAttrs = new WeakMap();
let currentUiLanguage = 'th';
let i18nApplying = false;
function i18nDynamic(value) {
  if (!value || !i18nThaiPattern.test(value)) return value;
  if (Object.prototype.hasOwnProperty.call(I18N_EN, value)) return I18N_EN[value];
  for (const [pattern, en] of I18N_PATTERNS) {
    const m = value.match(pattern);
    if (m)
      return en
        .replace(/\$(\d)/g, (_, i) => i18nTranslateRaw(m[i] || ''))
        .replace(/(^|[^\d.,\/])1 (page|file|image|signature|word|line)s\b/g, '$11 $2')
        .replace(/ ,/g, ',');
  }
  return value;
}
function i18nTranslateRaw(raw) {
  const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = match ? match[1] : '';
  const core = match ? match[2] : raw;
  const tail = match ? match[3] : '';
  if (!core) return raw;
  return lead + i18nDynamic(core) + tail;
}
function i18nSkipElement(el) {
  if (!el || !el.closest) return false;
  return !!el.closest('[data-i18n-ignore]');
}
function i18nProcessTextNode(node) {
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.parentElement || i18nSkipElement(node.parentElement)) return;
  const current = node.nodeValue;
  if (i18nThaiPattern.test(current)) i18nOriginalText.set(node, current);
  const source = i18nOriginalText.get(node);
  if (!source) return;
  if (current !== source && current !== i18nTranslateRaw(source)) {
    i18nOriginalText.delete(node);
    return;
  } // ข้อความใหม่ที่ไม่มีภาษาไทย
  const target = currentUiLanguage === 'en' ? i18nTranslateRaw(source) : source;
  if (node.nodeValue !== target) node.nodeValue = target;
}
function i18nProcessElement(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE || (!/^ocr-(editor|tables)$/.test(el.id) && i18nSkipElement(el))) return;
  const attrsToTranslate = ['title', 'aria-label', 'placeholder', 'alt'];
  let originals = i18nOriginalAttrs.get(el);
  if (!originals) {
    originals = {};
    i18nOriginalAttrs.set(el, originals);
  }
  attrsToTranslate.forEach((attr) => {
    if (!el.hasAttribute(attr)) return;
    const current = el.getAttribute(attr) || '';
    if (i18nThaiPattern.test(current)) originals[attr] = current;
    const source = originals[attr];
    if (!source) return;
    if (current !== source && current !== i18nDynamic(source)) {
      delete originals[attr];
      return;
    }
    const target = currentUiLanguage === 'en' ? i18nDynamic(source) : source;
    if (current !== target) el.setAttribute(attr, target);
  });
}
function i18nProcessSubtree(root) {
  if (!root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    i18nProcessTextNode(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  i18nProcessElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.TEXT_NODE) i18nProcessTextNode(node);
    else i18nProcessElement(node);
  }
}
function setUiLanguage(lang) {
  currentUiLanguage = lang === 'en' ? 'en' : 'th';
  document.documentElement.lang = currentUiLanguage === 'en' ? 'en' : 'th';
  document.title = currentUiLanguage === 'en' ? 'PDF Tools' : 'เครื่องมือ PDF';
  const thBtn = document.getElementById('lang-th');
  const enBtn = document.getElementById('lang-en');
  if (thBtn && enBtn) {
    thBtn.classList.toggle('active', currentUiLanguage === 'th');
    enBtn.classList.toggle('active', currentUiLanguage === 'en');
    thBtn.setAttribute('aria-pressed', String(currentUiLanguage === 'th'));
    enBtn.setAttribute('aria-pressed', String(currentUiLanguage === 'en'));
  }
  i18nApplying = true;
  i18nProcessSubtree(document.body);
  i18nApplying = false;
  savePrefs({ lang: currentUiLanguage });
}
const i18nObserver = new MutationObserver((mutations) => {
  if (i18nApplying) return;
  i18nApplying = true;
  mutations.forEach((mutation) => {
    if (mutation.type === 'characterData') i18nProcessTextNode(mutation.target);
    else if (mutation.type === 'attributes') i18nProcessElement(mutation.target);
    else mutation.addedNodes.forEach(i18nProcessSubtree);
  });
  i18nApplying = false;
});
document.getElementById('lang-th')?.addEventListener('click', () => setUiLanguage('th'));
document.getElementById('lang-en')?.addEventListener('click', () => setUiLanguage('en'));
i18nObserver.observe(document.body, {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['title', 'aria-label', 'placeholder', 'alt'],
});
