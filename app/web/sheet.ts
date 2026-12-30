// 표 뷰어: CSV와 스프레드시트를 보기만 한다. 보이는 줄만 그린다.

const isCsv = (p: string) => /\.(csv|tsv)$/i.test(p);
const GRID_ROW = 24, GRID_MAX = 20000;
/** 0 → A, 26 → AA */
const colName = (n: number): string => (n < 26 ? '' : colName(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + n % 26);

/** 따옴표 안의 쉼표와 줄바꿈을 지킨다. 구분자는 첫 줄에서 가장 많이 나온 것이다. */
function parseCsv(text: string, tab: boolean) {
  text = text.replace(/^\ufeff/, '');
  const first = /^(?:"(?:[^"]|"")*"|[^"\r\n])*/.exec(text)![0].replace(/"(?:[^"]|"")*"/g, '');
  const sep = tab ? '\t' : [',', '\t', ';', '|'].map((c): [string, number] => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, i = 0;
  for (; i < text.length && rows.length < GRID_MAX; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return { rows, cut: i < text.length };
}

const csvView = (d: FileDoc) => gridView(d, parseCsv(docText(d), /\.tsv$/i.test(d.path)));
function sheetView(d: FileDoc) {
  const box = h('div.md-shell', {}, notice(tr('로드 중...')));
  const open = (at: number | null) => invoke('read_sheet', { path: d.path, at }).then(s => {
    d.sheetAt = s.at;
    if (everywhere(d)) storeShared();
    const tabs = h('div.sheet-tabs', { role: 'tablist' }, s.names.map((n, i) => h(`button.seg${i === s.at ? '.on' : ''}${n.hidden ? '.dim' : ''}`, { role: 'tab', 'aria-selected': String(i === s.at), title: n.hidden ? tr('숨긴 시트') : n.name,
      onclick: () => { d.grid = null; open(i); } }, n.name)));
    box.replaceChildren(h('div.sheet', {}, gridView(d, s), tabs));
    tabs.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, e => box.replaceChildren(notice(tr('스프레드시트를 열지 못했습니다'), String(e), outsideButton(d))));
  open(d.sheetAt ?? null);
  return box;
}

function gridView(d: FileDoc, { rows, cut }: Pick<Sheet, 'rows' | 'cut'>) {
  const keep = d.grid ||= { q: '', top: 0, left: 0, at: null };
  const cols = Math.max(1, rows.reduce((n, r) => Math.max(n, r.length), 0));
  // 앞의 줄들을 보고 너비를 정한다. 한글은 두 칸으로 센다.
  const wide = (t: string) => { let n = 0; for (const c of t.slice(0, 60)) n += c > '\u1100' ? 2 : 1; return n; };
  const widths = Array.from({ length: cols }, (_, c) => { let n = 4; for (let r = 0; r < Math.min(rows.length, 300); r++) n = Math.max(n, wide(rows[r]![c] || '')); return Math.min(340, 18 + n * 7); });
  const head = Math.max(38, 16 + String(rows.length).length * 8), columns = `${head}px ${widths.map(w => `${w}px`).join(' ')}`, full = head + widths.reduce((a, b) => a + b, 0);
  let shown: number[] = [];
  const name = h('b.cell-name'), value = h('div.cell-value'), count = h('small.dim');
  const body = h('div.grid-body'), top = h('div.grid-row.grid-head', { style: `grid-template-columns:${columns}` }, h('span'), widths.map((_, c) => h('span', {}, colName(c))));
  const box = h('div.grid', { tabIndex: 0, role: 'grid', 'aria-label': d.title }, h('div', { style: `width:${full}px` }, top, body));
  const draw = () => {
    const from = Math.max(0, Math.floor(box.scrollTop / GRID_ROW) - 8), to = Math.min(shown.length, from + Math.ceil((box.clientHeight || 900) / GRID_ROW) + 16);
    body.replaceChildren(...shown.slice(from, to).map((r, i) => h('div.grid-row', { style: `grid-template-columns:${columns};top:${(from + i) * GRID_ROW}px` }, h('span.n', {}, String(r + 1)),
      widths.map((_, c) => { const t = rows[r]![c] || ''; return h(`span${/^-?[\d,]*\.?\d+(e[+-]?\d+)?%?$/i.test(t) ? '.num' : ''}${keep.at?.[0] === r && keep.at[1] === c ? '.on' : ''}`, { 'data-at': `${r},${c}` }, t.slice(0, 200)); }))));
  };
  const pick = (at: [number, number] | null) => { keep.at = at; name.textContent = at ? `${colName(at[1])}${at[0] + 1}` : ''; value.textContent = at ? rows[at[0]]?.[at[1]] || '' : ''; };
  const filter = () => {
    const q = keep.q.trim().toLowerCase();
    shown = rows.flatMap((r, i) => (!q || r.some(t => t.toLowerCase().includes(q)) ? [i] : []));
    body.style.height = `${shown.length * GRID_ROW}px`;
    count.textContent = q ? tr`${shown.length.toLocaleString()} / ${rows.length.toLocaleString()}행` : tr`${rows.length.toLocaleString()}행 · ${cols}열`;
    draw();
  };
  box.addEventListener('scroll', () => { keep.top = box.scrollTop; keep.left = box.scrollLeft; draw(); });
  box.addEventListener('click', e => { const at = (e.target as HTMLElement).dataset.at; if (at) { pick(at.split(',').map(Number) as [number, number]); draw(); } });
  box.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyC' && keep.at && !String(getSelection())) { e.preventDefault(); copyText(value.textContent); return; }
    const by = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!by || !shown.length || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const i = keep.at ? Math.max(0, Math.min(shown.length - 1, shown.indexOf(keep.at[0]) + by[0]!)) : 0, c = keep.at ? Math.max(0, Math.min(cols - 1, keep.at[1] + by[1]!)) : 0;
    pick([shown[i]!, c]);
    const y = i * GRID_ROW, x = widths.slice(0, c).reduce((a, b) => a + b, 0);
    if (y < box.scrollTop) box.scrollTop = y; else if (y + GRID_ROW * 2 > box.scrollTop + box.clientHeight) box.scrollTop = y + GRID_ROW * 2 - box.clientHeight;
    if (x < box.scrollLeft) box.scrollLeft = x; else if (x + widths[c]! + head > box.scrollLeft + box.clientWidth) box.scrollLeft = x + widths[c]! + head - box.clientWidth;
    draw();
  });
  const find = h('input', { placeholder: tr('행 필터'), value: keep.q, spellcheck: false, 'aria-label': tr('행 필터'), oninput: () => { keep.q = find.value; box.scrollTop = 0; filter(); } });
  pick(keep.at);
  filter();
  new ResizeObserver(draw).observe(box);
  requestAnimationFrame(() => { box.scrollTop = keep.top; box.scrollLeft = keep.left; draw(); });
  return h('div.grid-view', {}, h('div.grid-bar', {}, name, value, count, find),
    cut && h('p.grid-note', {}, tr`너무 커서 앞부분만 보여 줍니다 (최대 ${GRID_MAX.toLocaleString()}행).`), rows.length ? box : notice(tr('비어 있습니다')));
}
