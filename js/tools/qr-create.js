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
  qrFrameSet = qr$('frameSet'),
  qrFrameGrid = qr$('frames'),
  qrFrameText = qr$('frameText'),
  qrTabBtn = document.querySelector('.tab-btn[data-tab="qr"]');
const QR_LIB = 'https://cdn.jsdelivr.net/npm/qr-code-styling@1.9.2/lib/qr-code-styling.js';
const QR_LEVELS = ['H', 'Q', 'M', 'L'],
  QR_HINT = 'ลองสแกนด้วยมือถือก่อนพิมพ์หรือใช้งานจริง';
/* plan = QR ที่แสดงอยู่: { data, level, count: จำนวนช่องต่อด้าน, size: ขนาดภาพจริง } หรือ null */
const qrState = {
  ink: '#1c1a17',
  paper: '#ffffff',
  logo: null,
  frame: null, // กรอบที่เลือกจาก QR_FRAMES หรือ null
  frameInks: {}, // สีที่เลือกไว้ของแต่ละกรอบ
  plan: null,
  run: 0,
  timer: 0,
  dirty: false,
  eccBefore: null,
};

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
// เบอร์ที่กดโทรได้จริง เบอร์ต่อคั่นด้วยจุลภาค โทรศัพท์จะเว้นจังหวะแล้วกดต่อให้ ใส่มาหลายเบอร์ใช้เบอร์แรก
// +66 (0)2 ต้องตัดศูนย์ในวงเล็บออก และเลขไทยจากหนังสือราชการใช้ได้
function qrPhone(input) {
  const text = input.replace(/[๐-๙]/g, (d) => d.charCodeAt(0) - 0xe50),
    [, main = '', rest = ''] = /^(.*?\d.*?)((?:ต่อ|หรือ|ext|x|[#,;/]).*)?$/i.exec(text) || [],
    more = /^(?:ต่อ|ext|x|[#,])\D*(\d{1,6})(?!\d|[ -]\d)/i.exec(rest);
  return main.replace(/(\+\d+)[\s-]*\(0\)/, '$1').replace(/[^\d+]/g, '') + (more ? ',' + more[1] : '');
}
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
    const tel = qrPhone(v('phone')),
      name = v('name')
        .replace(/\s+/g, ' ')
        .replace(/([\\;,])/g, '\\$1');
    return tel && (name ? `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nN:;${name};;;\nTEL;TYPE=CELL:${tel}\nEND:VCARD` : `tel:${tel}`);
  }
  const to = v('mailTo').replace(/\s+/g, ''),
    q = [
      ['subject', v('mailSubject')],
      ['body', v('mailBody')],
    ]
      .filter((p) => p[1])
      .map((p) => `${p[0]}=${encodeURIComponent(p[1])}`);
  return to && `mailto:${to}${q.length ? '?' + q.join('&') : ''}`;
}
// มีช่องไหนกรอกไว้บ้าง ถึงยังสร้าง QR ไม่ได้ก็ล้างได้
const qrFilled = () =>
  qr$('hidden').checked || [...qr$('form').querySelectorAll('input:not([type=checkbox]), textarea')].some((i) => i.value);
// จำนวนไบต์สูงสุดที่ QR หนึ่งอันเก็บได้ ตัวเลขล้วนหรือตัวพิมพ์ใหญ่ล้วนเก็บได้มากกว่า
const qrMax = (s) => (/^\d*$/.test(s) ? 7089 : /^[0-9A-Z $%*+\-./:]*$/.test(s) ? 4296 : 2953);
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
  const outer = plan && qrLayout(plan.size);
  qr$('sizeValue').textContent = outer ? `${outer.width} × ${outer.height} px` : `${plan ? plan.size : qrSize.value} px`;
}
async function qrRender() {
  clearTimeout(qrState.timer);
  qrState.dirty = true;
  const run = ++qrState.run,
    text = qrData(),
    bytes = new TextEncoder().encode(text).length,
    max = qrMax(text);
  codeSync();
  qr$('count').textContent = bytes > max / 2 ? `ยาว ${bytes.toLocaleString('en-US')} จากสูงสุด ${max.toLocaleString('en-US')} ไบต์` : '';
  qr$('count').classList.toggle('over', bytes > max);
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
  const canvas = await qrCanvas(qrState.frame ? 800 : 1000, plan);
  if (run !== qrState.run) return;
  qrView.replaceChildren(canvas);
  qrView.classList.toggle('framed', !!qrState.frame);
  qrView.style.setProperty('--ar', (canvas.width / canvas.height).toFixed(4));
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
  if (ext === 'svg') {
    const blob = await new QRCodeStyling(qrOptions('svg', plan.size, plan)).getRawData('svg');
    return new Blob([await qrFrameSvg(qrPlainSvg(await blob.text(), plan), plan.size)], { type: 'image/svg+xml' });
  }
  const canvas = await qrCanvas(plan.size, plan, ext === 'jpeg');
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), `image/${ext}`, 0.95));
}
// ภาพ QR พร้อมกรอบ (ถ้าเลือก) solid = พื้นทึบสำหรับ JPG ที่เก็บความโปร่งใสไม่ได้
async function qrCanvas(size, plan, solid) {
  const box = document.createElement('div'),
    q = new QRCodeStyling(qrOptions('canvas', size, plan));
  q.append(box);
  try {
    await q._canvasDrawingPromise;
  } catch (e) {
    console.warn(e);
  }
  const code = box.querySelector('canvas'),
    layout = qrLayout(size);
  if (!layout) return code;
  const { width, height, left, top, text } = layout,
    out = document.createElement('canvas'),
    x = out.getContext('2d'),
    art = new Image();
  out.width = width;
  out.height = height;
  if (solid) {
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, width, height);
  }
  art.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(layout.svg(''));
  await art.decode();
  x.drawImage(art, 0, 0, width, height);
  if (text) {
    await qrFontReady(text);
    const fit = qrFitText(text);
    x.font = fit.font;
    x.fillStyle = text.fill;
    if (fit.gap) {
      x.textAlign = 'left';
      let at = text.x - fit.width / 2;
      for (const ch of text.value) {
        x.fillText(ch, at, fit.base);
        at += x.measureText(ch).width + fit.gap;
      }
    } else {
      x.textAlign = 'center';
      x.fillText(text.value, text.x, fit.base);
    }
  }
  x.drawImage(code, left, top); // QR อยู่บนสุดเสมอ กรอบบังไม่ได้
  return out;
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
  return new XMLSerializer().serializeToString(doc);
}

// ---- กรอบตกแต่ง (ลวดลายอยู่ใน qr-frames.js) ----
// ฟอนต์ของข้อความบนกรอบ ตัวฟอนต์อยู่ใน js/data/qr-fonts.js ไม่ต้องโหลดจากอินเทอร์เน็ต
const QR_FACES = {
  cute: { family: 'Kodchasan', weight: 700, rest: "'Anuphan', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif" },
  serif: { family: 'Trirong', weight: 600, rest: "'Noto Serif Thai', Georgia, serif" },
};
const QR_FONT_RANGES = {
  thai: 'U+0E01-0E5B, U+200C-200D, U+25CC',
  latin: 'U+0000-00FF, U+2000-206F, U+20AC, U+2122, U+2212, U+FEFF, U+FFFD',
};
const qrFontUrl = (face, set) => `url(data:font/woff2;base64,${QR_FONTS[face.family][set]})`;
// ชื่อขึ้นต้นด้วย QR เพื่อไม่ให้ทับฟอนต์ชื่อเดียวกันที่หน้าเว็บใช้อยู่
Object.values(QR_FACES).forEach((face) =>
  Object.entries(QR_FONT_RANGES).forEach(([set, unicodeRange]) =>
    document.fonts.add(new FontFace(`QR ${face.family}`, qrFontUrl(face, set), { weight: String(face.weight), unicodeRange })),
  ),
);
const QR_THAI = /[\u0E00-\u0E7F]/;
const qrFrameInk = (frame) => qrState.frameInks[frame.id] || frame.inks[0];
// ตำแหน่งทุกอย่างเป็นพิกเซลเมื่อ QR กว้าง size พิกเซล QR ลงพิกเซลเต็มเสมอเพื่อให้ขอบจุดคม
function qrLayout(size) {
  const { frame } = qrState;
  if (!frame) return null;
  const value = qrFrameText.value.trim().replace(/\s+/g, ' '),
    { view, art, text } = frame.draw({ c: qrFrameInk(frame), paper: qrState.paper, cap: !!value }),
    u = size / 100,
    left = Math.ceil(-view[0] * u),
    top = Math.ceil(-view[1] * u),
    width = left + size + Math.ceil((view[2] - 100) * u),
    height = top + size + Math.ceil((view[3] - 100) * u);
  return {
    width,
    height,
    left,
    top,
    text: value && {
      value,
      face: QR_FACES[frame.face],
      x: left + (text.x ?? 50) * u,
      y: top + text.y * u,
      size: text.size * u,
      max: text.max * u,
      space: QR_THAI.test(value) ? 0 : text.space || 0, // ภาษาไทยเว้นช่องไฟแล้วสระลอย
      fill: text.fill,
    },
    svg: (inside) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g transform="translate(${left} ${top}) scale(${u})">${art}</g>${inside}</svg>`,
  };
}
const qrFontCss = (face, px) => `${face.weight} ${px}px 'QR ${face.family}', ${face.rest}`;
const qrFontReady = (text) => document.fonts.load(qrFontCss(text.face, 40), text.value).catch(console.warn);
// ย่อข้อความยาวให้พอดีกรอบ
function qrFitText({ value, face, size, max, space, y }) {
  const x = document.createElement('canvas').getContext('2d');
  x.font = qrFontCss(face, 100);
  const chars = [...value],
    wide = space ? chars.reduce((w, ch) => w + x.measureText(ch).width + space * 100, -space * 100) : x.measureText(value).width,
    px = Math.min(size, (max / wide) * 100);
  return { px, font: qrFontCss(face, px), gap: space * px, width: (wide * px) / 100, base: y + px * (QR_THAI.test(value) ? 0.31 : 0.35) };
}
// ไฟล์ SVG ฝังฟอนต์ไปด้วย เปิดเครื่องไหนก็หน้าตาเดิม
async function qrFrameSvg(code, size) {
  const layout = qrLayout(size);
  if (!layout) return code;
  const { left, top, text } = layout;
  let words = '';
  if (text) {
    await qrFontReady(text);
    const fit = qrFitText(text),
      sets = [QR_THAI.test(text.value) && 'thai', /[^\u0E00-\u0E7F\s]/.test(text.value) && 'latin'].filter(Boolean),
      fonts = sets.map(
        (set) =>
          `@font-face{font-family:'${text.face.family}';font-weight:${text.face.weight};src:${qrFontUrl(text.face, set)} format('woff2');unicode-range:${QR_FONT_RANGES[set]}}`,
      ),
      n = (v) => +v.toFixed(2);
    words =
      `<style>${fonts.join('')}</style>` +
      `<text x="${n(text.x + fit.gap / 2)}" y="${n(fit.base)}" text-anchor="middle" font-family="${`'${text.face.family}', ${text.face.rest}`}" font-weight="${text.face.weight}" font-size="${n(fit.px)}"${fit.gap ? ` letter-spacing="${n(fit.gap)}"` : ''} fill="${text.fill}">${escapeHtml(text.value)}</text>`;
  }
  const inner = code.replace(/^\s*<\?xml[^>]*\?>/, '').replace(/<svg /, `<svg x="${left}" y="${top}" `);
  return layout.svg(words + inner);
}

// ---- ตัวเลือกกรอบ ----
// QR ตัวอย่างในรูปย่อ
const QR_MINI = (() => {
  const eye = (x, y) =>
    `<path d="M${x} ${y}h24v24h-24zM${x + 5} ${y + 5}v14h14v-14z" fill-rule="evenodd"/><path d="M${x + 8.5} ${y + 8.5}h7v7h-7z"/>`;
  const dots =
    '45 14,52 21,45 28,52 35,14 45,28 45,35 52,21 52,45 45,59 45,52 52,66 52,80 45,73 59,45 66,59 66,52 73,66 73,80 66,73 80,45 80,59 80,80 80,38 59';
  return (
    eye(13, 13) +
    eye(63, 13) +
    eye(13, 63) +
    `<path d="${dots
      .split(',')
      .map((p) => `M${p}h7v7h-7z`)
      .join('')}"/>`
  );
})();
function qrThumb(frame) {
  const { view, art } = frame.draw({ c: qrFrameInk(frame), paper: '#ffffff', cap: false }),
    side = Math.max(view[2] - view[0], view[3] - view[1]),
    x = (view[0] + view[2] - side) / 2,
    y = (view[1] + view[3] - side) / 2;
  return (
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="${x} ${y} ${side} ${side}">${art}<path fill="#fff" d="M0 0h100v100H0z"/><g fill="#1c1a17">${QR_MINI}</g></svg>`,
    )
  );
}
// วาดรายการกรอบของหมวดที่เลือก สี และช่องข้อความ ให้ตรงกับ qrState.frame
function qrFrameSync() {
  const { frame } = qrState,
    set = frame ? frame.set : 'none';
  if (qrFrameSet.value !== set) {
    qrFrameSet.value = set;
    segSyncers.forEach((sync) => sync());
  }
  qrFrameGrid.hidden = qr$('frameMore').hidden = !frame;
  if (!frame) return;
  if (qrFrameGrid.dataset.set !== set) {
    qrFrameGrid.dataset.set = set;
    qrFrameGrid.innerHTML = QR_FRAMES.filter((f) => f.set === set)
      .map(
        (f) =>
          `<button type="button" role="radio" data-frame="${f.id}" aria-label="${f.name}" title="${f.name}"><img src="${qrThumb(f)}" alt="" draggable="false"></button>`,
      )
      .join('');
  }
  qrFrameGrid.querySelectorAll('button').forEach((b) => {
    const on = b.dataset.frame === frame.id;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on) b.firstElementChild.src = qrThumb(frame);
  });
  const ink = qrFrameInk(frame),
    row = qr$('frameColor');
  row.querySelectorAll('.ink').forEach((b, i) => {
    b.dataset.color = b.style.background = frame.inks[i];
    b.setAttribute('aria-pressed', String(frame.inks[i] === ink));
  });
  row.querySelector('input').value = ink;
}
function qrSetFrame(frame) {
  qrState.frame = frame;
  qrFrameSync();
  qrSave();
  qrRender();
}
const qrFrameLast = {}; // กรอบที่เลือกล่าสุดของแต่ละหมวด
qrFrameSet.addEventListener('change', () => {
  const list = QR_FRAMES.filter((f) => f.set === qrFrameSet.value);
  qrSetFrame(list.find((f) => f.id === qrFrameLast[qrFrameSet.value]) || list[0] || null);
});
const qrPickFrame = (id) => {
  const frame = QR_FRAMES.find((f) => f.id === id);
  if (!frame || frame === qrState.frame) return;
  qrFrameLast[frame.set] = id;
  qrSetFrame(frame);
};
qrFrameGrid.addEventListener('click', (e) => {
  const b = e.target.closest('[data-frame]');
  if (b) qrPickFrame(b.dataset.frame);
});
qrFrameGrid.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const all = [...qrFrameGrid.children],
    next = all[(all.findIndex((b) => b.dataset.frame === qrState.frame.id) + step + all.length) % all.length];
  qrPickFrame(next.dataset.frame);
  next.focus();
});
const qrSetFrameInk = (color) => {
  qrState.frameInks[qrState.frame.id] = color;
  qrFrameSync();
  qrSave();
  qrLater();
};
qr$('frameColor').addEventListener('click', (e) => {
  const b = e.target.closest('.ink');
  if (b) qrSetFrameInk(b.dataset.color);
});
qr$('frameColor')
  .querySelector('input')
  .addEventListener('input', (e) => qrSetFrameInk(e.target.value));
qrFrameText.addEventListener('input', () => {
  qrSave();
  qrLater();
});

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
      frame: qrState.frame ? qrState.frame.id : '',
      frameInks: qrState.frameInks,
      frameText: qrFrameText.value,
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
  qrState.frame = QR_FRAMES.find((f) => f.id === p.frame) || null;
  QR_FRAMES.forEach(({ id }) => {
    const color = p.frameInks && p.frameInks[id];
    if (/^#[0-9a-f]{6}$/i.test(color)) qrState.frameInks[id] = color;
  });
  if (typeof p.frameText === 'string') qrFrameText.value = p.frameText.slice(0, qrFrameText.maxLength);
  if (qrState.frame) qrFrameLast[qrState.frame.set] = qrState.frame.id;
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
let qrLogoTurn = 0; // เลือกรูปใหม่หรือเอาโลโก้ออกระหว่างที่รูปก่อนหน้ายังเปิดไม่เสร็จ รูปก่อนหน้าไม่ต้องกลับมา
async function qrSetLogo(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) {
    showToast('ใช้ได้เฉพาะไฟล์รูปภาพ', 'error', 4200);
    return;
  }
  const turn = ++qrLogoTurn;
  let logo;
  try {
    logo = await qrLogoFrom(file);
  } catch (e) {
    if (turn === qrLogoTurn) showToast('เปิดรูปนี้ไม่ได้ ลองใช้ไฟล์ PNG หรือ JPG', 'error', 4200);
    return;
  }
  if (turn !== qrLogoTurn) return;
  qrState.logo = logo;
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
  qrLogoTurn++;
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
