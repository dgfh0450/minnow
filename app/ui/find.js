// 터미널 안에서 찾기. 데몬에서 지난 출력까지 글을 받아 여기서 맞춰 본다.

const MAX_HITS = 5000;
class Finder {
  constructor(term, id) {
    Object.assign(this, { term, id, on: false, text: '', case: false, regex: false, hits: [], at: -1, no: 0, last: 0 });
    this.input = h('input', { placeholder: '터미널에서 찾기...', spellcheck: false, 'aria-label': '터미널에서 찾기', oninput: e => { if (!e.isComposing) this.type(); }, oncompositionend: () => this.type() });
    this.count = h('span.count', { role: 'status' });
    const flag = (k, t, label) => h('button.flag', { title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: e => { this[k] = !this[k]; e.currentTarget.classList.toggle('on', this[k]); e.currentTarget.setAttribute('aria-pressed', String(this[k])); this.type(); this.input.focus(); } }, t);
    this.note = h('button.seg.note-line', { hidden: true, title: 'Claude가 화면을 직접 다시 그려서 지난 대화는 터미널에 남지 않습니다', onclick: () => { const q = this.text; this.close(); searchHistory(q); } }, '이 화면에서만 찾습니다 · 대화 기록에서 찾기');
    this.bar = h('div.term-find', { hidden: true, role: 'search', onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      if (e.key === 'Enter' && e.target === this.input) { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
    } }, h('div.line', {}, this.input, flag('case', 'Aa', '대소문자 구분'), flag('regex', '.*', '정규식'), this.count,
      iconButton('up', '이전 일치 항목 (Shift+Enter)', () => this.step(-1), '.small'), iconButton('down', '다음 일치 항목 (Enter)', () => this.step(1), '.small'), iconButton('x', '닫기 (Esc)', () => this.close(), '.small')), this.note);
    // 터미널이 마우스를 가로채지 않게 한다.
    for (const k of ['pointerdown', 'pointermove', 'dblclick', 'wheel']) this.bar.addEventListener(k, e => e.stopPropagation());
    term.box.append(this.bar);
  }
  open() {
    if (!this.id()) return;
    this.on = true;
    this.owner = this.id();
    this.bar.hidden = false;
    this.input.focus();
    this.input.select();
    this.run();
  }
  close(focus = true) {
    if (!this.on) return;
    Object.assign(this, { on: false, hits: [], at: -1, no: this.no + 1 });
    this.bar.hidden = true;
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
    if (q) try { re = new RegExp(this.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), this.case ? 'g' : 'gi'); } catch { error = '잘못된 정규식'; }
    const now = this.hits[this.at];
    let hits = [], text = { rows: [], wrapped: [] };
    if (re) try { text = await invoke('call_slow', { op: { op: 'history', agent: this.owner } }); } catch (e) { error = /unknown variant/.test(e) ? '데몬을 다시 켜야 합니다' : String(e); }
    if (no !== this.no) return;
    this.last = Date.now();
    if (re && !error) hits = findHits(text, re);
    const f = this.term.frame, rows = f?.lines.length || 0, top = f?.top || 0;
    this.hits = hits;
    // 처음에는 보고 있는 화면에서 가장 아래 것부터 고른다.
    const near = now ? hits.findIndex(m => m[0].row > now[0].row || (m[0].row === now[0].row && m[0].from >= now[0].from)) : hits.findLastIndex(m => m[0].row < top + rows);
    this.at = near < 0 ? hits.length - 1 : near;
    if (!now && hits.length && near < 0) this.at = 0;
    this.count.textContent = error || (!q ? '' : !hits.length ? '결과 없음' : `${this.at + 1}/${hits.length}${hits.length >= MAX_HITS ? '+' : ''}`);
    this.count.title = error;
    this.count.classList.toggle('bad', !!error);
    this.note.hidden = !(f?.mouse && agent(this.owner)?.tab === 'claude' && text.rows.length <= rows && q);
    this.show(text.rows, go);
  }
  step(by) {
    if (!this.hits.length) return;
    this.at = (this.at + by + this.hits.length) % this.hits.length;
    this.count.textContent = `${this.at + 1}/${this.hits.length}${this.hits.length >= MAX_HITS ? '+' : ''}`;
    this.show(this.rows, true);
  }
  show(rows, go) {
    this.rows = rows;
    const marks = new Map(), now = this.hits[this.at];
    for (const m of this.hits) for (const p of m) (marks.get(p.row) || marks.set(p.row, []).get(p.row)).push([p.from, p.to, m === now]);
    this.term.marks = { rows, at: marks };
    this.term.draw();
    const f = this.term.frame;
    if (go && now && f && (now[0].row < f.top || now[0].row >= f.top + f.lines.length)) act('scroll_to', { agent: this.owner, row: Math.max(0, now[0].row - Math.floor(f.lines.length / 2)) });
  }
}
/** 이어진 줄은 하나로 붙여 찾고, 찾은 자리를 줄마다 나눈다: [[{row, from, to}...]...] */
function findHits({ rows, wrapped }, re) {
  const joined = new Set(wrapped), out = [];
  for (let y = 0; y < rows.length; y++) {
    const first = y;
    while (joined.has(y) && y + 1 < rows.length) y++;
    const text = first === y ? rows[y] : rows.slice(first, y + 1).join('');
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      const parts = [];
      for (let r = first, start = 0; r <= y; start += rows[r++].length) {
        const from = Math.max(0, m.index - start), to = Math.min(rows[r].length, m.index + m[0].length - start);
        if (from < to) parts.push({ row: r, from, to });
      }
      out.push(parts);
      if (out.length >= MAX_HITS) return out;
    }
  }
  return out;
}
function searchHistory(q) {
  st.view = 'sessions';
  store('view', st.view);
  if (!st.panelOpen) togglePanel();
  H.scope = 'space';
  loadSessions();
  searchSessions(q);
  refresh();
  const f = $('panel-head').querySelector('.find');
  if (f) { f.value = q; f.focus(); }
}
