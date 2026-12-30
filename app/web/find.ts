// 터미널 안에서 찾기. 데몬에서 지난 출력까지 글을 받아 여기서 맞춰 본다.

const MAX_HITS = 5000;
type FindPart = { row: number; from: number; to: number };
class Finder {
  readonly term: Term;
  readonly id: () => string | null | undefined;
  on = false;
  text = '';
  case = false;
  regex = false;
  /** 찾은 것마다 걸친 줄들. */
  hits: FindPart[][] = [];
  at = -1;
  no = 0;
  last = 0;
  owner: string | null | undefined;
  seen: string | null | undefined;
  rows: string[] = [];
  timer: number | undefined;
  readonly input: HTMLInputElement;
  readonly count: HTMLElement;
  readonly note: HTMLElement;
  readonly bar: HTMLElement;
  constructor(term: Term, id: () => string | null | undefined) {
    this.term = term;
    this.id = id;
    this.input = h('input', { placeholder: tr('터미널에서 찾기...'), spellcheck: false, 'aria-label': tr('터미널에서 찾기'), oninput: e => { if (!e.isComposing) this.type(); }, oncompositionend: () => this.type() });
    this.count = h('span.count', { role: 'status' });
    const flag = (k: 'case' | 'regex', t: string, label: string) => h('button.flag', { title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: e => { this[k] = !this[k]; e.currentTarget.classList.toggle('on', this[k]); e.currentTarget.setAttribute('aria-pressed', String(this[k])); this.type(); this.input.focus(); } }, t);
    this.note = h('button.seg.note-line', { hidden: true, title: tr('Claude가 화면을 직접 다시 그려서 지난 대화는 터미널에 남지 않습니다'), onclick: () => { const q = this.text; this.close(); searchHistory(q); } }, tr('이 화면에서만 찾습니다 · 대화 기록에서 찾기'));
    this.bar = h('div.term-find', { hidden: true, role: 'search', onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      if (e.key === 'Enter' && e.target === this.input) { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
    } }, h('div.line', {}, this.input, flag('case', 'Aa', tr('대소문자 구분')), flag('regex', '.*', tr('정규식')), this.count,
      iconButton('up', tr('이전 일치 항목 (Shift+Enter)'), () => this.step(-1), '.small'), iconButton('down', tr('다음 일치 항목 (Enter)'), () => this.step(1), '.small'), iconButton('x', tr('닫기 (Esc)'), () => this.close(), '.small')), this.note);
    // 터미널이 마우스를 가로채지 않게 한다.
    for (const k of ['pointerdown', 'pointermove', 'dblclick', 'wheel']) this.bar.addEventListener(k, e => e.stopPropagation());
    term.box.append(this.bar);
  }
  open() {
    if (!this.id()) return;
    this.on = true;
    this.owner = this.id();
    this.bar!.hidden = false;
    this.input.focus();
    this.input.select();
    this.run();
  }
  close(focus = true) {
    if (!this.on) return;
    Object.assign(this, { on: false, hits: [], at: -1, no: this.no + 1 });
    if (this.bar) this.bar.hidden = true;
    this.term.marks = null;
    this.term.draw();
    if (focus) this.term.focus();
  }
  type() { this.text = this.input.value; this.at = -1; clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), 120); }
  /** 화면이 바뀌면 다시 찾되 보던 자리는 지킨다. */
  changed() {
    if (!this.on) return;
    if (this.id() !== this.owner) return this.close(false);
    const f = this.term.frame, seen = f && JSON.stringify([f.top, f.lines]);
    if (seen === this.seen) return;
    this.seen = seen;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(false), Math.max(100, 800 - (Date.now() - this.last)));
  }
  async run(go = true) {
    const no = ++this.no, q = this.text;
    let re = null, error = '';
    if (q) try { re = new RegExp(this.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), this.case ? 'g' : 'gi'); } catch { error = tr('잘못된 정규식'); }
    const now = this.hits[this.at];
    let hits: FindPart[][] = [], text: TermHistory = { rows: [], wrapped: [] };
    if (re) try { text = await slow('history', { agent: this.owner! }); } catch (e) { error = /unknown variant/.test(String(e)) ? tr('데몬을 다시 켜야 합니다') : String(e); }
    if (no !== this.no) return;
    this.last = Date.now();
    if (re && !error) hits = findHits(text, re);
    const f = this.term.frame, rows = f?.lines.length || 0, top = f?.top || 0;
    this.hits = hits;
    // 처음에는 보고 있는 화면에서 가장 아래 것부터 고른다.
    const near = now ? hits.findIndex(m => m[0]!.row > now[0]!.row || (m[0]!.row === now[0]!.row && m[0]!.from >= now[0]!.from)) : hits.findLastIndex(m => m[0]!.row < top + rows);
    this.at = near < 0 ? hits.length - 1 : near;
    if (!now && hits.length && near < 0) this.at = 0;
    this.count.textContent = error || (!q ? '' : !hits.length ? tr('결과 없음') : `${this.at + 1}/${hits.length}${hits.length >= MAX_HITS ? '+' : ''}`);
    this.count.title = error;
    this.count.classList.toggle('bad', !!error);
    this.note.hidden = !(f?.mouse && agent(this.owner)?.tab === 'claude' && cliOf(agent(this.owner)) === 'claude' && text.rows.length <= rows && q);
    this.show(text.rows, go);
  }
  step(by: number) {
    if (!this.hits.length) return;
    this.at = (this.at + by + this.hits.length) % this.hits.length;
    this.count.textContent = `${this.at + 1}/${this.hits.length}${this.hits.length >= MAX_HITS ? '+' : ''}`;
    this.show(this.rows, true);
  }
  show(rows: string[], go: boolean) {
    this.rows = rows;
    const marks = new Map<number, FoundSpan[]>(), now = this.hits[this.at];
    for (const m of this.hits) for (const p of m) (marks.get(p.row) || marks.set(p.row, []).get(p.row)!).push([p.from, p.to, m === now]);
    this.term.marks = { rows, at: marks };
    this.term.draw();
    const f = this.term.frame;
    if (go && now && f && (now[0]!.row < f.top || now[0]!.row >= f.top + f.lines.length)) act('scroll_to', { agent: this.owner!, row: Math.max(0, now[0]!.row - Math.floor(f.lines.length / 2)) });
  }
}
/** 이어진 줄은 하나로 붙여 찾고, 찾은 자리를 줄마다 나눈다: [[{row, from, to}...]...] */
function findHits({ rows, wrapped }: TermHistory, re: RegExp): FindPart[][] {
  const joined = new Set(wrapped), out: FindPart[][] = [];
  for (let y = 0; y < rows.length; y++) {
    const first = y;
    while (joined.has(y) && y + 1 < rows.length) y++;
    const text = first === y ? rows[y]! : rows.slice(first, y + 1).join('');
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      const parts: FindPart[] = [];
      for (let r = first, start = 0; r <= y; start += rows[r++]!.length) {
        const from = Math.max(0, m.index - start), to = Math.min(rows[r]!.length, m.index + m[0].length - start);
        if (from < to) parts.push({ row: r, from, to });
      }
      out.push(parts);
      if (out.length >= MAX_HITS) return out;
    }
  }
  return out;
}
function searchHistory(q: string) {
  st.view = 'sessions';
  store('view', st.view);
  if (!st.panelOpen) togglePanel();
  H.scope = 'space';
  loadSessions();
  searchSessions(q);
  refresh();
  const f = $('panel-head').querySelector<HTMLInputElement>('.find');
  if (f) { f.value = q; f.focus(); }
}

/** 미리보기와 diff에서 찾기. 브라우저의 찾기 막대는 창 바깥쪽에 떠서 대신 파일 영역 안에 둔다. */
class PageFinder {
  on = false;
  case = false;
  regex = false;
  hits: Range[] = [];
  at = -1;
  empty = '';
  owner: string | undefined;
  timer: number | undefined;
  /** 처음 찾을 때 만든다. */
  input!: HTMLInputElement;
  count!: HTMLElement;
  bar?: HTMLElement;
  watch!: MutationObserver;

  build() {
    const flag = (k: 'case' | 'regex', t: string, label: string) => h('button.flag', { title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: e => {
      this[k] = !this[k]; e.currentTarget.classList.toggle('on', this[k]); e.currentTarget.setAttribute('aria-pressed', String(this[k])); this.input.focus(); this.run(true);
    } }, t);
    this.input = h('input', { placeholder: tr('파일에서 찾기...'), spellcheck: false, 'aria-label': tr('파일에서 찾기'),
      oninput: e => { if (!e.isComposing) this.run(true); }, oncompositionend: () => this.run(true) });
    this.count = h('span.count', { role: 'status' });
    this.bar = h('div.term-find.page-find', { hidden: true, role: 'search', onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      if (e.key === 'Enter' && e.target === this.input) { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
    } }, h('div.line', {}, this.input, flag('case', 'Aa', tr('대소문자 구분')), flag('regex', '.*', tr('정규식')), this.count,
      iconButton('up', tr('이전 일치 항목 (Shift+Enter)'), () => this.step(-1), '.small'), iconButton('down', tr('다음 일치 항목 (Enter)'), () => this.step(1), '.small'), iconButton('x', tr('닫기'), () => this.close(), '.small')));
    $('work').append(this.bar);
    // 그림과 코드 색칠이 늦게 들어오거나 파일이 바뀌면 다시 찾는다.
    this.watch = new MutationObserver(() => { clearTimeout(this.timer); this.timer = setTimeout(() => this.changed(), 150); });
  }
  area() { return $('doc').querySelector<HTMLElement>('.md-scroll, .diff'); }
  open() {
    if (!this.area()) return $('doc').querySelector<HTMLInputElement>('input:not([type=checkbox])')?.focus(); // 표에는 행 필터가 있다.
    if (!this.bar) this.build();
    const picked = String(getSelection()).trim();
    if (picked && !picked.includes('\n')) this.input.value = picked.slice(0, 200);
    if (!this.on) this.watch.observe($('doc'), { childList: true, subtree: true });
    Object.assign(this, { on: true, owner: doc()?.id });
    this.bar!.hidden = false;
    this.input.focus();
    this.input.select();
    this.run(true);
  }
  close() {
    if (!this.on) return;
    Object.assign(this, { on: false, hits: [], at: -1 });
    clearTimeout(this.timer);
    this.watch.disconnect();
    if (this.bar) this.bar.hidden = true;
    this.paint();
    if (document.activeElement instanceof HTMLElement && this.bar?.contains(document.activeElement)) document.activeElement.blur();
  }
  changed() {
    if (!this.on) return;
    if ($('doc').hidden || st.board || doc()?.id !== this.owner || !this.area()) return this.close();
    this.run(false);
  }
  /** 파일 영역의 오른쪽 위. 스크롤 막대와 목차를 가리지 않는다. */
  place() {
    const a = this.area();
    if (!a || !this.bar) return;
    const box = a.getBoundingClientRect(), work = $('work').getBoundingClientRect();
    this.bar.style.top = `${box.top - work.top + 8}px`;
    this.bar.style.right = `${work.right - box.left - a.clientWidth + 10}px`;
    this.bar.style.width = `${Math.min(400, a.clientWidth - 20)}px`;
  }
  run(go: boolean) {
    this.place();
    const q = this.input.value, old = this.at;
    let re = null, error = '';
    if (q) try { re = new RegExp(this.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), this.case ? 'g' : 'gi'); } catch { error = tr('잘못된 정규식'); }
    this.hits = re ? this.search(re) : [];
    const top = this.area()!.getBoundingClientRect().top;
    this.at = go ? this.hits.findIndex(r => r.getBoundingClientRect().bottom > top) : Math.min(old, this.hits.length - 1);
    if (this.at < 0 && this.hits.length) this.at = 0;
    this.count.title = error;
    this.count.classList.toggle('bad', !!error);
    this.empty = error || (q ? tr('결과 없음') : '');
    this.paint(go);
  }
  /** 굵은 글씨나 색칠한 코드처럼 나뉜 글도 한 문단 안에서는 이어서 찾는다. */
  search(re: RegExp) {
    const area = this.area(), out: Range[] = [];
    if (!area) return out;
    const walk = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    let nodes: Text[] = [], block: HTMLElement | null = null;
    const flush = () => {
      const text = nodes.map(n => n.data).join('');
      const spot = (i: number, end?: boolean): [Text, number] => { for (const n of nodes) { if (i < n.length || (end && i === n.length)) return [n, i]; i -= n.length; } throw new RangeError('spot'); };
      for (const m of text.matchAll(re)) {
        if (!m[0]) continue;
        if (out.length >= MAX_HITS) break;
        const r = new Range();
        r.setStart(...spot(m.index));
        r.setEnd(...spot(m.index + m[0].length, true));
        if (r.getClientRects().length) out.push(r);
      }
      nodes = [];
    };
    for (let n; (n = walk.nextNode() as Text | null);) {
      if (!n.parentElement?.checkVisibility()) continue; // 접힌 글은 건너뛴다.
      const b = n.parentElement.closest<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6, td, th, pre, div, section, summary, text, foreignObject');
      if (b !== block) { flush(); block = b; }
      nodes.push(n);
    }
    flush();
    return out;
  }
  step(by: number) {
    if (!this.hits.length) return;
    this.at = (this.at + by + this.hits.length) % this.hits.length;
    this.paint(true);
  }
  paint(go?: boolean) {
    const now = this.hits[this.at];
    if (window.Highlight) {
      CSS.highlights.set('found', new Highlight(...this.hits.filter(r => r !== now)));
      CSS.highlights.set('found-now', new Highlight(...(now ? [now] : [])));
    }
    this.count.textContent = now ? `${this.at + 1}/${this.hits.length}${this.hits.length >= MAX_HITS ? '+' : ''}` : this.on ? this.empty : '';
    if (!go || !now) return;
    const a = this.area()!.getBoundingClientRect(), r = now.getBoundingClientRect();
    if (r.top < a.top + 50 || r.bottom > a.bottom - 20) now.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  }
}
const PageFind = new PageFinder();
addEventListener('resize', () => PageFind.on && PageFind.changed());
