// 프로젝트 추가: 내 PC의 폴더를 고르거나 주소로 복제한다. Orca의 흐름을 따른다.

const upper = (p: string) => p.replace(/[\\/]+[^\\/]+[\\/]*$/, '') || p;
const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`;
const register = (root: string, change?: ProjectSet) => act('project', { cwd: root, set: { worktrees: null, setup: null, install: null, copy: null, ...change } });
/** 창을 닫을 때까지 기다린다. 확인했으면 true. */
const whenClosed = (d: HTMLDialogElement) => new Promise<boolean>(done => d.addEventListener('close', () => done(d.returnValue === 'ok')));
const lastParent = () => load('projectParent', '') || (st.projects[0] ? upper(st.projects[0].root) : '');

/** 왼쪽 목록에서: 메뉴로 고른다. */
function addProjectMenu(e: MouseEvent) {
  menu(e, [[tr('폴더 찾아보기…'), () => browseProject().then(revealProject)], [tr('URL에서 복제…'), () => cloneProject().then(revealProject)]]);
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
/** 추가한 프로젝트가 필터나 접힘에 가려지지 않게 한다. */
function revealProject(root: string | null) {
  if (!root) return;
  opts.hidden = opts.hidden.filter(k => k !== root);
  opts.folded = opts.folded.filter(k => k !== root);
  if (opts.only.length && !opts.only.includes(root)) opts.only = [...opts.only, root];
  store('opts', opts);
  if (!st.sideOpen || st.side !== 'spaces') showSide('spaces');
  drawSide();
  [...$('list').querySelectorAll<HTMLElement>('.project')].find(el => el.dataset.key === root)?.scrollIntoView({ block: 'nearest' });
}

async function browseProject() {
  const picked = await invoke('pick_folders', { from: lastParent() || null }).catch(fail);
  if (!picked?.length) return null;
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
  return last;
}
/** 저장소를 등록하면서 worktree를 둘 곳을 확인받는다. */
async function confirmProject(root: string) {
  let v;
  try { v = await send('project', { cwd: root, set: null }); } catch (e) { fail(e); return null; }
  if (v.registered) { toast(tr`${folderName(v.root)}: 이미 추가된 프로젝트입니다`); return v.root; }
  const where = h('input', { value: v.project.worktrees, spellcheck: false });
  const ok = await whenClosed(dialog(tr('프로젝트 추가'), [h('div.picked', {}, icon('folder'), h('span', {}, h('b', {}, folderName(v.root)), h('small', {}, v.root))), field(tr('worktree를 둘 폴더'), where)],
    { ok: tr('프로젝트 추가'), submit: async () => await register(v.root, { worktrees: where.value.trim() || null }) !== undefined }));
  if (ok) toast(tr`${folderName(v.root)} 프로젝트를 추가했습니다`);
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
  const d = dialog(tr('URL에서 복제'), [field('Git URL', url), field(tr('상위 폴더'), h('div.row', {}, parent, h('button.btn', { type: 'button', onclick: async () => { const p = await invoke('pick_folder', { from: parent.value || null }).catch(fail); if (p) { parent.value = p; follow(); } } }, tr('폴더 선택')))),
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

async function removeProject(root: string) {
  if (st.spaces.some(x => projectKey(x) === root)) return toast(tr('이 프로젝트의 워크스페이스를 먼저 닫거나 지워 주세요'), true);
  if (await ask(tr`${folderName(root)}을(를) 제거할까요?`, tr`${root}\n\nminnow 목록에서만 뺍니다. 파일은 디스크에 남으므로 나중에 다시 추가할 수 있습니다.`, tr('제거'), true)) act('drop_project', { root });
}
