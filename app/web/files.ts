// 파일 아이콘, 파일 목록의 메뉴, 빨리 열기, 내용 검색.

// ── 아이콘 ─────────────────────────────────────────────

let iconMaps: Record<keyof typeof ICON_MAP, Map<string, string>> | undefined;
/** ICON_MAP은 {아이콘: "이름|이름"}이다. 처음 쓸 때 거꾸로 뒤집는다. */
const iconFor = (kind: keyof typeof ICON_MAP, name: string) => (iconMaps ||= Object.fromEntries(entries(ICON_MAP).map(([k, m]) =>
  [k, new Map(entries(m).flatMap(([i, names]) => names.split('|').map(n => [n, i])))])) as NonNullable<typeof iconMaps>)[kind].get(name);
function fileIcon(path: string, dir = false, open = false) {
  const name = path.split(/[\\/]/).pop()!.toLowerCase();
  let id;
  if (dir) id = (iconFor('dir', name) || iconFor('dir', name.replace(/^[._-]+|_+$/g, '')) || 'folder') + (open ? '-open' : '');
  else {
    id = iconFor('file', name);
    // a.test.ts는 test.ts, ts 순서로 찾는다.
    for (let i = name.indexOf('.'); !id && i >= 0; i = name.indexOf('.', i + 1)) id = iconFor('ext', name.slice(i + 1));
  }
  return h('img.fi', { src: `vendor/material-icons/svg/${encodeURIComponent(id || 'file')}.svg`, alt: '', draggable: false });
}

const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
/** worktree에서의 경로(`/`)를 전체 경로로. */
const fullPath = (rel: string, root = space()?.path || '') => root.replace(/[\\/]$/, '') + sepOf(root) + rel.replaceAll('/', sepOf(root));
const parentOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')));
const under = (p: string, dir: string) => p === dir || p.startsWith(dir + sepOf(dir));

// ── 파일 목록 ──────────────────────────────────────────

/** 새로 만들거나 이름을 바꾸는 중인 것. */
interface Naming { kind: 'file' | 'folder' | 'rename'; dir: string; path: string | undefined; dirEntry: boolean; value: string; fresh: boolean; id: number; busy?: boolean; input?: HTMLInputElement }
const tree: { ignored: boolean; dots: boolean; naming: Naming | null } = { ignored: load('showIgnored', true), dots: load('showDots', true), naming: null };

function treeHead(x: Space | undefined) {
  const say = (k: 'ignored' | 'dots', name: string) => (v: boolean) => { tree[k] = v; store(name, v); drawPanel(); };
  return h('div.bar.line', {}, h('span.fill', { title: x?.path || '' }, x?.path ? folderName(x.path) : ''), x?.path && [
    iconButton('newfile', tr('새 파일'), () => startNaming('file', x.path), '.small'), iconButton('newfolder', tr('새 폴더'), () => startNaming('folder', x.path), '.small'),
    iconButton('collapse', tr('모두 축소'), () => { st.open.clear(); readPanel(true); }, '.small'),
    iconButton('sliders', tr('보기 옵션'), e => popover(e, () => [
      toggle(tr('Git이 무시한 파일 표시'), tree.ignored, say('ignored', 'showIgnored')), toggle(tr('도트 파일 표시'), tree.dots, say('dots', 'showDots'))]), '.small')]);
}

function treeRows(root: string, list: Change[]) {
  const out = [], n = tree.naming;
  if (n?.kind !== 'rename' && n?.dir === space()?.path) out.push(namingRow(0));
  let skip = Infinity;
  for (const e of st.rows) {
    if (e.depth > skip) continue;
    skip = Infinity;
    if ((!tree.ignored && e.ignored) || (!tree.dots && e.name.startsWith('.'))) { skip = e.depth; continue; }
    if (n?.kind === 'rename' && n.path === e.path) { out.push(namingRow(e.depth, e)); continue; }
    const at = e.path.replaceAll('\\', '/'), rel = root && at.startsWith(root + '/') ? at.slice(root.length + 1) : null;
    const hit = rel && list.find(f => (e.dir ? f.path.startsWith(rel + '/') : f.path === rel));
    out.push(h(`button.f${st.picked === e.path ? '.on' : ''}${e.ignored ? '.ignored' : ''}`, { style: `padding-left:${6 + e.depth * 14}px`, title: e.path, onclick: () => openEntry(e), oncontextmenu: v => fileMenu(v, e) },
      e.dir ? icon(e.open ? 'down' : 'right') : h('span.gap'), fileIcon(e.name, e.dir, e.open), h(`span.name${hit ? `.${e.dir ? 'M' : hit.kind}` : ''}`, {}, e.name)));
    if (n && n.kind !== 'rename' && n.dir === e.path) out.push(namingRow(e.depth + 1));
  }
  return out;
}

function namingRow(depth: number, e?: Entry) {
  const n = tree.naming;
  if (!n) return null;
  const dir = e ? e.dir : n.kind === 'folder';
  const input = h('input', { value: n.value, spellcheck: false, 'aria-label': tr('이름'), oninput: () => { n.value = input.value; }, onkeydown: v => {
    if (v.isComposing || (v.key !== 'Enter' && v.key !== 'Escape')) return;
    v.preventDefault();
    v.stopPropagation();
    if (v.key === 'Enter') finishNaming(n); else stopNaming();
  }, onblur: () => setTimeout(() => {
    // 목록을 다시 그려 잠깐 놓친 것이면 그대로 둔다.
    if (tree.naming === n && !n.busy && document.activeElement !== n.input) finishNaming(n);
  }) });
  n.input = input;
  return h('div.f.naming', { style: `padding-left:${6 + depth * 14}px` }, h('span.gap'), fileIcon(n.value || 'x', dir), input);
}
/** 다시 그린 뒤에도 치던 자리를 지킨다. */
function keepNaming() {
  const n = tree.naming;
  if (!n?.input || document.activeElement === n.input) return;
  n.input.focus();
  if (n.fresh) { const dot = n.kind === 'rename' && !n.dirEntry ? n.value.lastIndexOf('.') : -1; n.input.setSelectionRange(0, dot > 0 ? dot : n.value.length); }
  n.fresh = false;
}
const stopNaming = () => { tree.naming = null; drawPanel(); };
async function startNaming(kind: Naming['kind'], dir: string, e?: Entry) {
  if (!space()?.path) return;
  tree.naming = { kind, dir, path: e?.path, dirEntry: !!e?.dir, value: e?.name || '', fresh: true, id: Date.now() };
  // 폴더를 읽는 동안에도 바로 칠 수 있게 이름 칸부터 보인다.
  drawPanel();
  if (kind !== 'rename' && dir !== space()?.path && !st.open.has(dir)) { st.open.add(dir); await readPanel(true); }
}
async function finishNaming(n: Naming) {
  const name = n.value.trim(), root = space()?.path;
  if (n.busy || !root) return;
  if (!name || (n.kind === 'rename' && name === n.path?.split(/[\\/]/).pop())) return stopNaming();
  n.busy = true;
  try {
    if (n.kind === 'rename') { if (await renamePath(root, n.path!, name) === false) return; }
    else {
      const made = await invoke('create_path', { root, dir: n.dir, name, folder: n.kind === 'folder' });
      if (n.kind === 'folder') st.open.add(made); else { st.picked = made; openFile(made, { pinned: true }); }
    }
    if (tree.naming === n) tree.naming = null;
  } catch (e) { fail(e); } finally { n.busy = false; }
  await readPanel(true);
  drawPanel();
}

/** 그 경로나 그 아래의 파일을 연 탭: [{d, id}] */
const docsUnder = (path: string) => ([['', st.shared], ...entries(st.docs)] as [string, Doc[]][]).flatMap(([id, list]) => list.filter((d): d is FileDoc => d.kind === 'file' && under(d.path, path)).map(d => ({ d, id })));

async function renamePath(root: string, from: string, name: string): Promise<false | void> {
  const lost = docsUnder(from).filter(x => unsaved(x.d));
  if (lost.length) {
    if (!await ask(tr('저장하지 않은 내용이 있습니다'), tr`${lost.map(x => x.d.title).join(', ')}\n\n먼저 저장하고 이름을 바꿀까요?`, tr('저장하고 바꾸기'))) return false;
    for (const x of lost) await saveDoc(x.d);
    if (lost.some(x => unsaved(x.d))) return false; // 저장하지 못한 까닭은 이미 알렸다.
  }
  const to = await invoke('rename_path', { root, path: from, name });
  const moved = (p: string) => to + p.slice(from.length);
  for (const p of [...st.open]) if (under(p, from)) { st.open.delete(p); st.open.add(moved(p)); }
  if (st.picked && under(st.picked, from)) st.picked = moved(st.picked);
  for (const { d, id } of docsUnder(from)) {
    const old = d.id;
    Editor.close(d);
    Editor.want = null;
    Object.assign(d, { path: moved(d.path), closed: false, comparing: false });
    Object.assign(d, { id: `file:${d.path}`, title: d.path.split(/[\\/]/).pop() });
    for (const k of id ? [id] : Object.keys(st.tabs)) if (st.tabs[k] === old) st.tabs[k] = d.id;
    if (!id) storeShared();
    await reloadDoc(d);
  }
}
async function removePath(e: Entry) {
  const root = space()?.path;
  if (!root) return;
  const open = docsUnder(e.path), lost = open.filter(x => unsaved(x.d));
  if (!await ask(tr`"${e.name}"을(를) 휴지통으로 보낼까요?`, `${e.path}${e.dir ? tr('\n\n폴더 안의 파일도 모두 함께 갑니다.') : ''}${lost.length ? tr`\n\n저장하지 않은 내용은 사라집니다: ${lost.map(x => x.d.title).join(', ')}` : ''}`, tr('휴지통으로 보내기'), true, lost.length ? undefined : 'file')) return;
  try { await invoke('remove_path', { root, path: e.path, forever: false }); } catch (why) {
    if (says(why, '취소했습니다')) return;
    if (!await ask(tr('휴지통으로 보내지 못했습니다'), tr`${why}\n\n${e.path}\n\n영구 삭제할까요? 되돌릴 수 없습니다.`, tr('영구 삭제'), true)) return;
    try { await invoke('remove_path', { root, path: e.path, forever: true }); } catch (e) { fail(e); return readPanel(true); }
  }
  for (const { d, id } of open) dropDoc(d, id);
  readPanel(true);
}

/** e가 없으면 빈 곳을 눌러 연 worktree 폴더의 메뉴다. */
function fileMenu(v: MouseEvent, e?: Entry) {
  v.stopPropagation();
  const x = space();
  if (!x) return;
  const root = x.path, path = e?.path || root, dir = !e || e.dir ? path : parentOf(path);
  const rel = e ? path.slice(root.length).replace(/^[\\/]/, '') : '';
  menu(v, [
    [tr('새 파일'), () => startNaming('file', dir)], [tr('새 폴더'), () => startNaming('folder', dir)], '-',
    e && !e.dir && [tr('기본 앱으로 열기'), () => openOutside(path)],
    [MAC ? tr('Finder에서 보기') : tr('파일 탐색기에서 보기'), () => invoke('open_outside', { target: path, reveal: !!e }).catch(fail)],
    [tr('터미널에서 열기'), () => openTab('shell', dir)],
    (!e || e.dir) && [tr('폴더에서 찾기...'), () => findIn(rel.replaceAll('\\', '/'))], '-',
    [tr('경로 복사'), () => copyText(path)], e && [tr('상대 경로 복사'), () => copyText(rel)],
    ...(e ? ['-', [tr('이름 바꾸기'), () => startNaming('rename', parentOf(path), e)],
      [tr('복제'), () => invoke('duplicate_path', { root, path }).then(() => readPanel(true), fail)], [tr('삭제'), () => removePath(e), '', true]] as MenuItem[] : []),
  ]);
}

// ── 빨리 열기 ──────────────────────────────────────────

const known: { root: string | null; list: string[] } = { root: null, list: [] };
/** 순서대로 들어 있으면 점수, 아니면 -1. 이어진 글자, 낱말 첫 글자, 파일 이름에 맞은 것을 높게 친다. */
function fuzzy(q: string, path: string) {
  const low = path.toLowerCase(), base = low.lastIndexOf('/') + 1;
  const run = (from: number) => {
    let at = from, score = 0, last = -2;
    for (const c of q) {
      const i = low.indexOf(c, at);
      if (i < 0) return -1;
      score += i === last + 1 ? 6 : 1;
      if (i === base || /[\s/._-]/.test(path[i - 1]!) || (path[i] !== low[i] && path[i - 1] === low[i - 1])) score += 4;
      last = i;
      at = i + 1;
    }
    return score;
  };
  const inName = run(base), whole = inName < 0 ? run(0) : -1;
  if (inName < 0 && whole < 0) return -1;
  const exact = low.indexOf(q, base);
  return (inName >= 0 ? inName + 40 : whole) + (exact === base ? 60 : exact > 0 ? 30 : low.includes(q) ? 15 : 0) - path.length / 100;
}

function quickOpen() {
  const x = space();
  if (!x?.path) return;
  const recent = [...new Set([...docsOf(x.id).filter((d): d is FileDoc => d.kind === 'file' && under(d.path, x.path)).map(d => d.path.slice(x.path.length + 1).replaceAll('\\', '/')).reverse(),
    ...(st.changes && st.panelSpace === x.id ? st.changes.list.filter(f => f.kind !== 'D').map(f => `${st.changes?.root}/${f.path}`.replaceAll('\\', '/')).filter(p => p.startsWith(`${x.path.replaceAll('\\', '/')}/`)).map(p => p.slice(x.path.length + 1)) : [])])];
  let at = 0, rows: string[] = [], more = false, loading = true;
  if (known.root !== x.path) Object.assign(known, { root: x.path, list: [] });
  const list = h('div.results'), input = h('input.find', { placeholder: tr('파일 이름으로 열기 (이름:42로 줄 이동)'), spellcheck: false, 'aria-label': tr('파일 이름'), oninput: () => { at = 0; draw(); }, onkeydown: e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % (rows.length || 1); draw(); } else if (e.key === 'Enter') go(rows[at]); else return;
    e.preventDefault();
  } });
  const parts = () => { const m = /^(.*?)(?::(\d+))?(?::(\d+))?:?$/.exec(input.value.trim())!; return { q: m[1]!.toLowerCase().replaceAll('\\', '/').replace(/\s+/g, ''), at: m[2] ? [+m[2], +(m[3] || 1), 0] as Spot : null }; };
  const go = (p: string | undefined) => { if (!p) return; const to = parts().at; d.close(); openFile(fullPath(p, x.path), { at: to }); };
  const draw = () => {
    const { q } = parts();
    rows = q ? known.list.map((p): [number, string] => [fuzzy(q, p), p]).filter(r => r[0] >= 0).sort((a, b) => b[0] - a[0]).slice(0, 60).map(r => r[1]) : [...new Set([...recent, ...known.list.slice(0, 60)])].slice(0, 60);
    at = Math.min(at, Math.max(0, rows.length - 1));
    list.replaceChildren(...rows.map((p, i) => { const cut = p.lastIndexOf('/'); return h(`button.result${i === at ? '.on' : ''}`, { title: p, onmousedown: e => e.preventDefault(), onclick: () => go(p) }, fileIcon(p), h('span', {}, p.slice(cut + 1)), h('small.fill', {}, p.slice(0, Math.max(0, cut)))); }),
      ...(!rows.length ? [h('div.note-row', {}, loading ? tr('파일 목록을 읽는 중…') : tr('일치하는 파일이 없습니다'))] : more ? [h('div.note-row', {}, tr('파일이 많아 일부만 찾습니다'))] : []));
    list.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const d = h('dialog.quick', { onclose: () => { d.remove(); if (!showsDoc()) main.focus(); }, onclick: e => { if (e.target === d) d.close(); } }, input, list);
  document.body.append(d);
  d.showModal();
  draw();
  invoke('list_files', { root: x.path }).then(v => { Object.assign(known, { root: x.path, list: v.list }); more = v.more; }, fail).finally(() => { loading = false; if (d.isConnected) draw(); });
}

// ── 내용 검색 ──────────────────────────────────────────

const F: { text: string; folder: string; case: boolean; word: boolean; regex: boolean; hits: FoundLine[] | null; more: boolean; error: string | null; loading: boolean; root: string | null; no: number; folded: Set<string> } = { text: '', folder: '', case: false, word: false, regex: false, hits: null, more: false, error: null, loading: false, root: null, no: 0, folded: new Set() };
let findTimer: number | undefined;
function searchText(text = F.text, delay = 250): void {
  F.text = text;
  clearTimeout(findTimer);
  const no = ++F.no, x = space();
  F.root = x?.path || null;
  // 한 글자 영문은 결과가 너무 많다.
  if (!x?.path || !text || /^[\x00-\x7f]$/.test(text)) { Object.assign(F, { hits: null, error: null, loading: false }); return drawPanel(); }
  F.loading = true;
  findTimer = setTimeout(async () => {
    try {
      const v = await invoke('grep', { root: x.path, find: { text, folder: F.folder || null, case: F.case, word: F.word, regex: F.regex } });
      if (no === F.no) Object.assign(F, { hits: v.hits, more: v.more, error: null, loading: false, folded: new Set() });
    } catch (e) { if (no === F.no) Object.assign(F, { hits: null, error: String(e), loading: false }); }
    if (no === F.no) drawPanel();
  }, delay);
  drawPanel();
}
function openSearch() {
  st.view = 'search';
  store('view', st.view);
  if (!st.panelOpen) togglePanel();
  const picked = Editor.plain?.hasTextFocus() ? Editor.plain.getModel()!.getValueInRange(Editor.plain.getSelection()!) : '';
  if (picked && !picked.includes('\n')) searchText(picked, 0); else drawPanel();
  $('panel-head').querySelector<HTMLInputElement>('.find')?.select();
}
function findIn(folder: string) { F.folder = folder; openSearch(); searchText(F.text, 0); }

function searchHead() {
  const input: HTMLInputElement = h('input.find', { value: F.text, placeholder: tr('파일 내용 검색'), spellcheck: false, 'aria-label': tr('파일 내용 검색'), oninput: e => { if (!e.isComposing) searchText(input.value); },
    oncompositionend: () => searchText(input.value), onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) searchText(input.value, 0); if (e.key === 'Escape' && input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; searchText(''); } } });
  const flag = (k: 'case' | 'word' | 'regex', t: string, label: string) => h(`button.flag${F[k] ? '.on' : ''}`, { title: label, 'aria-label': label, 'aria-pressed': String(F[k]), onmousedown: e => e.preventDefault(), onclick: () => { F[k] = !F[k]; searchText(input.value, 0); } }, t);
  return [h('div.find-box.flags', {}, input, h('span', {}, flag('case', 'Aa', tr('대소문자 구분')), flag('word', 'ab|', tr('단어 단위')), flag('regex', '.*', tr('정규식')))),
    F.folder && h('div.chip.small', {}, fileIcon(F.folder, true), h('span.fill', { title: F.folder }, F.folder), iconButton('x', tr('폴더 제한 풀기'), () => { F.folder = ''; searchText(F.text, 0); }, '.small'))];
}
function searchBody() {
  if (F.error) return [h('div.empty', {}, tr`검색하지 못했습니다: ${F.error}`)];
  if (!F.hits) return [h('div.empty', {}, F.loading ? tr('찾는 중…') : F.text ? tr('두 글자 이상 입력하세요.') : tr('이 워크스페이스의 파일 내용을 찾습니다. .gitignore에 걸린 파일은 뺍니다.'))];
  if (!F.hits.length) return [h('div.empty', {}, F.loading ? tr('찾는 중…') : tr('결과 없음'))];
  let find: RegExp | null = null;
  try { find = new RegExp((F.word ? '(?<![\\p{L}\\p{N}_])' : '') + (F.regex ? `(?:${F.text})` : F.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + (F.word ? '(?![\\p{L}\\p{N}_])' : ''), F.case ? 'gu' : 'giu'); } catch { /* git과 문법이 조금 다르면 표시만 뺀다 */ }
  const marks = (t: string) => {
    const out: Kids = [];
    let first = 0, end = 0;
    for (const m of find ? t.matchAll(find) : []) { if (!m[0]) continue; out.push(t.slice(end, m.index), h('mark', {}, m[0])); first ||= m[0].length; end = m.index + m[0].length; }
    return { parts: [...out, t.slice(end)], len: first };
  };
  const files = new Map<string, FoundLine[]>();
  for (const hit of F.hits) (files.get(hit.path) || files.set(hit.path, []).get(hit.path)!).push(hit);
  return [h('div.empty.sum', {}, tr`파일 ${files.size}개에서 결과 ${F.hits.length}개${F.more ? tr(' (더 있음. 검색어를 좁혀 보세요)') : ''}`), ...[...files].map(([path, hits]) => {
    const cut = path.lastIndexOf('/'), shut = F.folded.has(path);
    return h('div.found', {}, h('button.f', { title: path, onclick: () => { if (!F.folded.delete(path)) F.folded.add(path); drawPanel(); } }, icon(shut ? 'right' : 'down'), fileIcon(path), h('span.name', {}, path.slice(cut + 1)), h('span.dir', {}, path.slice(0, Math.max(0, cut))), h('span.num.dim', {}, String(hits.length))),
      !shut && hits.map(i => { const m = marks(i.text); return h('button.hit', { title: i.text, onclick: () => openFile(fullPath(i.path, F.root ?? undefined), { at: [i.line, i.col, m.len] }) }, h('i', {}, String(i.line)), h('span', {}, ...m.parts)); }));
  })];
}
