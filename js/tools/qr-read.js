// อ่าน QR Code และบาร์โค้ด
/* อ่าน QR และบาร์โค้ด: shots = ภาพที่ใส่มา, list = ค่าที่อ่านได้ (ไม่ซ้ำ) เลข n ของรายการตรงกับเลขบนภาพ */
const qrTab = document.getElementById('qr-tab'),
  qrMode = qr$('mode'),
  codeList = qr$('list'),
  codeShots = qr$('shots'),
  codeStatus = qr$('readStatus'),
  codeCam = qr$('camera'),
  codeVideo = qr$('video'),
  codeMarks = qr$('marks');
const CODE_LIB = 'https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist/',
  CODE_SIDE = 4096,
  CODE_PIXELS = 16e6;
const CODE_NAMES = {
  QRCode: 'QR Code',
  MicroQRCode: 'Micro QR',
  RMQRCode: 'rMQR',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCA: 'UPC-A',
  UPCE: 'UPC-E',
  Code128: 'Code 128',
  Code39: 'Code 39',
  Code39Std: 'Code 39',
  Code39Ext: 'Code 39',
  Code93: 'Code 93',
  DataMatrix: 'Data Matrix',
  MicroPDF417: 'Micro PDF417',
  ITF14: 'ITF-14',
  AztecCode: 'Aztec',
};
const codeState = { shots: [], list: [], busy: false, run: 0, worker: null, jobs: new Map(), next: 1, cam: null, missed: 0 };
const qrReading = () => qrMode.value === 'read';

// ---- ตัวอ่านทำงานเบื้องหลัง โหลดเมื่อเปิดโหมดอ่านครั้งแรก ----
function codeWorker() {
  if (codeState.worker) return codeState.worker;
  const url = URL.createObjectURL(
    new Blob(
      [
        `importScripts('${CODE_LIB}iife/reader/index.js');
const CodeReader = (${createCodeReader})();
const ready = ZXingWASM.prepareZXingModule({ overrides: { locateFile: (f, d) => (f.endsWith('.wasm') ? '${CODE_LIB}reader/' + f : d + f) }, fireImmediately: true });
ready.catch(() => {});
self.onmessage = async ({ data }) => { try { await ready; self.postMessage({ id: data.id, r: data.im ? await CodeReader.read(ZXingWASM, data.im, data.how) : null }); } catch (e) { self.postMessage({ id: data.id, error: String(e && e.message || e), dead: !data.im }); } };`,
      ],
      { type: 'text/javascript' },
    ),
  );
  const w = new Worker(url);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  const fail = (message) => {
    if (codeState.worker === w) codeState.worker = null;
    w.terminate();
    const jobs = [...codeState.jobs.values()];
    codeState.jobs.clear();
    jobs.forEach((j) => j.no(new Error(message)));
  };
  w.onmessage = ({ data }) => {
    const j = codeState.jobs.get(data.id);
    codeState.jobs.delete(data.id);
    if (data.dead) {
      j?.no(new Error('code library'));
      fail('code library');
    } else if (data.error) j?.no(new Error(data.error));
    else j?.ok(data.r);
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    fail('code library');
  };
  return (codeState.worker = w);
}
function codeJob(im, how) {
  return new Promise((ok, no) => {
    const id = codeState.next++;
    codeState.jobs.set(id, { ok, no });
    try {
      codeWorker().postMessage({ id, im, how }, im ? [im.data.buffer] : []);
    } catch (e) {
      codeState.jobs.delete(id);
      no(e);
    }
  });
}
const codePixels = (c) => {
  const { data, width, height } = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  return { data, width, height };
};

// ---- ความหมายของข้อมูล ----
function codePay(text) {
  // QR รับเงินมาตรฐาน EMV (พร้อมเพย์)
  if (!/^000201/.test(text) || !/6304[0-9A-F]{4}$/i.test(text)) return null;
  // รหัสตรวจสอบคิดจากไบต์ UTF-8 ชื่อผู้รับที่เป็นภาษาไทยจึงตรงด้วย
  const bytes = qrBytes(text);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length - 4; i++) {
    crc ^= bytes.charCodeAt(i) << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  if (crc !== parseInt(text.slice(-4), 16)) return null;
  const tlv = (s) => {
    const o = {};
    for (let i = 0; i + 4 <= s.length;) {
      const n = +s.slice(i + 2, i + 4);
      if (!Number.isFinite(n) || i + 4 + n > s.length) return null;
      o[s.slice(i, i + 2)] = s.slice(i + 4, i + 4 + n);
      i += 4 + n;
    }
    return o;
  };
  const t = tlv(text);
  if (!t) return null;
  const me = tlv(t['29'] || '') || {},
    bill = tlv(t['30'] || '') || {},
    rows = [],
    thai = me['00'] === 'A000000677010111' || bill['00'] === 'A000000677010112';
  if (t['59']) rows.push(['ชื่อผู้รับ', t['59']]);
  if (me['01']) rows.push(['หมายเลขโทรศัพท์', me['01'].replace(/^0066/, '0')]);
  if (me['02']) rows.push(['เลขประจำตัว', me['02']]);
  if (me['03']) rows.push(['e-Wallet', me['03']]);
  if (bill['01']) rows.push(['รหัสผู้รับ', bill['01']]);
  if (bill['02']) rows.push(['อ้างอิง 1', bill['02']]);
  if (bill['03']) rows.push(['อ้างอิง 2', bill['03']]);
  if (t['54']) rows.push(['จำนวนเงิน', t['54'] + (t['53'] === '764' ? ' ฿' : '')]);
  return { kind: thai ? 'QR พร้อมเพย์' : 'QR รับเงิน', rows };
}
function codeMeaning(text) {
  const plain = (s) => s.replace(/\\(.)/g, '$1'),
    parts = (s) => plain(s.replace(/\\.|;+/g, (t) => (t[0] === '\\' ? t : ' '))).trim(); // ; ที่คั่นส่วนเป็นเว้นวรรค ส่วน \; เป็นตัวอักษรจริง
  let m;
  if (/^(https?:\/\/|www\.)[^\s]+$/i.test(text)) {
    try {
      const u = new URL(/^www\./i.test(text) ? 'https://' + text : text);
      return { link: [u.href, 'เปิดลิงก์'] };
    } catch (e) {
      return {};
    }
  }
  if (/^WIFI:/i.test(text)) {
    const f = {};
    for (const x of text.slice(5).matchAll(/([A-Z]+):((?:\\.|[^;\\])*)(?:;|$)/gi)) f[x[1].toUpperCase()] = plain(x[2]);
    if (f.S)
      return {
        kind: 'Wi-Fi',
        rows: [['ชื่อ Wi-Fi', f.S], ...(f.P ? [['รหัสผ่าน', f.P]] : []), ['การเข้ารหัส', !f.T || /^nopass$/i.test(f.T) ? 'ไม่มีรหัสผ่าน' : f.T]],
        copy: f.P && [f.P, 'คัดลอกรหัสผ่าน'],
      };
  }
  if ((m = /^tel:([\d+*#() .,-]+)$/i.exec(text)))
    return {
      kind: 'โทรศัพท์',
      rows: [['หมายเลขโทรศัพท์', m[1]]],
      copy: [m[1], 'คัดลอก'],
      link: ['tel:' + m[1].replace(/[^\d+*#,]/g, '').replace(/#/g, '%23'), 'โทร'], // # ที่ไม่แปลง โทรศัพท์จะไม่ได้รับ
    };
  if ((m = /^mailto:([^?\s]+)(?:\?(.*))?$/i.exec(text))) {
    const q = new URLSearchParams(m[2] || ''),
      rows = [['อีเมลผู้รับ', m[1]]];
    if (q.get('subject')) rows.push(['หัวข้อ', q.get('subject')]);
    if (q.get('body')) rows.push(['เนื้อความ', q.get('body')]);
    return { kind: 'อีเมล', rows, link: [text, 'เขียนอีเมล'] };
  }
  if (/^(BEGIN:VCARD|MECARD:)/i.test(text)) {
    const card = /^MECARD/i.test(text),
      rows = [],
      sep = card ? ';' : '\n',
      lines = (card ? text.slice(7).replace(/([^\\]);/g, '$1\n') : text.replace(/\r/g, '')).split('\n');
    for (const [tag, name] of [
      [card ? 'N' : 'FN', 'ชื่อ'],
      ['ORG', 'บริษัท'],
      ['TEL', 'หมายเลขโทรศัพท์'],
      ['EMAIL', 'อีเมล'],
    ])
      for (const l of lines) {
        const x = new RegExp(`^${tag}(?:;[^:]*)?:(.+)$`, 'i').exec(l);
        if (x) rows.push([name, parts(x[1])]);
      }
    if (rows.length) return { kind: 'รายชื่อติดต่อ', rows };
  }
  const pay = codePay(text);
  if (pay) return pay;
  return {};
}

// ---- หน้าจอ ----
function codeSync() {
  const reading = qrReading(),
    any = codeState.shots.length || codeState.list.length || codeState.busy || codeState.cam;
  qrTab.dataset.mode = qrMode.value;
  qrTab.dataset.loaded = reading && !any ? '0' : '1';
  qr$('clearBtn').hidden = reading ? !any : !qrFilled() && !qrState.logo;
  qrTabBtn.classList.toggle('has-file', !!(codeState.list.length || qrData()));
  qr$('copyAllBtn').disabled = !codeState.list.length;
  qr$('cameraBtn').hidden = !!codeState.cam;
}
function codeSummary() {
  const n = codeState.list.length;
  codeStatus.textContent = codeState.cam
    ? n
      ? `พบ ${n} รายการ`
      : 'ส่องกล้องไปที่ QR หรือบาร์โค้ด'
    : n
      ? `พบ ${n} รายการ` + (codeState.missed ? ` • อีก ${codeState.missed} ภาพไม่พบโค้ด` : '')
      : codeState.shots.length
        ? 'ไม่พบ QR หรือบาร์โค้ด'
        : '';
}
function codeItemHtml(c) {
  const m = codeMeaning(c.text),
    copy = m.copy || [c.text, 'คัดลอก'];
  const body = m.rows
    ? `<dl>${m.rows.map(([k, v]) => `<dt>${k}</dt><dd${v === 'ไม่มีรหัสผ่าน' ? '' : ' data-i18n-ignore'}>${escapeHtml(v)}</dd>`).join('')}</dl>`
    : `<div class="code-text" data-i18n-ignore>${escapeHtml(c.text)}</div>`;
  return `<article class="code-item" data-n="${c.n}"><header><span class="flag">${c.n}</span><strong>${m.kind || escapeHtml(CODE_NAMES[c.format] || c.format)}</strong><small${c.from === 'กล้อง' ? '' : ' data-i18n-ignore'}>${escapeHtml(c.from)}</small></header>${body}${c.sure ? '' : '<p class="code-doubt">ภาพไม่ชัด เทียบกับเลขใต้แท่งก่อนใช้</p>'}<div class="chip-row"><button type="button" class="chip" data-copy="${escapeAttr(copy[0])}">${ic('copy')}${copy[1]}</button>${m.link ? `<a class="chip" href="${escapeAttr(m.link[0])}" target="_blank" rel="noopener noreferrer" data-pdf-preview-bypass="1">${ic('external-link')}${m.link[1]}</a>` : ''}</div></article>`;
}
function codeAdd(r, from) {
  // คืนเลขของรายการ ค่าที่ซ้ำใช้เลขเดิม
  let c = codeState.list.find((x) => x.text === r.text && x.format === r.format);
  if (c) {
    if (r.sure && !c.sure) {
      c.sure = true;
      codeList.querySelector(`[data-n="${c.n}"] .code-doubt`)?.remove();
    }
    return c;
  }
  c = { n: codeState.list.length + 1, text: r.text, format: r.format, sure: r.sure, from };
  codeState.list.push(c);
  codeList.insertAdjacentHTML('beforeend', codeItemHtml(c));
  return c;
}
const codeOutline = (codes, w, h) =>
  codes
    .map(({ n, at }) => {
      // บาร์โค้ดแท่งได้มาเป็นเส้นเดียว ขยายให้เห็นเป็นแถบ
      let q = at.map((p) => [p[0] * w, p[1] * h]);
      const L = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) || 1,
        T = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]),
        need = Math.max(0, L * 0.12 - T) / 2,
        nx = (-(q[1][1] - q[0][1]) / L) * need,
        ny = ((q[1][0] - q[0][0]) / L) * need;
      q = [
        [q[0][0] - nx, q[0][1] - ny],
        [q[1][0] - nx, q[1][1] - ny],
        [q[2][0] + nx, q[2][1] + ny],
        [q[3][0] + nx, q[3][1] + ny],
      ];
      const s = Math.max(w, h) / 40,
        x = Math.min(...q.map((p) => p[0])),
        y = Math.min(...q.map((p) => p[1]));
      return `<polygon points="${q.map((p) => p.map((v) => v.toFixed(1)).join()).join(' ')}"/>${n ? `<g transform="translate(${Math.max(s, x).toFixed(1)} ${Math.max(s, y).toFixed(1)})"><circle r="${s.toFixed(1)}"/><text y="${(s * 0.36).toFixed(1)}" font-size="${s.toFixed(1)}">${n}</text></g>` : ''}`;
    })
    .join('');
function codeShot(canvas, name, codes) {
  const k = Math.min(1, 1100 / Math.max(canvas.width, canvas.height)),
    c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(canvas.width * k));
  c.height = Math.max(1, Math.round(canvas.height * k));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, 0, 0, c.width, c.height);
  const f = document.createElement('figure');
  f.className = 'code-shot';
  f.innerHTML = `<div class="code-photo" style="--ar:${(c.width / c.height).toFixed(4)}"><svg viewBox="0 0 ${c.width} ${c.height}" aria-hidden="true">${codeOutline(codes, c.width, c.height)}</svg></div><figcaption><span data-i18n-ignore>${escapeHtml(name)}</span>${codes.length ? '' : '<b>ไม่พบโค้ดในภาพนี้</b>'}</figcaption>`;
  f.firstChild.prepend(c);
  codeShots.appendChild(f);
  codeState.shots.push(f);
  codeShots.classList.toggle('lots', codeState.shots.length > 1);
}

// ---- อ่านจากไฟล์ ----
async function codeRead(canvas, name, how) {
  const run = codeState.run,
    r = await codeJob(codePixels(canvas), how);
  const row = (v) => Math.round((v.at[0][1] + v.at[2][1]) / 0.12); // เรียงเลขจากบนลงล่าง ซ้ายไปขวา
  return run === codeState.run
    ? r.sort((p, q) => row(p) - row(q) || p.at[0][0] - q.at[0][0]).map((v) => ({ n: codeAdd(v, name).n, at: v.at }))
    : [];
}
async function codeFiles(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => isPdfFile(f) || /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name),
  );
  if (!files.length) {
    if (fileList && fileList.length) setLoadError('qr', 'ใช้ได้เฉพาะรูปภาพและ PDF');
    return;
  }
  if (codeState.busy) {
    showToast('รออ่านไฟล์ก่อนหน้าให้เสร็จก่อน');
    return;
  }
  codeStop();
  setLoadError('qr', '');
  const run = codeState.run,
    live = () => run === codeState.run;
  codeState.busy = true;
  codeSync();
  const say = (t) => {
    codeStatus.textContent = t;
  };
  let broken = null;
  try {
    for (let i = 0; i < files.length && live(); i++) {
      const f = files[i],
        of = files.length > 1 ? ` ${i + 1}/${files.length}` : '';
      say(`กำลังอ่านไฟล์${of}...`);
      let pdf = null;
      try {
        if (isPdfFile(f)) {
          pdf = await pdfOpen(await f.arrayBuffer());
          let seen = 0,
            first = null;
          for (let p = 1; p <= pdf.numPages && live(); p++) {
            if (pdf.numPages > 1) say(`กำลังอ่านหน้า ${p}/${pdf.numPages}...`);
            const page = await pdf.getPage(p),
              v1 = page.getViewport({ scale: 1 }),
              k = Math.min(240 / 72, CODE_SIDE / Math.max(v1.width, v1.height), Math.sqrt(CODE_PIXELS / (v1.width * v1.height))),
              v = page.getViewport({ scale: k }),
              c = document.createElement('canvas');
            c.width = Math.round(v.width);
            c.height = Math.round(v.height);
            await page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: v }).promise;
            const name = pdf.numPages > 1 ? `${f.name} • ${p}` : f.name,
              codes = await codeRead(c, name, { light: pdf.numPages > 3 });
            if (!live()) return;
            if (codes.length) {
              codeShot(c, name, codes);
              seen++;
            } else if (p === 1) {
              first = document.createElement('canvas');
              first.width = Math.round(c.width / 3);
              first.height = Math.round(c.height / 3);
              first.getContext('2d').drawImage(c, 0, 0, first.width, first.height);
            }
            c.width = c.height = 0;
            page.cleanup();
            codeSync();
          }
          if (live() && !seen && first) {
            codeShot(first, f.name, []);
            codeState.missed++;
          }
        } else {
          const url = URL.createObjectURL(f);
          let img;
          try {
            img = await scanLoadImage(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          const c = scanDraw(img, CODE_SIDE, CODE_PIXELS),
            codes = await codeRead(c, f.name, {});
          if (!live()) return;
          codeShot(c, f.name, codes);
          if (!codes.length) codeState.missed++;
          c.width = c.height = 0;
        }
      } catch (e) {
        if (!live()) return;
        if (e.message === 'code library') throw e;
        console.warn(e);
        broken = isPdfFile(f) ? loadErrorText(e) : 'เปิดภาพนี้ไม่ได้ ลองใช้ไฟล์ JPG หรือ PNG';
      } finally {
        pdfClose(pdf); // หยุดกลางคันก็ปิดด้วย
      }
      codeSync();
    }
    if (!live()) return;
    codeState.busy = false;
    codeSync();
    codeSummary();
    if (broken) setLoadError('qr', broken);
    else if (!codeState.list.length) showToast('ไม่พบโค้ด ลองถ่ายให้ชัด ใกล้ขึ้น และไม่มีแสงสะท้อน', 'info', 5200);
  } catch (e) {
    if (!live()) return;
    console.error(e);
    codeState.busy = false;
    codeSync();
    codeStatus.textContent = 'โหลดตัวอ่านโค้ดไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่';
    setLoadError('qr', 'โหลดตัวอ่านโค้ดไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่');
  }
}

// ---- กล้องสด ----
function codeStop() {
  const cam = codeState.cam;
  if (!cam) return;
  codeState.cam = null;
  cam.stream.getTracks().forEach((t) => t.stop());
  codeVideo.srcObject = null;
  codeCam.hidden = true;
  codeMarks.innerHTML = '';
  codeSync();
  codeSummary();
}
async function codeStart(deviceId) {
  if (!navigator.mediaDevices?.getUserMedia) {
    qr$('cameraInput').click();
    return;
  } // เปิดกล้องสดได้เฉพาะหน้า https ที่เหลือให้ถ่ายรูปแทน
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: Object.assign(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }, size),
    });
  } catch (e) {
    console.warn(e);
    setLoadError(
      'qr',
      e.name === 'NotAllowedError' || e.name === 'SecurityError'
        ? 'ยังไม่ได้อนุญาตให้ใช้กล้อง เปิดสิทธิ์กล้องในเบราว์เซอร์ หรือถ่ายรูปแล้วเลือกรูปแทน'
        : e.name === 'NotFoundError' || e.name === 'OverconstrainedError'
          ? 'ไม่พบกล้องในเครื่องนี้ เลือกรูปแทนได้'
          : 'เปิดกล้องไม่ได้ อาจมีโปรแกรมอื่นใช้อยู่',
    );
    return;
  }
  if (!qrReading() || !qrTab.classList.contains('active')) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }
  codeStop();
  setLoadError('qr', '');
  const cam = (codeState.cam = { stream, seen: new Map(), id: stream.getVideoTracks()[0].getSettings?.().deviceId });
  stream.getVideoTracks()[0].addEventListener('ended', () => {
    if (codeState.cam === cam) codeStop();
  });
  codeCam.hidden = false;
  qr$('last').hidden = true;
  codeSync();
  codeSummary();
  codeVideo.srcObject = stream;
  try {
    await codeVideo.play();
  } catch (e) {
    console.warn(e);
  }
  navigator.mediaDevices
    .enumerateDevices?.()
    .then((d) => {
      const list = d.filter((x) => x.kind === 'videoinput');
      cam.others = list.map((x) => x.deviceId);
      qr$('switchBtn').hidden = list.length < 2;
    })
    .catch(() => {});
  const c = document.createElement('canvas'),
    x = c.getContext('2d', { willReadFrequently: true });
  while (codeState.cam === cam) {
    const W = codeVideo.videoWidth,
      H = codeVideo.videoHeight;
    if (W && !document.hidden) {
      codeCam.style.setProperty('--ar', (W / H).toFixed(4));
      const k = Math.min(1, 1280 / Math.max(W, H));
      c.width = Math.round(W * k);
      c.height = Math.round(H * k);
      x.drawImage(codeVideo, 0, 0, c.width, c.height);
      let r = [];
      try {
        r = await codeJob(codePixels(c), { fast: true });
      } catch (e) {
        if (codeState.cam !== cam) return;
        if (e.message === 'code library') {
          codeStop();
          setLoadError('qr', 'โหลดตัวอ่านโค้ดไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่');
          return;
        }
      }
      if (codeState.cam !== cam) return;
      codeSeen(cam, r, c.width, c.height);
    }
    await new Promise((ok) => setTimeout(ok, 70));
  }
}
function codeSeen(cam, found, w, h) {
  const show = [];
  for (const r of found) {
    const key = r.format + '|' + r.text,
      times = (cam.seen.get(key) || 0) + 1;
    cam.seen.set(key, times);
    if (!r.sure && times < 3) continue; // แท่งบาร์โค้ดต้องได้ค่าเดิมหลายเฟรมก่อนเชื่อ
    const before = codeState.list.length,
      c = codeAdd(Object.assign(r, { sure: true }), 'กล้อง');
    show.push({ n: c.n, at: r.at });
    if (codeState.list.length > before || cam.last !== c.n) {
      cam.last = c.n;
      const m = codeMeaning(c.text);
      qr$('last').hidden = false;
      qr$('lastText').textContent = m.rows ? m.rows[0][1] : c.text;
    }
    if (codeState.list.length > before) {
      navigator.vibrate?.(60);
      codeSync();
      codeSummary();
    }
  }
  if (show.length || Date.now() - (cam.at || 0) > 500) {
    codeMarks.setAttribute('viewBox', `0 0 ${w} ${h}`);
    codeMarks.innerHTML = codeOutline(show, w, h);
    if (show.length) cam.at = Date.now();
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) codeStop();
});

// ---- ปุ่ม ----
async function codeCopy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  showToast('คัดลอกแล้ว', 'success');
}
codeList.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) codeCopy(b.dataset.copy);
});
qr$('copyAllBtn').addEventListener('click', () => codeCopy(codeState.list.map((c) => c.text).join('\n')));
qr$('cameraBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  codeStart();
});
qr$('stopBtn').addEventListener('click', codeStop);
qr$('switchBtn').addEventListener('click', () => {
  const c = codeState.cam;
  if (!c?.others) return;
  codeStart(c.others[(c.others.indexOf(c.id) + 1) % c.others.length]);
});
qr$('last').addEventListener('click', () => {
  const i = codeList.querySelector(`[data-n="${codeState.cam?.last}"]`);
  if (i) i.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
['fileInput', 'cameraInput'].forEach((id) =>
  qr$(id).addEventListener('change', (e) => {
    codeFiles([...e.target.files]);
    e.target.value = '';
  }),
);
const qrDrop = qr$('dropZone');
qrDrop.addEventListener('dragover', (e) => {
  e.preventDefault();
  qrDrop.classList.add('dragover');
});
qrDrop.addEventListener('dragleave', () => qrDrop.classList.remove('dragover'));
qrDrop.addEventListener('drop', (e) => {
  e.preventDefault();
  qrDrop.classList.remove('dragover');
  codeFiles(e.dataTransfer.files);
});
function codeClear() {
  codeState.run++;
  codeState.busy = false;
  codeStop();
  codeState.shots = [];
  codeState.list = [];
  codeState.missed = 0;
  codeShots.replaceChildren();
  codeShots.classList.remove('lots');
  codeList.replaceChildren();
  codeStatus.textContent = '';
  setLoadError('qr', '');
  codeSync();
}
function qrOpen() {
  if (qrReading()) codeJob(null).catch(() => {});
  else qrLib().catch(() => {});
} // เตรียมไลบรารีของโหมดที่เปิดอยู่
qrMode.addEventListener('change', () => {
  codeStop();
  savePrefs({ qrMode: qrMode.value });
  codeSync();
  qrOpen();
  window.scrollTo(0, 0);
});
function qrGo(mode) {
  if (qrMode.value !== mode) {
    qrMode.value = mode;
    qrMode.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
