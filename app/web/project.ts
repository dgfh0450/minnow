// 프로젝트 추가: 내 PC의 폴더를 고르거나 주소로 복제한다. Orca의 흐름을 따른다.

const upper = (p: string) => p.replace(/[\\/]+[^\\/]+[\\/]*$/, '') || p;
const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`;
const register = (root: string, change?: ProjectSet) => act('project', { cwd: root, set: { worktrees: null, setup: null, copy: null, ...change } });
/** 창을 닫을 때까지 기다린다. 확인했으면 true. */
const whenClosed = (d: HTMLDialogElement) => new Promise<boolean>(done => d.addEventListener('close', () => done(d.returnValue === 'ok')));
const lastParent = () => load('projectParent', '') || (st.projects[0] ? upper(st.projects[0].root) : '');

/** 왼쪽 목록에서: 메뉴로 고른다. */
function addProjectMenu(e: MouseEvent) {
  menu(e, [[tr('폴더 찾아보기…'), () => browseProject().then(revealProject)], [tr('URL에서 복제…'), () => cloneProject().then(revealProject)], '-', [tr('새 그룹…'), () => editCluster()], '-', [tr('파일 열기…'), browseFile]]);
}
/** 다른 창에서: 고르는 창을 띄우고 추가한 프로젝트의 경로를 돌려준다. */
async function addProject() {
  let root = null;
  const step = (run: () => Promise<string | null>) => async () => { root = await run(); if (root) d.close('ok'); };
  const way = (i: IconName, title: string, text: string, run: () => Promise<string | null>, cls = '') => h(`button.way${cls}`, { type: 'button', onclick: step(run) }, icon(i), h('span.fill', {}, h('b', {}, title), h('small', {}, text)));
  const d = dialog(tr('프로젝트 추가'), [way('folder', tr('폴더 찾아보기'), tr('내 PC에 있는 Git 저장소나 폴더를 고릅니다.'), browseProject, '.on'), h('small.dim', {}, tr('다른 추가 방법')), way('globe', tr('URL에서 복제'), tr('외부 Git 저장소를 내 PC로 가져옵니다.'), cloneProject)], { ok: null });
  d.querySelector<HTMLElement>('.way')?.focus();
  await whenClosed(d);
  return root;
}
const homeSpace = (root: string) => st.spaces.find(x => !x.linked && projectKey(x) === root);
/** 추가한 프로젝트가 필터나 접힘에 가려지지 않게 한다. */
function revealProject(root: string | null) {
  if (!root) return;
  // 원래 폴더의 카드를 연다. 아직 데몬에서 오지 않았으면 오는 대로 연다.
  const home = homeSpace(root);
  st.wantRoot = home ? null : root;
  if (!home) setTimeout(() => { if (st.wantRoot === root) st.wantRoot = null; }, 5000);
  opts.hidden = opts.hidden.filter(k => k !== root);
  const c = clusterOf(root);
  opts.folded = opts.folded.filter(k => k !== root && k !== (c && clusterKey(c.id)));
  if (opts.only.length && !opts.only.includes(root)) opts.only = [...opts.only, root];
  store('opts', opts);
  if (!st.sideOpen || st.side !== 'spaces') showSide('spaces');
  drawSide();
  [...$('list').querySelectorAll<HTMLElement>('.project')].find(el => el.dataset.key === root)?.scrollIntoView({ block: 'nearest' });
  if (home) selectSpace(home.id);
}

/**
 * 폴더 고르기. OS 창 대신 앱 안에서 고른다. many이면 여러 개를 체크해 고르고, 체크한 것이 없으면 지금 보는 폴더를 고른다.
 * 고르지 않고 닫으면 빈 목록을 돌려준다. files이면 폴더 대신 파일 하나를 고른다.
 */
async function pickFolders(from: string | null, many: boolean, files = false): Promise<string[]> {
  const checked = new Set<string>();
  let here: string | null = null, result: string[] = [];
  // Enter는 창을 닫지 않고 적은 폴더로 간다.
  const path = h('input', { spellcheck: false, 'aria-label': files ? tr('파일 경로') : tr('폴더 경로'), onkeydown: e => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); e.stopPropagation(); show(typed()); } });
  // 탐색기에서 복사한 경로에는 따옴표가 붙는다.
  const typed = () => path.value.trim().replace(/^"(.*)"$/, '$1');
  const take = (p: string) => { result = [p]; d.close('ok'); };
  const up = h('button.btn', { type: 'button', onclick: () => parent && show(parent) }, tr('상위 폴더'));
  const list = h('div.dir-list');
  let parent: string | null = null;
  const row = (x: FolderEntry) => {
    const box = h('input', { type: 'checkbox', checked: checked.has(x.path), onchange: () => { if (box.checked) checked.add(x.path); else checked.delete(x.path); } });
    return h('div.dir-row', {}, many && box, h('button.dir-name', { type: 'button', title: x.path, onclick: () => show(x.path) }, icon('folder'), h('span', {}, x.name), x.repo && h('small.dir-repo', {}, 'Git')));
  };
  const show = async (to: string | null) => {
    let l: FolderList;
    try { l = await invoke('list_dirs', { path: to, files }); } catch (e) { fail(e); return false; }
    if (l.file) { take(l.file); return true; }
    here = l.path;
    parent = l.parent;
    up.disabled = !parent;
    path.value = l.path;
    const some = l.files.slice(0, 1000), rows = [...l.dirs.map(row), ...some.map(n => h('div.dir-row', {}, h('button.dir-name', { type: 'button', title: joinPath(l.path, n), onclick: () => take(joinPath(l.path, n)) }, fileIcon(n), h('span', {}, n)))),
      ...(l.files.length > some.length ? [h('p.dim', {}, tr`파일이 ${l.files.length}개라 ${some.length}개만 보입니다. 나머지는 위에 경로를 적어 여세요.`)] : [])];
    list.replaceChildren(...(rows.length ? rows : [h('p.dim', {}, files ? tr('빈 폴더입니다.') : tr('하위 폴더가 없습니다.'))]));
    list.scrollTop = 0;
    return true;
  };
  if (!from || !await show(from)) await show(null);
  const d = dialog(files ? tr('파일 열기') : tr('폴더 고르기'), [h('div.dir-where', {}, up, path), list, h('small.dim', {}, files ? tr('파일을 누르면 열립니다. 위에 경로를 적거나 붙여 넣어도 됩니다.') : many ? tr('체크한 폴더를 추가합니다. 체크한 것이 없으면 지금 보는 폴더를 씁니다.') : tr('지금 보는 폴더를 고릅니다. 폴더 이름을 누르면 들어갑니다.'))], {
    ok: files ? tr('열기') : tr('선택'), wide: true, submit: async () => { if (typed() !== here && !await show(typed())) return false; if (files) return result.length > 0; if (!here) return false; result = many && checked.size ? [...checked] : [here]; return true; } });
  await whenClosed(d);
  return result;
}

/** 프로젝트와 상관없이 파일 하나를 골라 지금 보는 곳의 탭으로 연다. */
async function browseFile() {
  const [p] = await pickFolders(load('fileDir', '') || lastParent() || null, false, true);
  if (!p) return;
  store('fileDir', upper(p));
  await openFile(p, { pinned: true });
}

async function browseProject() {
  const picked = await pickFolders(lastParent() || null, true);
  if (!picked.length) return null;
  store('projectParent', upper(picked[0]!));
  const look = (p: string) => invoke('scan_folder', { path: p });
  if (picked.length > 1) {
    const roots = [], skipped = [];
    for (const p of picked) { const s = await look(p).catch(() => null); if (s?.root) roots.push(s.root); else skipped.push(folderName(p)); }
    const last = await registerAll(roots);
    if (skipped.length) toast(tr`일부 폴더를 건너뛰었습니다: ${skipped.join(', ')}\n건너뛴 폴더는 하나씩 추가하면 확인할 수 있습니다.`, true);
    return last;
  }
  toast(tr('저장소 검색 중…'));
  let s;
  try { s = await look(picked[0]!); } catch (e) { fail(e); return null; }
  toast('');
  if (s.root) return confirmProject(s.root);
  return s.repos.length ? importProjects(s) : openFolder(s.path);
}
async function registerAll(roots: string[]) {
  let last = null, n = 0;
  for (const r of new Set(roots)) { const v = await register(r); if (v) { last = v.root; n++; } }
  if (n) toast(tr`프로젝트 ${n}개를 추가했습니다`);
  if (n) await importWorktrees(roots);
  return last;
}
/** 저장소에 이미 있는 worktree(Orca 등에서 만든 것)를 골라 목록에 넣는다. 폴더는 옮기지 않는다. */
async function importWorktrees(roots: string[], asked = false) {
  const found: [string, Worktree, HTMLInputElement][] = [];
  for (const root of new Set(roots)) {
    const list = await send('worktrees', { cwd: root }).catch(e => { if (asked) fail(e); return null; });
    if (!list) { if (asked) return; continue; }
    for (const w of list) found.push([root, w, h('input', { type: 'checkbox', checked: true })]);
  }
  if (!found.length) { if (asked) toast(tr('가져올 worktree가 없습니다')); return; }
  await whenClosed(dialog(tr('기존 worktree 가져오기'), [h('p.text', {}, tr`이 저장소에 이미 있는 worktree ${found.length}개를 찾았습니다. 폴더는 옮기지 않고 그 자리에서 씁니다. 다른 프로그램과 함께 쓰는 폴더라면 한쪽에서 지울 때 양쪽에서 사라집니다.`),
    h('div.found-repos', {}, found.map(([, w, box]) => h('label.check', { title: w.path }, box, h('span', {}, h('b', {}, w.branch || folderName(w.path)), h('small.dim.block', {}, w.path)))))],
    { ok: tr('가져오기'), wide: true, cancel: tr('나중에'), submit: async () => {
      let n = 0;
      for (const root of new Set(found.map(f => f[0]))) {
        const paths = found.filter(([r, , box]) => r === root && box.checked).map(([, w]) => w.path);
        if (!paths.length) continue;
        const got = await act('adopt', { cwd: root, paths });
        if (got === undefined) return false;
        n += got;
      }
      if (!n) { toast(tr('가져올 worktree를 고르세요'), true); return false; }
      toast(tr`worktree ${n}개를 가져왔습니다. 이전 대화는 오른쪽의 세션 기록에서 이어서 열 수 있습니다.`);
      return true;
    } }));
}
/** 저장소를 등록하면서 worktree를 둘 곳을 확인받는다. */
async function confirmProject(root: string) {
  let v;
  try { v = await send('project', { cwd: root, set: null }); } catch (e) { fail(e); return null; }
  if (v.registered) { toast(tr`${folderName(v.root)}: 이미 추가된 프로젝트입니다`); await register(v.root); await importWorktrees([v.root]); return v.root; }
  const where = h('input', { value: v.project.worktrees, spellcheck: false });
  const ok = await whenClosed(dialog(tr('프로젝트 추가'), [h('div.picked', {}, icon('folder'), h('span', {}, h('b', {}, folderName(v.root)), h('small', {}, v.root))), field(tr('worktree를 둘 폴더'), where)],
    { ok: tr('프로젝트 추가'), submit: async () => await register(v.root, { worktrees: where.value.trim() || null }) !== undefined }));
  if (ok) { toast(tr`${folderName(v.root)} 프로젝트를 추가했습니다`); await importWorktrees([v.root]); }
  return ok && v ? v.root : null;
}
async function openFolder(path: string) {
  let v: ProjectInfo | null | undefined = null as ProjectInfo | null | undefined;
  const ok = await whenClosed(dialog(tr('폴더로 열기'), [h('p.text', {}, tr('이 폴더는 Git 저장소가 아닙니다. 편집기, 터미널, 검색 기능은 쓸 수 있지만 worktree 같은 Git 기능은 쓸 수 없습니다.')), h('div.picked', {}, icon('folder'), h('span', {}, h('b', {}, folderName(path)), h('small', {}, path)))],
    { ok: tr('폴더로 열기'), submit: async (): Promise<boolean | void> => { v = await register(path, { folder: true }); return v !== undefined; } }));
  return ok && v ? v.root : null;
}
async function importProjects(s: FolderScan) {
  let last = null;
  const boxes = s.repos.map(r => [r, h('input', { type: 'checkbox', checked: true })] as const);
  const ok = await whenClosed(dialog(tr('폴더에서 저장소 가져오기'), [h('p.text', {}, tr`${s.path}에서 저장소 ${s.repos.length}개를 찾았습니다.`), h('div.found-repos', {}, boxes.map(([r, box]) => h('label.check', { title: r }, box, h('span', {}, r.slice(s.path.length).replace(/^[\\/]+/, '')))))],
    { ok: tr('가져오기'), extra: h('button.btn.left', { type: 'button', onclick: async e => { const d = e.currentTarget.closest('dialog'); last = await openFolder(s.path); if (last) d?.close('ok'); } }, tr('폴더로 열기')), submit: async (): Promise<boolean | void> => {
      const roots = boxes.filter(([, b]) => b.checked).map(([r]) => r);
      if (!roots.length) { toast(tr('선택된 저장소가 없습니다. 폴더 전체를 쓰려면 "폴더로 열기"를 누르세요.'), true); return false; }
      last = await registerAll(roots);
      return !!last;
    } }));
  return ok ? last : null;
}

async function cloneProject() {
  let done: string | null = null, busy = false, gone = false, named = false, placed = false;
  const name = () => /([^/\\:]+?)(?:\.git)?[/\\]*$/.exec(url.value.trim())?.[1] || '';
  const place = () => (parent.value && folder.value ? joinPath(parent.value.trim(), folder.value.trim()) : '');
  const follow = () => { if (!named) folder.value = name(); if (!placed) where.value = place() && `${place()}-worktrees`; };
  const url = h('input', { placeholder: 'https://github.com/user/repo.git', spellcheck: false, oninput: () => follow() });
  const parent = h('input', { value: lastParent(), spellcheck: false, oninput: () => follow() });
  const folder = h('input', { spellcheck: false, oninput: () => { named = !!folder.value; follow(); } }), where = h('input', { spellcheck: false, oninput: () => { placed = !!where.value; } });
  const note = h('pre.clone-note', { role: 'status', hidden: true });
  const say = (t: string, bad?: boolean) => { note.hidden = !t; note.textContent = t; note.classList.toggle('bad', !!bad); };
  const d = dialog(tr('URL에서 복제'), [field('Git URL', url), field(tr('상위 폴더'), h('div.row', {}, parent, h('button.btn', { type: 'button', onclick: async () => { const [p] = await pickFolders(parent.value || null, false); if (p) { parent.value = p; follow(); } } }, tr('폴더 선택')))),
    field(tr('폴더 이름'), folder), field(tr('worktree를 둘 폴더'), where), note], { ok: tr('복제'), submit: async (): Promise<boolean | void> => {
    if (busy) return false;
    if (!url.value.trim() || !place()) { say(tr('Git URL과 복제할 위치를 적어 주세요'), true); return false; }
    busy = true;
    say(tr('복제 중…'));
    const out = new Channel<string>();
    out.onmessage = t => { if (busy) say(tr`복제 중… ${t}`); };
    try {
      const root = await invoke('clone_repo', { url: url.value.trim(), parent: parent.value.trim(), name: folder.value.trim(), out });
      store('projectParent', parent.value.trim());
      // 받은 뒤에 위치가 거절되면 기본 위치로 등록해 저장소를 잃지 않게 한다.
      const v = await register(root, { worktrees: where.value.trim() || null }) || await register(root);
      if (!v) return false;
      done = v.root;
      toast(tr`저장소를 복제했습니다: ${folderName(v.root)}`);
    } catch (e) { say(String(e), true); return false; } finally { busy = false; if (gone && !done) toast(tr('복제를 취소했습니다')); }
  } });
  await whenClosed(d);
  if (busy) { gone = true; invoke('stop_clone').catch(fail); }
  return done;
}

/** 지워야 할 worktree나 닫아야 할 탭이 남았는지. 빈 기본 작업 공간은 프로젝트와 함께 빠진다. */
const inUse = (root: string) => st.spaces.some(x => projectKey(x) === root && (x.linked || st.agents.some(a => a.space === x.id)));
async function removeProject(root: string) {
  if (inUse(root)) return toast(tr('이 프로젝트의 워크스페이스를 먼저 닫거나 지워 주세요'), true);
  if (await ask(tr`${folderName(root)}을(를) 제거할까요?`, tr`${root}\n\nminnow 목록에서만 뺍니다. 파일은 디스크에 남으므로 나중에 다시 추가할 수 있습니다.`, tr('제거'), true)) act('drop_project', { root });
}

// ── 에이전트가 제안한 설정 ─────────────────────────────

const proposer = (p: Proposal) => { const a = agent(p.agent); return a ? nameOf(a) : p.agent; };
/** 바뀌는 것만 지금 값과 나란히 보여 주고 적용할지 묻는다. */
async function showProposal(id: number) {
  const p = st.proposals.find(p => p.id === id), now = p && (await act('project', { cwd: p.root, set: null }))?.project;
  if (!p || !now) return;
  const WHEN: Record<When, string> = { run: tr('항상 실행'), ask: tr('매번 묻기'), skip: tr('건너뛰기') }, onOff = (v: boolean) => (v ? tr('켬') : tr('끔')), s = p.set;
  const all: [label: string, now: string, next: string | null][] = [
    [tr('셋업 스크립트'), now.setup || '', s.setup ?? null], [tr('새 worktree로 복사할 파일'), now.copy.join('\n'), s.copy?.join('\n') ?? null], [tr('worktree 위치'), now.worktrees, s.worktrees ?? null],
    [tr('셋업 스크립트 실행 시기'), WHEN[now.setup_when], s.setup_when ? WHEN[s.setup_when] : null], [tr('셋업 스크립트가 끝난 뒤 에이전트 시작'), onOff(now.setup_wait), typeof s.setup_wait === 'boolean' ? onOff(s.setup_wait) : null]];
  const side = (title: string, text: string) => h('div', {}, h('small', {}, title), h(`pre${text.trim() ? '' : '.dim'}`, {}, text.trim() ? text : tr('(없음)')));
  const rows = all.flatMap(([label, a, b]) => (b !== null && a !== b ? [h('div.compare', {}, h('b', {}, label), h('div.two', {}, side(tr('지금 설정'), a), side(tr('제안'), b)))] : []));
  const decide = async (apply: boolean) => {
    if (await act('decide', { id, apply }) === undefined) return false;
    toast(apply ? tr('프로젝트 설정을 바꿨습니다') : tr('제안을 거절했습니다'));
    if (st.board === 'settings') showSettings(P.page);
    return true;
  };
  const d = dialog(tr`${folderName(p.root)} 설정 변경 제안`, [h('p.dim', {}, tr`${proposer(p)}의 제안입니다. 셋업 스크립트는 새 worktree를 만들 때마다 묻지 않고 실행되니 내용을 확인하세요.`, h('br'), p.root), ...(rows.length ? rows : [h('p', {}, tr('지금 설정과 같습니다.'))])],
    { ok: tr('적용'), cancel: tr('나중에'), wide: true, submit: () => decide(true), extra: h('button.btn', { type: 'button', onclick: async () => { if (await decide(false)) d.close(); } }, tr('거절')) });
}
