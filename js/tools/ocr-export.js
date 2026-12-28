// อ่านข้อความ: ส่งออก Word, Excel และ PDF ที่ค้นหาได้
// ---------- Word ----------
// บรรทัดที่ตัดคำมาต่อกันจะรวมเป็นย่อหน้าเดียว ตารางเป็นตารางของ Word
function ocrBlocks(page) {
  const rows = ocrRows(page),
    boxes = ocrRowBoxes(page),
    ratio = page.result.size[1] / page.result.size[0],
    heights = boxes
      .filter(Boolean)
      .map((b) => (b[3] - b[1]) * ratio)
      .sort((a, b) => a - b),
    mid = heights[heights.length >> 1] || 0.02;
  const inTable = (r) => page.result.tables.findIndex((t) => r != null && r >= t.from && r <= t.to),
    placed = new Set(),
    out = [];
  const single = new Map();
  page.result.lines.forEach((l) => single.set(l.row, (single.get(l.row) || 0) + 1));
  const left = Math.min(...boxes.filter(Boolean).map((b) => b[0]), 1),
    right = Math.max(...boxes.filter(Boolean).map((b) => b[2]), 0);
  const kept = rows.map((r) => r.row).filter((r) => r != null);
  let prev = null,
    told = ''; // ข้อความของบรรทัดในตารางเท่าที่ผ่านมา ไม่นับช่องว่าง
  for (const { row, of, text } of rows) {
    const t = inTable(row);
    if (row == null && inTable(of) >= 0) {
      // ท่อนหลังของบรรทัดในตารางที่ถูกแบ่งด้วย Enter มีอยู่ในตารางแล้ว ส่วนที่พิมพ์เพิ่มเองเป็นย่อหน้า
      const next = kept.find((r) => r > of) ?? page.result.now.length,
        part = told + ocrBare(text);
      if (ocrBare(page.result.now.slice(of, next).join('')).startsWith(part)) {
        told = part;
        continue;
      }
    }
    if (t >= 0) {
      told = ocrBare(text);
      if (!placed.has(t)) {
        placed.add(t);
        out.push({ table: page.result.tables[t].rows });
      }
      prev = null;
      continue;
    }
    if (!text.trim()) {
      prev = null;
      continue;
    }
    const b = row != null ? boxes[row] : null;
    if (!b) {
      out.push({ text, align: 'left', big: false });
      prev = null;
      continue;
    }
    const h = (b[3] - b[1]) * ratio,
      center = Math.abs((b[0] + b[2]) / 2 - (left + right) / 2) < 0.025 && b[0] - left > 0.08,
      end = !center && right - b[2] < 0.03 && b[0] - left > 0.4;
    const item = { text, align: center ? 'center' : end ? 'right' : 'left', big: h > 1.28 * mid, b, h };
    const wrapped =
      prev &&
      prev.align === 'left' &&
      item.align === 'left' &&
      !item.big &&
      !prev.big &&
      single.get(row) === 1 &&
      prev.one &&
      prev.b[2] > right - 0.09 &&
      (b[1] - prev.b[3]) * ratio < 0.9 * h &&
      b[1] > prev.b[1] &&
      Math.abs(b[0] - left) < 0.03 &&
      !/^\s*(?:[(]?[0-9๐-๙]{1,3}(?:[.][0-9๐-๙]+)*[.)]|[-•–●])\s?/.test(text);
    item.one = single.get(row) === 1;
    if (wrapped) {
      prev.item.text += (/[ก-๎]$/.test(prev.item.text) && /^[ก-๎]/.test(text) ? '' : ' ') + text;
      prev = { ...item, item: prev.item };
    } else {
      out.push(item);
      prev = { ...item, item };
    }
  }
  return out;
}
async function ocrWord() {
  if (typeof JSZip === 'undefined') throw new Error('โหลดโมดูล Word ไม่ได้ ตรวจสอบอินเทอร์เน็ต');
  const x = (s) =>
    String(s)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const run = (text, big, half) =>
    `<w:r>${big ? '<w:rPr><w:b/><w:bCs/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr>' : half ? `<w:rPr><w:sz w:val="${half}"/><w:szCs w:val="${half}"/></w:rPr>` : ''}<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
  const para = (text, align, big, extra = '', half = 0) =>
    `<w:p><w:pPr>${extra}${align !== 'left' ? `<w:jc w:val="${align}"/>` : ''}</w:pPr>${text ? run(text, big, half) : ''}</w:p>`;
  const table = (rows) => {
    // คอลัมน์กว้างพอสำหรับคำที่ยาวที่สุดก่อน แล้วค่อยแบ่งที่เหลือตามความยาวข้อความ ตารางแน่นมากจึงลดขนาดตัวอักษร
    const n = Math.max(...rows.map((r) => r.length)),
      len = (t) => t.replace(/[ัิ-ฺ็-๎]/g, '').length,
      words = (t) =>
        ocrSegmenter && /[ก-๎]/.test(t)
          ? t.split(/\s+/).flatMap((w) => (/^[\d.,%-]+$/.test(w) ? [w] : [...ocrSegmenter.segment(w)].map((s) => s.segment)))
          : t.split(/\s+/);
    const cols = Array.from({ length: n }, (_, c) => rows.map((r) => r[c] || '')),
      least = cols.map((v) => Math.max(2, ...v.flatMap(words).map(len))),
      most = cols.map((v, c) => Math.max(least[c], ...v.map((t) => Math.min(60, len(t)))));
    const full = 9638,
      pad = 190,
      half = [28, 26, 24, 22, 20, 18].find((h) => least.reduce((a, b) => a + b * h * 5.7 + pad, 0) <= full) || 16,
      unit = half * 5.7,
      base = least.map((v) => v * unit + pad),
      want = most.map((v, c) => (v - least[c]) * unit),
      spare = Math.max(0, full - base.reduce((a, b) => a + b, 0)),
      need = want.reduce((a, b) => a + b, 0);
    const share = base.map((v, c) => v + (need ? want[c] * Math.min(1, spare / need) : 0)),
      scale = full / share.reduce((a, b) => a + b, 0),
      wide = share.map((v) => Math.round(v * scale));
    return `<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((e) => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('')}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${wide.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((r) => `<w:tr>${wide.map((w, c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para(r[c] || '', /^[\d.,%-]+$/.test(r[c] || '') ? 'right' : 'left', false, '<w:spacing w:after="0"/>', half)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`;
  };
  const pages = ocrDone(),
    body = pages
      .map((p, i) => {
        const blocks = ocrBlocks(p),
          top = i ? '<w:pageBreakBefore/>' : '';
        if (!blocks.length || (top && blocks[0].table)) blocks.unshift({ text: '', align: 'left' });
        return blocks.map((b, k) => (b.table ? table(b.table) : para(b.text, b.align, b.big, k ? '' : top))).join('');
      })
      .join('');
  const first = pages[0].result.size,
    flat = first[0] > first[1],
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    font = '<w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:eastAsia="TH Sarabun New" w:cs="TH Sarabun New"/>';
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    head +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    head +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/_rels/document.xml.rels',
    head +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  );
  zip.file(
    'word/styles.xml',
    head +
      `<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="32"/><w:szCs w:val="32"/><w:lang w:val="en-US" w:bidi="th-TH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  );
  zip.file(
    'word/document.xml',
    head +
      `<w:document ${ns}><w:body>${body}<w:sectPr><w:pgSz ${flat ? 'w:w="16838" w:h="11906" w:orient="landscape"' : 'w:w="11906" w:h="16838"'}/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

// ---------- PDF ที่ค้นหาและคัดลอกข้อความได้ ----------
// ฟอนต์ไร้รูปร่าง: ข้อความมองไม่เห็นแต่ค้นหาได้ วางทับตำแหน่งจริงบนภาพ
const OCR_BLANK_FONT =
  'AAEAAAAKAIAAAwAgT1MvMkXHRUAAAAEoAAAAYGNtYXAADABzAAABkAAAADRnbHlmAoQM8wAAAcwAAAAaaGVhZC+tZBIAAACsAAAANmhoZWEF3gEuAAAA5AAAACRobXR4AfQAAAAAAYgAAAAGbG9jYQANAAAAAAHEAAAABm1heHAABAAFAAABCAAAACBuYW1lqWij/wAAAegAAABmcG9zdAADAAAAAAJQAAAAIAABAAAAAQAAUvHk/V8PPPUAAwPoAAAAAOdREBgAAAAA51EQGAAA/wAB9AQCAAAAAwACAAAAAAAAAAEAAAPo/zgAAAH0AAAAAAH0AAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAMAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwH0AZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAPz8/PwAAACAAIAPoAAAAAAPoAMgAAAAAAAAAAAAAAAAAAAAgAAAB9AAAAAAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAAAAIP//AAAAIP///+EAAQAAAAAAAAAAAA0AAAABAAD/AAH0BAIAAgAAEQEDAfT6/wAFAv1/AAAAAAAEADYAAQAAAAAAAQAJAAAAAQAAAAAAAgAHAAkAAwABBAkAAQASABAAAwABBAkAAgAOACJHbHlwaExlc3NSZWd1bGFyAEcAbAB5AHAAaABMAGUAcwBzAFIAZQBnAHUAbABhAHIAAAADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
function ocrBlankFont(doc) {
  const { PDFName: N, PDFString } = PDFLib,
    ctx = doc.context,
    bytes = Uint8Array.from(atob(OCR_BLANK_FONT), (c) => c.charCodeAt(0));
  const file = ctx.register(ctx.flateStream(bytes, { Length1: bytes.length })),
    gid = new Uint8Array(131072);
  for (let i = 1; i < gid.length; i += 2) gid[i] = 1;
  const map = ctx.register(ctx.flateStream(gid)),
    cmap = ctx.register(
      ctx.flateStream(
        '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend',
      ),
    );
  const desc = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: 'GlyphLess',
      Flags: 5,
      FontBBox: [0, -256, 500, 1026],
      ItalicAngle: 0,
      Ascent: 1000,
      Descent: -200,
      CapHeight: 1000,
      StemV: 80,
      FontFile2: file,
    }),
  );
  const cid = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: 'GlyphLess',
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
      FontDescriptor: desc,
      DW: 500,
      CIDToGIDMap: map,
    }),
  );
  return ctx.register(
    ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLess', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: cmap }),
  );
}
// runs: [{ text, q }] q = มุม 4 จุดในหน่วยของหน้า PDF (บนซ้าย บนขวา ล่างขวา ล่างซ้าย)
function ocrTextOps(name, runs) {
  const f = (v) => (Math.abs(v) < 1e-6 ? 0 : +v.toFixed(3)),
    out = ['q', 'BT', '3 Tr'];
  for (const { text, q } of runs) {
    const units = Array.from(text.normalize('NFC'))
      .map((c) => c.codePointAt(0))
      .filter((c) => c < 65536 && c >= 32);
    if (!units.length) continue;
    if (units.length === 1) units.push(32); // Chrome ข้ามข้อความตัวเดียวที่ไม่มีรูปร่าง
    const dx = q[2][0] - q[3][0],
      dy = q[2][1] - q[3][1],
      w = Math.hypot(dx, dy),
      h = Math.hypot(q[0][0] - q[3][0], q[0][1] - q[3][1]);
    if (w < 0.2 || h < 0.2) continue;
    // เอียงเพียงเล็กน้อยให้วางตรง ตัวอ่านของ Firefox นับทุกคำที่เอียงเป็นคนละบรรทัด คัดลอกแล้วได้บรรทัดละคำ
    const flat = Math.abs(dx) > Math.abs(dy),
      drift = flat ? Math.abs(dy) : Math.abs(dx),
      snap = drift < 0.4 * h && drift < 0.2 * w,
      c = snap ? (flat ? Math.sign(dx) : 0) : dx / w,
      s = snap ? (flat ? 0 : Math.sign(dy)) : dy / w,
      long = dx * c + dy * s;
    const size = Math.max(1, h * 0.78),
      up = 0.2 * h,
      x = (q[3][0] + q[2][0] - c * long) / 2 - s * up,
      y = (q[3][1] + q[2][1] - s * long) / 2 + c * up;
    out.push(
      `${name} ${f(size)} Tf`,
      `${f((100 * long) / ((units.length > 1 && units[units.length - 1] === 32 ? units.length - 1 : units.length) * 0.5 * size))} Tz`,
      `${f(c)} ${f(s)} ${f(-s)} ${f(c)} ${f(x)} ${f(y)} Tm`,
      `<${units.map((u) => u.toString(16).padStart(4, '0')).join('')}> Tj`,
    );
  }
  return out.concat('ET', 'Q').join('\n');
}
// วางข้อความที่มองไม่เห็นทับบนหน้า
function ocrAddText(out, sheet, runs, font) {
  const { PDFName, PDFDict } = PDFLib;
  sheet.node.normalize();
  const res = sheet.node.Resources() || out.context.obj({});
  sheet.node.set(PDFName.of('Resources'), res);
  let fonts = res.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fonts) {
    fonts = out.context.obj({});
    res.set(PDFName.of('Font'), fonts);
  }
  fonts.set(PDFName.of('OcrBlank'), font);
  // หุ้มเนื้อหาเดิมด้วย q/Q ตำแหน่งข้อความจึงไม่เพี้ยนตามเนื้อหาเดิม
  const start = out.context.register(out.context.flateStream('q\n')),
    end = out.context.register(out.context.flateStream('\nQ\n' + ocrTextOps('/OcrBlank', runs)));
  sheet.node.wrapContentStreams(start, end);
}
async function ocrSearchablePdf() {
  const { PDFDocument, PDFName, PDFDict } = PDFLib,
    out = await PDFDocument.create(),
    libs = new Map();
  const fromPdf = (p) => !!p.src.doc && (p.result.fromFile || p.result.lines.every((l) => l.words.every((w) => w.src)));
  let font = null;
  for (const page of ocrDone()) {
    const r = page.result,
      usePdf = fromPdf(page);
    let sheet = null,
      toPdf = null;
    if (usePdf) {
      try {
        if (!libs.has(page.src)) {
          const nums = ocrDone()
              .filter((p) => p.src === page.src && fromPdf(p))
              .map((p) => p.num - 1),
            copies = await pdfCopyPages(out, await pdfLoad(await page.src.file.arrayBuffer()), nums);
          libs.set(page.src, new Map(nums.map((n, i) => [n, copies[i]])));
        }
        sheet = libs.get(page.src).get(page.num - 1);
        out.addPage(sheet);
        const vp = (await page.src.doc.getPage(page.num)).getViewport({ scale: 1 });
        toPdf = (p) => vp.convertToPdfPoint(p[0] * vp.width, p[1] * vp.height);
        if (r.rotation) sheet.setRotation(PDFLib.degrees((sheet.getRotation().angle + r.rotation) % 360));
      } catch (err) {
        console.warn('copy page', err);
        sheet = null;
      }
    }
    if (sheet && r.fromFile) continue;
    const source = !!sheet;
    if (!sheet) {
      const [w, h] = r.size,
        W = w <= h ? 595.28 : 841.89,
        H = (W * h) / w;
      sheet = out.addPage([W, H]);
      sheet.drawImage(await out.embedJpg(await r.blob.arrayBuffer()), { x: 0, y: 0, width: W, height: H });
      toPdf = (p) => [p[0] * W, H - p[1] * H];
    }
    // บรรทัดที่แก้ข้อความแล้วใช้ข้อความใหม่ วางเต็มความกว้างของบรรทัด ส่วนที่ผู้ใช้แบ่งหรือพิมพ์เพิ่มรวมไว้กับบรรทัดเดิมที่อยู่ติดกัน
    const texts = new Map(),
      runs = [],
      byRow = new Map(),
      tidy = (text) => text.replace(/\s+/g, ' ').trim();
    let last = 0;
    ocrRows(page).forEach(({ of, text }) => {
      last = of ?? last;
      texts.set(last, tidy(`${texts.get(last) ?? ''} ${text}`));
    });
    r.lines.forEach((l) => {
      if (!byRow.has(l.row)) byRow.set(l.row, []);
      byRow.get(l.row).push(l);
    });
    byRow.forEach((lines, row) => {
      const text = texts.get(row),
        at = (w) => (source ? w.src : w.q).map(toPdf);
      if (text == null) return;
      if (text === tidy(r.rows[row])) lines.forEach((l) => l.words.forEach((w) => runs.push({ text: w.text, q: at(w) })));
      else {
        const words = lines.flatMap((l) => l.words),
          a = at(words[0]),
          b = at(words[words.length - 1]);
        runs.push({ text, q: [a[0], b[1], b[2], a[3]] });
      }
    });
    // หน้าที่อ่านไม่พบข้อความเลยแต่ผู้ใช้พิมพ์เอง ไม่มีตำแหน่งให้วาง จึงไว้ที่หัวกระดาษ
    if (!byRow.size && texts.get(0))
      runs.push({
        text: texts.get(0),
        q: [
          [0.05, 0.03],
          [0.95, 0.03],
          [0.95, 0.05],
          [0.05, 0.05],
        ].map(toPdf),
      });
    font = font || ocrBlankFont(out);
    ocrAddText(out, sheet, runs, font);
  }
  return new Blob([await out.save({ useObjectStreams: true })], { type: 'application/pdf' });
}

// ---------- ปุ่ม ----------
function ocrDropResult(page) {
  [page.result, page.old?.result].forEach((r) => r && URL.revokeObjectURL(r.image));
  page.result = page.old = null;
  page.html = '';
}
function ocrReset() {
  ocrState.runId++;
  ocrState.loads++; // ไฟล์ที่ยังเปิดไม่เสร็จไม่ต้องกลับมา
  ocrState.loading = 0;
  ocrState.queue = Promise.resolve();
  ocrKillPool('ocr');
  ocrState.running = false;
  ocrState.scans = [];
  ocrState.shown = null;
  ocrState.mark = null;
  ocrState.pages.forEach((p) => {
    ocrDropResult(p);
    ocrCloseSource(p.src);
  });
  ocrState.pages = [];
  ocrState.current = 0;
  ocrGrid.innerHTML = '';
  delete ocrGrid.dataset.last; // จุดเริ่มของ Shift + คลิก เป็นของไฟล์เดิม
  ocrEditor.innerHTML = '';
  ocrImageInner.innerHTML = '';
  ocrTables.innerHTML = '';
  ocrStrip.innerHTML = '';
  ocrProgress.hidden = true;
  ocrSetView('pick');
  ocrUpdateUI();
}
async function ocrAskReset() {
  const lose = ocrState.pages.some((p) => p.result || p.old);
  if (lose && !(await showConfirm({ title: 'เริ่มใหม่', message: 'ผลการอ่านที่ยังไม่ได้บันทึกจะหายไป', okLabel: 'เริ่มใหม่' }))) return false;
  ocrReset();
  return true;
}
ocrRunBtn.addEventListener('click', () => ocrRun());
// อ่านใหม่แล้วข้อความที่แก้ไว้จะถูกแทนที่ จึงถามก่อนเมื่อมีหน้าที่แก้แล้ว
async function ocrReread(pages, setup) {
  const edited = (p) => JSON.stringify(ocrRows(p)) !== JSON.stringify(ocrRows({ result: p.result, html: '' }));
  if (ocrState.running) return;
  if (pages.some(edited) && !(await showConfirm({ title: 'อ่านใหม่จากภาพ', message: 'ข้อความที่แก้ไว้ในหน้าที่อ่านใหม่จะหายไป', okLabel: 'อ่านใหม่' })))
    return;
  setup?.();
  ocrRun(pages);
}
ocr$('flatBtn').addEventListener('click', () =>
  ocrReread([ocrState.pages[ocrState.current]], () => {
    ocrDewarp.checked = true;
  }),
);
ocr$('rereadBtn').addEventListener('click', () => ocrReread(ocrState.pages.filter((p) => p.result && p.result.fromFile)));
ocr$('cancelBtn').addEventListener('click', ocrCancel);
ocr$('clearBtn').addEventListener('click', ocrAskReset);
ocr$('backBtn').addEventListener('click', ocrAskReset);
ocr$('copyBtn').addEventListener('click', ocrCopy);
const ocrSaveBtn = ocr$('saveBtn');
function ocrToggleMenu(open) {
  ocrSaveMenu.hidden = !open;
  ocrSaveBtn.setAttribute('aria-expanded', String(open));
  if (open) ocrSaveMenu.querySelector('button:not(:disabled)')?.focus();
}
ocrSaveBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  ocrToggleMenu(ocrSaveMenu.hidden);
});
document.addEventListener('click', (e) => {
  if (!ocrSaveMenu.hidden && !ocrSaveMenu.contains(e.target)) ocrToggleMenu(false);
});
ocrSaveMenu.addEventListener('keydown', (e) => {
  const list = [...ocrSaveMenu.querySelectorAll('button:not(:disabled)')],
    i = list.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    ocrToggleMenu(false);
    ocrSaveBtn.focus();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    list[(i + 1) % list.length].focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    list[(i - 1 + list.length) % list.length].focus();
  }
});
ocrSaveMenu.addEventListener('click', async (e) => {
  const kind = e.target.closest('button[data-save]')?.dataset.save;
  if (!kind) return;
  const { loads } = ocrState;
  ocrToggleMenu(false);
  ocrSaveBtn.disabled = true;
  try {
    await ocrSavers[kind](ocrBaseName());
  } catch (err) {
    console.error(err);
    if (loads === ocrState.loads) showToast('บันทึกไม่สำเร็จ: ' + err.message, 'error', 6000); // เริ่มใหม่ไปแล้ว ไม่ต้องแจ้ง
  } finally {
    ocrSaveBtn.disabled = !ocrDone().length;
  }
});
ocrDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  ocrDropZone.classList.add('dragover');
});
ocrDropZone.addEventListener('dragleave', () => ocrDropZone.classList.remove('dragover'));
ocrDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  ocrDropZone.classList.remove('dragover');
  ocrAddFiles(e.dataTransfer.files);
});
ocrFileInput.addEventListener('change', (e) => {
  const files = [...e.target.files];
  ocrFileInput.value = '';
  if (files.length) ocrAddFiles(files);
});
ocrDewarp.addEventListener('change', () => savePrefs({ ocrDewarp: ocrDewarp.checked ? '1' : '0' }));
