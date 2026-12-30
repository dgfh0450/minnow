// 작업 화면: 여러 프로젝트의 GitHub 이슈와 PR을 보고 바로 worktree를 만든다.
// gh는 이 화면을 열거나 고르거나 새로 고칠 때만 부른다. 5분 안에는 받은 목록을 다시 쓴다.

const FRESH = 5 * 60000;
type TaskKind = 'issue' | 'pr';
const PRESETS: Record<TaskKind, Record<string, [label: string, query: string]>> = {
  issue: { mine: [tr('내 담당'), 'assignee:@me'], all: [tr('모두'), ''], made: [tr('내가 만든 것'), 'author:@me'] },
  pr: { all: [tr('모두'), ''], made: [tr('내 PR'), 'author:@me'], review: [tr('내 리뷰 필요'), 'review-requested:@me'] },
};
const STATES: Record<TaskKind, Record<string, string>> = { issue: { open: tr('열림'), closed: tr('닫힘'), all: tr('모두') }, pr: { open: tr('열림'), merged: tr('병합됨'), closed: tr('닫힘'), all: tr('모두') } };
// PR은 CI와 병합 상태까지 받으므로 한 번에 적게 읽는다.
const LIMIT = { issue: 100, pr: 50 };
interface TaskView { kind: TaskKind; preset: Record<TaskKind, string>; state: Record<TaskKind, string>; tab: string; off: string[]; extra: string[]; order: string[]; text: string; labels: Record<TaskKind, string[]>; open: OpenTask | null }
interface OpenTask { root: string; pr: boolean; number: number; item: Task }
interface TaskCache { items: Task[]; at: number; loading?: boolean; error?: string | null }
type TaskId = Pick<Item, 'pr' | 'number'>;
interface Pickable { root: string; i: Task }
const T: TaskView & {
  colors: Map<string, string>; roots: string[]; cache: Map<string, TaskCache>; sel: Set<string>; making: Map<string, { at: number; id?: string }>;
  details: Map<string, { loading?: boolean; v?: TaskDetail; error?: string }>; no: number; els?: Record<'tabs' | 'bar' | 'list' | 'detail', HTMLElement>;
} = {
  kind: 'issue', preset: { issue: 'mine', pr: 'all' }, state: { issue: 'open', pr: 'open' }, tab: 'all', off: [], extra: [], order: [], ...load<Partial<TaskView>>('tasks', {}),
  text: '', labels: { issue: [], pr: [] }, colors: new Map(), roots: [], cache: new Map(), sel: new Set(), making: new Map(), open: null, details: new Map(), no: 0,
};
const saveTasks = () => store('tasks', { kind: T.kind, preset: T.preset, state: T.state, tab: T.tab, off: T.off, extra: T.extra, order: T.order });
const taskRoots = () => T.roots.filter(r => !T.off.includes(r)).sort(byOrder(T.order, r => r));
const taskFilter = () => [PRESETS[T.kind][T.preset[T.kind]]![1], ...T.labels[T.kind].map(l => `label:"${l.replaceAll('"', '')}"`), T.text.trim()].filter(Boolean).join(' ');
const cacheKey = (root: string) => `${root}\n${T.kind}\n${T.state[T.kind]}\n${taskFilter()}`;
const taskKey = (root: string, i: TaskId) => `${root}\n${i.pr ? 'pr' : 'issue'}\n${i.number}`;
/** 이 이슈나 PR로 이미 만든 worktree. */
const spaceFor = (root: string, i: Pick<Item, 'pr' | 'number' | 'branch'>) => st.spaces.find(x => projectKey(x) === root && (i.pr ? x.pr?.number === i.number || (!!i.branch && x.branch === i.branch) : x.issue === i.number));

function toggleTasks() {
  showPage('tasks');
  if (st.board === 'tasks') loadTasks();
}
async function loadTasks(force = false) {
  const projects = await act('projects') || {};
  T.roots = [...new Set([...st.spaces.filter(x => x.root).map(projectKey), ...Object.keys(projects).filter(k => !projects[k]?.folder), ...T.extra])].filter(r => !opts.hidden.includes(r));
  if (T.tab !== 'all' && !taskRoots().includes(T.tab)) T.tab = 'all';
  if (force) T.details.clear();
  fetchTasks(force);
}
/** 보고 있는 프로젝트만 조회한다. */
async function fetchTasks(force: boolean) {
  const kind = T.kind, state = T.state[kind], filter = taskFilter();
  const want = (T.tab === 'all' ? taskRoots() : [T.tab]).map(root => ({ root, key: cacheKey(root) })).filter(({ key }) => {
    const c = T.cache.get(key);
    return !c?.loading && (force || !c || c.error || Date.now() - c.at > FRESH);
  });
  for (const { key } of want) T.cache.set(key, { items: [], at: 0, ...T.cache.get(key), loading: true, error: null });
  drawPage();
  const next = async () => {
    for (let w; (w = want.shift());) {
      let v;
      try { v = { items: await invoke('tasks', { cwd: w.root, pr: kind === 'pr', state, filter, limit: LIMIT[kind] }), at: Date.now() }; for (const i of v.items) for (const [n, c] of i.labels) T.colors.set(n, c); } catch (e) { v = { items: [], at: Date.now(), error: String(e) }; }
      T.cache.set(w.key, v);
      drawPage();
    }
  };
  await Promise.all([next(), next(), next()]);
  // 오래된 검색 결과를 쌓아 두지 않는다.
  for (const [k, c] of T.cache) if (!c.loading && Date.now() - c.at > FRESH * 2) T.cache.delete(k);
}
let taskTimer: number | undefined;
function changeTasks(set: Partial<TaskView>, delay = 0) {
  Object.assign(T, set);
  T.sel.clear();
  saveTasks();
  drawPage();
  clearTimeout(taskTimer);
  taskTimer = setTimeout(fetchTasks, delay);
}

/** worktree 위치는 프로젝트마다 처음 한 번 확인받는다. */
async function ensureProject(root: string) {
  const v = await act('project', { cwd: root, set: null });
  if (!v) return false;
  if (v.registered) return true;
  return new Promise<boolean>(done => {
    const where = h('input', { value: v.project.worktrees, spellcheck: false });
    let ok = false;
    dialog(tr`${folderName(root)}: worktree 위치`, field(tr('worktree를 둘 폴더 (이 프로젝트에서 처음이라 한 번만 묻습니다)'), where), { ok: tr('확인'), submit: async () => {
      ok = await act('project', { cwd: root, set: { worktrees: where.value.trim() || null, setup: null, install: null, copy: null } }) !== undefined;
      return ok;
    } }).addEventListener('close', () => done(ok));
  });
}
async function startTasks(list: Pickable[]) {
  const jump = list.length === 1;
  list = list.filter(({ root, i }) => !spaceFor(root, i) && !T.making.has(taskKey(root, i)));
  if (!list.length) return;
  if (!jump && !await ask(tr`워크트리 ${list.length}개를 만들까요?`, tr`${list.map(({ root, i }) => `${folderName(root)} #${i.number} ${i.title}`).join('\n')}\n\n${CLIS[mainCli()].name} ${list.length}개가 바로 시작합니다. 하나에 메모리를 약 300MB 씁니다.`, tr`${list.length}개 만들기`)) return;
  for (const { root, i } of list) T.making.set(taskKey(root, i), { at: Date.now() });
  drawPage();
  const fine = new Map<string, boolean | null>();
  for (const { root, i } of list) {
    const key = taskKey(root, i);
    if (!fine.has(root)) fine.set(root, await ensureProject(root) ? await skipSetup(root) : null);
    const v = fine.get(root) !== null && await act('new', { ...NEW, agent: mainCli(), cwd: root, worktree: true, issue: i.pr ? null : i.number, pr: i.pr ? i.number : null, skip_setup: fine.get(root) });
    if (!v) { T.making.delete(key); continue; }
    T.making.set(key, { at: Date.now(), id: v.id });
    T.sel.delete(key);
    if (jump) st.want = v.id;
  }
  if (!jump) toast(tr('만드는 중입니다. 왼쪽 목록에 차례로 나타납니다.'));
  drawPage();
}

async function openTask(root: string, i: Task) {
  T.open = { root, pr: i.pr, number: i.number, item: i };
  drawPage();
  const key = taskKey(root, i);
  if (T.details.has(key)) return;
  T.details.set(key, { loading: true });
  try { T.details.set(key, { v: await invoke('task_detail', { cwd: root, pr: i.pr, number: i.number }) }); } catch (e) { T.details.set(key, { error: String(e) }); }
  drawPage();
}

const REVIEW: Record<string, [text: string, tone: string]> = { APPROVED: [tr('승인됨'), 'good'], CHANGES_REQUESTED: [tr('변경 요청'), 'bad'], REVIEW_REQUIRED: [tr('리뷰 필요'), 'wait'] };
const pill = (text: string, tone: string, title?: string) => h(`span.pill.${tone}`, { title: title || text }, text);
/** 라벨 색은 남이 정한 값이므로 형식을 보고 쓴다. */
const tint = (color: string | undefined) => (/^[0-9a-f]{6}$/i.test(color || '') ? `--c:#${color}` : '');
const labelOf = ([name, color]: [string, string]) => h('span.label', { style: tint(color), title: name }, name);
/** 남의 서버에서 사진을 받지 않고 이름 첫 글자로 보여 준다. */
const face = (name: string) => h('span.face', { title: name, style: `--h:${[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 360, 7)}` }, [...name].slice(0, 2).join('').toUpperCase());
const faces = (list: string[]) => (list.length ? h('span.faces', { title: list.join(', ') }, list.slice(0, 3).map(face), list.length > 3 && h('small', {}, `+${list.length - 3}`)) : h('small.dim', {}, tr('없음')));
function statusPill(i: Task) {
  if (i.pr) return i.state === 'MERGED' ? pill(tr('병합됨'), 'merged') : i.state === 'CLOSED' ? pill(tr('닫힘'), 'bad') : i.draft ? pill(tr('초안'), 'plain') : pill(tr('열림'), 'good');
  if (i.state !== 'CLOSED') return pill(tr('열림'), 'good');
  return i.reason === 'COMPLETED' ? pill(tr('완료됨'), 'merged') : i.reason === 'NOT_PLANNED' ? pill(tr('계획 없음'), 'plain') : i.reason === 'DUPLICATE' ? pill(tr('중복'), 'plain') : pill(tr('닫힘'), 'bad');
}
function checksPill([bad, run, all]: Task['checks']) {
  if (!all) return h('small.dim', {}, tr('체크 없음'));
  return bad ? pill(tr`실패 ${bad}/${all}`, 'bad') : run ? pill(tr`진행 ${run}/${all}`, 'wait') : pill(tr`통과 ${all}`, 'good');
}
function mergePill(i: Task) {
  if (i.state !== 'OPEN' || i.draft) return statusPill(i);
  return i.mergeable === 'MERGEABLE' ? pill(tr('병합 가능'), 'good') : i.mergeable === 'CONFLICTING' ? pill(tr('충돌'), 'bad') : h('small.dim', {}, tr('확인 중'));
}
const idPill = (i: Task) => h(`span.id-pill.${i.draft ? 'draft' : i.state}`, { title: `${i.pr ? 'PR' : tr('이슈')} #${i.number}${i.draft ? tr(' (초안)') : ''}` }, icon(i.pr ? 'pull' : 'issue'), `#${i.number}`);

function taskButton(root: string, i: Task) {
  const x = spaceFor(root, i), busy = T.making.has(taskKey(root, i));
  if (x) { const top = urgent(tabsOf(x.id)); return h('button.btn.start.go', { title: x.title, onclick: e => { e.stopPropagation(); selectSpace(x.id); } }, top && h(`span.dot.${top.status}`, { title: LABEL[top.status] }), tr('열기'), icon('arrow')); }
  return h('button.btn.start', { disabled: busy, title: tr`워크트리를 만들고 ${CLIS[mainCli()].name}를 시작합니다`, onclick: e => { e.stopPropagation(); startTasks([{ root, i }]); } }, busy ? tr('만드는 중') : [tr('시작'), icon('arrow')]);
}
const taskMenu = (e: MouseEvent, r: string, i: Task) => menu(e, [
  spaceFor(r, i) ? [tr('워크스페이스 열기'), () => selectSpace(spaceFor(r, i)!.id)] : [tr('워크트리 만들기'), () => startTasks([{ root: r, i }])],
  '-', [tr('브라우저에서 열기'), () => openWeb(i.url)], [tr('주소 복사'), () => copyText(i.url)], [tr('번호 복사'), () => copyText(`#${i.number}`)]]);

/** 상태, 사전 설정, 라벨을 한 창에서 고른다. */
function taskFilters(e: MouseEvent) {
  let q = '';
  popover(e, (redraw: () => void) => {
    const k = T.kind, on = T.labels[k], names = [...new Set([...on, ...T.colors.keys()])].filter(n => n.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(on.includes(b)) - Number(on.includes(a)) || a.localeCompare(b, 'ko'));
    return [
      choices(tr('상태'), T.state[k], STATES[k], v => changeTasks({ state: { ...T.state, [k]: v } })),
      choices(tr('사전 설정'), T.preset[k], Object.fromEntries(entries(PRESETS[k]).map(([id, [t]]) => [id, t])), v => changeTasks({ preset: { ...T.preset, [k]: v } })),
      h('h5', {}, h('span.fill', {}, tr('라벨')), on.length ? tr`${on.length}개` : ''),
      T.colors.size > 8 && h('input.find', { value: q, placeholder: tr('라벨 검색...'), spellcheck: false, oninput: e => { q = e.target.value; if (!e.isComposing) redraw(); } }),
      h('div.projects', {}, names.map(n => h('label.check', {}, h('input', { type: 'checkbox', checked: on.includes(n), onchange: () => changeTasks({ labels: { ...T.labels, [k]: on.includes(n) ? on.filter(x => x !== n) : [...on, n] } }) }), h('span.swatch', { style: tint(T.colors.get(n)) }), h('span', {}, n))),
        !names.length && h('small.hint', {}, T.colors.size ? tr('일치하는 라벨이 없습니다.') : tr('불러온 목록에 라벨이 없습니다.'))),
    ];
  });
}

function drawTasks() {
  part($('doc'), ['tasks'], () => {
    T.els = { tabs: h('div.task-tabs'), bar: h('div.task-bar'), list: h('div.scroll.task-list'), detail: h('aside.task-detail') };
    return [T.els.tabs, T.els.bar, h('div.task-main', {}, T.els.list, T.els.detail)];
  });
  const { tabs, bar, list, detail } = T.els!, roots = taskRoots(), minute = Math.floor(Date.now() / 60000);
  for (const [k, m] of T.making) { const a = m.id ? agent(m.id) : undefined; if (a?.status === 'failed' || (m.id && !a && Date.now() - m.at > 10000)) T.making.delete(k); }
  const at = (r: string) => T.cache.get(cacheKey(r)), shown = T.tab === 'all' ? roots : [T.tab], all = roots.map(at);
  const count = (c: TaskCache | undefined) => (c && !c.loading && !c.error ? c.items.length : null);
  const times = shown.map(at).flatMap(c => c?.at || []), busy = shown.some(r => at(r)?.loading);

  part(tabs, [roots, T.tab, T.roots.length, all.map(c => [count(c), !!c?.error]), busy, times, minute], () => [
    h(`button.task-tab${T.tab === 'all' ? '.on' : ''}`, { onclick: () => changeTasks({ tab: 'all' }) }, tr('전체'), all.length > 0 && all.every(c => count(c) !== null) && h('small', {}, String(all.reduce((n, c) => n + c!.items.length, 0)))),
    ...roots.map(r => {
      const el = h(`button.task-tab${T.tab === r ? '.on' : ''}`, { title: r, onclick: () => changeTasks({ tab: r }) }, badge(folderName(r)), folderName(r), count(at(r)) !== null && h('small', {}, String(count(at(r)))), at(r)?.error && h('span.bad', { title: at(r)?.error || '' }, icon('warn')));
      slidable(el, r);
      return el;
    }),
    iconButton('plus', tr('볼 프로젝트 고르기'), pickProjects, '.small'), h('span.fill'),
    h('small.dim', {}, busy ? tr('불러오는 중…') : times.length ? tr`${ago(Math.min(...times)).replace(/^(\d.*)$/, tr('$1 전'))} 조회` : ''), iconButton('refresh', tr('GitHub 작업 새로고침'), () => loadTasks(true)),
  ]);
  const k = T.kind, picks = ([T.state[k] !== 'open' && [tr`상태: ${STATES[k][T.state[k]]}`, { state: { ...T.state, [k]: 'open' } }], T.preset[k] !== 'all' && [PRESETS[k][T.preset[k]]![0], { preset: { ...T.preset, [k]: 'all' } }],
    ...T.labels[k].map(n => [n, { labels: { ...T.labels, [k]: T.labels[k].filter(x => x !== n) } }, T.colors.get(n) || ''])] as (false | [label: string, change: Partial<TaskView>, color?: string])[]).filter(p => p !== false);
  part(bar, [k, picks], () => {
    const find: HTMLInputElement = h('input.find', { value: T.text, placeholder: k === 'pr' ? tr('GitHub PR 검색...') : tr('GitHub 이슈 검색...'), spellcheck: false, oninput: e => { if (!e.isComposing) changeTasks({ text: find.value }, 500); }, oncompositionend: () => changeTasks({ text: find.value }, 500) });
    return [h('div.row', {}, h('div.choice', {}, entries({ issue: tr('이슈@@목록'), pr: 'PR' }).map(([v, t]) => h(`button${k === v ? '.on' : ''}`, { onclick: () => changeTasks({ kind: v, open: null }) }, t))),
      h(`button.btn.filter${picks.length ? '.on' : ''}`, { onclick: taskFilters }, icon('filter'), tr('필터'), picks.length > 0 && h('small', {}, String(picks.length))),
      h('div.find-box.fill', {}, find, T.text && iconButton('x', tr('검색 지우기'), () => { find.value = ''; changeTasks({ text: '' }); }, '.small'))),
      picks.length > 0 && h('div.picks', {}, picks.map(([t, set, color]) => h('span.pick', { style: tint(color) }, color !== undefined && h('span.swatch'), t, iconButton('x', tr`${t} 필터 풀기`, () => changeTasks(set), '.small'))))];
  });

  const o = T.open, rows = shown.map(r => ({ r, c: at(r), items: (at(r)?.items || []).map(i => { const x = spaceFor(r, i); return [i, x?.id, x?.title, x && urgent(tabsOf(x.id))?.status, T.making.has(taskKey(r, i)), T.sel.has(taskKey(r, i))]; }) }));
  part(list, [k, T.state[k], taskFilter(), T.tab, rows, o && [o.root, o.number], minute], () => {
    if (!roots.length) return [notice(T.roots.length ? tr('볼 프로젝트가 없습니다') : tr('Git 프로젝트가 없습니다'), tr('위의 +에서 이슈를 볼 프로젝트를 고르세요.'))];
    const out = [], picked = rows.flatMap(({ r, c }) => (c?.items || []).filter(i => T.sel.has(taskKey(r, i))).map(i => ({ root: r, i })));
    out.push(h(`div.task.head.for-${k}`, {}, h('span'), h('span', {}, 'ID'), h('span', {}, tr('제목 / 컨텍스트')), k === 'pr' ? [h('span.c1', {}, tr('리뷰어')), h('span.c2', {}, tr('체크')), h('span.c3', {}, tr('병합'))] : [h('span.c1', {}, tr('담당자')), h('span.c3', {}, tr('상태'))], h('span.c4', {}, tr('업데이트됨')), h('span')));
    if (picked.length) out.push(h('div.picked', {}, h('span.fill', {}, tr`${picked.length}개 고름`), h('button.btn', { onclick: () => { T.sel.clear(); drawPage(); } }, tr('모두 풀기')), h('button.btn.go', { onclick: () => startTasks(picked) }, tr`워크트리 ${picked.length}개 만들기`)));
    for (const { r, c } of rows) {
      if (T.tab === 'all') out.push(h('div.task-group', { title: r }, badge(folderName(r)), h('b', {}, folderName(r)), count(c) !== null && h('small.dim', {}, String(c!.items.length))));
      if (c?.error) out.push(h('div.failed', { role: 'alert' }, icon('warn'), h('div.fill', {}, h('b', {}, tr`다음에서 ${k === 'pr' ? tr('PR을') : tr('이슈를')} 불러올 수 없음: ${folderName(r)}`), h('p.text', {}, c.error)), h('button.btn', { onclick: () => fetchTasks(false) }, tr('다시 시도'))));
      else if (!c?.items.length) out.push(h('div.empty', {}, !c || c.loading ? tr('불러오는 중…') : taskFilter() || T.state[k] !== 'open' ? tr('조건에 맞는 것이 없습니다') : k === 'pr' ? tr('열린 PR이 없습니다') : tr('열린 이슈가 없습니다')));
      for (const i of c?.items || []) {
        const key = taskKey(r, i), x = spaceFor(r, i), has = x || T.making.has(key), d = i.delta;
        out.push(h(`div.task.for-${k}${o?.root === r && o.number === i.number ? '.on' : ''}${T.sel.has(key) ? '.sel' : ''}`, { onclick: () => openTask(r, i), oncontextmenu: e => taskMenu(e, r, i) },
          h('input', { type: 'checkbox', checked: T.sel.has(key), disabled: !!has, title: tr('여러 개를 골라 한꺼번에 만들기'), 'aria-label': tr`#${i.number} 고르기`, onclick: e => e.stopPropagation(), onchange: e => { if (e.target.checked) T.sel.add(key); else T.sel.delete(key); drawPage(); } }),
          idPill(i),
          h('div.what', {}, h('button.name', { title: i.title }, i.title), h('div.context', {}, h('span', {}, i.author || tr('알 수 없는 작성자')), i.draft && h('span', {}, tr('· 초안')),
            d && h('span.with', { title: tr`파일 ${d[0]}개` }, icon('files'), String(d[0]), h('span.plus', {}, `+${d[1]}`), h('span.minus', {}, `-${d[2]}`)), x && h('span.with.space', { title: x.title }, icon('folder'), h('span', {}, x.title)), i.labels.slice(0, 3).map(labelOf), i.labels.length > 3 && h('span', { title: i.labels.slice(3).map(l => l[0]).join(', ') }, `+${i.labels.length - 3}`))),
          k === 'pr' ? [h('span.c1', {}, i.reviewers.length > 0 && faces(i.reviewers), i.review && REVIEW[i.review] ? pill(...REVIEW[i.review]!) : !i.reviewers.length && h('small.dim', {}, tr('없음'))), h('span.c2', {}, checksPill(i.checks)), h('span.c3', {}, mergePill(i))]
            : [h('span.c1', {}, faces(i.assignees)), h('span.c3', {}, statusPill(i))],
          h('small.when.c4', { title: new Date(i.updated).toLocaleString(LANG) }, `${ago(Date.parse(i.updated))}${Date.now() - Date.parse(i.updated) < 60000 ? '' : tr(' 전')}`),
          h('span.acts', {}, taskButton(r, i), iconButton('more', tr('더 보기'), e => taskMenu(e, r, i), '.small'))));
      }
      if (c?.items.length === LIMIT[k]) out.push(h('div.empty', {}, tr`${LIMIT[k]}개까지만 보여 줍니다. 필터나 검색으로 좁혀 보세요.`));
    }
    return out;
  });

  detail.hidden = !o;
  if (!o) return;
  const info = T.details.get(taskKey(o.root, { pr: o.pr, number: o.number })), x = spaceFor(o.root, o.item);
  part(detail, [o.root, o.pr, o.number, !!info?.v, info?.error, x?.id, x && urgent(tabsOf(x.id))?.status, T.making.has(taskKey(o.root, o.item)), minute], () => {
    const i = info?.v?.task || o.item, words = (t: string) => { const box = h('div.md-box', {}); loadMarkdown().then(() => { const page = renderMarkdown({ text: t, path: '' }).page; box.append(page); return decorate(page); }).catch(e => { box.textContent = t || String(e); }); return box; };
    return [h('header', {}, h('b.fill', {}, `${folderName(o.root)} #${i.number}`), iconButton('out', tr('브라우저에서 열기'), () => openWeb(i.url), '.small'), iconButton('x', tr('닫기'), closeTask, '.small')),
      h('h2', {}, i.title), h('div.context', {}, statusPill(i), h('span', {}, i.author), h('span', {}, tr`· ${ago(Date.parse(i.updated))}${Date.now() - Date.parse(i.updated) < 60000 ? '' : tr(' 전')} 업데이트`)),
      h('dl', {}, h('dt', {}, tr('담당자')), h('dd', {}, i.assignees.length ? i.assignees.map(n => h('span.with', {}, face(n), n)) : tr('할당되지 않음')), h('dt', {}, tr('라벨')), h('dd.labels', {}, i.labels.length ? i.labels.map(labelOf) : tr('라벨 없음')),
        o.pr && [h('dt', {}, tr('체크')), h('dd', {}, checksPill(o.item.checks)), h('dt', {}, tr('병합')), h('dd', {}, mergePill(o.item))]),
      h('div.row', {}, taskButton(o.root, o.item)),
      info?.error ? h('div.failed', { role: 'alert' }, icon('warn'), h('div.fill.text', {}, info.error), h('button.btn', { onclick: () => { T.details.delete(taskKey(o.root, o.item)); openTask(o.root, o.item); } }, tr('다시 시도')))
        : !info?.v ? h('p.dim', {}, tr('불러오는 중…')) : [info.v.body.trim() ? words(info.v.body) : h('p.dim', {}, tr('설명이 없습니다')),
          info.v.comments.length > 0 && h('h4', {}, tr`댓글 ${info.v.comments.length}`), ...info.v.comments.map(([who, when, t]) => h('div.letter', {}, h('small.dim', {}, `${who} · ${ago(Date.parse(when))}`), words(t)))]].flat();
  });
}
function closeTask() { T.open = null; drawPage(); }

function pickProjects(e: MouseEvent) {
  popover(e, (redraw: () => void) => [h('h4', {}, tr('볼 프로젝트')),
    h('div.projects', {}, T.roots.map(r => toggle(folderName(r), !T.off.includes(r), v => changeTasks({ off: v ? T.off.filter(x => x !== r) : [...T.off, r], tab: T.tab === r ? 'all' : T.tab }), r)), !T.roots.length && h('small.hint', {}, tr('Git 프로젝트가 없습니다.'))),
    h('button.reset', { onclick: async () => {
      $('menu').hidden = true;
      const root = await addProject();
      if (!root || st.projects.find(p => p.root === root)?.folder) return;
      const v = { root };
      changeTasks({ extra: [...new Set([...T.extra, v.root])], off: T.off.filter(x => x !== v.root), tab: v.root });
      loadTasks();
    } }, tr('프로젝트 추가...'))]);
}
/** 끌어서 프로젝트 탭의 순서를 바꾼다. */
function slidable(el: HTMLElement, root: string) {
  el.dataset.root = root;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const from = e.clientX;
    let to: HTMLElement | null = null, after = false, moving = false;
    const peers = () => [...T.els!.tabs.querySelectorAll<HTMLElement>('[data-root]')], clean = () => peers().forEach(p => p.classList.remove('before', 'after'));
    const move = (e: PointerEvent) => {
      if (!moving && Math.abs(e.clientX - from) < 6) return;
      moving = true;
      clean();
      to = peers().find(p => { const r = p.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; }) || null;
      if (!to) return;
      const r = to.getBoundingClientRect();
      after = e.clientX > r.left + r.width / 2;
      to.classList.add(after ? 'after' : 'before');
    };
    const end = (up: PointerEvent) => {
      removeEventListener('pointermove', move);
      for (const k of ['pointerup', 'pointercancel'] as const) removeEventListener(k, end);
      const ids = peers().map(p => p.dataset.root!);
      clean();
      if (!moving) return;
      const stop = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
      addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', stop, true), 50);
      if (up.type !== 'pointerup' || !to || to === el) return;
      ids.splice(ids.indexOf(root), 1);
      ids.splice(ids.indexOf(to.dataset.root!) + Number(after), 0, root);
      T.order = ids;
      saveTasks();
      drawPage();
    };
    addEventListener('pointermove', move);
    for (const k of ['pointerup', 'pointercancel'] as const) addEventListener(k, end);
  });
}
