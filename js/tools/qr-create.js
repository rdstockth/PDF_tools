// สร้าง QR Code
// ========== สร้าง QR Code ==========
const qr$ = (id) => document.getElementById('qr-' + id);
const qrType = qr$('type'),
  qrStage = qr$('stage'),
  qrView = qr$('view'),
  qrNote = qr$('note'),
  qrStatus = qr$('status'),
  qrSize = qr$('size'),
  qrEcc = qr$('ecc'),
  qrFormat = qr$('format'),
  qrLogoSize = qr$('logoSize'),
  qrLogoInput = qr$('logoInput'),
  qrTabBtn = document.querySelector('.tab-btn[data-tab="qr"]');
const QR_LIB = 'https://cdn.jsdelivr.net/npm/qr-code-styling@1.9.2/lib/qr-code-styling.js';
const QR_LEVELS = ['H', 'Q', 'M', 'L'],
  QR_MAX = 2953,
  QR_HINT = 'ลองสแกนด้วยมือถือก่อนพิมพ์หรือใช้งานจริง';
/* plan = QR ที่แสดงอยู่: { data, level, count: จำนวนช่องต่อด้าน, size: ขนาดภาพจริง } หรือ null */
const qrState = { ink: '#1c1a17', paper: '#ffffff', logo: null, plan: null, run: 0, timer: 0, dirty: false, eccBefore: null };

// ตัวสร้าง QR โหลดเมื่อเปิดเครื่องมือนี้ครั้งแรก
let qrLibWait = null;
function qrLib() {
  if (window.QRCodeStyling) return Promise.resolve();
  return (
    qrLibWait ||
    (qrLibWait = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = QR_LIB;
      s.onload = ok;
      s.onerror = () => {
        s.remove();
        qrLibWait = null;
        no(new Error('qr library'));
      };
      document.head.appendChild(s);
    }))
  );
}

// ---- ข้อมูลที่จะอยู่ใน QR ----
function qrData() {
  const v = (id) => qr$(id).value.trim();
  if (qrType.value === 'text') return v('text');
  if (qrType.value === 'wifi') {
    const name = v('ssid'),
      sec = qr$('security').value,
      esc = (s) => s.replace(/([\\;,:"])/g, '\\$1');
    return (
      name &&
      `WIFI:T:${sec};S:${esc(name)};${sec === 'nopass' ? '' : `P:${esc(qr$('password').value)};`}${qr$('hidden').checked ? 'H:true;' : ''};`
    );
  }
  if (qrType.value === 'tel') {
    const tel = v('phone').replace(/[^\d+]/g, ''),
      name = v('name')
        .replace(/\s+/g, ' ')
        .replace(/([\\;,])/g, '\\$1');
    return tel && (name ? `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nN:;${name};;;\nTEL;TYPE=CELL:${tel}\nEND:VCARD` : `tel:${tel}`);
  }
  const to = v('mailTo'),
    q = [
      ['subject', v('mailSubject')],
      ['body', v('mailBody')],
    ]
      .filter((p) => p[1])
      .map((p) => `${p[0]}=${encodeURIComponent(p[1])}`);
  return to && `mailto:${to}${q.length ? '?' + q.join('&') : ''}`;
}
// ไลบรารีเก็บตัวอักษรละ 1 ไบต์ จึงส่งเป็นไบต์ UTF-8 ให้ ภาษาไทยจะได้ไม่เพี้ยน
const qrBytes = (s) => {
  const b = new TextEncoder().encode(s);
  let out = '';
  for (let i = 0; i < b.length; i++) out += String.fromCharCode(b[i]);
  return out;
};

// ---- วาด ----
function qrOptions(type, size, plan) {
  const cell = Math.max(1, Math.floor(size / (plan.count + 8))),
    margin = Math.floor((size - cell * plan.count) / 2); // ขอบว่างรอบ QR อย่างน้อย 4 ช่องตามมาตรฐาน
  const o = {
    type,
    width: size,
    height: size,
    margin,
    data: plan.data,
    qrOptions: { errorCorrectionLevel: plan.level },
    dotsOptions: { color: qrState.ink, type: qr$('dot').value },
    cornersSquareOptions: { color: qrState.ink, type: qr$('eye').value },
    cornersDotOptions: { color: qrState.ink, type: qr$('pupil').value },
    backgroundOptions: { color: qrState.paper },
  };
  if (qrState.logo) {
    o.image = qrState.logo;
    o.imageOptions = { crossOrigin: 'anonymous', margin: Math.round((size * 6) / 320), imageSize: qrLogoSize.value / 100 };
  }
  return o;
}
// ถ้าข้อมูลยาวเกินระดับที่เลือก จะลดระดับการแก้ไขข้อผิดพลาดลงจนใส่ได้
function qrPlan(text) {
  const data = qrBytes(text);
  for (const level of QR_LEVELS.slice(QR_LEVELS.indexOf(qrEcc.value))) {
    try {
      const count = new QRCodeStyling({
        type: 'svg',
        width: 1000,
        height: 1000,
        data,
        qrOptions: { errorCorrectionLevel: level },
      })._qr.getModuleCount();
      return { data, level, count, size: Math.max(+qrSize.value, (count + 8) * 4) }; // เล็กกว่าช่องละ 4 พิกเซล มือถืออ่านไม่ติด
    } catch (e) {
      /* ยาวเกินระดับนี้ */
    }
  }
  return null;
}
function qrLight(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function qrNotes(text, plan) {
  const out = [],
    ink = qrLight(qrState.ink),
    paper = qrLight(qrState.paper);
  if (qrType.value === 'wifi' && qr$('security').value !== 'nopass' && !qr$('password').value) out.push('ยังไม่ได้ใส่รหัสผ่าน');
  if (ink > paper) out.push('สี QR สว่างกว่าพื้นหลัง เครื่องสแกนบางรุ่นอ่านไม่ได้');
  else if ((paper + 0.05) / (ink + 0.05) < 4) out.push('สี QR กับพื้นหลังใกล้กันเกินไป อาจสแกนยาก');
  if (plan.level !== qrEcc.value) out.push(`ข้อมูลยาว จึงลดการแก้ไขข้อผิดพลาดเป็นระดับ ${plan.level}`);
  if (qrState.logo && (plan.level === 'M' || plan.level === 'L')) out.push('โลโก้บังบางส่วนของ QR ควรใช้การแก้ไขข้อผิดพลาดระดับ Q หรือ H');
  if (plan.size > +qrSize.value) out.push(`ข้อมูลยาว จึงขยายภาพเป็น ${plan.size} px เพื่อให้สแกนได้`);
  return out;
}
function qrShowNotes(notes) {
  qrNote.innerHTML = notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('');
  qrNote.hidden = !notes.length;
}
function qrReady(plan) {
  qrState.plan = plan;
  qrState.dirty = false;
  qrStage.dataset.state = plan ? 'ready' : 'empty';
  if (!plan) qrView.replaceChildren();
  [qr$('downloadBtn'), qr$('copyBtn')].forEach((b) => {
    b.disabled = !plan;
  });
  qr$('sizeValue').textContent = `${plan ? plan.size : qrSize.value} px`;
}
async function qrRender() {
  clearTimeout(qrState.timer);
  qrState.dirty = true;
  const run = ++qrState.run,
    text = qrData(),
    bytes = new TextEncoder().encode(text).length;
  codeSync();
  const long = bytes > 1500;
  qr$('count').textContent = long ? `ยาว ${bytes.toLocaleString('en-US')} จากสูงสุด ${QR_MAX.toLocaleString('en-US')} ไบต์` : '';
  qr$('count').classList.toggle('over', bytes > QR_MAX);
  if (!text) {
    qrReady(null);
    qrShowNotes([]);
    qrStatus.textContent = 'พิมพ์ข้อมูลก่อน แล้ว QR Code จะขึ้นให้ทันที';
    return;
  }
  if (!window.QRCodeStyling) {
    qrStatus.textContent = 'กำลังโหลดตัวสร้าง QR Code...';
    try {
      await qrLib();
    } catch (e) {
      if (run === qrState.run) {
        qrReady(null);
        qrStatus.textContent = 'โหลดตัวสร้าง QR Code ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่';
      }
      return;
    }
    if (run !== qrState.run) return;
  }
  const plan = qrPlan(text);
  if (!plan) {
    qrReady(null);
    qrShowNotes(['ข้อมูลยาวเกินที่ QR Code เก็บได้ ย่อให้สั้นลง หรือใช้ลิงก์แทน']);
    qrStatus.textContent = 'ข้อมูลยาวเกินไป';
    return;
  }
  const box = document.createElement('div'),
    q = new QRCodeStyling(qrOptions('canvas', 1000, plan));
  q.append(box);
  try {
    await q._canvasDrawingPromise;
  } catch (e) {
    console.warn(e);
  }
  if (run !== qrState.run) return;
  qrView.replaceChildren(...box.childNodes);
  qrReady(plan);
  qrShowNotes(qrNotes(text, plan));
  qrStatus.textContent = QR_HINT;
}
function qrLater() {
  clearTimeout(qrState.timer);
  qrState.dirty = true;
  qrState.timer = setTimeout(qrRender, 180);
}
async function qrFile(ext) {
  if (qrState.dirty) await qrRender(); // กดทันทีหลังพิมพ์ ต้องได้ข้อมูลล่าสุด
  const { plan } = qrState;
  if (!plan) throw new Error('no data');
  const blob = await new QRCodeStyling(qrOptions(ext === 'svg' ? 'svg' : 'canvas', plan.size, plan)).getRawData(ext);
  return ext === 'svg' ? qrPlainSvg(await blob.text(), plan) : blob;
}
// SVG จากไลบรารีเป็นสีทึบที่ถูกตัดด้วย clip-path เวลาย่อขยายจะเห็นรอยต่อระหว่างจุด จึงเปลี่ยนเป็นรูปทรงจริงที่ซ้อนกันเล็กน้อย
function qrPlainSvg(text, plan) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'),
    NS = 'http://www.w3.org/2000/svg',
    seam = ((plan.size / (plan.count + 8)) * 0.1).toFixed(2);
  doc.querySelectorAll('[clip-path]').forEach((el) => {
    const clip = doc.getElementById((/#([^)'"]+)/.exec(el.getAttribute('clip-path')) || [])[1]);
    if (!clip) return;
    const g = doc.createElementNS(NS, 'g'),
      color = el.getAttribute('fill');
    g.setAttribute('fill', color);
    if (/dot-color/.test(clip.id) && !/corners/.test(clip.id) && qr$('dot').value !== 'dots') {
      g.setAttribute('stroke', color);
      g.setAttribute('stroke-width', seam);
    }
    g.append(...clip.childNodes);
    g.querySelectorAll('[clip-rule]').forEach((n) => {
      n.setAttribute('fill-rule', n.getAttribute('clip-rule'));
      n.removeAttribute('clip-rule');
    });
    el.replaceWith(g);
    clip.remove();
  });
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
}

// ---- สีและรูปแบบ: จำไว้ใช้ครั้งหน้า ----
function qrSave() {
  savePrefs({
    qr: {
      ink: qrState.ink,
      paper: qrState.paper,
      dot: qr$('dot').value,
      eye: qr$('eye').value,
      pupil: qr$('pupil').value,
      size: qrSize.value,
      ecc: qrState.eccBefore || qrEcc.value,
      format: qrFormat.value,
    },
  });
}
function qrRestore(p) {
  if (!p) return;
  ['ink', 'paper'].forEach((k) => {
    if (/^#[0-9a-f]{6}$/i.test(p[k])) qrState[k] = p[k];
  });
  ['dot', 'eye', 'pupil', 'ecc', 'format'].forEach((k) => {
    const s = qr$(k);
    if ([...s.options].some((o) => o.value === p[k])) s.value = p[k];
  });
  if (+p.size >= +qrSize.min && +p.size <= +qrSize.max) qrSize.value = p.size;
}
function qrColors() {
  document.querySelectorAll('#qr-tab [data-qr-color]').forEach((row) => {
    const value = qrState[row.dataset.qrColor];
    row.querySelectorAll('.ink').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === value)));
    row.querySelector('input').value = value;
  });
}
document.querySelectorAll('#qr-tab [data-qr-color]').forEach((row) => {
  const set = (value) => {
    qrState[row.dataset.qrColor] = value;
    qrColors();
    qrSave();
    qrLater();
  };
  row.addEventListener('click', (e) => {
    const b = e.target.closest('.ink');
    if (b) set(b.dataset.color);
  });
  row.querySelector('input').addEventListener('input', (e) => set(e.target.value));
});
['dot', 'eye', 'pupil'].forEach((k) =>
  qr$(k).addEventListener('change', () => {
    qrSave();
    qrRender();
  }),
);
qrFormat.addEventListener('change', qrSave);
qrEcc.addEventListener('change', () => {
  qrState.eccBefore = null;
  qrSave();
  qrRender();
});
qrSize.addEventListener('input', () => {
  qr$('sizeValue').textContent = `${qrSize.value} px`;
  qrSave();
  qrLater();
});

// ---- เนื้อหา ----
function qrPanes() {
  document.querySelectorAll('#qr-tab [data-pane]').forEach((p) => {
    p.hidden = p.dataset.pane !== qrType.value;
  });
  qr$('passwordField').hidden = qr$('security').value === 'nopass';
}
qrType.addEventListener('change', () => {
  qrPanes();
  qrRender();
});
qr$('security').addEventListener('change', qrPanes);
qr$('form').addEventListener('input', (e) => {
  if (e.target !== qrType) qrLater();
});
qr$('clearBtn').addEventListener('click', async () => {
  if (qrReading()) {
    if (
      codeState.list.length > 1 &&
      !(await showConfirm({ title: 'ล้างผลที่อ่าน', message: `ต้องการล้าง ${codeState.list.length} รายการใช่หรือไม่`, okLabel: 'ล้าง' }))
    )
      return;
    codeClear();
    return;
  }
  qr$('form')
    .querySelectorAll('input:not([type=checkbox]), textarea')
    .forEach((i) => {
      i.value = '';
    });
  qr$('hidden').checked = false;
  qrLogoClear();
  qrRender();
});

// ---- โลโก้ ----
async function qrLogoFrom(file) {
  const url = URL.createObjectURL(file),
    img = new Image();
  try {
    img.src = url;
    await img.decode();
    if (file.type === 'image/svg+xml')
      return await new Promise((ok, no) => {
        const r = new FileReader();
        r.onload = () => ok(r.result);
        r.onerror = no;
        r.readAsDataURL(file);
      });
    const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight)),
      c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function qrSetLogo(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) {
    showToast('ใช้ได้เฉพาะไฟล์รูปภาพ', 'error', 4200);
    return;
  }
  try {
    qrState.logo = await qrLogoFrom(file);
  } catch (e) {
    showToast('เปิดรูปนี้ไม่ได้ ลองใช้ไฟล์ PNG หรือ JPG', 'error', 4200);
    return;
  }
  qr$('logoThumb').src = qrState.logo;
  qr$('logoRow').dataset.on = '1';
  qr$('logoSizeField').hidden = false;
  if (qrEcc.value === 'L' || qrEcc.value === 'M') {
    qrState.eccBefore = qrEcc.value;
    qrEcc.value = 'H';
  }
  qrRender();
}
function qrLogoClear() {
  qrState.logo = null;
  qrLogoInput.value = '';
  qr$('logoThumb').removeAttribute('src');
  qr$('logoRow').dataset.on = '0';
  qr$('logoSizeField').hidden = true;
  if (qrState.eccBefore) {
    qrEcc.value = qrState.eccBefore;
    qrState.eccBefore = null;
  }
}
qrLogoInput.addEventListener('change', () => {
  qrSetLogo(qrLogoInput.files[0]);
  qrLogoInput.value = '';
});
qr$('logoClear').addEventListener('click', () => {
  qrLogoClear();
  qrRender();
});
qrLogoSize.addEventListener('input', () => {
  qr$('logoSizeValue').textContent = `${qrLogoSize.value}%`;
  qrLater();
});

// ---- ดาวน์โหลด คัดลอก ----
qr$('downloadBtn').addEventListener('click', async () => {
  const ext = qrFormat.value;
  try {
    ocrDownload(await qrFile(ext), `qrcode.${ext === 'jpeg' ? 'jpg' : ext}`);
  } catch (e) {
    console.error(e);
    showToast('บันทึกรูปไม่สำเร็จ ลองใหม่อีกครั้ง', 'error', 4200);
  }
});
qr$('copyBtn').addEventListener('click', async () => {
  // ส่งเป็น Promise ให้ ClipboardItem ตั้งแต่ตอนกด ไม่อย่างนั้น Safari ไม่ยอมให้คัดลอก
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': qrFile('png') })]);
    showToast('คัดลอกรูป QR Code แล้ว', 'success');
  } catch (e) {
    console.warn(e);
    showToast('เบราว์เซอร์นี้คัดลอกรูปไม่ได้ ใช้ปุ่มดาวน์โหลดแทน', 'error', 4200);
  }
});
