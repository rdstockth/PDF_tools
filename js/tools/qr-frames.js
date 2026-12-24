// กรอบตกแต่ง QR Code
/* ทุกกรอบวาดเป็น SVG รอบกล่อง QR ที่กินพื้นที่ (0,0)-(100,100) ซึ่งรวมขอบว่าง 4 ช่องตามมาตรฐานแล้ว
   ลวดลายต้องอยู่นอกกล่องนี้เสมอ และ QR ถูกวางทับเป็นชั้นบนสุด กรอบจึงบังจุดของ QR ไม่ได้

   draw({ c: สีกรอบ, paper: สีพื้นหลัง QR, cap: มีข้อความหรือไม่ }) คืนค่า
     view  ขอบเขตภาพ [x0, y0, x1, y1]
     art   ชิ้นส่วน SVG
     text  ตำแหน่งข้อความ { y, size, fill, max?, x?, space? } (y = กึ่งกลางตัวอักษร) */
const QR_FRAMES = (() => {
  // ---- สี ----
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => {
    const p = rgb(a),
      q = rgb(b);
    return (
      '#' +
      p
        .map((v, i) =>
          Math.round(v + (q[i] - v) * t)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    );
  };
  const lighter = (c, t) => mix(c, '#ffffff', t),
    darker = (c, t) => mix(c, '#1b1218', t);
  const bright = (h) => {
    const [r, g, b] = rgb(h);
    return (r * 299 + g * 587 + b * 114) / 255000;
  };
  const glow = (h) => {
    const [r, g, b] = rgb(h).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(glow(a), glow(b)) + 0.05) / (Math.min(glow(a), glow(b)) + 0.05);
  const onto = (c) => (contrast('#ffffff', c) >= 3 ? '#ffffff' : darker(c, 0.74)); // ตัวหนังสือบนพื้นสี c
  // สี c ที่ปรับให้อ่านออกบนพื้นสี on
  const legible = (c, on = '#ffffff') => {
    const far = glow(on) > 0.18 ? '#1b1218' : '#ffffff';
    let t = 0;
    while (contrast(mix(c, far, t), on) < 4.5 && t < 1) t = Math.min(1, t + 0.1);
    return mix(c, far, t);
  };

  // ---- รูปทรงพื้นฐาน ----
  const f = (v) => +v.toFixed(2);
  const shape = (d, fill, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
  const line = (d, stroke, w, more = '') =>
    `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
  const dot = (x, y, r, fill, more = '') => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${fill}" ${more}/>`;
  const oval = (x, y, rx, ry, fill, turn = 0, more = '') =>
    `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${rx}" ry="${ry}" fill="${fill}"${turn ? ` transform="rotate(${turn} ${f(x)} ${f(y)})"` : ''} ${more}/>`;
  const box = (x0, y0, x1, y1, r, fill, more = '') =>
    `<rect x="${f(x0)}" y="${f(y0)}" width="${f(x1 - x0)}" height="${f(y1 - y0)}" rx="${r}" fill="${fill}" ${more}/>`;
  const rule = (x0, y0, x1, y1, r, stroke, w, more = '') =>
    box(x0, y0, x1, y1, r, 'none', `stroke="${stroke}" stroke-width="${w}" ${more}`);
  const put = (x, y, turn, scale, inner) =>
    `<g transform="translate(${f(x)} ${f(y)}) rotate(${turn}) scale(${Array.isArray(scale) ? scale.join(' ') : scale})">${inner}</g>`;
  const each = (list, fn) => list.map(fn).join('');
  // สติกเกอร์: ขอบขาวรอบเงาของรูป วางบนพื้นสีอะไรก็เด่น
  const sticker = (body, edge = 5, behind = '') =>
    `<g fill="#ffffff" stroke="#ffffff" stroke-width="${edge}" stroke-linejoin="round">${body.replace(/ (fill|stroke|stroke-width)="[^"]*"/g, '')}</g>${behind}${body}`;

  // ---- ของตกแต่ง ----
  const heart = (x, y, s, fill, turn = 0) =>
    put(x, y, turn, s, shape('M0 .92C-1.45 -.05-1-.95-.5-.95-.2-.95 0-.72 0-.5 0-.72.2-.95.5-.95 1-.95 1.45-.05 0 .92Z', fill));
  const star = (x, y, r, fill, turn = 0) => {
    let d = '';
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2,
        k = i % 2 ? 0.52 : 1;
      d += `${i ? 'L' : 'M'}${f(Math.cos(a) * k * 10)} ${f(Math.sin(a) * k * 10)}`;
    }
    return put(x, y, turn, r / 11.5, shape(d + 'Z', fill, `stroke="${fill}" stroke-width="3.4" stroke-linejoin="round"`));
  };
  const spark = (x, y, r, fill) => put(x, y, 0, r, shape('M0-1C.12-.2.2-.12 1 0 .2.12.12.2 0 1-.12.2-.2.12-1 0-.2-.12-.12-.2 0-1Z', fill));
  const gem = (x, y, r, fill, more = '') =>
    shape(`M${f(x)} ${f(y - r)}L${f(x + r)} ${f(y)}L${f(x)} ${f(y + r)}L${f(x - r)} ${f(y)}Z`, fill, more);
  const leaf = (x, y, len, wide, turn, fill) =>
    put(
      x,
      y,
      turn,
      1,
      shape(
        `M0 0C${f(len * 0.25)} ${-wide} ${f(len * 0.75)} ${-wide} ${len} 0C${f(len * 0.75)} ${wide} ${f(len * 0.25)} ${wide} 0 0Z`,
        fill,
      ),
    );
  // กิ่งใบไม้ทอดไปทางขวา ใบสลับสองข้างและเล็กลงที่ปลาย
  const sprig = (x, y, turn, len, n, a, b, flip = 1) => {
    let s = line(`M0 0Q${f(len * 0.5)} ${f(len * 0.09)} ${len} 0`, b, 0.55);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.6) / n,
        px = len * t,
        py = len * 0.18 * t * (1 - t),
        k = 1 - t * 0.42;
      s += leaf(px, py, f(6.4 * k), f(1.9 * k), -42, i % 2 ? a : b) + leaf(px + 1.2, py, f(5.6 * k), f(1.7 * k), 44, i % 2 ? b : a);
    }
    return put(x, y, turn, [1, flip], s + leaf(len, 0, 5, 1.5, -4, a));
  };
  const daisy = (x, y, r, petal, mid, turn = 0, n = 8) => {
    let s = '';
    for (let i = 0; i < n; i++) s += put(0, 0, f((360 / n) * i), 1, oval(0, -0.62, n < 8 ? 0.32 : 0.23, 0.4, petal));
    return put(x, y, turn, r, s + dot(0, 0, 0.3, mid));
  };
  const eyes = (x, y, gap, r, fill) =>
    each([-1, 1], (s) => dot(x + s * gap, y, r, fill) + dot(x + s * gap + r * 0.3, y - r * 0.35, f(r * 0.34), '#ffffff'));
  const smile = (x, y, w, fill, t = 0.9) =>
    line(`M${f(x - w)} ${y}Q${f(x - w / 2)} ${f(y + w * 0.9)} ${x} ${y}Q${f(x + w / 2)} ${f(y + w * 0.9)} ${f(x + w)} ${y}`, fill, t);
  const paw = (x, y, rx, ry, fill, toe) =>
    oval(x, y, rx, ry, fill) + each([-1, 1], (s) => line(`M${f(x + s * rx * 0.33)} ${f(y + ry * 0.25)}v${f(ry * 0.5)}`, toe, 0.8));

  // ---- เส้นรอบกรอบ ----
  const notched = (x0, y0, x1, y1, r) =>
    `M${x0 + r} ${y0}H${x1 - r}A${r} ${r} 0 0 0 ${x1} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 0 ${x1 - r} ${y1}H${x0 + r}A${r} ${r} 0 0 0 ${x0} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 0 ${x0 + r} ${y0}Z`;
  const stepped = (x0, y0, x1, y1, s) =>
    `M${x0 + 2 * s} ${y0}H${x1 - 2 * s}v${s}h${s}v${s}h${s}V${y1 - 2 * s}h${-s}v${s}h${-s}v${s}H${x0 + 2 * s}v${-s}h${-s}v${-s}h${-s}V${y0 + 2 * s}h${s}v${-s}h${s}Z`;
  // ขอบหยัก: out = 1 นูนออกแบบคุกกี้, 0 เว้าเข้าแบบแสตมป์
  const scalloped = (x0, y0, x1, y1, want, out) => {
    const nx = Math.round((x1 - x0) / want),
      ny = Math.round((y1 - y0) / want),
      w = (x1 - x0) / nx,
      h = (y1 - y0) / ny,
      flat = out ? 0 : 0.32; // แสตมป์มีสันแบนคั่นระหว่างรู
    let d = `M${x0} ${y0}`;
    const run = (n, dx, dy) => {
      for (let i = 0; i < n; i++) {
        const r = f((Math.abs(dx + dy) * (1 - flat)) / 2);
        if (flat) d += `l${f((dx * flat) / 2)} ${f((dy * flat) / 2)}`;
        d += `a${r} ${r} 0 0 ${out} ${f(dx * (1 - flat))} ${f(dy * (1 - flat))}`;
        if (flat) d += `l${f((dx * flat) / 2)} ${f((dy * flat) / 2)}`;
      }
    };
    run(nx, w, 0);
    run(ny, 0, h);
    run(nx, -w, 0);
    run(ny, 0, -h);
    return d + 'Z';
  };
  const GOLD = '#e6c36f';
  const goldFill =
    '<linearGradient id="qf-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f8e6ad"/><stop offset=".3" stop-color="#c9983f"/><stop offset=".55" stop-color="#f6df9c"/><stop offset=".8" stop-color="#b17c2c"/><stop offset="1" stop-color="#efd48a"/></linearGradient>';

  return [
    // ==================== เรียบหรู ====================
    {
      id: 'line',
      set: 'fine',
      name: 'เส้นคู่',
      face: 'serif',
      inks: ['#2a2a2e', '#9a7638', '#23395d', '#6b2334'],
      draw({ c, paper, cap }) {
        const b = cap ? 126 : 113;
        return {
          view: [-13, -13, 113, b],
          art:
            box(-13, -13, 113, b, 0, paper) +
            rule(-8.6, -8.6, 108.6, b - 4.4, 0, c, 0.9) +
            rule(-6.4, -6.4, 106.4, b - 6.6, 0, c, 0.28) +
            each(
              [
                [-7.5, 50],
                [107.5, 50],
                [50, -7.5],
              ],
              ([x, y]) => gem(x, y, 3.3, paper) + gem(x, y, 1.9, c),
            ) +
            (cap ? '' : gem(50, 107.5, 3.3, paper) + gem(50, 107.5, 1.9, c)) +
            (cap ? line('M14 102.6H86', c, 0.28) + gem(50, 102.6, 2.3, paper) + gem(50, 102.6, 1.1, c) : ''),
          text: { y: 111.4, size: 8, fill: legible(c, paper), space: 0.22, max: 88 },
        };
      },
    },
    {
      id: 'gold',
      set: 'fine',
      name: 'กรอบทอง',
      face: 'serif',
      inks: ['#17213f', '#1b1714', '#113a31', '#4b1526'],
      draw({ c, paper, cap }) {
        const b = cap ? 131 : 118,
          g = 'url(#qf-gold)';
        return {
          view: [-18, -18, 118, b],
          art:
            `<defs>${goldFill}<radialGradient id="qf-mat" cx=".5" cy=".25" r=".9"><stop offset="0" stop-color="${lighter(c, 0.16)}"/><stop offset="1" stop-color="${darker(c, 0.25)}"/></radialGradient></defs>` +
            box(-18, -18, 118, b, 0, 'url(#qf-mat)') +
            line(notched(-13, -13, 113, b - 5, 8), g, 1.25) +
            line(notched(-10.6, -10.6, 110.6, b - 7.4, 7.6), g, 0.4) +
            each(
              [
                [-10.6, -10.6],
                [110.6, -10.6],
                [-10.6, b - 7.4],
                [110.6, b - 7.4],
              ],
              ([x, y]) => gem(x, y, 2, g),
            ) +
            each(
              [
                [43, 1.5],
                [57, 1.5],
                [50, 2.9],
              ],
              ([x, r]) => gem(x, -12, r, g, `stroke="${lighter(c, 0.08)}" stroke-width="2.4" paint-order="stroke"`),
            ) +
            box(-4.4, -4.4, 104.4, 104.4, 1, g) +
            box(-3.2, -3.2, 103.2, 103.2, 0.5, paper),
          text: { y: 113.6, size: 8.6, fill: GOLD, space: 0.24, max: 86 },
        };
      },
    },
    {
      id: 'deco',
      set: 'fine',
      name: 'อาร์ตเดโค',
      face: 'serif',
      inks: ['#1f3d3a', '#2a2a2e', '#9a7638', '#5a2741'],
      draw({ c, paper, cap }) {
        const b = cap ? 131 : 119;
        const fan = (y, s) => {
          let rays = '';
          for (let i = 0; i <= 8; i++) {
            const a = Math.PI * (i / 8);
            rays += line(`M${f(-Math.cos(a) * 3.4)} ${f(-Math.sin(a) * 3.4)}L${f(-Math.cos(a) * 11.4)} ${f(-Math.sin(a) * 11.4)}`, c, 0.55);
          }
          return put(
            50,
            y,
            0,
            [1, s],
            shape('M-13.6 0A13.6 13.6 0 0 1 13.6 0Z', paper) +
              line('M-13 0A13 13 0 0 1 13 0Z', c, 1) +
              rays +
              shape('M-3.4 0A3.4 3.4 0 0 1 3.4 0Z', c),
          );
        };
        return {
          view: [-19, -22, 119, b],
          art:
            box(-19, -22, 119, b, 0, paper) +
            shape(stepped(-14, -14, 114, b - 5, 5) + stepped(-11, -11, 111, b - 8, 5), c, 'fill-rule="evenodd"') +
            line(stepped(-8.8, -8.8, 108.8, b - 10.2, 5), c, 0.45) +
            each(
              [
                [-14, -14],
                [109, -14],
                [-14, b - 10],
                [109, b - 10],
              ],
              ([x, y]) => box(x, y, x + 5, y + 5, 0, c) + box(x + 1.6, y + 1.6, x + 3.4, y + 3.4, 0, paper),
            ) +
            fan(-5.4, 1),
          text: { y: 111.2, size: 8.4, fill: legible(c, paper), space: 0.2, max: 84 },
        };
      },
    },
    {
      id: 'arch',
      set: 'fine',
      name: 'ซุ้มโค้ง',
      face: 'serif',
      inks: ['#7c8f77', '#c08a78', '#31475e', '#a88a5c'],
      draw({ c, paper, cap }) {
        const b = cap ? 124 : 112,
          pale = lighter(c, 0.72),
          arch = (m, top) => `M${-m} ${b - 12 + m}V0A${50 + m} ${top} 0 0 1 ${100 + m} 0V${b - 12 + m}Z`;
        return {
          view: [-13, -51, 113, b + 1],
          art:
            shape(arch(12, 50), c) +
            line(arch(9, 46), pale, 0.6) +
            sprig(50, -14, -152, 24, 5, pale, lighter(c, 0.45), -1) +
            sprig(50, -14, -28, 24, 5, pale, lighter(c, 0.45)) +
            sprig(50, -13, -90, 17, 4, lighter(c, 0.45), pale) +
            daisy(50, -14, 5.4, '#ffffff', mix(c, '#d9a441', 0.75), 12, 9) +
            box(-4, -4, 104, 104, 2.5, paper),
          text: { y: 112.8, size: 8.2, fill: onto(c), space: 0.2, max: 92 },
        };
      },
    },
    {
      id: 'laurel',
      set: 'fine',
      name: 'ช่อใบไม้',
      face: 'serif',
      inks: ['#5d7a5f', '#a07c4a', '#3c5f73', '#8d5a6a'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 117,
          pale = lighter(c, 0.42);
        return {
          view: [-17, -17, 117, b],
          art:
            box(-17, -17, 117, b, 0, paper) +
            rule(-8, -8, 108, b - 9, 0, c, 0.6) +
            shape('M-12-12H52V-4H-4V52H-12Z', paper) +
            shape(`M112 ${b - 5}H48V${b - 13}H104V48H112Z`, paper) +
            sprig(-7.5, -8, 0, 52, 11, pale, c) +
            sprig(-8, -7.5, 90, 52, 11, pale, c, -1) +
            sprig(107.5, b - 9, 180, 52, 11, pale, c) +
            sprig(108, b - 9.5, -90, 52, 11, pale, c, -1) +
            each(
              [
                [-8.5, -8.5],
                [108.5, b - 8.5],
              ],
              ([x, y]) => dot(x, y, 2.6, c) + dot(x + 3.4, y - 1.6, 1.5, pale) + dot(x - 1.4, y + 3.4, 1.5, pale),
            ),
          text: { y: 108.6, size: 8, fill: legible(darker(c, 0.2), paper), space: 0.18, max: 78 },
        };
      },
    },
    {
      id: 'thai',
      set: 'fine',
      name: 'ลายไทย',
      face: 'serif',
      inks: ['#7a1622', '#16324f', '#14463a', '#2b1a14'],
      draw({ c, paper, cap }) {
        const b = cap ? 134 : 119,
          g = 'url(#qf-gold)',
          deep = darker(c, 0.35);
        // ดอกประจำยาม: กลีบแหลมสี่ทิศ กลีบเล็กแทรกมุม
        const petal = 'M0-1.1C2.5-2.2 2.7-4.4 0-7C-2.7-4.4-2.5-2.2 0-1.1Z',
          bud = 'M0-1.4C1.3-2 1.4-3.2 0-4.8C-1.4-3.2-1.3-2 0-1.4Z';
        const flower = (x, y, s) =>
          put(
            x,
            y,
            0,
            s,
            each([45, 135, 225, 315], (a) => `<g transform="rotate(${a})">${shape(bud, g)}</g>`) +
              each([0, 90, 180, 270], (a) => `<g transform="rotate(${a})">${shape(petal, g)}${line('M0-2.2V-5', deep, 0.55)}</g>`) +
              dot(0, 0, 1.5, g),
          );
        const link = (x, y, turn) =>
          put(x, y, turn, 1, gem(0, 0, 1.5, g) + shape('M-4.2-5.4H4.2L0-2.2Z', g) + shape('M-4.2 5.4H4.2L0 2.2Z', g));
        const spots = [0, 1, 2, 3, 4, 5, 6].map((i) => -10 + (120 / 6) * i);
        return {
          view: [-19, -19, 119, b],
          art:
            `<defs>${goldFill}</defs>` +
            box(-19, -19, 119, b, 0, c) +
            rule(-17.4, -17.4, 117.4, b - 1.6, 0, g, 0.9) +
            each(
              spots,
              (p, i) => flower(p, -10, 0.92) + flower(p, 110, 0.92) + (i && i < 6 ? flower(-10, p, 0.92) + flower(110, p, 0.92) : ''),
            ) +
            each(spots.slice(1), (p) => link(p - 10, -10, 0) + link(p - 10, 110, 0) + link(-10, p - 10, 90) + link(110, p - 10, 90)) +
            (cap ? line('M-17.4 117.4H117.4', g, 0.9) : '') +
            box(-2.8, -2.8, 102.8, 102.8, 0, g) +
            box(-1.8, -1.8, 101.8, 101.8, 0, paper),
          text: { y: 124.9, size: 9, fill: GOLD, space: 0.16, max: 118 },
        };
      },
    },
    {
      id: 'wave',
      set: 'fine',
      name: 'คลื่นญี่ปุ่น',
      face: 'serif',
      inks: ['#25406b', '#a33b3b', '#3d6b66', '#3a3a40'],
      draw({ c, paper, cap }) {
        const b = cap ? 131 : 116,
          foam = lighter(c, 0.62);
        // วาดวงซ้อนจากแถวบนลงล่าง แถวล่างทับแถวบนจนเหลือเป็นเกล็ดคลื่น
        // ใช้เส้นอ่อนบางบนพื้นเข้ม ถ้าเข้มสลับอ่อนหนาเท่ากัน เครื่องสแกนจะนึกว่าเป็นมุมของ QR
        let rows = '';
        for (let y = 0, i = 0; y <= 13.2; y += 3.3, i++)
          for (let x = i % 2 ? 0 : 6.6; x <= 13.2; x += 13.2)
            rows += dot(x, y, 6.6, c) + each([6.35, 5.3], (r) => dot(x, y, r, 'none', `stroke="${foam}" stroke-width=".4"`));
        return {
          view: [-16, -16, 116, b],
          art:
            `<defs><pattern id="qf-wave" width="13.2" height="6.6" x="-16" y="-16" patternUnits="userSpaceOnUse">${rows}</pattern></defs>` +
            box(-16, -16, 116, b, 0, 'url(#qf-wave)') +
            rule(-15.2, -15.2, 115.2, b - 0.8, 0, c, 1.6) +
            box(-5.4, -5.4, 105.4, cap ? 120 : 105.4, 0, c) +
            box(-3.2, -3.2, 103.2, cap ? 117.8 : 103.2, 0, paper),
          text: { y: 109, size: 8.4, fill: legible(c, paper), space: 0.2, max: 90 },
        };
      },
    },
    {
      id: 'corner',
      set: 'fine',
      name: 'มุมโมเดิร์น',
      face: 'cute',
      inks: ['#1c1a17', '#2740c2', '#0f7a5a', '#d2452f'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 113;
        return {
          view: [-13, -13, 113, b],
          art:
            box(-13, -13, 113, b, 9, paper) +
            line('M-6 18V3A9 9 0 0 1 3-6H18M82-6H97A9 9 0 0 1 106 3V18M106 82V97A9 9 0 0 1 97 106H82M18 106H3A9 9 0 0 1-6 97V82', c, 3.2),
          text: { y: 116.6, size: 10.5, fill: legible(c, paper), space: 0.04, max: 106 },
        };
      },
    },

    // ==================== น่ารัก ====================
    {
      id: 'bear',
      set: 'cute',
      name: 'หมี',
      face: 'cute',
      inks: ['#c08d5d', '#e9b7a0', '#8d6e63', '#8fa7c9'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 116,
          dark = darker(c, 0.68),
          pale = lighter(c, 0.62),
          pink = mix(c, '#ff7f95', 0.6);
        return {
          view: [-15, -55, 115, b + 4],
          art:
            sticker(
              dot(5, -35, 15, c) +
                dot(95, -35, 15, c) +
                shape(`M-11 ${b - 18}V-10C-11-32 14-42 50-42S111-32 111-10V${b - 18}Q111 ${b} 93 ${b}H7Q-11 ${b}-11 ${b - 18}Z`, c),
            ) +
            dot(5, -35, 8.6, pale) +
            dot(95, -35, 8.6, pale) +
            oval(17, -14, 6, 3.7, pink) +
            oval(83, -14, 6, 3.7, pink) +
            eyes(50, -22, 19, 3.5, dark) +
            oval(50, -15.4, 13, 9.4, pale) +
            oval(50, -20, 4.2, 2.9, dark) +
            line('M50-17.4V-14.4', dark, 1) +
            smile(50, -14.4, 4.4, dark, 1) +
            box(-4.4, -4.4, 104.4, 104.4, 7, darker(c, 0.16)) +
            box(-3.4, -4, 103.4, 103.4, 6.5, paper) +
            paw(12, 107, 10.5, 6.4, lighter(c, 0.24), dark) +
            paw(88, 107, 10.5, 6.4, lighter(c, 0.24), dark),
          text: { y: 119.6, size: 9.4, fill: onto(c), max: 100 },
        };
      },
    },
    {
      id: 'cat',
      set: 'cute',
      name: 'แมว',
      face: 'cute',
      inks: ['#f2a64e', '#8d96aa', '#4a464d', '#e58fa5'],
      draw({ c, paper, cap }) {
        const b = cap ? 124 : 109,
          dark = darker(c, 0.75),
          band = darker(c, 0.2),
          pale = lighter(c, 0.7),
          tail = `M100 ${b - 12}C124 ${b - 8} 128 ${b - 32} 118 ${b - 48}`,
          look = bright(c) < 0.4 ? '#fff3c4' : dark;
        return {
          view: [-14, -59, 131, b + 5],
          art:
            line(tail, '#ffffff', 14.5) +
            sticker(
              shape(
                'M16-8C11-22 12-41 18-53C19.5-56 23-55.6 25-53L36-41C45-43.4 55-43.4 64-41L75-53C77-55.6 80.5-56 82-53C88-41 89-22 84-8Z',
                c,
              ) + box(-9, -9, 109, b, 12, c),
              5,
              line(tail, c, 9.5) + line(`M120.6 ${b - 42}Q120 ${b - 45} 118 ${b - 48}`, pale, 9.5),
            ) +
            shape('M20-37C20-42 20.5-46 21.6-49L30-40Z', '#ffb3bf') +
            shape('M80-37C80-42 79.5-46 78.4-49L70-40Z', '#ffb3bf') +
            line('M50-41V-33.5M43.5-40L44.5-34.5M56.5-40L55.5-34.5', band, 2) +
            eyes(50, -23, 14, 3.9, look) +
            oval(27.5, -15.5, 4.6, 2.8, '#ff9fae', 0, 'opacity=".8"') +
            oval(72.5, -15.5, 4.6, 2.8, '#ff9fae', 0, 'opacity=".8"') +
            shape('M47.8-18.6H52.2Q50-15 47.8-18.6Z', '#e8697f', 'stroke="#e8697f" stroke-width="1" stroke-linejoin="round"') +
            smile(50, -16, 4, look, 1) +
            line('M22-22L8-25M22-18L7-17.5M78-22L92-25M78-18L93-17.5', look, 0.8) +
            box(-5.4, -5.4, 105.4, b - 3.6, 9, paper) +
            paw(17, -7, 8.6, 5.6, pale, dark) +
            paw(83, -7, 8.6, 5.6, pale, dark) +
            (cap
              ? each(
                  [6, 94],
                  (x) =>
                    oval(x, 112.5, 2.6, 2.1, c) +
                    each(
                      [
                        [-3, -2.4],
                        [-1.05, -4],
                        [1.05, -4],
                        [3, -2.4],
                      ],
                      ([dx, dy]) => dot(x + dx, 112 + dy, 0.95, c),
                    ),
                )
              : ''),
          text: { y: 110.6, size: 9.4, fill: legible(c, paper), max: 74 },
        };
      },
    },
    {
      id: 'bunny',
      set: 'cute',
      name: 'กระต่าย',
      face: 'cute',
      inks: ['#f093aa', '#a994e0', '#79bfa4', '#e8a25f'],
      draw({ c, paper, cap }) {
        const b = cap ? 128 : 115,
          dark = darker(c, 0.7),
          pale = lighter(c, 0.62),
          fur = lighter(c, 0.93),
          edge = `stroke="${c}" stroke-width="1.7" stroke-linejoin="round"`;
        const bowKnot =
          shape('M0 0C-3-6-11-7.5-12-2.5C-13 3.5-4 5 0 0Z', c) +
          shape('M0 0C3-6 11-7.5 12-2.5C13 3.5 4 5 0 0Z', c) +
          dot(0, -0.4, 2.3, darker(c, 0.18));
        return {
          view: [-15, -88, 115, b + 4],
          art:
            `<g fill="#ffffff" stroke="#ffffff" stroke-width="6.5" stroke-linejoin="round"><path d="M24-30C12-52 14-84 26-84S42-54 40-32ZM60-32C58-54 62-84 74-84S88-52 76-30Z"/><path d="M-10 ${b - 17}V-6C-10-28 16-37 50-37S110-28 110-6V${b - 17}Q110 ${b} 93 ${b}H7Q-10 ${b}-10 ${b - 17}Z"/></g>` +
            shape('M24-30C12-52 14-84 26-84S42-54 40-32Z', fur, edge) +
            shape('M60-32C58-54 62-84 74-84S88-52 76-30Z', fur, edge) +
            shape('M27.5-38C20-54 21-77 27-77S36-56 34.5-38Z', pale) +
            shape('M65.5-38C64-56 67-77 73-77S80-54 72.5-38Z', pale) +
            shape(`M-10 ${b - 17}V-6C-10-28 16-37 50-37S110-28 110-6V${b - 17}Q110 ${b} 93 ${b}H7Q-10 ${b}-10 ${b - 17}Z`, fur, edge) +
            oval(19, -12.5, 6, 3.6, pale) +
            oval(81, -12.5, 6, 3.6, pale) +
            eyes(50, -19, 18, 3.2, dark) +
            shape('M47.6-16.4H52.4Q50-12.6 47.6-16.4Z', c, `stroke="${c}" stroke-width="1.2" stroke-linejoin="round"`) +
            smile(50, -13.2, 3.8, dark, 1) +
            put(74, -35, 14, 1.05, bowKnot) +
            box(-4.2, -4.2, 104.2, 104.2, 7, c) +
            box(-2.7, -2.7, 102.7, 102.7, 5.5, paper) +
            each([12, 88], (x) => oval(x, 107, 10, 6, fur, 0, edge) + each([-1, 1], (s) => line(`M${x + s * 3.2} 108.6v2.6`, c, 1))),
          text: { y: 118.6, size: 9.2, fill: legible(c, fur), max: 98 },
        };
      },
    },
    {
      id: 'cloud',
      set: 'cute',
      name: 'ก้อนเมฆ',
      face: 'cute',
      inks: ['#8cc3f3', '#f4a9c8', '#b7a6ee', '#8fd6bd'],
      draw({ c, paper, cap }) {
        const b = cap ? 121 : 106,
          dark = darker(c, 0.6),
          top = [
            [1, -6, 12],
            [22, -12, 15],
            [50, -17, 19],
            [78, -12, 15],
            [99, -6, 12],
          ],
          low = [
            [3, b - 3, 12],
            [24, b + 1, 13],
            [50, b + 2, 14],
            [76, b + 1, 13],
            [97, b - 3, 12],
          ],
          k = (b - 6) / 100,
          side = [
            [-5, 20 * k, 13],
            [-7, 46 * k, 13],
            [-5, 73 * k, 13],
            [105, 20 * k, 13],
            [107, 46 * k, 13],
            [105, 73 * k, 13],
          ];
        const puff = (col, dx = 0, dy = 0, less = 0) =>
          each([...top, ...side, ...low], ([x, y, r]) => dot(x + dx, y + dy, r - less, col)) +
          box(-8 + dx + less, -8 + dy, 108 + dx - less * 2, b + 2 + dy - less, 12, col);
        const arc = (r, col) => line(`M${76 - r}-12A${r} ${r} 0 0 1 ${76 + r}-12V14`, col, 4.6);
        return {
          view: [-25, -56, 125, b + 19],
          art:
            line('M48-12A28 28 0 0 1 104-12V14', '#ffffff', 27.6) +
            arc(37, '#ff9d9d') +
            arc(32.5, '#ffc88a') +
            arc(28, '#fff0a3') +
            arc(23.5, '#a9e3b4') +
            arc(19, '#a8d2ff') +
            sticker(puff(c)) +
            puff(lighter(c, 0.32), -0.8, -1.8, 1.6) +
            eyes(50, -18, 9, 2.5, dark) +
            smile(50, -16.2, 3, dark, 0.95) +
            oval(33.5, -14.5, 3.8, 2.3, '#ff9fb4', 0, 'opacity=".75"') +
            oval(66.5, -14.5, 3.8, 2.3, '#ff9fb4', 0, 'opacity=".75"') +
            box(-3.6, -3.6, 103.6, 103.6, 8, paper) +
            star(-12, -22, 7.5, '#ffd45e', -14) +
            star(-20, 2, 3.2, '#ffe38f', 10) +
            star(116, b + 5, 6.5, '#ffd45e', 16) +
            star(-16, b + 9, 4, '#ffe38f', -8),
          text: { y: 112, size: 9.4, fill: legible(c, lighter(c, 0.32)), max: 92 },
        };
      },
    },
    {
      id: 'heart',
      set: 'cute',
      name: 'หัวใจ',
      face: 'cute',
      inks: ['#ee6485', '#b07be0', '#ef8354', '#4f9ddb'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 115,
          soft = lighter(c, 0.76),
          mid = lighter(c, 0.45);
        let small = '';
        const ring = [];
        for (let i = 0; i < 12; i++) ring.push([-8 + i * 10.55, -9.5, i]);
        for (let i = 1; i < 11; i++) ring.push([-9.5, -9.5 + i * 10.9, i], [109.5, -9.5 + i * 10.9, i + 1]);
        if (!cap) for (let i = 0; i < 12; i++) ring.push([-8 + i * 10.55, 109.5, i + 1]);
        ring.forEach(([x, y, i]) => (small += heart(x, y, i % 2 ? 2.3 : 3.3, i % 2 ? '#ffffff' : mid, i % 2 ? 0 : i % 4 ? 12 : -12)));
        const big = (x, y, s, turn) =>
          put(
            x,
            y,
            turn,
            1,
            heart(0, 0, s + 1.8, '#ffffff') +
              heart(0, 0, s, c) +
              line(
                `M${f(-s * 0.72)} ${f(-s * 0.32)}Q${f(-s * 0.7)} ${f(-s * 0.68)} ${f(-s * 0.42)} ${f(-s * 0.7)}`,
                '#ffffff',
                f(s * 0.13),
                'opacity=".85"',
              ),
          );
        return {
          view: [-21, -25, 123, b + 7],
          art:
            box(-15, -15, 115, b, 13, soft) +
            small +
            box(-4.8, -4.8, 104.8, 104.8, 8, c) +
            box(-3.2, -3.2, 103.2, 103.2, 6.8, paper) +
            big(107, -9.5, 11.5, 14) +
            big(89, -16.5, 5.6, -12) +
            big(-9, b - 9.5, 9.5, -14) +
            (cap ? '' : big(7, b - 3, 4.6, 12)),
          text: { y: 116, size: 10, fill: legible(c, soft), max: 92 },
        };
      },
    },
    {
      id: 'bow',
      set: 'cute',
      name: 'โบว์ลายสก็อต',
      face: 'cute',
      inks: ['#ef7f9a', '#6fa8dc', '#7dbb8b', '#d9534f'],
      draw({ c, paper, cap }) {
        const b = cap ? 132 : 115,
          deep = darker(c, 0.22);
        let check = '';
        for (let p = -15; p < b; p += 10) check += box(-15, p, 115, p + 5, 0, c, 'opacity=".42"');
        for (let p = -15; p < 115; p += 10) check += box(p, -15, p + 5, b, 0, c, 'opacity=".42"');
        const half = (s) =>
          put(
            0,
            0,
            0,
            [s, 1],
            shape('M1 1C8 4 15 7.5 21 12.5L23.5 6.5L30 6C22 1 12-2 2-2Z', deep) +
              shape('M0 0C5-13 24-19 28-9C31 0 17 8 0 1.5Z', c) +
              shape('M3-0.5C8-8 19-12.5 22.5-7C24-2 14 2.5 3-0.5Z', deep) +
              shape('M3 0C10-3.5 19-3 22.8-4.6C22 0 13 2.5 3 0Z', lighter(c, 0.25)),
          );
        return {
          view: [-18, -36, 118, b + 3],
          art:
            box(-17.5, -17.5, 117.5, b + 2.5, 9, '#ffffff') +
            `<defs><clipPath id="qf-cloth"><rect x="-15" y="-15" width="130" height="${b + 15}" rx="7"/></clipPath></defs>` +
            `<g clip-path="url(#qf-cloth)">${check}</g>` +
            box(-6, -6, 106, cap ? 121 : 106, 7, '#ffffff') +
            rule(-4.3, -4.3, 104.3, cap ? 119.3 : 104.3, 5.5, c, 0.8, 'stroke-dasharray="2.6 2.2"') +
            box(-3.2, -3.2, 103.2, cap ? 118.2 : 103.2, 4.5, paper) +
            `<g stroke="#ffffff" stroke-width="3.5" stroke-linejoin="round" transform="translate(50 -17)">${half(1)}${half(-1)}</g>` +
            put(50, -17, 0, 1, half(1) + half(-1) + box(-4.6, -5.2, 4.6, 4.6, 3.6, c) + line('M-1.6-2.8V2M1.6-2.8V2', deep, 0.8)),
          text: { y: 109.6, size: 9.6, fill: legible(c, paper), max: 94 },
        };
      },
    },
    {
      id: 'flower',
      set: 'cute',
      name: 'ดอกไม้',
      face: 'cute',
      inks: ['#f0899f', '#9c87d8', '#f0a04b', '#5b9bd0'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 115,
          green = '#7fb285',
          moss = '#5f9569',
          soft = lighter(c, 0.8);
        const bloom = (x, y, r, turn) => daisy(x, y, r, c, '#ffe08a', turn, 6) + dot(x, y, f(r * 0.13), darker('#f0b429', 0.1));
        const white = (x, y, r, turn) => daisy(x, y, r, '#ffffff', '#ffc94d', turn, 9);
        const bunch = (x, y, turn) =>
          put(
            x,
            y,
            turn,
            1,
            leaf(2, 1, 21, 4.2, -4, moss) +
              leaf(1, 2, 21, 4.2, 94, moss) +
              leaf(0, 0, 13, 3.4, 200, green) +
              leaf(0, 0, 13, 3.4, 250, green) +
              leaf(14, -3, 14, 3, -24, green) +
              leaf(-3, 14, 14, 3, 114, green),
          );
        return {
          view: [-26, -26, 126, b + 11],
          art:
            sticker(box(-15, -15, 115, b, 15, soft), 4) +
            rule(-11.8, -11.8, 111.8, b - 3.2, 12, '#ffffff', 1.1, 'stroke-linecap="round" stroke-dasharray=".1 2.9"') +
            box(-4, -4, 104, 104, 7, paper) +
            bunch(-9, -9, 0) +
            bloom(-9, -9, 11.5, 8) +
            white(9.5, -13, 8, 0) +
            white(-13, 9.5, 8, 20) +
            bloom(23.5, -12, 5.2, 20) +
            bloom(-12, 23, 5.2, 0) +
            dot(32, -11, 1.6, c) +
            dot(-11, 32, 1.6, c) +
            bunch(109, b - 6, 180) +
            bloom(109, b - 6, 11.5, 30) +
            white(91.5, b - 1, 7.4, 10) +
            white(113, b - 24.5, 8, 0) +
            bloom(112, b - 38, 5.2, 24) +
            dot(112, b - 47, 1.6, c),
          text: { x: 47, y: 112.8, size: 9.4, fill: legible(c, soft), max: 72 },
        };
      },
    },
    {
      id: 'cookie',
      set: 'cute',
      name: 'คุกกี้',
      face: 'cute',
      inks: ['#f58fb0', '#6d4530', '#86cdb6', '#f3c14b'],
      draw({ c, paper, cap }) {
        const b = cap ? 131 : 117,
          bake = '#dba263';
        // น้ำตาลไอซิ่งขอบไหลเป็นคลื่น
        const icing = scalloped(-10.5, -10.5, 110.5, b - 6.5, 17, 1);
        const mixUp = ['#ffffff', '#ffd45e', '#7cc7f2', '#8fd6a0', '#ff7a7a', '#b79cf0'].filter((s) => s !== c);
        let bits = '';
        const drop = (x, y, i) => (bits += put(x, y, (i * 67) % 180, 1, line('M-1.5 0H1.5', mixUp[i % mixUp.length], 1.5)));
        for (let i = 0; i < 17; i++) drop(-6 + i * 7, -8.6 + (i % 3) * 1.7 - (i % 2), i);
        for (let i = 0; i < 14; i++) {
          drop(-9 + (i % 3) * 1.5, 2 + i * 7.4, i + 2);
          drop(109 - (i % 3) * 1.5, 2 + i * 7.4, i + 5);
        }
        if (!cap) for (let i = 0; i < 17; i++) drop(-6 + i * 7, 107.2 + (i % 3) * 1.5, i + 3);
        return {
          view: [-24, -24, 124, b + 7],
          art:
            sticker(shape(scalloped(-16, -16, 116, b - 1, 11, 1), bake), 4) +
            shape(scalloped(-14.5, -14.8, 114.5, b - 3.4, 11, 1), lighter(bake, 0.24)) +
            shape(icing, darker(c, 0.16), 'transform="translate(0 1.1)"') +
            shape(icing, c) +
            bits +
            box(-3.6, -3.6, 103.6, 103.6, 7, paper),
          text: { y: 113.8, size: 10, fill: onto(c), max: 98 },
        };
      },
    },

    // ==================== ติดป้าย ====================
    {
      id: 'label',
      set: 'sign',
      name: 'ป้ายทึบ',
      face: 'cute',
      inks: ['#1c1a17', '#2740c2', '#d8342b', '#11784a'],
      draw({ c, paper, cap }) {
        const b = cap ? 128 : 109;
        return {
          view: [-9, -9, 109, b],
          art:
            box(-9, -9, 109, b, 12, c) +
            box(-3, -3, 103, 103, 6.5, paper) +
            (cap ? shape('M43 103.5L50 108.5L57 103.5V102H43Z', paper) : ''),
          text: { y: 117.2, size: 13, fill: onto(c), max: 100 },
        };
      },
    },
    {
      id: 'bubble',
      set: 'sign',
      name: 'กล่องคำพูด',
      face: 'cute',
      inks: ['#2740c2', '#ef5d7a', '#0f8a6a', '#1c1a17'],
      draw({ c, paper, cap }) {
        const t = cap ? -39 : -10;
        return {
          view: [-10, t, 110, 110],
          art:
            box(-10, -10, 110, 110, 14, c) +
            box(-6.2, -6.2, 106.2, 106.2, 10.5, paper) +
            (cap
              ? shape(
                  'M12-38H88Q98-38 98-28V-25Q98-15 88-15H58L50-4.5L42-15H12Q2-15 2-25V-28Q2-38 12-38Z',
                  c,
                  'stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke"',
                )
              : ''),
          text: { y: -26.5, size: 12, fill: onto(c), max: 86 },
        };
      },
    },
    {
      id: 'ribbon',
      set: 'sign',
      name: 'ริบบิ้น',
      face: 'cute',
      inks: ['#d13b3b', '#c08a2e', '#2f7d5b', '#35509e'],
      draw({ c, paper, cap }) {
        const deep = darker(c, 0.35),
          tail = shape('M-22 111H4V129H-22L-15.5 120Z', darker(c, 0.14)) + shape('M-9 124V129L4 124Z', deep);
        return {
          view: [-24, -10, 124, 131],
          art:
            box(-9, -9, 109, 119, 8, c) +
            box(-7, -7, 107, 117, 6.2, paper) +
            rule(-4.6, -4.6, 104.6, 114.6, 4.4, lighter(c, 0.45), 0.5) +
            tail +
            put(100, 0, 0, [-1, 1], tail) +
            box(-9, 105.5, 109, 124, 0, c) +
            line('M-9 107.6H109M-9 121.9H109', lighter(c, 0.5), 0.45, 'stroke-dasharray="2.4 1.8"') +
            (cap
              ? ''
              : each(
                  [
                    [36, 4],
                    [50, 5.2],
                    [64, 4],
                  ],
                  ([x, r]) => star(x, 115, r, onto(c)),
                )),
          text: { y: 114.75, size: 10.5, fill: onto(c), max: 104 },
        };
      },
    },
    {
      id: 'shop',
      set: 'sign',
      name: 'หน้าร้าน',
      face: 'cute',
      inks: ['#e2574c', '#3d8f7a', '#e79a35', '#4a72c4'],
      draw({ c, paper, cap }) {
        const b = cap ? 129 : 114,
          wood = '#8a5a3c',
          n = 9;
        let roof = '';
        for (let i = 0; i < n; i++) {
          const w0 = 116 / n,
            w1 = 136 / n,
            x0 = -8 + i * w0,
            x1 = -18 + i * w1,
            col = i % 2 ? '#ffffff' : c;
          roof +=
            shape(`M${f(x0)}-36H${f(x0 + w0)}L${f(x1 + w1)}-14H${f(x1)}Z`, col) +
            shape(`M${f(x1)}-14.2H${f(x1 + w1)}V-11.5A${f(w1 / 2)} 6.8 0 0 1 ${f(x1)}-11.5Z`, i % 2 ? '#e9e4e0' : darker(c, 0.15));
        }
        return {
          view: [-20, -42, 120, b + 5],
          art:
            box(-12, -30, 112, b, 3, lighter(c, 0.8)) +
            box(-12, b - 4, 112, b, 0, lighter(c, 0.55)) +
            box(-4.4, -4, 104.4, 104.4, 2.5, wood) +
            box(-2.6, -2.6, 102.6, 102.6, 1.2, paper) +
            (cap ? box(-6, 107.5, 106, b - 1.5, 4, c) : '') +
            box(-11, -41, 111, -35.5, 2.2, wood) +
            roof +
            line('M-8-36H108', darker(c, 0.3), 0.5) +
            box(-18, b, 118, b + 4, 1.5, wood),
          text: { y: 117.4, size: 11.5, fill: onto(c), max: 100 },
        };
      },
    },
    {
      id: 'phone',
      set: 'sign',
      name: 'มือถือ',
      face: 'cute',
      inks: ['#23262f', '#8f9bb3', '#e8a0ae', '#5a6fd6'],
      draw({ c, paper, cap }) {
        const b = cap ? 139 : 122;
        return {
          view: [-13, -33, 113, b + 1],
          art:
            each(
              [
                [-12.2, 2, 9],
                [-12.2, 16, 14],
                [-12.2, 33, 14],
                [109, 18, 22],
              ],
              ([x, y, h]) => box(x, y, x + 3.2, y + h, 1.2, darker(c, 0.3)),
            ) +
            box(-10.5, -32, 110.5, b, 19, c) +
            rule(-9.6, -31.1, 109.6, b - 0.9, 18.2, lighter(c, 0.4), 0.7) +
            box(-6, -27.5, 106, b - 4.5, 14.5, paper) +
            box(36, -23.5, 64, -15.8, 3.85, '#14151a') +
            dot(59.6, -19.65, 1.6, '#2f3a5c') +
            box(36, b - 9.6, 64, b - 7.9, 0.85, mix(paper, '#14151a', 0.7)) +
            (cap ? box(4, 105.5, 96, 124, 9.2, c) : ''),
          text: { y: 114.75, size: 11, fill: onto(c), max: 80 },
        };
      },
    },
    {
      id: 'stamp',
      set: 'sign',
      name: 'แสตมป์',
      face: 'serif',
      inks: ['#b8493a', '#2f5d8a', '#4b7a4d', '#6b4a7d'],
      draw({ c, paper, cap }) {
        const b = cap ? 132 : 118,
          ink = '#3a3f55';
        return {
          view: [-19, -19, 119, b + 1],
          art:
            shape(scalloped(-18, -18, 118, b, 8, 0), '#fffdf7', 'stroke="#d8d0c2" stroke-width=".7"') +
            box(-11, -11, 111, b - 7, 0, c) +
            rule(-9, -9, 109, b - 9, 0, lighter(c, 0.55), 0.6) +
            box(-3, -3, 103, 103, 0, paper) +
            `<g opacity=".62">${dot(107, -8, 10.5, 'none', `stroke="${ink}" stroke-width="1"`)}${dot(107, -8, 7.6, 'none', `stroke="${ink}" stroke-width=".6"`)}${star(107, -8, 4, ink)}${line('M59-13.5q4.5-3 9 0t9 0t9 0t9 0M59-9.5q4.5-3 9 0t9 0t9 0t9 0M59-5.5q4.5-3 9 0t9 0t9 0t9 0', ink, 1)}</g>`,
          text: { y: 112.6, size: 9.6, fill: onto(c), space: 0.12, max: 104 },
        };
      },
    },
    {
      id: 'photo',
      set: 'sign',
      name: 'โพลารอยด์',
      face: 'cute',
      inks: ['#ef8fa3', '#7fb7a3', '#f0b04a', '#7f9fd8'],
      draw({ c, paper, cap }) {
        const b = cap ? 131 : 121;
        let tape = '';
        for (let x = -20; x < 22; x += 6) tape += shape(`M${x}-6L${x + 3}-6L${x - 1} 6L${x - 4} 6Z`, '#ffffff', 'opacity=".45"');
        return {
          view: [-14, -21, 114, b + 4],
          art:
            box(-9.5, -9, 110.5, b + 3, 2.5, '#2a2140', 'opacity=".16"') +
            box(-10, -11, 110, b, 2.5, '#ffffff', 'stroke="#e5e0da" stroke-width=".7"') +
            box(-2, -2, 102, 102, 0.8, lighter(c, 0.45)) +
            box(-1, -1, 101, 101, 0, paper) +
            put(
              50,
              -11.5,
              -4,
              1,
              `<defs><clipPath id="qf-tape"><path d="M-21-6H21L19.5-3L21 0L19.5 3L21 6H-21L-19.5 3L-21 0L-19.5-3Z"/></clipPath></defs><g clip-path="url(#qf-tape)">${box(-21, -6, 21, 6, 0, c, 'opacity=".9"')}${tape}</g>`,
            ) +
            (cap ? '' : heart(50, 111, 4, c) + heart(40, 111.5, 2.5, lighter(c, 0.4)) + heart(60, 111.5, 2.5, lighter(c, 0.4))) +
            (cap ? heart(3, 116.5, 3.6, c, -12) + heart(97, 116.5, 3.6, c, 12) : ''),
          text: { y: 116.4, size: 11, fill: '#3b3640', max: 82 },
        };
      },
    },
    {
      id: 'tag',
      set: 'sign',
      name: 'ป้ายห้อย',
      face: 'cute',
      inks: ['#c99a63', '#2f6b57', '#33415f', '#d9607a'],
      draw({ c, paper, cap }) {
        const b = cap ? 128 : 111;
        return {
          view: [-13, -66, 113, b + 1],
          art:
            line('M50-27C42-44 30-52 40-60C50-66 60-58 56-48C54-42 52-36 50-27', lighter('#8a5a3c', 0.15), 1.5) +
            shape(
              `M18-41H82Q86-41 89-38L107-19Q111-15 111-9V${b - 8}Q111 ${b} 103 ${b}H-3Q-11 ${b}-11 ${b - 8}V-9Q-11-15-7-19L11-38Q14-41 18-41ZM50-31.5a5 5 0 1 0 .01 0Z`,
              c,
              'fill-rule="evenodd"',
            ) +
            line(
              `M19-37.5H81Q84.5-37.5 86.5-35.2L104-17Q107.5-13.5 107.5-8.5V${b - 8.5}Q107.5 ${b - 3.5} 102.5 ${b - 3.5}H-2.5Q-7.5 ${b - 3.5}-7.5 ${b - 8.5}V-8.5Q-7.5-13.5-4-17L13.5-35.2Q15.5-37.5 19-37.5Z`,
              lighter(c, 0.55),
              0.6,
              'stroke-dasharray="2.8 2.2"',
            ) +
            dot(50, -26.5, 6.8, 'none', `stroke="${lighter(c, 0.6)}" stroke-width="2.6"`) +
            line('M50-21.5C50-24 50-25.5 50-29', lighter('#8a5a3c', 0.15), 1.5) +
            heart(28, -20, 4.2, lighter(c, 0.55), -10) +
            heart(72, -20, 4.2, lighter(c, 0.55), 10) +
            box(-3, -3, 103, 103, 4, paper),
          text: { y: 113.6, size: 11, fill: onto(c), max: 100 },
        };
      },
    },
  ];
})();
