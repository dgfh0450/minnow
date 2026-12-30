// 데몬이 해석한 화면(Frame)을 canvas에 그리고, 키와 마우스를 터미널 바이트로 바꾼다.

const MAC = navigator.platform.startsWith('Mac');
const BOLD = 1, DIM = 2, ITALIC = 4, UNDERLINE = 8, INVERSE = 16, STRIKE = 32, HIDDEN = 64;
const PLACEHOLDER = 0x10eeee;
const FONT = '"Cascadia Mono", "JetBrains Mono", Menlo, Consolas, "D2Coding", "Malgun Gothic", "Apple SD Gothic Neo", monospace';
// 어두운 쪽은 Ghostty 기본 팔레트, 밝은 쪽은 Orca의 밝은 터미널 색이다. 배경과 글자색은 src/term.rs와 같아야 한다.
interface TermColors { bg: string; fg: string; select: string; link: string; now: string; found: string; light?: boolean; ansi: string[] }
const DARK_TERM: TermColors = { bg: '#282c34', fg: '#ffffff', select: 'rgba(120,160,220,.38)', link: '#7dcfff', now: 'rgba(255,170,40,.75)', found: 'rgba(230,200,80,.32)',
  ansi: ['#1d1f21', '#cc6666', '#b5bd68', '#f0c674', '#81a2be', '#b294bb', '#8abeb7', '#c5c8c6', '#666666', '#d54e53', '#b9ca4a', '#e7c547', '#7aa6da', '#c397d8', '#70c0b1', '#eaeaea'] };
const LIGHT_TERM: TermColors = { bg: '#ffffff', fg: '#2e3434', select: 'rgba(80,140,230,.32)', link: '#0b6fa8', now: 'rgba(255,160,30,.7)', found: 'rgba(255,214,60,.45)', light: true,
  ansi: ['#2e3436', '#cc0000', '#4e9a06', '#8e7700', '#3465a4', '#75507b', '#05727e', '#6a6a6a', '#555753', '#ef2929', '#1b7a1b', '#6d5a00', '#204a87', '#ad7fa8', '#034b50', '#3d3d3d'] };
let TC = isLight() ? LIGHT_TERM : DARK_TERM;

// 어두운 배경에 맞춘 글자색은 흰 배경에서 안 보인다. 밝은 테마에서는 배경과 충분히 구별될 때까지 글자색을 옮긴다.
const CONTRAST = 4.5, readableCache = new Map<string, string>();
const rgb = (c: string) => (c[0] === '#' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g)!.map(Number));
const lum = (c: number[]) => { const [r, g, b] = c.map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
function readable(fg: string, bg: string) {
  const key = `${fg}|${bg}`;
  let v = readableCache.get(key);
  if (v) return v;
  const back = lum(rgb(bg)), from = rgb(fg), to = back > 0.18 ? 0 : 255;
  const enough = (c: number[]) => { const a = lum(c); return (Math.max(a, back) + 0.05) / (Math.min(a, back) + 0.05) >= CONTRAST; };
  let c = from;
  for (let k = 1; k <= 10 && !enough(c); k++) c = from.map(x => Math.round(x + (to - x) * k / 10));
  v = `rgb(${c})`;
  if (readableCache.size > 4000) readableCache.clear();
  readableCache.set(key, v);
  return v;
}

// serde의 enum 표기: "None" | {Idx: n} | {Rgb: [r, g, b]}
function color(c: TermColor | undefined, fallback: string) {
  if (!c || c === 'None') return fallback;
  if ('Rgb' in c) return `rgb(${c.Rgb})`;
  const i = c.Idx;
  if (i < 16) return TC.ansi[i];
  if (i > 231) { const v = 8 + (i - 232) * 10; return `rgb(${v},${v},${v})`; }
  const level = (n: number) => (n ? 55 + 40 * n : 0), n = i - 16;
  return `rgb(${level(Math.floor(n / 36))},${level(Math.floor(n / 6) % 6)},${level(n % 6)})`;
}

// 터미널에 나온 웹 주소와 파일. 한글 조사가 붙어 있을 수 있어 주소는 ASCII만 본다.
const WEB = /https?:\/\/[\x21-\x7e]+/g;
const FILE = /(?:[A-Za-z]:(?=[\\/]))?[^\s"'`<>()[\]{}│┃|:*?,;]+/g;
const QUOTED = /(["'`])([^"'`]{3,300})\1/g;
const PLACE = /^(?::(\d+)(?::(\d+))?|\((\d+)(?:, ?(\d+))?\))/;
function trimWeb(u: string) {
  u = u.replace(/["'`<>].*$/, '');
  for (;;) {
    const cut = u.replace(/[.,;:!?*]+$/, ''), last = cut.at(-1), open = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : '';
    // 짝이 맞는 괄호는 주소의 일부다.
    const extra = open && cut.split(last!).length > cut.split(open).length;
    if (!extra) return cut;
    u = cut.slice(0, -1);
  }
}
/** 이 글이 가리킬 만한 파일 이름들. 진짜 있는지는 데몬 쪽 도우미가 본다. */
function fileNames(t: string) {
  const bare = t.replace(/[^\x21-\x7e]+$/, ''), out = [t, bare, t.replace(/[.…]+$/, ''), bare.replace(/\.+$/, ''), t.replace(/^…+[\\/]?/, '')];
  for (const n of [...out]) if (/^[ab]\//.test(n)) out.push(n.slice(2)); // diff의 a/, b/
  return [...new Set(out)].filter(n => n.length > 2 && /[\\/.]/.test(n) && /[\p{L}\p{N}]/u.test(n));
}

/** 키 하나를 터미널 바이트로. null이면 터미널에 보내지 않는다. */
function encodeKey(e: KeyboardEvent, appCursor: boolean | undefined) {
  const { key, shiftKey: shift, altKey: alt, ctrlKey: ctrl } = e;
  const code = 1 + Number(shift) + 2 * Number(alt) + 4 * Number(ctrl);
  const letter = (c: string) => (code > 1 ? `\x1b[1;${code}${c}` : appCursor ? `\x1bO${c}` : `\x1b[${c}`);
  const tilde = (n: number | undefined) => (code > 1 ? `\x1b[${n};${code}~` : `\x1b[${n}~`);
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
    const n = +f[1]!;
    if (n <= 4) return code > 1 ? `\x1b[1;${code}${'PQRS'[n - 1]}` : `\x1bO${'PQRS'[n - 1]}`;
    return n <= 12 ? tilde([15, 17, 18, 19, 20, 21, 23, 24][n - 5]) : null;
  }
  // 한글 상태에서도 Ctrl+C 등이 되도록 글자 대신 자판 위치를 본다.
  const latin = /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase();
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
const LINES: Record<string, [left: number, right: number, up: number, down: number]> = {
  '─': [1, 1, 0, 0], '│': [0, 0, 1, 1], '┌': [0, 1, 0, 1], '┐': [1, 0, 0, 1], '└': [0, 1, 1, 0], '┘': [1, 0, 1, 0],
  '├': [0, 1, 1, 1], '┤': [1, 0, 1, 1], '┬': [1, 1, 0, 1], '┴': [1, 1, 1, 0], '┼': [1, 1, 1, 1],
  '╴': [1, 0, 0, 0], '╶': [0, 1, 0, 0], '╵': [0, 0, 1, 0], '╷': [0, 0, 0, 1],
  '━': [2, 2, 0, 0], '┃': [0, 0, 2, 2],
};
const ROUND: Record<string, [number, number]> = { '╭': [1, 1], '╮': [-1, 1], '╰': [1, -1], '╯': [-1, -1] };
// 왼위 1, 오른위 2, 왼아래 4, 오른아래 8
const QUADS: Record<string, number> = { '▘': 1, '▝': 2, '▖': 4, '▗': 8, '▚': 9, '▞': 6, '▛': 7, '▜': 11, '▙': 13, '▟': 14 };

function drawShape(g: CanvasRenderingContext2D, ch: string, x: number, y: number, w: number, h: number, unit: number) {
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

/** 줄 안의 자리: [처음 칸, 끝 칸). 찾은 글에는 지금 고른 것인지가 붙는다. */
type Span = [from: number, to: number];
type FoundSpan = [from: number, to: number, now: boolean];
type Cell = [column: number, row: number];
/** 화면에 나온 주소나 파일. 파일은 path를 찾기 전까지 후보(names)만 있다. */
interface TermLink { rows: Record<number, Span>; url?: string; names?: string[]; path?: string | null; at?: Spot | null; seen?: string }
interface TermEvents {
  input(data: string): void;
  paste(text: string): void;
  scroll(lines: number): void;
  image(id: number): Promise<Answers['image']>;
  focus(): void;
  find(names: string[]): Promise<string | null>;
  open(link: TermLink): void;
}
interface Picture { generation: number; bitmap: ImageBitmap | null }

class Term {
  readonly box: HTMLElement;
  readonly on: TermEvents;
  readonly canvas: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  readonly area: HTMLTextAreaElement;
  frame: Frame | null = null;
  owner: string | null | undefined;
  /** 줄마다 마지막으로 그린 내용. */
  rows: (string | null)[] = [];
  images = new Map<number, Picture>();
  pictures = '';
  sel: { a: Cell; b: Cell } | null = null;
  wheel = 0;
  /** 찾은 글. rows는 줄마다의 글. */
  marks: { rows: string[]; at: Map<number, FoundSpan[]> } | null = null;
  /** 마우스 아래의 링크. */
  link: TermLink | null = null;
  pressed: TermLink | null = null;
  looks = 0;
  over: string | null = null;
  size: number;
  dpr = 1;
  px = 0;
  cw = 1;
  ch = 1;
  pad = 0;
  grid = { cols: 0, rows: 0 };
  last: Cell | null = null;
  from: Cell = [0, 0];

  constructor(box: HTMLElement, on: TermEvents) {
    this.box = box;
    this.on = on;
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { alpha: false })!;
    this.area = document.createElement('textarea');
    for (const k of ['autocapitalize', 'autocomplete', 'autocorrect']) this.area.setAttribute(k, 'off');
    this.area.spellcheck = false;
    this.area.setAttribute('aria-label', tr('터미널 입력'));
    box.append(this.canvas, this.area);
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
  resize(): { cols: number; rows: number } {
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
    this.g.fillStyle = TC.bg;
    this.g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.draw();
  }

  /** 다른 탭으로 바꾸면 owner가 달라진다. */
  show(frame: Frame | null, owner: string | null | undefined) {
    if (owner !== this.owner) {
      this.owner = owner;
      this.sel = null;
      this.link = null;
      this.unlink();
      for (const i of this.images.values()) i.bitmap?.close();
      this.images.clear();
      this.frame = frame;
      this.redraw();
      return;
    }
    if (this.frame && frame && this.frame.scrolled !== frame.scrolled) this.sel = null;
    this.frame = frame;
    if (this.link && this.link.seen !== this.linkText(this.link)) this.unlink();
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
      const under = this.link?.rows[y];
      const marks = this.marks && f ? this.marked(y) : null;
      const key = JSON.stringify([lines[y], cur, cur >= 0 && focused, span, under, marks]);
      if (this.rows[y] === key) continue;
      this.rows[y] = key;
      this.line(lines[y] || [], y, cur, focused, span, marks);
      if (under) { g.fillStyle = TC.link; const t = Math.max(1, Math.round(this.dpr)); g.fillRect(this.pad + under[0] * this.cw, (y + 1) * this.ch - 2 * t, (under[1] - under[0]) * this.cw, t); }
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

  /** 이 줄에서 찾은 글의 칸: [[처음, 끝, 지금 것]] */
  marked(y: number): FoundSpan[] | null {
    const row = (this.frame?.top || 0) + y, at = this.marks?.at.get(row);
    if (!at) return null;
    const starts: Span[] = [];
    let x = 0, text = '';
    for (const r of this.frame?.lines[y] || []) for (const c of r.one ? [r.t] : r.t) { const w = r.wide ? 2 : 1; for (let k = 0; k < c.length; k++) starts.push([x, x + w]); text += c; x += w; }
    // 그사이 화면이 바뀌었으면 다시 찾을 때까지 표시하지 않는다.
    if (text.trimEnd() !== this.marks?.rows[row]) return null;
    return at.map(([a, b, now]) => [starts[a]![0], starts[b - 1]![1], now]);
  }

  line(runs: Run[], y: number, cursor: number, focused: boolean, span: Span | null, marks: FoundSpan[] | null) {
    const { g, cw, ch, pad } = this, top = y * ch;
    g.fillStyle = TC.bg;
    g.fillRect(0, top, this.canvas.width, ch);
    const cells: [column: number, width: number, text: string, run: Run][] = [];
    let x = 0;
    for (const r of runs) {
      const w = r.wide ? 2 : 1;
      for (const c of r.one ? [r.t] : r.t) { cells.push([x, w, c, r]); x += w; }
    }
    const paint = (r: Run): [string, string] => {
      let fg = color(r.fg, TC.fg)!, bg = color(r.bg, TC.bg)!;
      if (r.attr! & INVERSE) [fg, bg] = [bg, fg];
      return [TC.light ? readable(fg, bg) : fg, bg];
    };
    // 배경을 먼저 모두 칠해야 옆 칸으로 살짝 넘친 글자가 잘리지 않는다.
    for (const [x, w, , r] of cells) {
      const bg = paint(r)[1];
      if (bg !== TC.bg) { g.fillStyle = bg; g.fillRect(pad + x * cw, top, w * cw, ch); }
    }
    for (const [a, b, now] of marks || []) { g.fillStyle = now ? TC.now : TC.found; g.fillRect(pad + a * cw, top, (b - a) * cw, ch); }
    if (span) { g.fillStyle = TC.select; g.fillRect(pad + span[0] * cw, top, (span[1] - span[0]) * cw, ch); }
    const under = (cells.find(c => c[0] === cursor)?.[1] || 1) * cw; // 두 칸 글자 위에서는 커서도 두 칸
    if (cursor >= 0 && focused) { g.fillStyle = TC.fg; g.fillRect(pad + cursor * cw, top, under, ch); }
    g.textBaseline = 'middle';
    const unit = Math.max(1, Math.round(this.dpr));
    for (const [x, w, c, r] of cells) {
      if (c.codePointAt(0) === PLACEHOLDER || r.attr! & HIDDEN) continue;
      const left = pad + x * cw;
      g.fillStyle = cursor === x && focused ? TC.bg : paint(r)[0];
      g.globalAlpha = r.attr! & DIM ? 0.55 : 1;
      if (c !== ' ' && !drawShape(g, c, left, top, w * cw, ch, unit)) {
        g.font = `${r.attr! & ITALIC ? 'italic ' : ''}${r.attr! & BOLD ? '700 ' : ''}${this.px}px ${FONT}`;
        // 대체 글꼴의 글자가 칸보다 넓으면 칸에 맞춰 줄인다.
        const real = c.charCodeAt(0) > 126 ? g.measureText(c).width : 0;
        const room = w * cw;
        if (w === 2) g.fillText(c, left + Math.max(0, (room - real) / 2), top + ch / 2, room);
        else g.fillText(c, left, top + ch / 2, real > room * 1.2 ? room : undefined);
      }
      if (r.attr! & UNDERLINE) g.fillRect(left, top + ch - 2 * unit, w * cw, unit);
      if (r.attr! & STRIKE) g.fillRect(left, top + Math.round(ch / 2), w * cw, unit);
    }
    g.globalAlpha = 1;
    if (cursor >= 0 && !focused) {
      g.strokeStyle = TC.fg;
      g.lineWidth = unit;
      g.strokeRect(pad + cursor * cw + unit / 2, top + unit / 2, under - unit, ch - unit);
    }
  }

  picture(g: CanvasRenderingContext2D, p: Placed) {
    let i = this.images.get(p.id);
    if (!i || i.generation !== p.generation) {
      i?.bitmap?.close();
      const fresh: Picture = { generation: p.generation, bitmap: null };
      i = fresh;
      this.images.set(p.id, fresh);
      this.on.image(p.id).then(async v => {
        const rgba = Uint8ClampedArray.from(atob(v.rgba), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new ImageData(rgba, v.width, v.height));
        if (this.images.get(p.id) !== fresh) return bitmap.close();
        fresh.bitmap = bitmap;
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

  linkText(l: Pick<TermLink, 'rows'>) { return JSON.stringify(Object.keys(l.rows).map(y => this.frame?.lines[Number(y)])); }
  unlink() {
    this.looks++;
    this.over = null;
    if (!this.link) return;
    this.link = null;
    this.box.style.cursor = this.box.title = '';
    this.draw();
  }

  /** 이 칸에 걸친 주소나 파일 후보. 끝까지 찬 줄은 다음 줄과 이어서 본다. */
  linksAt(x: number, y: number): TermLink[] {
    const { lines, cols } = this.frame || {};
    if (!lines?.[y]) return [];
    const cells = (i: number) => {
      const out: [text: string, column: number, width: number][] = [];
      let n = 0;
      for (const r of lines[i] || []) for (const c of r.one ? [r.t] : r.t) { const w = r.wide ? 2 : 1; out.push([c, n, w]); n += w; }
      return out;
    };
    const full = (i: number) => { const c = lines[i] && cells(i).at(-1); return !!c && c[0].trim() !== '' && c[1] + c[2] >= cols!; };
    let a = y, b = y, text = '', at = -1;
    while (y - a < 5 && a > 0 && full(a - 1)) a--;
    while (b - y < 5 && lines[b + 1] && full(b)) b++;
    const map: [row: number, column: number, width: number][] = [];
    for (let i = a; i <= b; i++) for (const [c, n, w] of cells(i)) {
      if (i === y && x >= n && x < n + w) at = text.length;
      for (let k = 0; k < c.length; k++) map.push([i, n, w]);
      text += c;
    }
    if (at < 0 || !text[at]!.trim()) return [];
    const span = (from: number, len: number) => {
      const rows: Record<number, Span> = {};
      for (const [i, n, w] of map.slice(from, from + len)) rows[i] = [Math.min(rows[i]?.[0] ?? n, n), n + w];
      return rows;
    };
    const hit = (m: RegExpExecArray, len: number) => at >= m.index && at < m.index + len;
    for (const m of text.matchAll(WEB)) { const url = trimWeb(m[0]); if (hit(m, url.length) && url.length > 10) return [{ url, rows: span(m.index, url.length) }]; }
    const out: TermLink[] = [], add = (m: RegExpExecArray, name: string) => {
      const mark = /#L(\d+)(?:[-:].*)?$/.exec(name), p = mark ? null : PLACE.exec(text.slice(m.index + m[0].length)), len = m[0].length + (p?.[0].length || 0);
      if (!hit(m, len)) return;
      const names = fileNames(mark ? name.slice(0, mark.index) : name), row = +(mark?.[1] || p?.[1] || p?.[3] || 0);
      if (names.length) out.push({ names, at: row ? [row, +(p?.[2] || p?.[4] || 1), 0] : null, rows: span(m.index, len) });
    };
    for (const m of text.matchAll(QUOTED)) add(m, m[2]!);
    for (const m of text.matchAll(FILE)) add(m, m[0]);
    return out;
  }
  async hover(e: MouseEvent) {
    const at = this.cell(e), key = at.join();
    if (key === this.over) return;
    this.over = key;
    const r = this.link?.rows[at[1]];
    if (r && at[0] >= r[0] && at[0] < r[1]) return;
    this.unlink();
    this.over = key;
    const mine = this.looks;
    for (const l of this.linksAt(...at)) {
      if (!l.url) l.path = await this.on.find(l.names!);
      if (mine !== this.looks) return;
      if (!l.url && !l.path) continue;
      this.link = { ...l, seen: this.linkText(l) };
      const own = this.frame?.mouse;
      this.box.style.cursor = 'pointer';
      this.box.title = own && l.url ? tr`${MAC ? '⌘' : 'Ctrl'}+클릭으로 열기` : '';
      return this.draw();
    }
  }

  selected(y: number): Span | null {
    if (!this.sel) return null;
    let { a, b } = this.sel;
    if (a[1] > b[1] || (a[1] === b[1] && a[0] > b[0])) [a, b] = [b, a];
    if (y < a[1] || y > b[1]) return null;
    const from = y === a[1] ? a[0] : 0, to = y === b[1] ? b[0] + 1 : this.frame?.cols || 0;
    return to > from ? [from, to] : null;
  }

  selection() {
    if (!this.sel || !this.frame) return '';
    const out: string[] = [];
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

  cell(e: MouseEvent): Cell {
    const r = this.canvas.getBoundingClientRect(), g = this.grid;
    const at = (v: number, max: number) => Math.min(Math.max(0, v), Math.max(0, max - 1));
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
      if (text) { e.clipboardData!.setData('text/plain', text); e.preventDefault(); }
    });
    area.addEventListener('paste', e => {
      e.preventDefault();
      const text = e.clipboardData!.getData('text/plain');
      if (text) this.on.paste(text);
      // 이미지는 Claude Code가 클립보드에서 직접 읽는다. Windows의 단축키는 Alt+V다.
      else if ([...e.clipboardData!.items].some(i => i.type.startsWith('image/'))) this.on.input(MAC ? '\x16' : '\x1bv');
    });
    area.addEventListener('focus', () => { this.on.focus(); this.draw(); });
    area.addEventListener('blur', () => this.draw());

    const report = (code: number, e: MouseEvent, end: string) => {
      const [x, y] = this.cell(e);
      this.on.input(`\x1b[<${code};${x + 1};${y + 1}${end}`);
    };
    let held: 'select' | 'file' | number | null = null; // 'select', 프로그램에 전하는 버튼 번호, 또는 'file'(파일 이름을 누른 채 아직 끌지 않음)
    // Claude Code처럼 마우스를 직접 쓰는 화면에서도 파일 이름은 우리가 연다. 글을 쓰는 줄은 커서를 옮기는 클릭이라 넘긴다.
    const file = (e: MouseEvent) => e.button === 0 && !e.altKey && this.link?.path && !this.link.rows[this.frame?.cursor?.[1] ?? -1];
    let first: PointerEvent | null = null;
    box.addEventListener('pointerdown', e => {
      e.preventDefault();
      this.focus();
      this.pressed = null;
      if (this.link && e.button === 0 && (MAC ? e.metaKey : e.ctrlKey)) return this.on.open(this.link);
      box.setPointerCapture(e.pointerId);
      if (this.frame?.mouse && !e.shiftKey) {
        this.last = this.cell(e);
        if (file(e)) { held = 'file'; first = e; this.pressed = this.link; return; }
        held = e.button;
        report(held, e, 'M');
      } else if (e.button === 0) {
        held = 'select';
        this.pressed = e.shiftKey ? null : this.link;
        this.from = this.cell(e);
        this.sel = null;
        this.draw();
      }
    });
    box.addEventListener('pointermove', e => {
      if (held === null) return this.hover(e);
      const at = this.cell(e);
      if (this.last && at[0] === this.last[0] && at[1] === this.last[1]) return;
      this.last = at;
      if (held === 'file') report(held = 0, first!, 'M'); // 끌기 시작했으니 미뤄 둔 누름부터 전한다.
      if (held !== 'select') return report(held + 32, e, 'M');
      this.sel = { a: this.from, b: at };
      this.draw();
    });
    const up = (e: PointerEvent) => {
      if (held === 'file') { if (e.type === 'pointerup') this.on.open(this.pressed!); }
      else if (held !== null && held !== 'select') report(held, e, 'm');
      // 끌지 않고 누르기만 했으면 연다.
      else if (held === 'select' && e.type === 'pointerup' && !this.sel && this.pressed && this.pressed === this.link) this.on.open(this.link);
      held = null;
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('pointerleave', () => this.unlink());
    box.addEventListener('dblclick', e => {
      if (this.frame?.mouse && !e.shiftKey) return;
      const [x, y] = this.cell(e), cells: string[] = [];
      for (const r of this.frame?.lines[y] || []) for (const c of r.one ? [r.t] : r.t) cells.push(...(r.wide ? [c, c] : [c]));
      const word = (i: number) => cells[i] !== undefined && !/[\s"'`()[\]{}<>│|,;]/.test(cells[i]);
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
