// บีบอัดไฟล์: หน้าจอ
// ---------- หน้าจอบีบอัด ----------
// entry: { file, doc, pages, cover, cache, est: {ระดับ: ไบต์}, outs: Map(ตัวเลือก -> ผล), error }
// loads เพิ่มเมื่อล้างรายการ loading = จำนวนชุดไฟล์ที่ยังเปิดไม่เสร็จ
const compressState = { files: [], busy: false, run: 0, loads: 0, loading: 0, queue: Promise.resolve(), frac: 0, shown: null };
const cz = (id) => document.getElementById('compress-' + id);
const compressDropZone = cz('dropZone'),
  compressFileInput = cz('fileInput'),
  compressList = cz('list'),
  compressView = cz('view'),
  compressCompressBtn = cz('compressBtn'),
  compressClearBtn = cz('clearBtn'),
  compressStatus = cz('status'),
  compressResultArea = cz('resultArea'),
  compressLevelSelect = cz('level'),
  compressGrayscale = cz('grayscale'),
  compressRaster = cz('raster'),
  compressTarget = cz('target'),
  compressTargetRow = cz('targetRow');
// ระดับ + ช่อง 'แปลงทุกหน้าเป็นภาพ' -> วิธีบีบอัด
function compressModeOf(prefix) {
  return document.getElementById(prefix + '-raster').checked
    ? 'image'
    : document.getElementById(prefix + '-level').value === 'lossless'
      ? 'structure'
      : 'images';
}
function compressProgressText(mode, cur, total) {
  return mode === 'image' ? `กำลังแปลงหน้า ${cur}/${total}` : total ? `กำลังบีบอัดรูป ${cur}/${total}` : 'กำลังบีบอัด...';
}
const compressLimit = () => parseFloat(compressTarget.value) * 1048576;
// ขนาดที่กรอกใช้ไม่ได้: ว่าง ศูนย์ หรือติดลบ
const compressNoLimit = () => compressLevelSelect.value === 'target' && !(compressLimit() > 0);
const compressKey = () =>
  [
    compressLevelSelect.value === 'target' ? 'target' + compressLimit() : compressLevelSelect.value,
    compressGrayscale.checked ? 1 : 0,
    compressRaster.checked ? 1 : 0,
  ].join('|');
const compressOut = (e) => e.outs.get(compressKey());

async function compressAddFiles(list) {
  if (compressState.busy) {
    showToast('กรุณารอให้งานปัจจุบันเสร็จก่อน');
    return;
  }
  const files = Array.from(list || []).filter(isPdfFile);
  if (!files.length) {
    showToast('กรุณาเลือกไฟล์ PDF เท่านั้น', 'error');
    return;
  }
  warnLargeFiles(files);
  // เปิดทีละชุดตามลำดับที่เพิ่ม ไฟล์ที่เพิ่มซ้ำระหว่างโหลดจึงถูกข้ามเหมือนไฟล์ที่อยู่ในรายการแล้ว
  const loads = compressState.loads;
  compressState.loading++;
  compressUpdateUI();
  compressState.queue = compressState.queue.then(() => compressLoadFiles(files, () => loads === compressState.loads)).catch(console.error);
  await compressState.queue;
}
// live: ยังไม่ได้ล้างรายการตั้งแต่เพิ่มไฟล์ชุดนี้
async function compressLoadFiles(files, live) {
  let failed = 0,
    why = '';
  for (const file of files) {
    if (!live()) return;
    if (
      compressState.files.some((e) => e.file.name === file.name && e.file.size === file.size && e.file.lastModified === file.lastModified)
    )
      continue;
    try {
      const doc = await pdfOpen(await file.arrayBuffer()),
        locked = await doc.getPermissions();
      if (!live() || locked) pdfClose(doc);
      if (!live()) return;
      if (locked) throw new Error(PDF_LOCKED);
      compressState.files.push({ file, doc, pages: doc.numPages, cache: new Map(), est: {}, outs: new Map(), error: '' });
    } catch (err) {
      if (!live()) return;
      console.error(err);
      failed++;
      why = err.message === PDF_LOCKED ? PDF_LOCKED : loadErrorText(err);
    }
  }
  compressState.loading--;
  if (files.length === 1 && !failed) setRecent(files[0]);
  if (failed) {
    if (!compressState.files.length) setLoadError('compress', files.length > 1 ? `เปิดไม่ได้ ${failed} ไฟล์` : why);
    else showToast(files.length > 1 ? `เปิดไม่ได้ ${failed} ไฟล์` : why, 'error', 5200);
  }
  compressState.shown = null;
  compressRender();
  compressEstimateAll();
}

// ---------- ประเมินขนาดของแต่ละระดับ จากรูปใหญ่สุดไม่กี่รูปในไฟล์ ----------
let compressEstRun = 0;
async function compressEstimateAll() {
  const run = ++compressEstRun,
    live = () => run === compressEstRun && !compressState.busy,
    gray = compressGrayscale.checked;
  compressShowEstimates();
  for (const e of compressState.files) {
    if (e.estGray !== gray) {
      e.est = {};
      e.estGray = gray;
    }
    if (Object.keys(e.est).length === COMPRESS_ORDER.length || !live()) continue;
    try {
      const doc = await pdfLoad(await e.file.arrayBuffer(), { updateMetadata: false });
      pdfTidy(doc);
      await pdfPackStreams(doc);
      await pdfSlimFonts(doc);
      pdfDedupeObjects(doc);
      const list = compressListImages(doc).sort((a, b) => b.size - a.size),
        images = list.reduce((s, x) => s + x.size, 0);
      if (!live()) return;
      const rest = Math.max(0, (await doc.save({ useObjectStreams: true, addDefaultPage: false })).length - images),
        pick = list.length <= 3 ? list : [list[0], list[1], list[list.length >> 1]];
      let base = 1; // ระดับแนะนำลองหลายรูป ระดับอื่นลองสองรูปแล้วเทียบสัดส่วนเอา เครื่องจึงไม่ต้องทำงานหนักก่อนกดบีบอัด
      for (const level of ['recommended', 'smallest', 'small', 'high', 'lossless']) {
        const sizes = await Promise.all(
          (level === 'recommended' ? pick : pick.slice(0, 2)).map(async (x) => {
            const id = `${x.key}|${level}|${level !== 'lossless' && gray ? 1 : 0}`;
            if (!e.cache.has(id)) {
              let r = null;
              try {
                r = await compressImage(x, level, level !== 'lossless' && gray);
              } catch (err) {
                console.warn(err);
              }
              if (r !== undefined) e.cache.set(id, r);
            }
            const r = e.cache.get(id);
            if (r && r.kind === 'flat' && !r.size) {
              r.size = doc.context.flateStream(r.bytes).contents.length;
              if (r.alt && compressWeight(r.alt) < (r.lean || 0.3) * r.size) r.size = compressWeight(r.alt);
            }
            return r ? Math.min(x.size, r.kind === 'flat' ? r.size : compressWeight(r)) : x.size;
          }),
        );
        if (!live()) return;
        const sum = (a, n = a.length) => a.slice(0, n).reduce((s, v) => s + v, 0),
          was = sum(pick.map((x) => x.size));
        if (level === 'recommended') {
          e.tried = sizes;
          base = was ? sum(sizes) / was : 0;
        }
        e.est[level] = Math.min(
          e.file.size,
          rest + images * (level === 'recommended' ? base : (base * sum(sizes)) / Math.max(1, sum(e.tried, sizes.length))),
        );
        compressShowEstimates();
      }
    } catch (err) {
      console.warn('estimate', err);
      if (err.message === PDF_LOCKED) {
        e.error = PDF_LOCKED;
        compressRender();
      }
    }
  }
}
function compressShowEstimates() {
  const files = compressState.files.filter((e) => !e.error),
    rows = document.querySelectorAll('#compress-level + .seg button');
  rows.forEach((b) => {
    const level = b.dataset.value,
      note = b.querySelector('small');
    if (!note || level === 'target') return;
    if (!note.dataset.text) note.dataset.text = note.textContent;
    const ready = files.length && !compressRaster.checked && files.every((e) => e.est[level] != null),
      total = files.reduce((s, e) => s + (e.est[level] || 0), 0);
    note.textContent = ready ? `~${formatSize(total)}` : note.dataset.text;
    note.classList.toggle('est', !!ready);
  });
}

// ---------- รายการไฟล์ ----------
function compressRender() {
  const files = compressState.files,
    single = files.length === 1;
  compressList.innerHTML = '';
  files.forEach((e, i) => {
    const row = document.createElement('div'),
      out = compressOut(e);
    row.className = 'cmp-row' + (compressState.shown === e && !single ? ' on' : '');
    row.dataset.index = i;
    row.innerHTML = `<div class="cover"></div><div class="file-detail"><div class="file-name" data-i18n-ignore title="${escapeAttr(e.file.name)}">${escapeHtml(e.file.name)}</div><div class="batch-meta"><span>${formatSize(e.file.size)} • ${e.pages} หน้า</span></div></div><div class="cmp-out"></div><button type="button" class="icon-btn remove" data-action="remove" title="เอาออก" aria-label="เอาออก">${ic('x')}</button>`;
    compressList.appendChild(row);
    if (e.cover) row.firstChild.appendChild(e.cover);
    else
      renderThumbsParallel(e.doc, [{ pageNum: 1, mount: row.firstChild, before: null }], { scale: 0.18 })
        .then(() => {
          e.cover = row.querySelector('.cover canvas');
        })
        .catch(() => {});
    compressPaintRow(e);
  });
  if (!files.length) {
    compressView.innerHTML = '';
    compressView.dataset.key = '';
  }
  compressUpdateUI();
}
function compressPaintRow(e) {
  const row = compressList.children[compressState.files.indexOf(e)],
    box = row && row.querySelector('.cmp-out'),
    out = compressOut(e);
  if (!box) return;
  if (e.error) box.innerHTML = `<span class="fail">${escapeHtml(e.error)}</span>`;
  else if (e.running) box.innerHTML = `<span class="track"><span style="width:${Math.round(e.frac * 100)}%"></span></span>`;
  else if (out) {
    const cut = Math.round((1 - out.size / e.file.size) * 100);
    box.innerHTML =
      `<span class="cmp-size"><b>${formatSize(out.size)}</b><small>${cut > 0 ? `เล็กลง ${cut}%` : 'ขนาดเท่าเดิม'}</small></span>` +
      (compressState.files.length > 1
        ? `<button type="button" class="btn btn-ghost btn-sm" data-action="compare">เทียบ</button><a class="icon-btn" href="${out.url}" download="${escapeAttr(out.name)}" data-pdf-preview-bypass="1" data-preview-companion="1" title="ดาวน์โหลด" aria-label="ดาวน์โหลด">${ic('download')}</a>`
        : '');
  } else box.innerHTML = '';
}
compressList.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-action]');
  if (!b) return;
  const e = compressState.files[+b.closest('.cmp-row').dataset.index];
  if (b.dataset.action === 'compare') {
    compressState.shown = e;
    compressRender();
    compressView.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (compressState.busy) return;
  compressDispose(e);
  compressState.files.splice(compressState.files.indexOf(e), 1);
  if (compressState.shown === e) compressState.shown = null;
  compressRender();
  compressEstimateAll();
});
function compressDispose(e) {
  e.outs.forEach((o) => {
    URL.revokeObjectURL(o.url);
    pdfClose(o.doc);
  });
  pdfClose(e.doc);
}

function compressUpdateUI() {
  const files = compressState.files,
    able = files.filter((e) => !e.error),
    ready = able.filter(compressOut),
    all = able.length > 0 && ready.length === able.length;
  markLoaded('compress', files.length > 0);
  compressTargetRow.hidden = compressLevelSelect.value !== 'target';
  const noLimit = compressNoLimit();
  compressTarget.classList.toggle('is-invalid', noLimit);
  compressTarget.setAttribute('aria-invalid', String(noLimit));
  compressCompressBtn.disabled = !able.length || noLimit || compressState.loading > 0;
  compressCompressBtn.textContent = compressState.busy ? 'หยุด' : able.length > 1 ? `บีบอัด ${able.length} ไฟล์` : 'บีบอัดไฟล์';
  if (!compressState.busy)
    compressStatus.textContent = compressState.loading
      ? 'กำลังเปิดไฟล์...'
      : !files.length
        ? 'เลือกไฟล์ PDF 1 ไฟล์'
        : noLimit
          ? 'กรอกขนาดไฟล์ให้มากกว่า 0 MB'
          : all
            ? ''
            : `ขนาดปัจจุบัน ${formatSize(able.reduce((s, e) => s + e.file.size, 0))}`;
  compressShowEstimates();
  // ผลรวม
  compressResultArea.innerHTML = '';
  if (all && !compressState.busy) {
    const was = able.reduce((s, e) => s + e.file.size, 0),
      now = ready.reduce((s, e) => s + compressOut(e).size, 0),
      cut = (1 - now / was) * 100,
      outs = ready.map(compressOut),
      one = able.length === 1 ? outs[0] : null,
      notes = [];
    const missed = outs.filter((o) => o.missed).length;
    if (missed) notes.push(one ? 'ทำให้เล็กถึงขนาดที่กำหนดไม่ได้ นี่คือเล็กที่สุดที่ยังอ่านได้' : `มี ${missed} ไฟล์ที่ยังใหญ่กว่าขนาดที่กำหนด`);
    else if (cut < 0.5) notes.push('ไฟล์นี้กระชับอยู่แล้ว ลดเพิ่มแทบไม่ได้');
    if (outs.some((o) => o.flat)) notes.push('ข้อความในหน้าที่แปลงเป็นภาพ ไม่สามารถคัดลอก/ค้นหาข้อความได้อีก');
    const card = document.createElement('div');
    card.className = 'result-card';
    card.innerHTML = `<div class="size-compare"><div class="big">${cut >= 0.5 ? `เล็กลง ${cut >= 99 ? cut.toFixed(1) : Math.round(cut)}%` : 'ขนาดเท่าเดิม'}</div><div class="bar"><span style="width:${Math.max(2, Math.min(100, (now / was) * 100)).toFixed(1)}%"></span></div><div>${formatSize(was)} → ${formatSize(now)}</div></div>${notes.length ? `<div class="result-facts">${notes.map((t) => `<p class="warnline">${t}</p>`).join('')}</div>` : ''}<div class="result-actions"></div>`;
    const act = card.querySelector('.result-actions');
    if (one)
      act.innerHTML = `<a href="${one.url}" download="${escapeAttr(one.name)}" class="btn btn-primary">${ic('download')}ดาวน์โหลด</a>`;
    else {
      act.innerHTML = `<button type="button" class="btn btn-primary">${ic('download')}ดาวน์โหลดทั้งหมด (.zip)</button>`;
      act.firstChild.addEventListener('click', (ev) =>
        downloadLinksAsZip(
          [...compressList.querySelectorAll('a[download]')],
          'compressed-pdfs.zip',
          compressStatus,
          ev.currentTarget,
          () => card.isConnected,
        ),
      );
    }
    compressResultArea.appendChild(card);
  }
  compressShowView();
}

// ---------- เริ่ม ----------
async function compressToTarget(e, limit, opt) {
  // ระดับที่คมที่สุดซึ่งไม่เกินขนาดที่กำหนด
  const order = [...COMPRESS_ORDER, 'tiny'],
    sizes = new Map();
  const go = async (level) => {
    const id = level.key || level;
    if (sizes.has(id)) return sizes.get(id);
    const stats = {},
      bytes = await compressPdfBytes({
        ...opt,
        bytes: opt.bytes.slice(),
        mode: opt.mode === 'image' ? 'image' : level === 'lossless' ? 'structure' : 'images',
        level,
        stats,
      }),
      r = bytes && { bytes, stats, level };
    sizes.set(id, r);
    return r;
  };
  let i = order.findIndex((l) => (e.est[l] != null ? e.est[l] <= limit * 0.98 : l === 'recommended'));
  if (i < 0) i = order.length - 1;
  let r = await go(order[i]);
  while (r && r.bytes.length > limit && i < order.length - 1) r = await go(order[++i]);
  while (r && r.bytes.length <= limit && i > 0) {
    const up = await go(order[i - 1]);
    if (!up || up.bytes.length > limit) break;
    r = up;
    i--;
  }
  // ยังเหลือที่ว่างมาก: หาค่าที่อยู่ระหว่างระดับนี้กับระดับที่คมกว่า ให้ใกล้ขนาดที่กำหนดที่สุด
  const over = i > 1 && r && r.bytes.length <= limit ? await go(order[i - 1]) : null;
  if (over)
    for (let n = 0, a = 0, b = 1, low = r.bytes.length, top = over.bytes.length; n < 3 && low < 0.88 * limit && top > low * 1.1; n++) {
      const t = a + (b - a) * Math.max(0.1, Math.min(0.9, Math.log((0.96 * limit) / low) / Math.log(top / low))),
        mid = await go(compressBetween(order[i], order[i - 1], t));
      if (!mid) return null;
      if (mid.bytes.length <= limit) {
        if (mid.bytes.length < low) break;
        r = mid;
        a = t;
        low = mid.bytes.length;
      } else {
        b = t;
        top = mid.bytes.length;
      }
    }
  if (r) r.missed = r.bytes.length > limit;
  return r;
}
async function compressRun() {
  if (compressState.busy) {
    compressState.run++;
    compressState.busy = false;
    compressState.files.forEach((e) => {
      e.running = false;
      compressPaintRow(e);
    });
    compressUpdateUI();
    compressEstimateAll();
    return;
  }
  if (compressNoLimit()) return;
  const key = compressKey(),
    level = compressLevelSelect.value,
    mode = compressModeOf('compress'),
    gray = compressGrayscale.checked,
    run = ++compressState.run,
    live = () => run === compressState.run,
    todo = compressState.files.filter((e) => !e.error && !e.outs.has(key));
  compressState.busy = true;
  compressEstRun++;
  compressUpdateUI();
  let failed = '';
  for (const e of todo) {
    if (!live()) return;
    e.running = true;
    e.frac = 0;
    compressPaintRow(e);
    compressStatus.textContent = todo.length > 1 ? `กำลังบีบอัดไฟล์ ${todo.indexOf(e) + 1}/${todo.length}` : 'กำลังบีบอัด...';
    try {
      const bytes = new Uint8Array(await e.file.arrayBuffer()),
        opt = {
          bytes,
          pdfJsDoc: mode === 'image' ? e.doc : null,
          mode,
          level,
          grayscale: gray,
          cache: e.cache,
          live,
          onProgress: (cur, total) => {
            if (!live()) return;
            e.frac = total ? cur / total : 0;
            compressPaintRow(e);
            if (todo.length === 1) compressStatus.textContent = compressProgressText(mode, cur, total);
          },
        };
      let r;
      if (level === 'target') r = await compressToTarget(e, compressLimit(), opt);
      else {
        const stats = {},
          b = await compressPdfBytes({ ...opt, stats });
        r = b && { bytes: b, stats };
      }
      if (!live() || !r) return;
      const blob = new Blob([r.bytes], { type: 'application/pdf' }),
        name = `${baseName(e.file)}_compressed.pdf`;
      e.outs.set(key, {
        size: blob.size,
        blob,
        url: URL.createObjectURL(blob),
        name,
        missed: !!r.missed,
        flat: mode === 'image' && !r.stats.keptOriginalFile && r.stats.pagesTotal > r.stats.pagesKeptOriginal,
      });
      if (compressState.files.length === 1) setRecent(new File([blob], name, { type: 'application/pdf' }));
    } catch (err) {
      console.error(err);
      if (!live()) return;
      if (err.message === PDF_LOCKED) e.error = PDF_LOCKED;
      else failed = err.message;
    }
    e.running = false;
    compressPaintRow(e);
  }
  if (!live()) return;
  compressState.busy = false;
  compressUpdateUI();
  if (failed) {
    compressStatus.textContent = '✕ เกิดข้อผิดพลาด: ' + failed;
    showToast('บีบอัด PDF ไม่สำเร็จ', 'error');
  } else {
    revealResult(compressResultArea.firstElementChild);
    compressEstimateAll();
  }
}

// ---------- ดูหน้า และเทียบก่อน/หลัง ----------
const cmpView = { entry: null, out: null, page: 1, zoom: 1, at: 0.5, token: 0, wide: 0 };
function compressShowView() {
  const files = compressState.files,
    e = files.length === 1 ? files[0] : compressState.shown,
    out = e && compressOut(e),
    key = e ? `${files.length}|${e.file.name}|${out ? out.url : 'pages'}` : '';
  if (compressState.busy && compressView.dataset.key) return;
  if (compressView.dataset.key === key) return;
  compressView.dataset.key = key;
  compressView.innerHTML = '';
  if (!e || (!out && files.length > 1)) return;
  if (!out) {
    // ยังไม่ได้บีบอัด แสดงหน้าทั้งหมด
    const wrap = document.createElement('div');
    wrap.className = 'pages-container';
    const grid = document.createElement('div');
    grid.className = 'page-grid';
    wrap.appendChild(grid);
    compressView.appendChild(wrap);
    renderThumbsParallel(
      e.doc,
      Array.from({ length: e.pages }, (_, i) => {
        const item = document.createElement('div'),
          label = document.createElement('div');
        item.className = 'page-item';
        label.className = 'page-label';
        label.textContent = `หน้า ${i + 1}`;
        item.appendChild(label);
        grid.appendChild(item);
        return { pageNum: i + 1, mount: item, before: label };
      }),
      { scale: 0.3 },
    );
    return;
  }
  Object.assign(cmpView, {
    entry: e,
    out,
    page: Math.min(cmpView.entry === e ? cmpView.page : 1, e.pages),
    zoom: cmpView.entry === e ? cmpView.zoom : 1,
    wide: 0,
  });
  const box = document.createElement('div');
  box.className = 'cmp';
  box.innerHTML = `<div class="cmp-head"><div class="cmp-nav"><button type="button" class="icon-btn" data-cmp="prev" title="หน้าก่อน" aria-label="หน้าก่อน">${ic('chevron-left')}</button><span></span><button type="button" class="icon-btn" data-cmp="next" title="หน้าถัดไป" aria-label="หน้าถัดไป">${ic('chevron-right')}</button></div><div class="cmp-zoom"><button type="button" class="icon-btn" data-cmp="out" title="ย่อภาพ" aria-label="ย่อภาพ">${ic('zoom-out')}</button><button type="button" class="icon-btn" data-cmp="in" title="ขยายภาพ" aria-label="ขยายภาพ">${ic('zoom-in')}</button></div></div><div class="cmp-stage"><div class="cmp-scroll"><div class="cmp-sheet"></div></div><div class="cmp-tag left">ก่อน ${formatSize(e.file.size)}</div><div class="cmp-tag right">หลัง ${formatSize(out.size)}</div><div class="cmp-bar" role="slider" tabindex="0" aria-label="เลื่อนเพื่อเทียบก่อนและหลัง" aria-valuemin="0" aria-valuemax="100"></div></div>`;
  compressView.appendChild(box);
  const stage = box.querySelector('.cmp-stage'),
    bar = box.querySelector('.cmp-bar'),
    scroll = box.querySelector('.cmp-scroll');
  const set = (v) => {
    cmpView.at = Math.max(0, Math.min(1, v));
    compressClip();
  };
  bar.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    bar.setPointerCapture(ev.pointerId);
    bar.dataset.on = '1';
  });
  bar.addEventListener('pointermove', (ev) => {
    if (bar.dataset.on) {
      const r = stage.getBoundingClientRect();
      set((ev.clientX - r.left) / r.width);
    }
  });
  ['pointerup', 'pointercancel'].forEach((t) =>
    bar.addEventListener(t, () => {
      delete bar.dataset.on;
    }),
  );
  bar.addEventListener('keydown', (ev) => {
    const d = { ArrowLeft: -0.04, ArrowRight: 0.04 }[ev.key];
    if (d) {
      ev.preventDefault();
      set(cmpView.at + d);
    }
  });
  scroll.addEventListener('scroll', compressClip, { passive: true });
  box.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-cmp]')?.dataset.cmp;
    if (!a) return;
    if (a === 'prev') cmpView.page--;
    else if (a === 'next') cmpView.page++;
    else cmpView.zoom = Math.max(1, Math.min(4, cmpView.zoom * (a === 'in' ? 1.6 : 1 / 1.6)));
    compressDrawView();
  });
  compressDrawView();
}
function compressClip() {
  const box = compressView.querySelector('.cmp');
  if (!box) return;
  const stage = box.querySelector('.cmp-stage'),
    sheet = box.querySelector('.cmp-sheet'),
    before = sheet.querySelector('.before'),
    x = cmpView.at * stage.clientWidth;
  const bar = box.querySelector('.cmp-bar');
  bar.style.left = `${cmpView.at * 100}%`;
  bar.setAttribute('aria-valuenow', Math.round(cmpView.at * 100));
  if (before)
    before.style.clipPath = `inset(0 ${Math.max(0, before.offsetWidth - (x - (before.getBoundingClientRect().left - stage.getBoundingClientRect().left)))}px 0 0)`;
}
async function compressDrawView() {
  const { entry: e, page } = cmpView,
    token = ++cmpView.token;
  try {
    await compressPaintView(token);
  } catch (err) {
    if (token !== cmpView.token || !compressState.files.includes(e)) return; // ลบไฟล์หรือเปลี่ยนหน้าระหว่างวาด งานเก่าถูกยกเลิก ไม่ใช่ข้อผิดพลาด
    console.error(err);
    showToast(`เปิดหน้า ${page} ไม่ได้`, 'error', 5200);
  }
}
async function compressPaintView(token) {
  const box = compressView.querySelector('.cmp'),
    { entry: e, out } = cmpView;
  if (!box) return;
  box.querySelector('.cmp-nav span').textContent = `หน้า ${cmpView.page} / ${e.pages}`;
  box.querySelector('[data-cmp=prev]').disabled = cmpView.page <= 1;
  box.querySelector('[data-cmp=next]').disabled = cmpView.page >= e.pages;
  box.querySelector('[data-cmp=out]').disabled = cmpView.zoom <= 1;
  box.querySelector('[data-cmp=in]').disabled = cmpView.zoom >= 3.9;
  if (!out.doc) {
    const doc = await pdfOpen(await out.blob.arrayBuffer());
    // กดเปลี่ยนหน้ารัว ๆ จนเปิดซ้ำ หรือลบไฟล์ไประหว่างเปิด
    if (out.doc || !compressState.files.includes(e)) pdfClose(doc);
    else out.doc = doc;
  }
  if (token !== cmpView.token || !compressState.files.includes(e)) return;
  const scroll = box.querySelector('.cmp-scroll');
  cmpView.wide = scroll.clientWidth;
  if (!cmpView.wide) return; // เปิดเครื่องมืออื่นอยู่ ยังไม่รู้ความกว้าง compressRefit วาดให้เมื่อกลับมา
  const sheet = box.querySelector('.cmp-sheet'),
    pair = await Promise.all([e.doc, out.doc].map((d) => d.getPage(cmpView.page))),
    base = pair[0].getViewport({ scale: 1 }),
    room = scroll.clientWidth - 24,
    width = Math.round(Math.min(room, 920) * cmpView.zoom),
    density = Math.min(2, window.devicePixelRatio || 1),
    scale = Math.min((width * density) / base.width, Math.sqrt(COMPRESS_MAX_CANVAS_PIXELS / (base.width * base.height)));
  const drawn = await Promise.all(
    pair.map(async (p, i) => {
      const vp = p.getViewport({ scale: (scale * base.width) / p.getViewport({ scale: 1 }).width }),
        c = document.createElement('canvas');
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.className = i ? 'after' : 'before';
      c.style.width = `${width}px`;
      const x = c.getContext('2d', { alpha: false });
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: x, viewport: vp }).promise;
      return c;
    }),
  );
  if (token !== cmpView.token) return;
  const mid = [
      (scroll.scrollLeft + scroll.clientWidth / 2) / Math.max(1, scroll.scrollWidth),
      (scroll.scrollTop + scroll.clientHeight / 2) / Math.max(1, scroll.scrollHeight),
    ],
    first = !sheet.firstChild;
  sheet.replaceChildren(drawn[1], drawn[0]);
  if (!first) {
    scroll.scrollLeft = mid[0] * scroll.scrollWidth - scroll.clientWidth / 2;
    scroll.scrollTop = mid[1] * scroll.scrollHeight - scroll.clientHeight / 2;
  }
  compressClip();
}
// วาดให้พอดีเมื่อความกว้างเปลี่ยน: หมุนจอ ย่อหน้าต่าง หรือบีบอัดเสร็จตอนเปิดเครื่องมืออื่นอยู่
function compressRefit() {
  const scroll = compressView.querySelector('.cmp-scroll');
  if (!scroll || !scroll.clientWidth) return;
  if (Math.abs(scroll.clientWidth - cmpView.wide) > 8) compressDrawView();
  else compressClip();
}
let compressFitTimer = 0;
window.addEventListener('resize', () => {
  compressClip();
  clearTimeout(compressFitTimer);
  compressFitTimer = setTimeout(compressRefit, 180);
});

compressDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  compressDropZone.classList.add('dragover');
});
compressDropZone.addEventListener('dragleave', () => compressDropZone.classList.remove('dragover'));
compressDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  compressDropZone.classList.remove('dragover');
  compressAddFiles(e.dataTransfer.files);
});
compressFileInput.addEventListener('change', (e) => {
  const files = [...e.target.files];
  compressFileInput.value = '';
  if (files.length) compressAddFiles(files);
});
compressCompressBtn.addEventListener('click', compressRun);
function compressChanged() {
  if (compressState.busy) compressRun();
  compressState.files.forEach(compressPaintRow);
  compressUpdateUI();
}
compressLevelSelect.addEventListener('change', () => {
  savePrefs({ compressLevel: compressLevelSelect.value });
  compressChanged();
  if (compressLevelSelect.value === 'target') compressTarget.select();
});
compressTarget.addEventListener('input', () => {
  savePrefs({ compressTarget: compressTarget.value });
  compressChanged();
});
compressTarget.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !compressState.busy) compressRun();
});
compressGrayscale.addEventListener('change', () => {
  savePrefs({ compressGray: compressGrayscale.checked ? '1' : '0' });
  compressChanged();
  compressEstimateAll();
});
compressRaster.addEventListener('change', compressChanged);
compressClearBtn.addEventListener('click', async () => {
  if (
    compressState.files.some((e) => e.outs.size) &&
    !(await showConfirm({ title: 'ล้างไฟล์', message: 'ต้องการล้างไฟล์และผลลัพธ์การบีบอัดใช่หรือไม่', okLabel: 'ล้าง' }))
  )
    return;
  compressState.run++;
  compressState.loads++;
  compressState.loading = 0;
  compressState.queue = Promise.resolve();
  compressEstRun++;
  compressState.busy = false;
  compressState.files.forEach(compressDispose);
  compressState.files = [];
  compressState.shown = null;
  compressRender();
});
