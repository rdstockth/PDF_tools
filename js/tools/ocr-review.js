// อ่านข้อความ: หน้าตรวจและแก้ผล
// ---------- หน้าตรวจผล ----------
function ocrRenderStrip() {
  ocrStrip.innerHTML = '';
  const pages = ocrState.pages.filter((p) => p.selected);
  ocrStrip.hidden = pages.length < 2;
  if (pages.length < 2) return;
  pages.forEach((page, k) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = page.id;
    b.className = 'ocr-chip';
    b.innerHTML = `<span>${k + 1}</span>`;
    b.title = ocrPageName(page);
    b.toggleAttribute('data-i18n-ignore', !page.src.pdf); // ชื่อไฟล์รูปไม่ต้องแปล
    b.addEventListener('click', () => {
      ocrState.current = ocrState.pages.indexOf(page);
      ocrState.mark = null;
      ocrShowPage();
    });
    ocrStrip.appendChild(b);
  });
}
function ocrPaintStrip(page) {
  const b = ocrStrip.querySelector(`[data-id="${page.id}"]`);
  if (!b) return;
  b.dataset.status = page.status;
  b.classList.toggle('doubt', !!page.result && ocrMarkCount(page) > 0);
  const on = ocrState.pages[ocrState.current] === page;
  b.classList.toggle('active', on);
  b.setAttribute('aria-current', on ? 'page' : 'false');
  if (on && ocrStrip.scrollWidth > ocrStrip.clientWidth)
    ocrStrip.scrollTo({ left: b.offsetLeft - ocrStrip.clientWidth / 2, behavior: 'smooth' });
}
const ocrSegmenter = (() => {
  try {
    return new Intl.Segmenter('th', { granularity: 'word' });
  } catch (e) {
    return null;
  }
})();
const ocrBox = (q) => {
  const xs = q.map((p) => p[0]),
    ys = q.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// ไฮไลต์เฉพาะคำที่ไม่แน่ใจ ไม่ใช่ทั้งบรรทัด
function ocrWordHtml(word) {
  const weak = word.weak || [];
  if (!weak.length) return escapeHtml(word.text);
  const segs = ocrSegmenter
      ? [...ocrSegmenter.segment(word.text)].map((s) => [s.index, s.index + s.segment.length])
      : [[0, word.text.length]],
    b = ocrBox(word.q),
    n = word.text.length;
  let out = '',
    at = 0;
  for (const [a, z] of segs) {
    if (!weak.some((i) => i >= a && i < z)) continue;
    if (a < at) continue;
    const mid = word.at && word.at.length === n ? word.at : Array.from({ length: n }, (_, i) => (i + 0.5) / n),
      half = ((0.4 * (b[3] - b[1])) / Math.max(1e-6, b[2] - b[0])) * ocrShape;
    const x = (i, side) => (b[0] + (b[2] - b[0]) * Math.max(0, Math.min(1, mid[i] + side * half))).toFixed(4);
    out +=
      escapeHtml(word.text.slice(at, a)) +
      `<mark data-q="${x(a, -1)},${b[1].toFixed(4)},${x(z - 1, 1)},${b[3].toFixed(4)}">${escapeHtml(word.text.slice(a, z))}</mark>`;
    at = z;
  }
  return out + escapeHtml(word.text.slice(at));
}
let ocrShape = 1; // สูง/กว้างของหน้า ใช้แปลงความสูงตัวอักษรเป็นความกว้าง
function ocrPageHtml(page) {
  ocrShape = page.result.size[1] / page.result.size[0];
  const rows = page.result.rows.map(() => []);
  page.result.lines.forEach((l) => {
    const joined = l.words.map((w) => w.text).join(' '),
      weak = l.words.some((w) => (w.weak || []).length),
      b = ocrBox(l.q);
    rows[l.row].push(
      joined === l.text
        ? l.words.map(ocrWordHtml).join(' ')
        : weak
          ? `<mark data-q="${b.map((v) => v.toFixed(4)).join()}">${escapeHtml(l.text)}</mark>`
          : escapeHtml(l.text),
    );
  });
  return rows.map((r, i) => `<div class="ocr-row" data-row="${i}">${r.join(' ')}</div>`).join('');
}
function ocrHtml(page) {
  if (!page.html) page.html = ocrPageHtml(page);
  return page.html;
}
function ocrMarkCount(page) {
  return (ocrHtml(page).match(/<mark(?![^>]*class="ok")/g) || []).length;
}
function ocrRowBoxes(page) {
  if (!page.result.rowBox) {
    const r = [];
    page.result.lines.forEach((l) => {
      const b = ocrBox(l.q),
        o = r[l.row];
      r[l.row] = o ? [Math.min(o[0], b[0]), Math.min(o[1], b[1]), Math.max(o[2], b[2]), Math.max(o[3], b[3])] : b;
    });
    page.result.rowBox = r;
  }
  return page.result.rowBox;
}
// ---------- แก้ที่ข้อความหรือที่ตารางก็ได้ อีกฝั่งเปลี่ยนตาม ----------
const ocrBare = (text) => text.replace(/\s+/g, '');
function ocrCellSpans(cells, text) {
  let from = 0;
  return cells.map((c) => {
    if (!c) return null;
    const i = text.indexOf(c, from);
    if (i < 0) return null;
    from = i + c.length;
    return [i, from];
  });
}
function ocrChange(a, b) {
  let p = 0,
    q = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return [p, a.length - q, b.slice(p, b.length - q)];
}
function ocrTextToTable(page, row, before, after) {
  for (const t of page.result.tables) {
    const k = t.of.findIndex((list) => list.includes(row));
    if (k < 0) continue;
    const cells = t.rows[k],
      [a, z, put] = ocrChange(before, after);
    if (t.of[k].length === 1) {
      const spans = ocrCellSpans(cells, before),
        hit = spans.findIndex((s) => s && a >= s[0] && z <= s[1]);
      if (hit >= 0) {
        cells[hit] = (cells[hit].slice(0, a - spans[hit][0]) + put + cells[hit].slice(z - spans[hit][0])).trim();
        if (!cells[hit]) t.gap = [k, hit];
        return;
      }
      // ลบจนช่องว่างแล้วพิมพ์ใหม่ที่เดิม
      if (t.gap && t.gap[0] === k && !cells[t.gap[1]] && spans.every((s, i) => !s || (i < t.gap[1] ? s[1] <= a : s[0] >= z))) {
        cells[t.gap[1]] = put.trim();
        return;
      }
    }
    // ช่องที่มีหลายบรรทัด: หาคำที่แก้ ถ้าอยู่ช่องเดียวเท่านั้นจึงแก้ตาม
    const from = before.lastIndexOf(' ', a - 1) + 1,
      stop = before.indexOf(' ', z),
      to = stop < 0 ? before.length : stop,
      word = before.slice(from, to),
      next = before.slice(from, a) + put + before.slice(z, to),
      found = cells.map((c, i) => (word && c.split(word).length === 2 ? i : -1)).filter((i) => i >= 0);
    if (found.length === 1) cells[found[0]] = cells[found[0]].replace(word, () => next);
    return;
  }
}
function ocrTableToText(page, t, k, c, before) {
  if (t.of[k].length !== 1) return;
  const row = t.of[k][0],
    cells = t.rows[k].slice(),
    after = cells[c];
  if (!after) t.gap = [k, c];
  cells[c] = before;
  const put = (text) => {
    const spans = ocrCellSpans(cells, text),
      end = Math.max(0, ...spans.slice(0, c).map((s) => (s ? s[1] : 0))),
      span = before ? spans[c] : [end, end]; // ช่องที่ว่างอยู่ แทรกต่อจากช่องก่อนหน้า
    if (!span) return null;
    const left = text.slice(0, span[0]),
      right = text.slice(span[1]);
    return before && after ? left + after + right : [left.replace(/ +$/, ''), after, right.replace(/^ +/, '')].filter(Boolean).join(' ');
  };
  const { now, fused } = page.result,
    text = put(now[row]);
  if (text == null) return;
  const div = document.createElement('div');
  div.innerHTML = ocrHtml(page);
  // แก้เฉพาะคำในช่องนั้น บรรทัดที่ผู้ใช้แบ่งไว้หรือพิมพ์เพิ่มข้างใต้ยังอยู่ บรรทัดที่ถูกรวมด้วย Backspace อยู่ในก้อนก่อนหน้า
  const lines = [...div.querySelectorAll('.ocr-row[data-row]')],
    rows = lines.map((d) => +d.dataset.row),
    host = fused?.size ? Math.max(...rows.filter((r) => r <= row)) : row,
    olds = now.slice(host, Math.min(now.length, ...rows.filter((r) => r > host)));
  now[row] = text;
  lines
    .filter((d, i) => rows[i] === host)
    .some((d) => {
      const shown = d.textContent.replace(/\u00a0/g, ' '),
        [from, to] = (fused?.has(host) ? ocrRowSpans(shown, olds)?.[row - host] : host === row && [0, shown.length]) || [],
        part = from == null ? null : put(shown.slice(from, to));
      if (part == null) return false;
      d.textContent = shown.slice(0, from) + part + shown.slice(to);
      return true;
    });
  page.html = div.innerHTML;
  if (page === ocrState.shown) ocrEditor.innerHTML = page.html;
}
// บรรทัดในตารางที่ถูกรวมเป็นก้อนเดียวด้วย Backspace: ตำแหน่งในข้อความของแต่ละบรรทัดเดิม โดยมีบรรทัดที่เพิ่งแก้ได้หนึ่งบรรทัด
// คืน undefined ถ้าบอกไม่ได้ว่าส่วนไหนเป็นของบรรทัดใด
function ocrRowSpans(text, olds) {
  const at = [...text.matchAll(/\S/g)].map((m) => m.index).concat(text.length), // ตำแหน่งจริงของตัวอักษรแต่ละตัว ไม่นับช่องว่าง
    bare = ocrBare(text),
    parts = olds.map(ocrBare),
    cut = [0];
  let a = 0,
    b = (cut[parts.length] = bare.length),
    i = 0,
    j = parts.length - 1;
  for (; j > i && bare.slice(a, b).endsWith(parts[j]); j--) b = cut[j] = b - parts[j].length;
  for (; i < j && bare.slice(a, b).startsWith(parts[i]); i++) a = cut[i + 1] = a + parts[i].length;
  return i === j ? parts.map((_, k) => [at[cut[k]], at[cut[k + 1]]]) : undefined;
}
function ocrSyncRows() {
  const page = ocrState.shown;
  if (!page || !page.result) return;
  const { now, tables } = page.result,
    fused = (page.result.fused = page.result.fused || new Set()),
    divs = [...ocrEditor.querySelectorAll('.ocr-row[data-row]')],
    rows = divs.map((d) => +d.dataset.row);
  divs.forEach((d, i) => {
    const row = rows[i],
      next = rows[i + 1] ?? now.length,
      olds = now.slice(row, next),
      text = d.textContent.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
    if (!olds.length || rows[i - 1] === row) return; // บางเบราว์เซอร์กด Enter แล้วแยกเป็นสองก้อนที่มีเลขบรรทัดเดียวกัน
    // บรรทัดถัดไปของตารางเพิ่งถูกรวมขึ้นมา ต้องแยกกันไว้ ไม่อย่างนั้นทั้งบรรทัดจะไปต่อท้ายช่องสุดท้าย
    if (olds.length < 2) fused.delete(row);
    else if (ocrBare(text) === ocrBare(olds.join('')) && tables.some((t) => row >= t.from && next - 1 <= t.to)) fused.add(row);
    const parts = fused.has(row) ? ocrRowSpans(text, olds)?.map(([a, b]) => text.slice(a, b).trim()) : [text];
    parts?.forEach((part, k) => {
      if (part === olds[k] || part.includes('\n')) return; // แบ่งบรรทัดด้วย Enter ตารางยังเหมือนเดิม
      ocrTextToTable(page, row + k, olds[k], part);
      now[row + k] = part;
    });
  });
}
function ocrKeep() {
  const page = ocrState.shown;
  if (page && page.result && ocrEditor.dataset.page === String(page.id)) page.html = ocrEditor.innerHTML;
}
function ocrShowPage() {
  ocrKeep();
  const page = ocrState.pages[ocrState.current];
  ocrState.shown = page;
  ocrState.pages.forEach(ocrPaintStrip);
  const has = !!(page && page.result);
  ocr$('panes').hidden = !has;
  ocr$('waiting').hidden = has;
  if (!has) {
    const box = ocr$('waiting'),
      note = document.createElement('span'),
      thumb = ocrGrid.children[ocrState.current]?.querySelector('canvas, img');
    note.textContent =
      page && page.status === 'error' ? 'อ่านหน้านี้ไม่สำเร็จ' : page && page.status === 'idle' ? 'ยังไม่ได้อ่านหน้านี้' : 'กำลังอ่านหน้านี้...';
    box.replaceChildren(note);
    if (thumb) {
      const copy = document.createElement('canvas'),
        w = thumb.naturalWidth || thumb.width,
        h = thumb.naturalHeight || thumb.height,
        k = Math.min(1, 700 / Math.max(w, h, 1));
      if (w && h) {
        copy.width = Math.round(w * k);
        copy.height = Math.round(h * k);
        copy.getContext('2d').drawImage(thumb, 0, 0, copy.width, copy.height);
        box.prepend(copy);
      }
    }
    ocrUpdateReview();
    return;
  }
  const lost = ocrLost(page),
    few = !page.result.lines.length;
  ocr$('lost').hidden = !lost.length && !few;
  ocr$('lost').textContent = few && !lost.length ? 'ไม่พบข้อความในหน้านี้' : `อ่านไม่ออก ${lost.length} บรรทัด ดูกรอบประในภาพ`;
  ocr$('flatBtn').hidden = !(lost.length > 1 && lost.length > 0.12 * page.result.lines.length && !page.result.dewarp);
  ocrEditor.dataset.page = page.id;
  ocrEditor.innerHTML = ocrHtml(page) || '<div class="ocr-row"><br></div>';
  ocrImageInner.innerHTML =
    `<img alt="ภาพหน้าเอกสาร" src="${page.result.image}" width="${page.result.size[0]}" height="${page.result.size[1]}">` +
    ocrRowBoxes(page)
      .map((b, i) =>
        b
          ? `<i data-row="${i}" style="left:${b[0] * 100}%;top:${b[1] * 100}%;width:${(b[2] - b[0]) * 100}%;height:${(b[3] - b[1]) * 100}%"></i>`
          : '',
      )
      .join('') +
    lost
      .map((d) => {
        const b = ocrBox(d.q);
        return `<u style="left:${b[0] * 100}%;top:${b[1] * 100}%;width:${(b[2] - b[0]) * 100}%;height:${(b[3] - b[1]) * 100}%"></u>`;
      })
      .join('') +
    '<b class="ocr-focus" hidden></b>';
  ocrSetZoom(1);
  ocrImage.scrollTop = 0;
  ocr$('textPane').scrollTop = 0;
  const count = page.result.tables.length;
  ocr$('modeSeg').hidden = !count;
  ocr$('modeTable').textContent = count > 1 ? `ตาราง (${count})` : 'ตาราง';
  ocrShowMode(count ? ocrState.mode : 'text');
  ocr$('fromFile').hidden = ocr$('rereadBtn').hidden = !page.result.fromFile;
  ocrUpdateReview();
}
function ocrShowMode(mode) {
  const table = mode === 'table';
  ocrEditor.hidden = table;
  ocrTables.hidden = !table;
  [
    ['modeText', !table],
    ['modeTable', table],
  ].forEach(([id, on]) => {
    ocr$(id).setAttribute('aria-checked', String(on));
    ocr$(id).tabIndex = on ? 0 : -1;
  });
  if (table) ocrRenderTables(ocrState.pages[ocrState.current]);
}
['Text', 'Table'].forEach((m) =>
  ocr$('mode' + m).addEventListener('click', () => {
    ocrState.mode = m.toLowerCase();
    ocrShowMode(ocrState.mode);
  }),
);
function ocrRenderTables(page) {
  ocrTables.innerHTML = '';
  page.result.tables.forEach((t) => {
    const wrap = document.createElement('div'),
      table = document.createElement('table'),
      body = document.createElement('tbody');
    wrap.className = 'ocr-table-scroll';
    table.className = 'ocr-table-preview';
    if (!t.rows[0].some((v) => /^[\d.,%-]+$/.test(v))) table.classList.add('has-head');
    t.rows.forEach((row, r) => {
      const tr = document.createElement('tr');
      row.forEach((value, c) => {
        const td = document.createElement('td');
        td.contentEditable = 'true';
        td.spellcheck = false;
        td.textContent = value;
        if (/^[\d.,%-]+$/.test(value)) td.className = 'num';
        td.addEventListener('input', () => {
          const old = t.rows[r][c] || '';
          t.rows[r][c] = td.innerText.replace(/\s*\n\s*/g, ' ').trim();
          if (old !== t.rows[r][c]) ocrTableToText(page, t, r, c, old);
          ocrUpdateReview();
        });
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    ocrTables.appendChild(wrap);
  });
}
function ocrSetZoom(z) {
  ocrState.zoom = Math.max(1, Math.min(4, z));
  ocrImageInner.style.width = `${ocrState.zoom * 100}%`;
  ocr$('zoomOut').disabled = ocrState.zoom <= 1;
  ocr$('zoomIn').disabled = ocrState.zoom >= 4;
}
ocr$('zoomIn').addEventListener('click', () => ocrSetZoom(ocrState.zoom * 1.5));
ocr$('zoomOut').addEventListener('click', () => ocrSetZoom(ocrState.zoom / 1.5));
function ocrLookAt(box, close) {
  const page = ocrState.pages[ocrState.current];
  if (!page || !page.result) return;
  if (close) {
    const h = (((box[3] - box[1]) * page.result.size[1]) / page.result.size[0]) * ocrImage.clientWidth;
    ocrSetZoom(Math.min(3, Math.max(ocrState.zoom, 30 / Math.max(h, 1))));
  }
  const W = ocrImageInner.clientWidth,
    H = (W * page.result.size[1]) / page.result.size[0],
    x = ((box[0] + box[2]) / 2) * W,
    y = ((box[1] + box[3]) / 2) * H;
  const out =
    box[1] * H < ocrImage.scrollTop + 20 ||
    box[3] * H > ocrImage.scrollTop + ocrImage.clientHeight - 20 ||
    box[0] * W < ocrImage.scrollLeft ||
    Math.min(box[2] * W, box[0] * W + 60) > ocrImage.scrollLeft + ocrImage.clientWidth;
  if (close || out) ocrImage.scrollTo({ left: x - ocrImage.clientWidth / 2, top: y - ocrImage.clientHeight / 2, behavior: 'smooth' });
}
function ocrHighlightRow(row, look) {
  ocrImageInner.querySelectorAll('i.on').forEach((i) => i.classList.remove('on'));
  ocrEditor.querySelectorAll('.ocr-row.on').forEach((d) => d.classList.remove('on'));
  if (row == null || isNaN(row)) return;
  ocrImageInner.querySelector(`i[data-row="${row}"]`)?.classList.add('on');
  ocrEditor.querySelector(`.ocr-row[data-row="${row}"]`)?.classList.add('on');
  const page = ocrState.pages[ocrState.current],
    box = page && page.result && ocrRowBoxes(page)[row];
  if (look && box) ocrLookAt(box, false);
}
const ocrRowOf = (node) => (node && (node.nodeType === 1 ? node : node.parentElement))?.closest?.('#ocr-editor .ocr-row');
document.addEventListener('selectionchange', () => {
  const s = document.getSelection();
  if (!s || !s.anchorNode || !ocrEditor.contains(s.anchorNode)) return;
  const row = ocrRowOf(s.anchorNode);
  if (row && !row.classList.contains('on')) ocrHighlightRow(+row.dataset.row, true);
});
ocrImageInner.addEventListener('click', (e) => {
  const hit = e.target.closest('i[data-row]');
  if (!hit) return;
  if (!ocrTables.hidden) ocrShowMode('text');
  const row = ocrEditor.querySelector(`.ocr-row[data-row="${hit.dataset.row}"]`);
  if (!row) return;
  ocrHighlightRow(+hit.dataset.row, false);
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const range = document.createRange();
  range.selectNodeContents(row);
  range.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  if (!ocrTouch) ocrEditor.focus({ preventScroll: true });
});
try {
  ocrEditor.contentEditable = 'plaintext-only';
} catch (e) {
  ocrEditor.contentEditable = 'true';
}
if (ocrEditor.contentEditable !== 'plaintext-only') {
  ocrEditor.contentEditable = 'true';
  ocrEditor.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
}
ocrEditor.addEventListener('input', () => {
  const s = getSelection(),
    mark = s && s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest('mark');
  if (mark && !mark.classList.contains('ok')) mark.className = 'ok';
  ocrKeep();
  ocrSyncRows();
  ocrUpdateReview();
  ocrPaintStrip(ocrState.shown);
});

// ---------- ตรวจคำที่ไม่แน่ใจทีละจุด ----------
// บรรทัดที่อ่านไม่ออก ไม่ใส่คำเดาลงไป แต่บอกจำนวนและตีกรอบในภาพ
function ocrLost(page) {
  return (page.result.dropped || []).filter(
    (d) => (d.reason === 'low_confidence' || d.reason === 'invalid_thai') && d.wide > 2.2 && d.text.length > 2,
  );
}
function ocrUpdateReview() {
  const total = ocrDone().reduce((s, p) => s + ocrMarkCount(p), 0),
    lost = ocrDone().reduce((s, p) => s + ocrLost(p).length, 0);
  ocrReview.hidden = ocrTab.dataset.view !== 'result' || !ocrDone().length;
  ocrReview.classList.toggle('is-clear', !total);
  ocr$('reviewText').textContent = total
    ? `มี ${total} จุดที่ควรตรวจ`
    : ocrState.running
      ? ''
      : lost
        ? `อ่านไม่ออก ${lost} บรรทัด`
        : 'ไม่พบจุดที่น่าสงสัย';
  ocr$('reviewBtn').hidden = !total;
  ocr$('reviewBtn').textContent = ocrState.mark ? 'ถูกแล้ว ไปจุดถัดไป' : 'เริ่มตรวจ';
  ocrTab.querySelectorAll('.ocr-export').forEach((b) => {
    b.disabled = !ocrDone().length;
  });
  const tables = ocrDone().some((p) => p.result.tables.length);
  ocrSaveMenu.querySelectorAll('[data-needs-table]').forEach((b) => {
    b.disabled = !tables;
  });
}
ocr$('reviewBtn').addEventListener('click', () => {
  if (ocrState.mark && ocrState.mark.isConnected) {
    ocrState.mark.className = 'ok';
    ocrState.mark = null;
    ocrKeep();
    ocrPaintStrip(ocrState.shown);
  }
  ocrShowMode('text');
  let mark = ocrEditor.querySelector('mark:not(.ok)');
  if (!mark) {
    const n = ocrState.pages.length,
      next = Array.from({ length: n }, (_, k) => (ocrState.current + k + 1) % n).find(
        (i) => ocrState.pages[i].result && ocrMarkCount(ocrState.pages[i]),
      );
    if (next == null) {
      ocrState.mark = null;
      ocrUpdateReview();
      ocrImageInner.querySelector('.ocr-focus').hidden = true;
      return;
    }
    ocrState.current = next;
    ocrShowPage();
    ocrShowMode('text');
    mark = ocrEditor.querySelector('mark:not(.ok)');
  }
  if (!mark) return;
  ocrEditor.querySelectorAll('mark.now').forEach((m) => m.classList.remove('now'));
  ocrState.mark = mark;
  const box = mark.dataset.q.split(',').map(Number),
    focus = ocrImageInner.querySelector('.ocr-focus'),
    pad = (box[3] - box[1]) * 0.12;
  focus.hidden = false;
  focus.style.cssText = `left:${(box[0] - pad) * 100}%;top:${(box[1] - pad) * 100}%;width:${(box[2] - box[0] + 2 * pad) * 100}%;height:${(box[3] - box[1] + 2 * pad) * 100}%`;
  ocrLookAt(box, true);
  mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const range = document.createRange();
  range.selectNodeContents(mark);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  if (!ocrTouch) ocrEditor.focus({ preventScroll: true });
  ocrUpdateReview();
});

// ---------- ข้อความที่แก้แล้ว ----------
// คืน [{ row, of, text }] ตามลำดับ row เป็น null เมื่อเป็นบรรทัดที่ผู้ใช้เพิ่มหรือแบ่งเอง of คือบรรทัดเดิมที่แยกออกมา
function ocrRows(page) {
  if (page === ocrState.shown) ocrKeep();
  const div = document.createElement('div'),
    seen = new Set(),
    out = [];
  div.innerHTML = ocrHtml(page).replace(/<br\s*\/?>/gi, '\n');
  div.childNodes.forEach((node) => {
    const of = node.nodeType === 1 && node.dataset.row != null ? +node.dataset.row : null;
    node.textContent.split('\n').forEach((text, k) => {
      if (k && !text.trim()) return;
      out.push({ row: k || seen.has(of) ? null : of, of, text: text.replace(/\u00a0/g, ' ').trimEnd() });
    });
    seen.add(of);
  });
  return out;
}
function ocrAllText(headers) {
  const title = (p) => (p.src.pdf && currentUiLanguage === 'en' ? i18nDynamic(ocrPageName(p)) : ocrPageName(p)); // ชื่อไฟล์รูปไม่ต้องแปล
  return ocrDone()
    .map(
      (p, i, a) =>
        (headers && a.length > 1 ? `--- ${title(p)} ---\n` : '') +
        ocrRows(p)
          .map((r) => r.text)
          .join('\n'),
    )
    .join('\n\n');
}
function ocrBaseName() {
  return baseName(ocrDone()[0]?.src.file);
}
function ocrDownload(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.dataset.pdfPreviewBypass = '1';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
  showToast(`บันทึก ${name} แล้ว`, 'success');
}
async function ocrCopy() {
  const page = ocrState.pages[ocrState.current],
    table = !!page?.result && !ocrTables.hidden;
  const text = table ? page.result.tables.map((t) => t.rows.map((r) => r.join('\t')).join('\n')).join('\n\n') : ocrAllText(false);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  showToast(table ? 'คัดลอกตารางแล้ว วางใน Excel ได้เลย' : 'คัดลอกข้อความแล้ว', 'success');
}
const ocrSavers = {
  txt: (name) =>
    ocrDownload(new Blob(['\ufeff', ocrAllText(true).replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), `${name}.txt`),
  docx: async (name) => ocrDownload(await ocrWord(), `${name}.docx`),
  pdf: async (name) => ocrDownload(await ocrSearchablePdf(), `${name}_searchable.pdf`),
  xlsx: (name) => ocrDownload(ocrExcel(), `${name}.xlsx`),
  csv: (name) => {
    const q = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    ocrDownload(
      new Blob(
        [
          '\ufeff',
          ocrAllTables()
            .map((t) => t.rows.map((r) => r.map(q).join(',')).join('\r\n'))
            .join('\r\n\r\n'),
        ],
        { type: 'text/csv;charset=utf-8' },
      ),
      `${name}.csv`,
    );
  },
};
function ocrAllTables() {
  return ocrDone().flatMap((p, i) =>
    p.result.tables.map((t, k) => ({
      rows: t.rows,
      name: (ocrDone().length > 1 ? `Page ${p.src.pdf ? p.num : i + 1}` : 'Table') + (p.result.tables.length > 1 ? ` (${k + 1})` : ''),
    })),
  );
}
// ตัวเลขเป็นตัวเลขจริง บวกรวมใน Excel ได้ ส่วนรหัสที่ขึ้นต้นด้วย 0 คงเป็นข้อความ
const ocrNumber = (v) =>
  /^-?(?:\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.\d+)?$/.test(v) && !/^-?0\d/.test(v) ? Number(v.replace(/,/g, '')) : null;
function ocrExcel() {
  if (typeof XLSX === 'undefined') throw new Error('โหลดโมดูล Excel ไม่ได้ ตรวจสอบอินเทอร์เน็ต');
  const book = XLSX.utils.book_new(),
    names = new Set();
  ocrAllTables().forEach((t) => {
    const sheet = XLSX.utils.aoa_to_sheet(
      t.rows.map((r) =>
        r.map((v) => {
          const n = ocrNumber(v);
          return n == null
            ? v
            : { t: 'n', v: n, z: /\./.test(v) ? '#,##0.' + '0'.repeat(v.split('.')[1].length) : /,/.test(v) ? '#,##0' : '0' };
        }),
      ),
    );
    sheet['!cols'] = Array.from({ length: Math.max(...t.rows.map((r) => r.length)) }, (_, c) => ({
      wch: Math.min(48, Math.max(8, ...t.rows.map((r) => (r[c] || '').replace(/[ัิ-ฺ็-๎]/g, '').length + 2))),
    }));
    let name = t.name,
      k = 2;
    while (names.has(name)) name = `${t.name} ${k++}`;
    names.add(name);
    XLSX.utils.book_append_sheet(book, sheet, name);
  });
  return new Blob([XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true })], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
