// 데몬이 해석한 화면(Frame)을 canvas에 그리고, 키와 마우스를 터미널 바이트로 바꾼다.

const MAC = navigator.platform.startsWith('Mac');
const BOLD = 1, DIM = 2, ITALIC = 4, UNDERLINE = 8, INVERSE = 16, STRIKE = 32, HIDDEN = 64;
const PLACEHOLDER = 0x10eeee;
const FONT = '"Cascadia Mono", "JetBrains Mono", Menlo, Consolas, "D2Coding", "Malgun Gothic", "Apple SD Gothic Neo", monospace';
const BG = '#282c34', FG = '#ffffff', SELECT = 'rgba(120,160,220,.38)';
// Ghostty 기본 팔레트.
const ANSI = ['#1d1f21', '#cc6666', '#b5bd68', '#f0c674', '#81a2be', '#b294bb', '#8abeb7', '#c5c8c6',
  '#666666', '#d54e53', '#b9ca4a', '#e7c547', '#7aa6da', '#c397d8', '#70c0b1', '#eaeaea'];

// serde의 enum 표기: "None" | {Idx: n} | {Rgb: [r, g, b]}
function color(c, fallback) {
  if (!c || c === 'None') return fallback;
  if (c.Rgb) return `rgb(${c.Rgb})`;
  const i = c.Idx;
  if (i < 16) return ANSI[i];
  if (i > 231) { const v = 8 + (i - 232) * 10; return `rgb(${v},${v},${v})`; }
  const level = n => (n ? 55 + 40 * n : 0), n = i - 16;
  return `rgb(${level(Math.floor(n / 36))},${level(Math.floor(n / 6) % 6)},${level(n % 6)})`;
}

/** 키 하나를 터미널 바이트로. null이면 터미널에 보내지 않는다. */
function encodeKey(e, appCursor) {
  const { key, shiftKey: shift, altKey: alt, ctrlKey: ctrl } = e;
  const code = 1 + shift + 2 * alt + 4 * ctrl;
  const letter = c => (code > 1 ? `\x1b[1;${code}${c}` : appCursor ? `\x1bO${c}` : `\x1b[${c}`);
  const tilde = n => (code > 1 ? `\x1b[${n};${code}~` : `\x1b[${n}~`);
  switch (key) {
    // 줄바꿈은 LF(Ctrl+J)로 보내야 제출되지 않는다.
    case 'Enter': return shift || alt || ctrl ? '\n' : '\r';
    case 'Backspace': return alt || ctrl ? '\x1b\x7f' : '\x7f';
    case 'Tab': return shift ? '\x1b[Z' : '\t';
    case 'Escape': return '\x1b';
    case 'ArrowUp': return letter('A');
    case 'ArrowDown': return letter('B');
    case 'ArrowRight': return letter('C');
    case 'ArrowLeft': return letter('D');
    case 'Home': return letter('H');
    case 'End': return letter('F');
    case 'Insert': return tilde(2);
    case 'Delete': return tilde(3);
    case 'PageUp': return tilde(5);
    case 'PageDown': return tilde(6);
  }
  const f = /^F(\d+)$/.exec(key);
  if (f) {
    const n = +f[1];
    if (n <= 4) return code > 1 ? `\x1b[1;${code}${'PQRS'[n - 1]}` : `\x1bO${'PQRS'[n - 1]}`;
    return n <= 12 ? tilde([15, 17, 18, 19, 20, 21, 23, 24][n - 5]) : null;
  }
  // 한글 상태에서도 Ctrl+C 등이 되도록 글자 대신 자판 위치를 본다.
  const latin = /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase();
  if ([...key].length !== 1) return null;
  if (ctrl && !(alt && !/^[a-z0-9]$/i.test(key))) { // AltGr은 Ctrl+Alt로 온다.
    const k = /^[a-z]$/i.test(key) ? key.toLowerCase() : latin && key.charCodeAt(0) > 127 ? latin : key;
    const c = /^[a-z]$/.test(k) ? String.fromCharCode(k.charCodeAt(0) - 96)
      : { ' ': '\0', '@': '\0', '[': '\x1b', '\\': '\x1c', ']': '\x1d', _: '\x1f', '/': '\x1f', '-': '\x1f' }[k];
    return c === undefined ? null : alt ? '\x1b' + c : c;
  }
  if (alt && !ctrl && !MAC) return '\x1b' + (latin && key.charCodeAt(0) > 127 ? latin : key);
  return key;
}

// 선 문자와 블록은 글꼴 대신 직접 그려 줄 사이가 끊기지 않게 한다. 값은 [왼, 오른, 위, 아래].
const LINES = {
  '─': [1, 1, 0, 0], '│': [0, 0, 1, 1], '┌': [0, 1, 0, 1], '┐': [1, 0, 0, 1], '└': [0, 1, 1, 0], '┘': [1, 0, 1, 0],
  '├': [0, 1, 1, 1], '┤': [1, 0, 1, 1], '┬': [1, 1, 0, 1], '┴': [1, 1, 1, 0], '┼': [1, 1, 1, 1],
  '╴': [1, 0, 0, 0], '╶': [0, 1, 0, 0], '╵': [0, 0, 1, 0], '╷': [0, 0, 0, 1],
  '━': [2, 2, 0, 0], '┃': [0, 0, 2, 2],
};
const ROUND = { '╭': [1, 1], '╮': [-1, 1], '╰': [1, -1], '╯': [-1, -1] };
// 왼위 1, 오른위 2, 왼아래 4, 오른아래 8
const QUADS = { '▘': 1, '▝': 2, '▖': 4, '▗': 8, '▚': 9, '▞': 6, '▛': 7, '▜': 11, '▙': 13, '▟': 14 };

function drawShape(g, ch, x, y, w, h, unit) {
  const cx = x + Math.floor((w - unit) / 2), cy = y + Math.floor((h - unit) / 2);
  const l = LINES[ch];
  if (l) {
    const t = Math.max(...l) * unit;
    if (l[0]) g.fillRect(x, cy, cx - x + t, t);
    if (l[1]) g.fillRect(cx, cy, x + w - cx, t);
    if (l[2]) g.fillRect(cx, y, t, cy - y + t);
    if (l[3]) g.fillRect(cx, cy, t, y + h - cy);
    return true;
  }
  const r = ROUND[ch];
  if (r) {
    const mx = cx + unit / 2, my = cy + unit / 2, rad = Math.min(w, h) / 2;
    g.strokeStyle = g.fillStyle;
    g.lineWidth = unit;
    g.beginPath();
    g.moveTo(r[0] > 0 ? x + w : x, my);
    g.arcTo(mx, my, mx, r[1] > 0 ? y + h : y, rad);
    g.lineTo(mx, r[1] > 0 ? y + h : y);
    g.stroke();
    return true;
  }
  const q = QUADS[ch], n = ch.charCodeAt(0);
  if (q) {
    const hw = Math.round(w / 2), hh = Math.round(h / 2);
    if (q & 1) g.fillRect(x, y, hw, hh);
    if (q & 2) g.fillRect(x + hw, y, w - hw, hh);
    if (q & 4) g.fillRect(x, y + hh, hw, h - hh);
    if (q & 8) g.fillRect(x + hw, y + hh, w - hw, h - hh);
    return true;
  }
  if (n === 0x2580) g.fillRect(x, y, w, Math.round(h / 2));
  else if (n >= 0x2581 && n <= 0x2588) { const k = Math.round(h * (n - 0x2580) / 8); g.fillRect(x, y + h - k, w, k); }
  else if (n >= 0x2589 && n <= 0x258f) g.fillRect(x, y, Math.round(w * (0x2590 - n) / 8), h);
  else if (n === 0x2590) { const hw = Math.round(w / 2); g.fillRect(x + hw, y, w - hw, h); }
  else if (n >= 0x2591 && n <= 0x2593) {
    const a = g.globalAlpha;
    g.globalAlpha = a * (n - 0x2590) / 4;
    g.fillRect(x, y, w, h);
    g.globalAlpha = a;
  } else return false;
  return true;
}

class Term {
  /** on: { input(data), paste(text), scroll(줄 수), image(id) → Promise<{width,height,rgba}>, focus() } */
  constructor(box, on) {
    this.box = box;
    this.on = on;
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { alpha: false });
    this.area = document.createElement('textarea');
    for (const k of ['autocapitalize', 'autocomplete', 'autocorrect']) this.area.setAttribute(k, 'off');
    this.area.spellcheck = false;
    this.area.setAttribute('aria-label', '터미널 입력');
    box.append(this.canvas, this.area);
    this.frame = null;
    this.rows = [];     // 줄마다 마지막으로 그린 내용
    this.images = new Map();
    this.sel = null;    // {a: [열, 줄], b: [열, 줄]}
    this.wheel = 0;
    this.size = +localStorage.fontSize || 14;
    this.measure();
    this.listen();
  }

  measure() {
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.px = Math.round(this.size * dpr);
    this.g.font = `${this.px}px ${FONT}`;
    this.cw = Math.max(1, Math.round(this.g.measureText('M').width));
    this.ch = Math.round(this.px * 1.25);
    this.resize();
  }

  /** 창 크기에 맞춘다. 칸 수를 돌려준다. */
  resize() {
    const r = this.box.getBoundingClientRect();
    const w = Math.floor(r.width * this.dpr), h = Math.floor(r.height * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = Math.max(1, w);
      this.canvas.height = Math.max(1, h);
      this.canvas.style.width = `${w / this.dpr}px`;
      this.canvas.style.height = `${h / this.dpr}px`;
      this.pad = Math.round(6 * this.dpr);
      this.redraw();
    }
    return this.grid = { cols: Math.floor((w - 2 * this.pad) / this.cw), rows: Math.floor((h - this.pad) / this.ch) };
  }

  redraw() {
    this.rows = [];
    this.g.fillStyle = BG;
    this.g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.draw();
  }

  /** 다른 탭으로 바꾸면 owner가 달라진다. */
  show(frame, owner) {
    if (owner !== this.owner) {
      this.owner = owner;
      this.sel = null;
      for (const i of this.images.values()) i.bitmap?.close();
      this.images.clear();
      this.frame = frame;
      this.redraw();
      return;
    }
    if (this.frame && frame && this.frame.scrolled !== frame.scrolled) this.sel = null;
    this.frame = frame;
    this.draw();
  }

  /** 바뀐 줄만 다시 그린다. */
  draw() {
    const f = this.frame, g = this.g;
    const lines = f ? f.lines : [];
    const focused = document.activeElement === this.area;
    const placed = f ? f.placed : [];
    // 이미지가 바뀌면 걸친 줄을 알아내는 대신 전부 다시 그린다.
    const pictures = JSON.stringify([placed, placed.map(p => !!this.images.get(p.id)?.bitmap)]);
    if (pictures !== this.pictures) { this.pictures = pictures; this.rows.fill(null); }
    let touched = false;
    for (let y = 0; y < Math.max(lines.length, this.rows.length); y++) {
      const cur = f?.cursor?.[1] === y ? f.cursor[0] : -1;
      const span = this.selected(y);
      const key = JSON.stringify([lines[y], cur, cur >= 0 && focused, span]);
      if (this.rows[y] === key) continue;
      this.rows[y] = key;
      this.line(lines[y] || [], y, cur, focused, span);
      touched = true;
    }
    this.rows.length = lines.length;
    if (touched) for (const p of placed) this.picture(g, p);
    if (f?.cursor) {
      const [x, y] = f.cursor;
      this.area.style.left = `${(this.pad + x * this.cw) / this.dpr}px`;
      this.area.style.top = `${y * this.ch / this.dpr}px`;
      this.area.style.font = `${this.px / this.dpr}px/${this.ch / this.dpr}px ${FONT}`;
    }
  }

  line(runs, y, cursor, focused, span) {
    const { g, cw, ch, pad } = this, top = y * ch;
    g.fillStyle = BG;
    g.fillRect(0, top, this.canvas.width, ch);
    const cells = [];
    let x = 0;
    for (const r of runs) {
      const w = r.wide ? 2 : 1;
      for (const c of r.one ? [r.t] : r.t) { cells.push([x, w, c, r]); x += w; }
    }
    const paint = r => {
      let fg = color(r.fg, FG), bg = color(r.bg, BG);
      return r.attr & INVERSE ? [bg, fg] : [fg, bg];
    };
    // 배경을 먼저 모두 칠해야 옆 칸으로 살짝 넘친 글자가 잘리지 않는다.
    for (const [x, w, , r] of cells) {
      const bg = paint(r)[1];
      if (bg !== BG) { g.fillStyle = bg; g.fillRect(pad + x * cw, top, w * cw, ch); }
    }
    if (span) { g.fillStyle = SELECT; g.fillRect(pad + span[0] * cw, top, (span[1] - span[0]) * cw, ch); }
    const under = (cells.find(c => c[0] === cursor)?.[1] || 1) * cw; // 두 칸 글자 위에서는 커서도 두 칸
    if (cursor >= 0 && focused) { g.fillStyle = FG; g.fillRect(pad + cursor * cw, top, under, ch); }
    g.textBaseline = 'middle';
    const unit = Math.max(1, Math.round(this.dpr));
    for (const [x, w, c, r] of cells) {
      if (c.codePointAt(0) === PLACEHOLDER || r.attr & HIDDEN) continue;
      const left = pad + x * cw;
      g.fillStyle = cursor === x && focused ? BG : paint(r)[0];
      g.globalAlpha = r.attr & DIM ? 0.55 : 1;
      if (c !== ' ' && !drawShape(g, c, left, top, w * cw, ch, unit)) {
        g.font = `${r.attr & ITALIC ? 'italic ' : ''}${r.attr & BOLD ? '700 ' : ''}${this.px}px ${FONT}`;
        // 대체 글꼴의 글자가 칸보다 넓으면 칸에 맞춰 줄인다.
        const real = c.charCodeAt(0) > 126 ? g.measureText(c).width : 0;
        const room = w * cw;
        if (w === 2) g.fillText(c, left + Math.max(0, (room - real) / 2), top + ch / 2, room);
        else g.fillText(c, left, top + ch / 2, real > room * 1.2 ? room : undefined);
      }
      if (r.attr & UNDERLINE) g.fillRect(left, top + ch - 2 * unit, w * cw, unit);
      if (r.attr & STRIKE) g.fillRect(left, top + Math.round(ch / 2), w * cw, unit);
    }
    g.globalAlpha = 1;
    if (cursor >= 0 && !focused) {
      g.strokeStyle = FG;
      g.lineWidth = unit;
      g.strokeRect(pad + cursor * cw + unit / 2, top + unit / 2, under - unit, ch - unit);
    }
  }

  picture(g, p) {
    let i = this.images.get(p.id);
    if (!i || i.generation !== p.generation) {
      i?.bitmap?.close();
      i = { generation: p.generation, bitmap: null };
      this.images.set(p.id, i);
      this.on.image(p.id).then(async v => {
        const rgba = Uint8ClampedArray.from(atob(v.rgba), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new ImageData(rgba, v.width, v.height));
        if (this.images.get(p.id) !== i) return bitmap.close();
        i.bitmap = bitmap;
        this.draw();
      }).catch(() => {}); // 막 지워진 이미지일 수 있다.
    }
    if (!i.bitmap || !p.size[0] || !p.size[1]) return;
    // 데몬은 한 칸을 10x20 픽셀로 친다.
    const sx = this.cw / 10, sy = this.ch / 20;
    const x = this.pad + p.col * this.cw, y = p.row * this.ch;
    g.save();
    g.beginPath();
    g.rect(x, y, p.cols * this.cw, p.rows * this.ch);
    g.clip();
    g.drawImage(i.bitmap, ...p.source, x + p.offset[0] * sx, y + p.offset[1] * sy, p.size[0] * sx, p.size[1] * sy);
    g.restore();
  }

  selected(y) {
    if (!this.sel) return null;
    let { a, b } = this.sel;
    if (a[1] > b[1] || (a[1] === b[1] && a[0] > b[0])) [a, b] = [b, a];
    if (y < a[1] || y > b[1]) return null;
    const from = y === a[1] ? a[0] : 0, to = y === b[1] ? b[0] + 1 : this.frame?.cols || 0;
    return to > from ? [from, to] : null;
  }

  selection() {
    if (!this.sel || !this.frame) return '';
    const out = [];
    this.frame.lines.forEach((runs, y) => {
      const span = this.selected(y);
      if (!span) return;
      let x = 0, text = '';
      for (const r of runs) for (const c of r.one ? [r.t] : r.t) {
        const w = r.wide ? 2 : 1;
        if (x + w > span[0] && x < span[1] && c.codePointAt(0) !== PLACEHOLDER) text += c;
        x += w;
      }
      out.push(text.trimEnd());
    });
    return out.join('\n');
  }

  copy() {
    const text = this.selection();
    if (!text) return false;
    navigator.clipboard.writeText(text);
    this.sel = null;
    this.draw();
    return true;
  }

  cell(e) {
    const r = this.canvas.getBoundingClientRect(), g = this.grid;
    const at = (v, max) => Math.min(Math.max(0, v), Math.max(0, max - 1));
    return [
      at(Math.floor(((e.clientX - r.left) * this.dpr - this.pad) / this.cw), g.cols),
      at(Math.floor((e.clientY - r.top) * this.dpr / this.ch), g.rows),
    ];
  }

  focus() { this.area.focus({ preventScroll: true }); }

  listen() {
    const { area, box } = this;
    let composing = false;
    const flush = () => { if (area.value) this.on.input(area.value); area.value = ''; };
    area.addEventListener('compositionstart', () => { composing = true; area.classList.add('composing'); });
    area.addEventListener('compositionend', e => {
      composing = false;
      area.classList.remove('composing');
      area.value = e.data; // 조합이 취소되면 빈 글자다.
      flush();
    });
    area.addEventListener('input', () => { if (!composing) flush(); });
    area.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229 || e.metaKey || e.defaultPrevented) return;
      if (e.ctrlKey && !e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
        if (e.code === 'KeyV') return; // paste 이벤트로 온다.
        if (this.copy()) return e.preventDefault();
      }
      const data = encodeKey(e, this.frame?.app_cursor);
      if (data === null) return;
      e.preventDefault();
      if (this.sel) { this.sel = null; this.draw(); }
      this.on.input(data);
    });
    area.addEventListener('copy', e => {
      const text = this.selection();
      if (text) { e.clipboardData.setData('text/plain', text); e.preventDefault(); }
    });
    area.addEventListener('paste', e => {
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain');
      if (text) this.on.paste(text);
      // 이미지는 Claude Code가 클립보드에서 직접 읽는다. Windows의 단축키는 Alt+V다.
      else if ([...e.clipboardData.items].some(i => i.type.startsWith('image/'))) this.on.input(MAC ? '\x16' : '\x1bv');
    });
    area.addEventListener('focus', () => { this.on.focus(); this.draw(); });
    area.addEventListener('blur', () => this.draw());

    const report = (code, e, end) => {
      const [x, y] = this.cell(e);
      this.on.input(`\x1b[<${code};${x + 1};${y + 1}${end}`);
    };
    let held = null; // 'select' 또는 프로그램에 전하는 버튼 번호
    box.addEventListener('pointerdown', e => {
      e.preventDefault();
      this.focus();
      box.setPointerCapture(e.pointerId);
      if (this.frame?.mouse && !e.shiftKey) {
        held = e.button;
        report(held, e, 'M');
      } else if (e.button === 0) {
        held = 'select';
        this.from = this.cell(e);
        this.sel = null;
        this.draw();
      }
    });
    box.addEventListener('pointermove', e => {
      if (held === null) return;
      const at = this.cell(e);
      if (this.last && at[0] === this.last[0] && at[1] === this.last[1]) return;
      this.last = at;
      if (held !== 'select') return report(held + 32, e, 'M');
      this.sel = { a: this.from, b: at };
      this.draw();
    });
    const up = e => {
      if (held !== null && held !== 'select') report(held, e, 'm');
      held = null;
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('dblclick', e => {
      if (this.frame?.mouse && !e.shiftKey) return;
      const [x, y] = this.cell(e), cells = [];
      for (const r of this.frame?.lines[y] || []) for (const c of r.one ? [r.t] : r.t) cells.push(...(r.wide ? [c, c] : [c]));
      const word = i => cells[i] !== undefined && !/[\s"'`()[\]{}<>│|,;]/.test(cells[i]);
      if (!word(x)) return;
      let a = x, b = x;
      while (word(a - 1)) a--;
      while (word(b + 1)) b++;
      this.sel = { a: [a, y], b: [b, y] };
      this.draw();
    });
    box.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.ctrlKey) return;
      this.wheel += e.deltaMode ? e.deltaY * 3 : e.deltaY * this.dpr / this.ch;
      const n = Math.trunc(this.wheel);
      if (!n) return;
      this.wheel -= n;
      if (this.frame?.mouse) for (let i = 0; i < Math.min(5, Math.ceil(Math.abs(n) / 3)); i++) report(n < 0 ? 64 : 65, e, 'M');
      else this.on.scroll(-n);
    }, { passive: false });
    box.addEventListener('contextmenu', e => e.preventDefault());
  }
}
