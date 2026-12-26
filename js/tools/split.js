// แยกไฟล์
// ========== Split ==========
const splitState = {
  file: null,
  pdfDoc: null,
  pageCount: 0,
  outputCount: 2,
  groups: [],
  active: 0,
  anchor: null, // { group, page } หน้าที่คลิกล่าสุด Shift + คลิก เลือกช่วงจากหน้านี้
  downloadUrls: [],
  mode: 'pick',
  busy: false,
  run: 0,
  resultKey: null,
};
const FLAG_COLORS = ['#c2410c', '#17693f', '#1d5fae', '#b3246a', '#8a5a00', '#6741d9', '#0b6b7a', '#4d6b0f'];
const flagColor = (i) => FLAG_COLORS[i % FLAG_COLORS.length];
const splitDropZone = document.getElementById('split-dropZone');
const splitFileInput = document.getElementById('split-fileInput');
const splitPreviewContainer = document.getElementById('split-previewContainer');
const splitExtractBtn = document.getElementById('split-extractBtn');
const splitClearBtn = document.getElementById('split-clearBtn');
const splitStatus = document.getElementById('split-status');
const splitDownloadArea = document.getElementById('split-downloadArea');
const splitOutputCountInput = document.getElementById('split-outputCount');
const splitOutputGroups = document.getElementById('split-outputGroups');
const splitRangesInput = document.getElementById('split-rangesInput');
const splitApplyRangesBtn = document.getElementById('split-applyRangesBtn');
const splitRangesMsg = document.getElementById('split-rangesMsg');
const splitEveryNInput = document.getElementById('split-everyN');
const splitAddOutputBtn = document.getElementById('split-addOutputBtn');
const splitModeSelect = document.getElementById('split-mode'),
  splitSummary = document.getElementById('split-summary'),
  splitResults = document.getElementById('split-results');

function splitReleaseDownloadUrls() {
  splitState.downloadUrls.forEach((url) => URL.revokeObjectURL(url));
  splitState.downloadUrls = [];
}
function escapeAttr(value) {
  return escapeHtml(String(value ?? ''))
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// ---- page ranges: "1-20", "2 - 4", "1-5, 8, 10-12", "10-" (to the end), "-5", "คี่"/"odd", "คู่"/"even", "ทั้งหมด"/"all", "end" ----
const SPLIT_MAX_OUTPUTS = 500;
function splitParseRanges(text, pageCount) {
  const pages = new Set(),
    errors = [];
  let src = String(text || '')
    .replace(/[๐-๙]/g, (d) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d)))
    .replace(/[–—−~]/g, '-')
    .replace(/\s*(ถึง|to)\s*/gi, '-')
    .replace(/\b(end|last)\b|สุดท้าย/gi, String(pageCount))
    // ช่องว่างรอบขีดเป็นส่วนหนึ่งของช่วง ไม่ใช่ตัวคั่น: "2 - 4" = "2-4"
    .replace(/(\d)\s+-/g, '$1-')
    .replace(/-\s+(\d)/g, '-$1');
  const tokens = src.split(/[,،、;\s]+/).filter(Boolean);
  const add = (a, b) => {
    if (a > b) [a, b] = [b, a];
    if (a < 1) {
      errors.push(`ไม่มีหน้า ${a}`);
      return;
    }
    if (b > pageCount) {
      errors.push(`หน้า ${b} เกินจำนวนหน้า (มี ${pageCount} หน้า)`);
      return;
    }
    for (let p = a; p <= b; p++) pages.add(p);
  };
  for (const tok of tokens) {
    const t = tok.toLowerCase();
    let m;
    if (t === 'all' || t === 'ทั้งหมด' || t === '*') add(1, pageCount);
    else if (t === 'odd' || t === 'คี่') {
      for (let p = 1; p <= pageCount; p += 2) pages.add(p);
    } else if (t === 'even' || t === 'คู่') {
      for (let p = 2; p <= pageCount; p += 2) pages.add(p);
    } else if ((m = /^(\d+)$/.exec(t))) add(+m[1], +m[1]);
    else if ((m = /^(\d+)-(\d+)$/.exec(t))) add(+m[1], +m[2]);
    else if ((m = /^(\d+)-$/.exec(t))) add(+m[1], pageCount);
    else if ((m = /^-(\d+)$/.exec(t))) add(1, +m[1]);
    else errors.push(`อ่านไม่ออก: "${tok}"`);
  }
  return { pages: Array.from(pages).sort((a, b) => a - b), errors };
}
// [1,2,3,5,7,8] -> "1-3, 5, 7-8"
function splitFormatRanges(pageNumbers) {
  const out = [];
  for (let i = 0; i < pageNumbers.length;) {
    let j = i;
    while (j + 1 < pageNumbers.length && pageNumbers[j + 1] === pageNumbers[j] + 1) j++;
    out.push(j > i ? `${pageNumbers[i]}-${pageNumbers[j]}` : String(pageNumbers[i]));
    i = j + 1;
  }
  return out.join(', ');
}
function splitGroupPages(group) {
  const out = [];
  (group?.selectedPages || []).forEach((v, i) => {
    if (v) out.push(i + 1);
  });
  return out;
}
function splitCreateEmptyGroup(index, others = []) {
  // ลบไฟล์กลางรายการแล้วเพิ่มใหม่ ชื่อที่ตั้งให้ต้องไม่ซ้ำกับที่มีอยู่
  const used = new Set(others.map((g) => g.name.toLowerCase())),
    name = (n) => `${baseName(splitState.file)}_${n}.pdf`;
  let n = index + 1;
  while (used.has(name(n).toLowerCase())) n++;
  return {
    name: name(n),
    selectedPages: Array(splitState.pageCount).fill(false),
    rangeText: '',
    rangeError: '',
  };
}
function splitSetGroupPages(group, pageNumbers) {
  group.selectedPages = Array(splitState.pageCount).fill(false);
  pageNumbers.forEach((p) => {
    if (p >= 1 && p <= splitState.pageCount) group.selectedPages[p - 1] = true;
  });
  group.rangeText = splitFormatRanges(splitGroupPages(group));
  group.rangeError = '';
}
function splitSetOutputCount(rawCount) {
  if (!splitState.file) return;
  const count = Math.max(1, Math.min(SPLIT_MAX_OUTPUTS, parseInt(rawCount, 10) || 1));
  splitState.outputCount = count;
  splitShowOutputCount();
  const current = splitState.groups.slice(0, count);
  while (current.length < count) current.push(splitCreateEmptyGroup(current.length, current));
  current.forEach((group, index) => {
    if (!Array.isArray(group.selectedPages) || group.selectedPages.length !== splitState.pageCount)
      group.selectedPages = Array(splitState.pageCount).fill(false);
  });
  splitState.groups = current;
  splitRenderOutputGroups();
  splitUpdateUI();
}
// เขียนค่าเฉพาะเมื่อต่างจากที่พิมพ์ไว้ ไม่อย่างนั้นเคอร์เซอร์กระโดดและ 2.5 กลายเป็น 52
function splitShowOutputCount() {
  if (splitOutputCountInput.value !== String(splitState.outputCount)) splitOutputCountInput.value = String(splitState.outputCount);
}
// จำนวนเต็มที่กรอกในช่อง หรือ null ถ้าว่าง ศูนย์ ติดลบ หรือมีทศนิยม
function splitTypedCount(input) {
  return /^\d+$/.test(input.value) && +input.value >= 1 ? +input.value : null;
}
function splitCountError() {
  if (splitState.mode === 'every' && !splitTypedCount(splitEveryNInput)) return 'จำนวนหน้าต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป';
  if (splitState.mode === 'even' && !splitTypedCount(splitOutputCountInput)) return 'จำนวนไฟล์ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป';
  return '';
}
// จำนวนที่กรอกใช้ไม่ได้ ไม่เดาค่าให้และไม่ใช้ที่แบ่งไว้เดิม
function splitDropGroups() {
  splitState.groups = [splitCreateEmptyGroup(0)];
  splitState.outputCount = 1;
  splitRenderOutputGroups();
  splitUpdateUI();
}
function splitReplaceGroups(pageLists) {
  splitState.groups = pageLists.map((pages, i) => {
    const g = splitCreateEmptyGroup(i);
    splitSetGroupPages(g, pages);
    return g;
  });
  splitState.outputCount = splitState.groups.length;
  splitShowOutputCount();
  splitRenderOutputGroups();
  splitUpdateUI();
}
function splitGroupSelectedCount(group) {
  return (group?.selectedPages || []).filter(Boolean).length;
}
function splitUpdateFlags() {
  if (!splitState.file) return;
  const manual = splitState.mode === 'pick';
  // ป้ายสีบนภาพหน้า = ไฟล์ปลายทางที่ใช้หน้านั้น
  document.querySelectorAll('#split-pages .page-item[data-page-num]').forEach((item) => {
    const p = +item.dataset.pageNum,
      tags = [];
    if (splitState.mode !== 'single')
      splitState.groups.forEach((g, gi) => {
        if (g.selectedPages[p - 1]) tags.push(gi);
      });
    let flags = item.querySelector('.flags');
    if (!flags) {
      flags = document.createElement('div');
      flags.className = 'flags';
      item.appendChild(flags);
    }
    flags.innerHTML =
      splitState.groups.length === 1 && manual
        ? ''
        : tags
            .slice(0, 4)
            .map((gi) => `<span class="flag" style="--flag:${flagColor(gi)}">${gi + 1}</span>`)
            .join('') + (tags.length > 4 ? `<span class="flag" style="--flag:#526077">+${tags.length - 4}</span>` : '');
    const inActive = manual && tags.includes(splitState.active);
    item.classList.toggle('in-active', inActive);
    item.style.setProperty('--flag', flagColor(splitState.active));
    item.setAttribute('aria-checked', String(inActive));
  });
  const hint = document.getElementById('split-assignHint');
  if (hint) {
    hint.hidden = !manual;
    hint.innerHTML =
      splitState.groups.length > 1
        ? `<span class="flag" style="--flag:${flagColor(splitState.active)}">${splitState.active + 1}</span><span>คลิกหน้าที่ต้องการใส่ในไฟล์ ${splitState.active + 1}</span>`
        : '<span>คลิกหน้าที่ต้องการแยกออกมา</span>';
  }
}
function splitSetActive(index) {
  splitState.active = Math.max(0, Math.min(splitState.groups.length - 1, index));
  splitOutputGroups.querySelectorAll('.split-output-card').forEach((card, i) => card.classList.toggle('active', i === splitState.active));
  splitUpdateFlags();
}
function splitTogglePage(pageNum, shift) {
  if (splitState.mode !== 'pick') splitSetMode('pick');
  const group = splitState.groups[splitState.active];
  if (!group) return;
  const value = !group.selectedPages[pageNum - 1];
  // หน้าที่คลิกไว้ในไฟล์ปลายทางอื่นไม่ใช่จุดเริ่มของช่วงนี้
  const from = shift && splitState.anchor?.group === group ? splitState.anchor.page : pageNum;
  for (let p = Math.min(from, pageNum); p <= Math.max(from, pageNum); p++) group.selectedPages[p - 1] = value;
  splitState.anchor = { group, page: pageNum };
  splitSetGroupPages(group, splitGroupPages(group));
  splitRefreshCard(splitState.active);
  splitUpdateUI();
}
// ใช้เทียบว่าไฟล์ที่แยกไว้ยังตรงกับที่กรอกอยู่หรือไม่ ช่วงหน้าที่ผิดก็นับว่าไม่ตรง
function splitKey() {
  return splitState.mode + JSON.stringify(splitState.groups.map((g) => [g.name, splitFormatRanges(splitGroupPages(g)), g.rangeError]));
}
function splitUpdateUI() {
  const hasFile = !!splitState.pdfDoc,
    groups = splitState.groups,
    single = splitState.mode === 'single';
  const empty = groups.map((g, i) => (splitGroupSelectedCount(g) === 0 ? i + 1 : null)).filter(Boolean),
    bad = groups.map((g, i) => (g.rangeError ? i + 1 : null)).filter(Boolean);
  markLoaded('split', hasFile);
  document.querySelectorAll('#split-tab [data-mode]').forEach((el) => {
    el.hidden = el.dataset.mode !== splitState.mode;
  });
  const fresh = splitState.resultKey != null && splitState.resultKey === splitKey();
  splitResults.hidden = !fresh;
  splitExtractBtn.disabled = !hasFile || splitState.busy || (!single && (!groups.length || empty.length > 0 || bad.length > 0));
  const auto = hasFile && splitState.mode !== 'pick',
    countError = splitCountError();
  [splitEveryNInput, splitOutputCountInput].forEach((input) => {
    const wrong = hasFile && !!countError && input.closest('[data-mode]').dataset.mode === splitState.mode;
    input.classList.toggle('is-invalid', wrong);
    input.setAttribute('aria-invalid', String(wrong));
  });
  splitSummary.hidden = !auto;
  if (auto && countError) splitSummary.innerHTML = `<p class="split-range-msg is-error">${countError}</p>`;
  else if (auto) {
    const count = single ? splitState.pageCount : groups.length;
    splitSummary.innerHTML =
      `<strong>จะได้ ${count} ไฟล์</strong>` +
      (splitState.mode === 'every' && splitState.forced
        ? `<p class="insp-note">แบ่งได้ไม่เกิน ${SPLIT_MAX_OUTPUTS} ไฟล์ จึงใช้ทุก ${splitState.forced} หน้า</p>`
        : '') +
      (single
        ? ''
        : `<ul data-i18n-ignore>${groups
            .slice(0, 8)
            .map(
              (g, i) =>
                `<li><span class="flag" style="--flag:${flagColor(i)}">${i + 1}</span>${splitFormatRanges(splitGroupPages(g))}</li>`,
            )
            .join(
              '',
            )}${groups.length > 8 ? '<li>…</li>' : ''}</ul><button type="button" class="btn btn-ghost btn-sm" id="split-tweakBtn">ปรับแต่ละไฟล์</button>`);
  }
  if (!splitState.busy)
    splitStatus.textContent =
      !hasFile || fresh || auto
        ? ''
        : bad.length
          ? `แก้ช่วงหน้าของไฟล์ ${bad.join(', ')}`
          : empty.length === 1 && groups.length === 1
            ? 'คลิกเลือกหน้าจากภาพก่อน'
            : empty.length
              ? `ยังไม่ได้เลือกหน้าให้ไฟล์ ${empty.length > 8 ? empty.slice(0, 8).join(', ') + '…' : empty.join(', ')}`
              : '';
  splitUpdateFlags();
}
// ทุก N หน้า / เท่า ๆ กัน แบ่งให้ทันทีเมื่อเปลี่ยนค่า
function splitSetMode(mode) {
  splitState.mode = mode;
  if (splitModeSelect.value !== mode) splitModeSelect.value = mode;
  segSyncers.forEach((sync) => sync());
  if (splitState.file) {
    if (mode === 'every') splitApplyEveryN();
    else if (mode === 'even') splitAutoDistribute();
    else if (mode === 'pick' && splitState.groups.length > 1 && splitState.groups.every((g) => !splitGroupSelectedCount(g)))
      splitSetOutputCount(1);
  }
  splitRenderOutputGroups();
  splitUpdateUI();
}
splitModeSelect.addEventListener('change', () => splitSetMode(splitModeSelect.value));
splitSummary.addEventListener('click', (e) => {
  if (e.target.closest('#split-tweakBtn')) splitSetMode('pick');
});

async function splitLoadFile(file) {
  if (!validateInputFile(file, 'pdf')) return;
  splitClear();
  splitState.file = file;
  splitStatus.textContent = 'กำลังโหลด PDF...';
  loadPdfForPreview(file, (err, pdfDoc) => {
    if (splitState.file !== file || splitState.pdfDoc) {
      pdfClose(pdfDoc); // เปลี่ยนไฟล์ไประหว่างโหลด
      return;
    }
    if (err) {
      console.error(err);
      splitState.file = null;
      splitUpdateUI();
      setLoadError('split', loadErrorText(err));
      return;
    }
    splitState.pdfDoc = pdfDoc;
    splitState.pageCount = pdfDoc.numPages;
    splitState.outputCount = 1;
    splitState.mode = 'pick';
    splitModeSelect.value = 'pick';
    segSyncers.forEach((sync) => sync());
    setRecent(file);
    splitEveryNInput.max = String(splitState.pageCount);
    splitRangesInput.value = '';
    splitRangesMsg.textContent = '';
    splitState.groups = [splitCreateEmptyGroup(0)];
    splitState.active = 0;
    splitState.anchor = null;
    splitRenderPreviews();
    splitRenderOutputGroups();
    splitUpdateUI();
  });
}

function splitRenderPreviews() {
  splitPreviewContainer.innerHTML = '';
  if (!splitState.file || !splitState.pdfDoc) return;
  splitPreviewContainer.appendChild(fileBar(splitState.file, splitState.pageCount));
  const hint = document.createElement('div');
  hint.id = 'split-assignHint';
  hint.className = 'assign-hint';
  const pages = document.createElement('div');
  pages.id = 'split-pages';
  pages.className = 'pages-container';
  splitPreviewContainer.append(hint, pages);
  splitRenderPages();
}

async function splitRenderPages() {
  const container = document.getElementById('split-pages');
  if (!container || !splitState.pdfDoc) return;
  const grid = document.createElement('div');
  grid.className = 'page-grid';
  const items = [];
  for (let pageNum = 1; pageNum <= splitState.pageCount; pageNum++) {
    const pageItem = document.createElement('div');
    pageItem.className = 'page-item';
    pageItem.dataset.pageNum = pageNum;
    pageItem.tabIndex = 0;
    pageItem.setAttribute('role', 'checkbox');
    pageItem.setAttribute('aria-label', `หน้า ${pageNum}`);
    const label = document.createElement('div');
    label.className = 'page-label';
    label.textContent = `หน้า ${pageNum}`;
    pageItem.appendChild(label);
    grid.appendChild(pageItem);
    items.push({ pageNum, mount: pageItem, before: label });
  }
  container.innerHTML = '';
  container.appendChild(grid);
  splitUpdateFlags();
  await renderThumbsParallel(splitState.pdfDoc, items, { scale: 0.3 });
}

function splitRangeMessage(group) {
  if (group.rangeError) return { text: group.rangeError, error: true };
  const n = splitGroupSelectedCount(group);
  return n ? { text: `${n} หน้า`, ok: true } : { text: '' };
}

// Refresh one card in place (keeps focus in its range box while typing).
function splitRefreshCard(groupIndex, opts = {}) {
  const group = splitState.groups[groupIndex];
  const card = splitOutputGroups.querySelector(`.split-output-card[data-group-index="${groupIndex}"]`);
  if (!group || !card) return;
  const input = card.querySelector('.split-range-input');
  if (input && !opts.keepText) input.value = group.rangeText;
  if (input) {
    input.classList.toggle('is-invalid', !!group.rangeError);
    input.setAttribute('aria-invalid', group.rangeError ? 'true' : 'false');
  }
  const msg = card.querySelector('.split-range-msg');
  const m = splitRangeMessage(group);
  msg.textContent = m.text;
  msg.classList.toggle('is-error', !!m.error);
  msg.classList.toggle('is-ok', !!m.ok);
}

function splitRenderOutputGroups() {
  splitOutputGroups.innerHTML = '';
  if (!splitState.file) return;
  splitState.active = Math.max(0, Math.min(splitState.groups.length - 1, splitState.active));
  const canRemove = splitState.groups.length > 1;
  splitState.groups.forEach((group, groupIndex) => {
    const card = document.createElement('div');
    card.className = 'split-output-card' + (groupIndex === splitState.active ? ' active' : '');
    card.dataset.groupIndex = groupIndex;
    card.style.setProperty('--flag', flagColor(groupIndex));
    card.innerHTML = `
<div class="split-output-header"><span class="flag">${groupIndex + 1}</span>
<input class="split-output-name" type="text" value="${escapeAttr(group.name)}" data-group-index="${groupIndex}" aria-label="ชื่อไฟล์ปลายทาง ${groupIndex + 1}">
${canRemove ? `<button type="button" class="icon-btn remove" data-split-action="remove" data-group-index="${groupIndex}" title="ลบไฟล์นี้" aria-label="ลบไฟล์นี้">${ic('x')}</button>` : ''}</div>
<input class="split-range-input" type="text" autocomplete="off" spellcheck="false" data-group-index="${groupIndex}" aria-label="ช่วงหน้าของไฟล์ ${groupIndex + 1}" placeholder="คลิกจากภาพ หรือพิมพ์ เช่น 1-5, 8">
<div class="split-range-msg" aria-live="polite"></div>`;
    splitOutputGroups.appendChild(card);
    splitRefreshCard(groupIndex);
  });
}

function splitAutoDistribute() {
  if (!splitState.file) return;
  const count = splitTypedCount(splitOutputCountInput);
  if (!count) {
    splitDropGroups();
    return;
  }
  splitSetOutputCount(Math.min(splitState.pageCount, count));
  const lists = Array.from({ length: splitState.outputCount }, () => []);
  for (let pageIndex = 0; pageIndex < splitState.pageCount; pageIndex++) {
    lists[Math.min(splitState.outputCount - 1, Math.floor((pageIndex * splitState.outputCount) / splitState.pageCount))].push(
      pageIndex + 1,
    );
  }
  splitState.groups.forEach((group, i) => splitSetGroupPages(group, lists[i]));
  splitRenderOutputGroups();
  splitUpdateUI();
}
function splitRejectRangeList(...parts) {
  splitRangesMsg.replaceChildren(...parts); // แยกข้อความละส่วน ตัวสลับภาษาแปลได้ทีละข้อ
  splitRangesMsg.classList.add('is-error');
  splitState.resultKey = null; // ผลเดิมไม่ใช่ของช่วงที่เพิ่งพิมพ์
  splitUpdateUI();
}
function splitApplyRangeList() {
  if (!splitState.file) return;
  const parts = splitRangesInput.value
    .split(/[;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) {
    splitRangesMsg.textContent = 'พิมพ์ช่วงหน้าของแต่ละไฟล์ คั่นด้วย ; เช่น 1-20; 21-40; 41-';
    splitRangesMsg.classList.add('is-error');
    return;
  }
  if (parts.length > SPLIT_MAX_OUTPUTS) {
    splitRejectRangeList(`สร้างได้สูงสุด ${SPLIT_MAX_OUTPUTS} ไฟล์`);
    return;
  }
  const lists = [],
    errors = [];
  parts.forEach((part, i) => {
    const r = splitParseRanges(part, splitState.pageCount);
    if (r.errors.length) errors.push(`ไฟล์ ${i + 1}: ${r.errors[0]}`);
    else if (!r.pages.length) errors.push(`ไฟล์ ${i + 1}: ไม่มีหน้า`);
    lists.push(r.pages);
  });
  if (errors.length) {
    splitRejectRangeList(...errors.flatMap((e, i) => [i ? ' • ' : '⚠ ', e]));
    return;
  }
  splitRangesMsg.textContent = `✓ สร้าง ${lists.length} ไฟล์ตามช่วงที่พิมพ์แล้ว`;
  splitRangesMsg.classList.remove('is-error');
  splitReplaceGroups(lists);
}
function splitApplyEveryN() {
  if (!splitState.file) return;
  const typed = splitTypedCount(splitEveryNInput);
  if (!typed) {
    splitDropGroups();
    return;
  }
  const n = Math.max(Math.ceil(splitState.pageCount / SPLIT_MAX_OUTPUTS), typed),
    lists = [];
  splitState.forced = n > typed ? n : 0;
  for (let s = 1; s <= splitState.pageCount; s += n)
    lists.push(Array.from({ length: Math.min(n, splitState.pageCount - s + 1) }, (_, i) => s + i));
  splitReplaceGroups(lists);
}

splitDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  splitDropZone.classList.add('dragover');
});
splitDropZone.addEventListener('dragleave', () => splitDropZone.classList.remove('dragover'));
splitDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  splitDropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length) splitLoadFile(e.dataTransfer.files[0]);
});
splitFileInput.addEventListener('change', (e) => {
  if (e.target.files.length) splitLoadFile(e.target.files[0]);
  splitFileInput.value = '';
});
splitOutputCountInput.addEventListener('input', splitAutoDistribute);
splitAddOutputBtn.addEventListener('click', () => {
  if (splitState.groups.length >= SPLIT_MAX_OUTPUTS) return;
  splitSetOutputCount(splitState.groups.length + 1);
  splitSetActive(splitState.groups.length - 1);
  const inputs = splitOutputGroups.querySelectorAll('.split-range-input');
  const last = inputs[inputs.length - 1];
  if (last) {
    last.closest('.split-output-card').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    last.focus({ preventScroll: true });
  }
});
splitApplyRangesBtn.addEventListener('click', splitApplyRangeList);
splitRangesInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    splitApplyRangeList();
  }
});
splitEveryNInput.addEventListener('input', splitApplyEveryN);

splitPreviewContainer.addEventListener('click', (e) => {
  const item = e.target.closest('.page-item');
  if (item) splitTogglePage(+item.dataset.pageNum, e.shiftKey);
});
splitPreviewContainer.addEventListener('keydown', (e) => {
  const item = e.target.closest('.page-item');
  if (!item || (e.key !== ' ' && e.key !== 'Enter')) return;
  e.preventDefault();
  splitTogglePage(+item.dataset.pageNum, e.shiftKey);
});
splitOutputGroups.addEventListener('focusin', (e) => {
  const card = e.target.closest('.split-output-card');
  if (card && +card.dataset.groupIndex !== splitState.active && !e.target.closest('[data-split-action=remove]'))
    splitSetActive(+card.dataset.groupIndex);
});
splitOutputGroups.addEventListener('click', (e) => {
  const card = e.target.closest('.split-output-card');
  if (card && +card.dataset.groupIndex !== splitState.active && !e.target.closest('[data-split-action=remove]'))
    splitSetActive(+card.dataset.groupIndex);
  const btn = e.target.closest('button[data-split-action]');
  if (btn) {
    const groupIndex = parseInt(btn.dataset.groupIndex, 10);
    const group = splitState.groups[groupIndex];
    if (!group) return;
    const action = btn.dataset.splitAction;
    if (action === 'remove') {
      // ลบไฟล์อื่น ไฟล์ที่กำลังเลือกหน้าอยู่ต้องเป็นอันเดิม ลบอันที่เลือกอยู่ อันถัดไปมาแทน
      const chosen = splitState.groups[splitState.active];
      splitState.groups.splice(groupIndex, 1);
      splitState.active = group === chosen ? groupIndex : splitState.groups.indexOf(chosen);
      splitState.outputCount = splitState.groups.length;
      splitShowOutputCount();
      splitRenderOutputGroups();
      splitUpdateUI();
      return;
    }
  }
});

splitOutputGroups.addEventListener('change', (e) => {
  if (e.target.classList.contains('split-output-name')) {
    const groupIndex = parseInt(e.target.dataset.groupIndex, 10);
    if (!splitState.groups[groupIndex]) return;
    splitState.groups[groupIndex].name = e.target.value;
  }
});

function splitRangeTyped(input, finalize) {
  const groupIndex = parseInt(input.dataset.groupIndex, 10);
  const group = splitState.groups[groupIndex];
  if (!group) return;
  const text = input.value;
  if (!text.trim()) {
    group.selectedPages.fill(false);
    group.rangeText = '';
    group.rangeError = '';
  } else {
    const r = splitParseRanges(text, splitState.pageCount);
    if (r.errors.length) {
      group.rangeError = r.errors[0];
      group.rangeText = text;
    } else {
      group.selectedPages = Array(splitState.pageCount).fill(false);
      r.pages.forEach((p) => {
        group.selectedPages[p - 1] = true;
      });
      group.rangeError = '';
      group.rangeText = finalize ? splitFormatRanges(r.pages) : text;
    }
  }
  splitRefreshCard(groupIndex, { keepText: !finalize });
  splitUpdateUI();
}
splitOutputGroups.addEventListener('input', (e) => {
  if (e.target.classList.contains('split-range-input')) {
    splitRangeTyped(e.target, false);
    return;
  }
  if (!e.target.classList.contains('split-output-name')) return;
  const groupIndex = parseInt(e.target.dataset.groupIndex, 10);
  if (splitState.groups[groupIndex]) {
    splitState.groups[groupIndex].name = e.target.value;
    splitUpdateUI();
  }
});
splitOutputGroups.addEventListener('focusout', (e) => {
  if (e.target.classList.contains('split-range-input')) splitRangeTyped(e.target, true);
});
splitOutputGroups.addEventListener('keydown', (e) => {
  if (!e.target.classList.contains('split-range-input') || e.key !== 'Enter') return;
  e.preventDefault();
  splitRangeTyped(e.target, true);
  const inputs = Array.from(splitOutputGroups.querySelectorAll('.split-range-input'));
  const next = inputs[inputs.indexOf(e.target) + 1];
  if (next) next.focus();
});

splitClearBtn.addEventListener('click', async () => {
  if (splitState.file) {
    const ok = await showConfirm({ title: 'ล้างไฟล์', message: 'ต้องการล้างไฟล์และค่าที่ตั้งไว้ใช่หรือไม่', okLabel: 'ล้าง' });
    if (!ok) return;
  }
  splitClear();
});

function splitClear() {
  splitState.run++;
  splitState.busy = false;
  splitRangesMsg.textContent = '';
  splitRangesInput.value = '';
  splitReleaseDownloadUrls();
  splitState.file = null;
  pdfClose(splitState.pdfDoc);
  splitState.pdfDoc = null;
  splitState.pageCount = 0;
  splitState.outputCount = 1;
  splitState.groups = [];
  splitState.anchor = null;
  splitState.resultKey = null;
  splitOutputCountInput.value = '2';
  splitPreviewContainer.innerHTML = '';
  splitOutputGroups.innerHTML = '';
  splitDownloadArea.innerHTML = '';
  splitUpdateUI();
}

function normalizePdfFilename(value, fallback) {
  const cleaned = (value || '').trim().replace(/[\\/:*?"<>|]+/g, '-');
  const base = cleaned || fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : base + '.pdf';
}

async function splitRun() {
  const single = splitState.mode === 'single';
  if (!splitState.file || splitState.busy) return;
  const jobs = single
    ? Array.from({ length: splitState.pageCount }, (_, i) => ({ name: `${baseName(splitState.file)}_${i + 1}.pdf`, pages: [i] }))
    : splitState.groups.map((g, i) => ({
        group: g,
        name: normalizePdfFilename(g.name, `split-${i + 1}`),
        pages: splitGroupPages(g).map((p) => p - 1),
      }));
  if (!jobs.length || jobs.some((j) => !j.pages.length)) return;
  const run = ++splitState.run,
    live = () => run === splitState.run,
    file = splitState.file,
    urls = [];
  jobs.forEach((j) => {
    if (j.group) j.group.name = j.name;
  });
  const key = splitKey();
  splitState.busy = true;
  splitState.resultKey = null;
  splitReleaseDownloadUrls();
  splitDownloadArea.innerHTML = '';
  splitUpdateUI();
  splitStatus.textContent = 'กำลังแยกไฟล์...';
  let message = '';
  try {
    const srcDoc = await pdfLoad(await file.arrayBuffer());
    const list = document.createElement('div');
    list.className = 'split-result-list';
    for (let i = 0; i < jobs.length; i++) {
      if (!live()) return;
      splitStatus.textContent = `กำลังสร้างไฟล์ ${i + 1}/${jobs.length}...`;
      const newDoc = await PDFLib.PDFDocument.create();
      (await pdfCopyPages(newDoc, srcDoc, jobs[i].pages)).forEach((page) => newDoc.addPage(page));
      pdfDedupeObjects(newDoc);
      const blob = new Blob([await newDoc.save()], { type: 'application/pdf' }),
        url = URL.createObjectURL(blob);
      urls.push(url);
      if (jobs.length === 1 && live()) setRecent(new File([blob], jobs[i].name, { type: 'application/pdf' }));
      const item = document.createElement('div');
      item.className = 'result-item';
      item.innerHTML = `<div><strong data-i18n-ignore>${escapeHtml(jobs[i].name)}</strong><span class="split-result-pages">หน้า ${splitFormatRanges(jobs[i].pages.map((p) => p + 1))}</span></div><a class="icon-btn" href="${url}" download="${escapeAttr(jobs[i].name)}" title="ดาวน์โหลด" aria-label="ดาวน์โหลด">${ic('download')}</a>`;
      list.appendChild(item);
    }
    if (!live()) return;
    if (key !== splitKey()) {
      message = 'ช่วงหน้าเปลี่ยนระหว่างแยก กดแยกไฟล์อีกครั้ง';
      return;
    }
    splitState.downloadUrls = urls.splice(0);
    splitDownloadArea.replaceChildren(list);
    document.getElementById('split-resultTitle').textContent = `แยกเสร็จแล้ว ${jobs.length} ไฟล์`;
    splitDownloadAllBtn.hidden = jobs.length < 2;
    splitRenderOutputGroups();
    splitState.resultKey = key;
  } catch (err) {
    console.error(err);
    message = '✕ เกิดข้อผิดพลาด: ' + err.message;
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
    if (live()) {
      splitState.busy = false;
      splitUpdateUI();
      if (message) splitStatus.textContent = message;
      else revealResult(splitResults);
    }
  }
}
splitExtractBtn.addEventListener('click', splitRun);
