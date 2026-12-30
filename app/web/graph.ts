// Git 그래프. 가운데에 탭으로 열리고, 보기만 한다.

const ROW = 24, LANE = 12, PAGE = 200;
const LANES = ['#ffb000', '#dc267f', '#40b0a6', '#b66dff', '#ce9178', '#8bc34a'], HEAD_LANE = '#3794ff';
const refKind = (n: string) => (n.startsWith('refs/heads/') ? 'head' : n.startsWith('refs/tags/') ? 'tag' : 'remote');
const refName = (n: string) => n.replace(/^refs\/(heads|tags|remotes)\//, '');
/** 보기는 worktree마다 따로 기억한다. */
const pickOf = (path: string) => { const p = load<Record<string, GraphPick>>('graph', {})[path]; return p === 'all' || Array.isArray(p) || p === 'head' ? p : load('graphAll', false) ? 'all' : 'head'; };

function openGraph(id?: string) {
  if (id) selectSpace(id);
  const x = space();
  if (!x?.path) return;
  const old = docsOf(st.space).find(d => d.kind === 'graph');
  if (old) return selectTab(old.id);
  const d: GraphDoc = { id: 'graph', kind: 'graph', title: tr('Git 그래프'), pinned: true, notes: new Map(), cwd: x.path, root: projectKey(x),
    pick: pickOf(x.path), commits: [], rows: [], refs: [], details: new Map(), sel: null, no: 0, at: 0, drawn: 0, wide: 1, places: new Map(), names: new Map(), tips: [] };
  openDoc(d);
  loadGraph(d);
}

/** 처음부터 다시 읽는다. 이미 더 불러온 만큼은 그대로 보인다. force가 아니면 바뀌었을 때만 읽는다. */
async function loadGraph(d: GraphDoc, force = true) {
  if (!force && (d.loading || Date.now() - d.at < 3000)) return;
  const no = ++d.no, pick = Array.isArray(d.pick) ? { refs: d.pick } : d.pick;
  d.loading = force;
  if (force) drawCenter();
  try {
    const g = await invoke('git_graph', { cwd: d.cwd, pick, skip: 0, limit: Math.min(2000, Math.max(PAGE, d.commits.length)), known: force ? null : d.mark });
    if (no !== d.no) return;
    if (g) { Object.assign(d, g, { error: null }); arrange(d); }
  } catch (e) { if (no === d.no) d.error = String(e); }
  d.loading = false;
  d.at = Date.now();
  if (doc() === d) drawCenter();
}
async function moreCommits(d: GraphDoc) {
  if (d.loading || d.adding || !d.more || d.error) return;
  const no = d.no;
  d.adding = true;
  try {
    const g = await invoke('git_graph', { cwd: d.cwd, pick: { tips: d.tips }, skip: d.commits.length, limit: PAGE, known: null });
    if (g && no === d.no) { d.commits.push(...g.commits); d.more = g.more; arrange(d); }
  } catch (e) { if (no === d.no) { d.more = false; fail(e); } }
  d.adding = false;
  if (doc() === d) drawCenter();
}

/** 커밋마다 점의 자리와 위아래로 이어지는 선을 정한다. 선 하나는 다음에 만날 커밋을 가리킨다. */
function arrange(d: GraphDoc) {
  let lanes: { id: string; color: string }[] = [], next = 0, wide = 1;
  const color = () => LANES[next++ % LANES.length]!;
  d.rows = d.commits.map(c => {
    const found = lanes.findIndex(l => l.id === c.id), at = found < 0 ? lanes.length : found;
    const mine = c.id === d.head ? HEAD_LANE : found < 0 ? color() : lanes[found]!.color, out: typeof lanes = [], lines: GraphRow['lines'] = [];
    lanes.forEach((l, i) => {
      if (l.id !== c.id) { lines.push([i, 0, out.length, 2, l.color]); out.push(l); return; }
      lines.push([i, 0, at, 1, l.color]);
      if (i === found && c.parents.length) { lines.push([at, 1, out.length, 2, mine]); out.push({ id: c.parents[0]!, color: mine }); }
    });
    if (found < 0 && c.parents.length) { lines.push([at, 1, out.length, 2, mine]); out.push({ id: c.parents[0]!, color: mine }); }
    for (const p of c.parents.slice(1)) {
      let to = out.findIndex(l => l.id === p);
      if (to < 0) to = out.push({ id: p, color: color() }) - 1;
      lines.push([at, 1, to, 2, out[to]!.color]);
    }
    lanes = out;
    wide = Math.max(wide, at + 1, out.length);
    return { at, color: mine, lines };
  });
  d.wide = wide;
  d.places = new Map(d.commits.map((c, i) => [c.id, i]));
  d.names = new Map();
  for (const r of d.refs) (d.names.get(r.id) || d.names.set(r.id, []).get(r.id)!).push(r.name);
  for (const l of d.names.values()) l.sort((a, b) => Number(b === `refs/heads/${d.branch}`) - Number(a === `refs/heads/${d.branch}`) || 'hrt'.indexOf(refKind(a)[0]!) - 'hrt'.indexOf(refKind(b)[0]!));
  d.drawn++;
}

function graphLines(row: GraphRow, commit: Commit, head: boolean) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), add = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(svg.namespaceURI, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  };
  const x = (i: number) => i * LANE + 8, y = (n: number) => n * ROW / 2;
  svg.setAttribute('class', 'lanes');
  svg.setAttribute('aria-hidden', 'true');
  // 아이콘에 쓰는 공통 크기를 덮어쓴다.
  svg.style.width = `${x(Math.max(row.at, ...row.lines.flatMap(l => [l[0], l[2]]))) + 8}px`;
  svg.style.height = `${ROW}px`;
  for (const [a, from, b, to, stroke] of row.lines) {
    const mid = (y(from) + y(to)) / 2;
    add('path', { d: a === b ? `M${x(a)} ${y(from)}V${y(to)}` : `M${x(a)} ${y(from)}C${x(a)} ${mid} ${x(b)} ${mid} ${x(b)} ${y(to)}`, fill: 'none', stroke, 'stroke-width': 1.6 });
  }
  const dot = { cx: x(row.at), cy: ROW / 2, stroke: 'none' };
  if (head) add('circle', { ...dot, r: 6, fill: row.color });
  add('circle', { ...dot, r: head ? 2.5 : commit.parents.length > 1 ? 4.5 : 3.8, fill: row.color, ...(head && { style: 'fill:var(--doc)' }) });
  if (!head && commit.parents.length > 1) add('circle', { ...dot, r: 2, style: 'fill:var(--doc)' });
  return svg;
}

/** 이 브랜치가 열려 있는 worktree. */
const spaceAt = (d: GraphDoc, ref: string) => (refKind(ref) === 'head' ? st.spaces.find(x => projectKey(x) === d.root && x.branch === refName(ref)) : null);
function refBadge(d: GraphDoc, ref: string) {
  const x = spaceAt(d, ref), kind = refKind(ref), name = refName(ref), top = x && urgent(tabsOf(x.id)), now = x?.id === st.space;
  const label = [icon(kind === 'head' ? 'branch' : kind === 'remote' ? 'github' : 'tag'), h('span', {}, name)];
  if (!x) return h(`span.ref.${kind}`, { title: name }, label);
  return h(`button.ref.${kind}${now ? '.now' : ''}`, { title: `${name}\n${x.title}${top ? ` · ${LABEL[top.status]}` : ''}${now ? tr('\n지금 보고 있는 워크스페이스') : tr('\n누르면 이 워크스페이스로 전환')}`, onclick: e => { e.stopPropagation(); if (!now) selectSpace(x.id); } },
    top && h(`span.dot.${top.status}`), label);
}

const day = (at: number, full?: boolean) => new Date(at * 1000).toLocaleString(LANG, full ? { dateStyle: 'long', timeStyle: 'short' } : { year: '2-digit', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function commitMenu(e: MouseEvent, d: GraphDoc, c: Commit) {
  const x = (d.names.get(c.id) || []).map(r => spaceAt(d, r)).find(x => x && x.id !== st.space);
  menu(e, [[tr('변경 내용 보기'), () => openCommitDiff(d, c)], x && [tr`워크스페이스로 전환: ${x.title}`, () => selectSpace(x.id)], '-',
    [tr('커밋 해시 복사'), () => copyText(c.id)], [tr('커밋 메시지 복사'), async () => { const v = await commitDetail(d, c.id); copyText(v?.message || c.subject); }],
    d.web && [tr('브라우저에서 커밋 열기'), () => openWeb(d.web + c.id)]]);
}
async function commitDetail(d: GraphDoc, id: string) {
  const old = d.details.get(id);
  if (old?.message !== undefined) return old;
  let v;
  try { v = await invoke('git_commit', { cwd: d.cwd, id }); } catch (e) { v = { error: String(e) }; }
  if (d.details.size > 200) d.details.clear();
  d.details.set(id, v);
  if (doc() === d) drawCenter();
  return v;
}
function selectCommit(d: GraphDoc, id: string | null) {
  d.sel = id;
  drawCenter();
  if (!id) return;
  const i = d.places.get(id), box = d.els!.scroll;
  if (i !== undefined) {
    if (i * ROW < box.scrollTop) box.scrollTop = i * ROW;
    else if ((i + 1) * ROW > box.scrollTop + box.clientHeight - ROW) box.scrollTop = (i + 2) * ROW - box.clientHeight;
  }
  if (!d.details.get(id)?.files) commitDetail(d, id);
}
async function openCommitDiff(d: GraphDoc, c: Commit, file?: string) {
  const id = `commit:${c.id}`, old = docsOf(st.space).find(x => x.id === id);
  if (old?.kind === 'diff') { old.jump = file; return selectTab(id); }
  try {
    const lines = await invoke('git_commit_diff', { cwd: d.cwd, id: c.id });
    if (!lines.length) return toast(tr('이 커밋에는 파일 변경 사항이 없습니다'));
    openDoc({ id, kind: 'diff', commit: c, title: `${c.id.slice(0, 7)} ${c.subject}`, root: st.changes?.root || d.cwd, stamp: id, lines, notes: new Map(), jump: file });
  } catch (e) { fail(e); }
}

function setPick(d: GraphDoc, pick: GraphPick) {
  if (Array.isArray(pick) && !pick.length) pick = 'head';
  store('graph', { ...load<Record<string, GraphPick>>('graph', {}), [d.cwd]: pick });
  Object.assign(d, { pick, commits: [], sel: null });
  loadGraph(d);
}
function graphFilter(e: MouseEvent, d: GraphDoc) {
  let q = '';
  popover(e, (redraw: () => void) => {
    const on = Array.isArray(d.pick) ? d.pick : [], rank = (r: string) => 'hrt'.indexOf(refKind(r)[0]!);
    const names = [...new Set([...on, ...d.refs.map(r => r.name)])].filter(n => refName(n).toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => Number(on.includes(b)) - Number(on.includes(a)) || rank(a) - rank(b) || refName(a).localeCompare(refName(b)));
    return [choices(tr('보기'), on.length ? 'some' : String(d.pick), { head: tr('현재 브랜치'), all: tr('모든 브랜치'), ...(on.length ? { some: tr`선택 ${on.length}개` } : {}) }, v => v !== 'some' && setPick(d, v)),
      h('h5', {}, h('span.fill', {}, tr('선택한 브랜치만 보기'))),
      h('input.find', { value: q, placeholder: tr('브랜치 및 태그 검색'), spellcheck: false, oninput: e => { q = e.target.value; if (!e.isComposing) redraw(); } }),
      h('div.projects', {}, names.slice(0, 100).map(n => h('label.check', {}, h('input', { type: 'checkbox', checked: on.includes(n), onchange: () => setPick(d, on.includes(n) ? on.filter(x => x !== n) : [...on, n]) }),
        h('span', {}, refName(n), h('small', {}, { head: '', remote: tr('원격'), tag: tr('태그') }[refKind(n)])))), names.length > 100 && h('small.hint', {}, tr`${names.length - 100}개 더 있습니다. 검색으로 좁혀 보세요.`), !names.length && h('small.hint', {}, tr('일치하는 항목이 없습니다.')))];
  });
}

function drawGraph(d: GraphDoc) {
  part($('doc'), ['graph', st.space], () => {
    const scroll = h('div.scroll.commits', { tabIndex: 0, role: 'listbox', 'aria-label': tr('커밋'), onscroll: () => drawCommits(d), onkeydown: e => {
      const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 15, PageUp: -15 }[e.key], i = d.places.get(d.sel ?? '');
      if (by && d.commits.length) { e.preventDefault(); selectCommit(d, d.commits[Math.max(0, Math.min(d.commits.length - 1, i === undefined ? 0 : i + by))]!.id); }
      else if (e.key === 'Enter' && i !== undefined && e.target === scroll) openCommitDiff(d, d.commits[i]!);
    } }, h('div.rows'));
    d.els = { bar: h('div.doc-head'), head: h('div.commit.head'), scroll, detail: h('aside.task-detail.commit-detail') };
    new ResizeObserver(() => doc() === d && d.els?.scroll === scroll && drawCommits(d)).observe(scroll);
    if (d.top) setTimeout(() => { scroll.scrollTop = d.top || 0; });
    return [d.els.bar, h('div.task-main', {}, h('div.commit-list', {}, d.els.head, scroll), d.els.detail)];
  });
  const { bar, head, detail } = d.els!, picks = Array.isArray(d.pick) ? d.pick : null;
  part(bar, [d.pick, d.commits.length, d.more, d.loading], () => [
    h('button.btn.filter', { onclick: e => graphFilter(e, d) }, icon('filter'), picks ? (picks.length === 1 ? refName(picks[0]!) : tr`브랜치 ${picks.length}개`) : d.pick === 'all' ? tr('모든 브랜치') : tr('현재 브랜치')),
    h('span.fill.dim', {}, d.loading ? tr('불러오는 중…') : d.commits.length ? tr`커밋 ${d.commits.length}개${d.more ? tr(' 이상') : ''}` : ''),
    iconButton('refresh', tr('커밋 새로고침'), () => { d.details.clear(); loadGraph(d); }, '.small')]);
  d.els!.scroll.parentElement!.style.setProperty('--lanes', `${Math.min(216, Math.max(52, d.wide * LANE + 12))}px`);
  part(head, 0, () => [tr('브랜치 / 태그'), tr('그래프'), tr('메시지'), tr('작성자'), tr('날짜')].map(t => h('span', {}, t)));
  drawCommits(d);
  const c = d.commits[d.places.get(d.sel ?? '') ?? -1], v = c && d.details.get(c.id);
  detail.hidden = !c;
  part(detail, [c?.id, !!v?.files, v?.error, d.drawn], () => {
    if (!c) return [];
    const body = v?.message?.startsWith(c.subject) ? v.message.slice(c.subject.length).trim() : v?.message, names = d.names.get(c.id) || [];
    return [h('header', {}, h('b.fill', {}, c.id.slice(0, 7)), d.web && iconButton('out', tr('브라우저에서 커밋 열기'), () => openWeb(d.web + c.id), '.small'), iconButton('copy', tr('커밋 해시 복사'), () => copyText(c.id), '.small'), iconButton('x', tr('닫기'), () => selectCommit(d, null), '.small')),
      h('h2', {}, c.subject || tr('(메시지 없음)')), names.length > 0 && h('div.labels', {}, names.map(n => refBadge(d, n))), body && h('div.text', {}, body),
      h('dl', {}, h('dt', {}, tr('작성자')), h('dd', {}, h('span.with', {}, face(c.author || '?'), `${c.author} <${c.email}>`)), h('dt', {}, tr('날짜')), h('dd', {}, day(c.at, true)),
        c.parents.length > 0 && [h('dt', {}, tr('부모 커밋')), h('dd', {}, c.parents.map(p => (d.places.has(p) ? h('button.seg.hash', { onclick: () => selectCommit(d, p) }, p.slice(0, 7)) : h('span.hash', {}, p.slice(0, 7)))))]),
      h('h4', {}, h('span.fill', {}, v?.files ? tr`파일 ${v.files.length}` : tr('파일')), !!v?.files?.length && h('button.seg', { onclick: () => openCommitDiff(d, c) }, tr('모두 보기'))),
      v?.error ? h('div.failed', { role: 'alert' }, icon('warn'), h('div.fill.text', {}, tr`커밋 파일을 불러오지 못했습니다\n${v.error}`), h('button.btn', { onclick: () => { d.details.delete(c.id); commitDetail(d, c.id); } }, tr('다시 시도')))
        : !v?.files ? h('p.dim', {}, tr('불러오는 중…')) : !v.files.length ? h('p.dim', {}, tr('이 커밋에는 파일 변경 사항이 없습니다'))
          : h('div.commit-files', {}, v.files.slice(0, 500).map(f => { const cut = f.path.lastIndexOf('/'); return h('button.f', { title: f.path, onclick: () => openCommitDiff(d, c, f.path) }, fileIcon(f.path),
            h(`span.name.${f.kind}`, {}, f.path.slice(cut + 1)), h('span.dir', {}, f.path.slice(0, Math.max(0, cut))), f.added > 0 && h('span.num.plus', {}, `+${f.added}`), f.removed > 0 && h('span.num.minus', {}, `-${f.removed}`), h(`b.${f.kind}`, {}, f.kind)); }),
            v.files.length > 500 && h('div.empty', {}, tr`${v.files.length - 500}개 더 있습니다`))];
  });
}
/** 보이는 줄만 그린다. */
function drawCommits(d: GraphDoc) {
  const box = d.els!.scroll, rows = box.firstElementChild as HTMLElement, n = d.commits.length;
  d.top = box.scrollTop;
  const from = Math.max(0, Math.floor(box.scrollTop / ROW) - 8), to = Math.min(n, Math.ceil((box.scrollTop + box.clientHeight) / ROW) + 8);
  rows.style.height = `${(n + (n ? 1 : 0)) * ROW}px`;
  part(rows, [d.drawn, from, to, d.sel, d.error, d.loading && !n, d.more, st.space, st.spaces.map(x => [x.branch, x.title, urgent(tabsOf(x.id))?.status])], () => {
    if (d.error) return [h('div.empty', {}, /not a git repository/.test(d.error) ? tr('Git 저장소가 아닙니다') : tr`Git 기록을 불러오지 못했습니다\n${d.error}`)];
    if (!n) return [h('div.empty', {}, d.loading || !d.at ? tr('불러오는 중…') : tr('아직 커밋이 없습니다'))];
    const out = d.commits.slice(from, to).map((c, k) => {
      const i = from + k, names = d.names.get(c.id) || [];
      return h(`div.commit${c.id === d.sel ? '.on' : ''}`, { role: 'option', 'aria-selected': String(c.id === d.sel), style: `top:${i * ROW}px`, onclick: () => selectCommit(d, c.id === d.sel ? null : c.id), ondblclick: () => openCommitDiff(d, c), oncontextmenu: e => commitMenu(e, d, c) },
        h('span.refs', {}, names.slice(0, 2).map(r => refBadge(d, r)), names.length > 2 && h('small.dim', { title: names.slice(2).map(refName).join('\n') }, `+${names.length - 2}`)),
        h('span.lane-box', {}, graphLines(d.rows[i]!, c, c.id === d.head)), h('span.subject', { title: c.subject }, c.subject || h('i.dim', {}, tr('(메시지 없음)'))), h('span.who', { title: c.email }, c.author), h('small', { title: day(c.at, true) }, day(c.at)));
    });
    if (to === n) out.push(h('div.commit.end', { style: `top:${n * ROW}px` }, d.more ? tr('더 불러오는 중…') : ''));
    return out;
  });
  if (d.more && to > n - 30) moreCommits(d);
}
