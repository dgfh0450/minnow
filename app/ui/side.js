// 왼쪽 목록: 카드, 묶기, 정렬, 필터, 숨긴 프로젝트.

const store = (k, v) => { localStorage[k] = JSON.stringify(v); };
const load = (k, v) => { try { return JSON.parse(localStorage[k]) ?? v; } catch { return v; } };

const OPTS = {
  group: 'project', sort: 'smart', projects: 'manual', card: 'detail', agents: 'full',
  show: { status: true, branch: true, pr: true, issue: true, memo: true, activity: true, memory: true },
  hideSleeping: false, keepDefault: true, hideDefault: false, hideDetached: false, hideCli: false,
  only: [], hidden: [], order: [], spaceOrder: [], folded: [], pinned: [],
};
const opts = (() => {
  let old = {};
  try { old = JSON.parse(localStorage.opts) || {}; } catch { /* 처음 */ }
  return { ...structuredClone(OPTS), ...old, show: { ...OPTS.show, ...old.show } };
})();
const setOpt = (k, v) => { opts[k] = v; store('opts', opts); drawSide(); };

const nameOf = a => (a.named ? a.name : a.title || a.name);
/** claude-opus-5-6-20260101[1m] → Opus 5.6 */
function shortModel(m) {
  const p = /^(?:.*\.)?claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(m || '');
  return p ? `${p[1][0].toUpperCase()}${p[1].slice(1)} ${p[2]}${p[3] ? `.${p[3]}` : ''}` : m || '';
}
/** 끝난 일을 아직 보지 않았는지. 메뉴에서 직접 바꾼 표시가 먼저다. */
const unseen = a => (marks[a.id]?.at === a.since && 'read' in marks[a.id] ? !marks[a.id].read : a.attention);
const calls = a => a.status === 'needs_approval' || a.status === 'failed' || unseen(a);
const activity = x => Math.max(0, ...tabsOf(x.id).map(a => a.since));
const isMain = x => !!x.root && !x.linked;
const asleep = x => !tabsOf(x.id).some(a => live(a) && a.status !== 'sleeping');

const PR_GROUPS = [['work', '진행 중', x => !x.pr], ['review', '리뷰 중', x => x.pr?.state === 'OPEN'], ['done', '완료', x => x.pr?.state === 'MERGED'], ['closed', '닫힘', () => true]];
const STATUS_GROUPS = [['call', '확인 필요', x => tabsOf(x.id).some(calls)], ['busy', '작업 중', x => tabsOf(x.id).some(a => ['working', 'preparing', 'starting', 'waiting'].includes(a.status))],
  ['idle', '대기 중', x => !asleep(x)], ['off', '자는 중·종료됨', () => true]];

/** 필터에 걸리는 까닭. 보이는 것이면 null. */
function hiddenBy(x) {
  if (!x.path) return null; // 만드는 중
  if (opts.hidden.includes(projectKey(x))) return 'project';
  if (opts.only.length && !opts.only.includes(projectKey(x))) return 'only';
  if (opts.hideDefault && isMain(x)) return 'default';
  if (opts.hideDetached && x.root && !x.branch) return 'detached';
  if (opts.hideCli && x.cli) return 'cli';
  if (opts.hideSleeping && asleep(x) && !(opts.keepDefault && isMain(x))) return 'sleeping';
  return null;
}
const filterCount = () => ['hideSleeping', 'hideDefault', 'hideDetached', 'hideCli'].filter(k => opts[k]).length + (opts.only.length > 0);
const resetFilters = () => { Object.assign(opts, { hideSleeping: false, hideDefault: false, hideDetached: false, hideCli: false, only: [] }); store('opts', opts); drawSide(); };

const byOrder = (order, key) => (a, b) => ((order.indexOf(key(a)) + 1) || 1e9) - ((order.indexOf(key(b)) + 1) || 1e9);
const SORTS = {
  name: (a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }),
  recent: (a, b) => activity(b) - activity(a),
  smart: (a, b) => tabsOf(b.id).some(calls) - tabsOf(a.id).some(calls) || activity(b) - activity(a),
};
let lastOrder = [];
/** 화면에 보이는 순서대로의 묶음: [{key, label, spaces}] */
function sideGroups() {
  let list = st.spaces.filter(x => !hiddenBy(x) && matches(x));
  // 마우스를 올려 둔 동안에는 순서를 바꾸지 않아 엉뚱한 것을 누르지 않게 한다.
  const hold = opts.sort !== 'manual' && $('list').matches(':hover') && list.every(x => lastOrder.includes(x.id));
  list.sort(hold ? byOrder(lastOrder, x => x.id) : opts.sort === 'manual' ? byOrder(opts.spaceOrder, x => x.id) : SORTS[opts.sort]);
  list.sort((a, b) => opts.pinned.includes(b.id) - opts.pinned.includes(a.id));
  let groups;
  if (opts.group === 'project') {
    const m = new Map();
    // 처음 나온 순서를 기본으로 하고, 끌어서 바꾼 것이 있으면 따른다.
    // 등록만 하고 아직 워크스페이스가 없는 프로젝트도 보여 준다.
    const empty = st.filter ? [] : st.projects.map(p => p.root).filter(k => !opts.hidden.includes(k) && (!opts.only.length || opts.only.includes(k)) && !st.spaces.some(x => projectKey(x) === k));
    const keys = [...[...new Set(st.spaces.map(projectKey))].filter(k => list.some(x => projectKey(x) === k)), ...empty];
    if (opts.projects === 'recent') keys.sort((a, b) => Math.max(0, ...list.filter(x => projectKey(x) === b).map(activity)) - Math.max(0, ...list.filter(x => projectKey(x) === a).map(activity)));
    else keys.sort(byOrder(opts.order, k => k));
    for (const k of keys) m.set(k, list.filter(x => projectKey(x) === k));
    groups = [...m].map(([key, spaces]) => ({ key, label: folderName(key), spaces, git: spaces.length ? !!spaces[0].root : !st.projects.find(p => p.root === key)?.folder, project: true }));
  } else if (opts.group === 'none') groups = [{ key: '', label: '', spaces: list }];
  else {
    const left = new Set(list);
    groups = (opts.group === 'pr' ? PR_GROUPS : STATUS_GROUPS).map(([key, label, test]) => {
      const spaces = list.filter(x => left.has(x) && test(x));
      spaces.forEach(x => left.delete(x));
      return { key: `${opts.group}:${key}`, label, spaces };
    }).filter(g => g.spaces.length);
  }
  lastOrder = groups.flatMap(g => g.spaces.map(x => x.id));
  return groups;
}
/** 접힌 묶음은 뺀, 단축키로 옮겨 다닐 순서. */
const shownSpaces = () => sideGroups().filter(g => !opts.folded.includes(g.key) || st.filter).flatMap(g => g.spaces.map(x => x.id));

const matches = x => {
  const q = st.filter.toLowerCase();
  return !q || [x.title, project(x), x.branch, x.memo, x.issue && `#${x.issue}`, x.pr && `#${x.pr.number}`, ...tabsOf(x.id).map(nameOf)].some(s => s?.toLowerCase().includes(q));
};

const oneLine = s => (s || '').replace(/[#*`>_]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
/** 제목 - 지금 상태나 마지막 답. */
function agentLine(a) {
  const title = nameOf(a), word = LABEL[a.status];
  if (a.status === 'needs_approval' || a.status === 'failed') return [word, title];
  if (a.status === 'idle') return [title, oneLine(a.last_message) || word];
  return [title, a.status === 'preparing' ? a.note || word : word];
}

/** 데몬이 꺼질 때 열려 있던 Claude를 모두 이어서 연다. 아니면 안내만 치운다. */
async function recover(open) {
  const v = await act('recover', { open });
  if (v?.missing) toast(`폴더가 없어 열지 못한 Claude가 ${v.missing}개 있습니다`, true);
}

function drawSide() {
  if (st.dragging) return;
  $('activity').hidden = !showing();
  $('list').hidden = $('search-box').hidden = showing();
  if (showing()) return drawActivity();
  const muted = load('muted', []), groups = sideGroups(), s = opts.show, all = st.spaces;
  const data = groups.map(g => ({ key: g.key, label: g.label, git: g.git, project: g.project, folded: opts.folded.includes(g.key) && !st.filter, count: g.spaces.length,
    calls: g.spaces.some(x => tabsOf(x.id).some(calls)), spaces: g.spaces.map(x => {
      const tabs = tabsOf(x.id), agents = tabs.filter(a => a.tab === 'claude'), top = urgent(tabs);
      return { id: x.id, title: x.title, on: x.id === st.space && !st.board, attention: tabs.some(a => (x.id !== st.space || marks[a.id]?.read === false) && unseen(a)), pin: opts.pinned.includes(x.id), muted: muted.includes(x.id),
        when: top && ago(Math.max(...tabs.map(a => a.since))), top: top?.status, memo: s.memo && x.memo, branch: s.branch && (x.branch || (x.root ? '분리된 HEAD' : x.path)),
        from: opts.group === 'project' ? null : project(x), issue: s.issue && x.issue,
        pr: s.pr && x.pr && { n: x.pr.number, title: x.pr.title, bad: x.pr.failed.length > 0 || x.pr.conflict, state: x.pr.state },
        shells: tabs.length - agents.length, shellMem: s.memory && shellMemory(x.id),
        agents: agents.map(a => ({ id: a.id, tab: a.tab, status: a.status, name: nameOf(a), line: agentLine(a), model: shortModel(a.using || a.model), mem: s.memory && memoryOf(a.id) && size(memoryOf(a.id)), when: ago(a.since), bold: a.attention, on: a.id === currentTab()?.id && x.id === st.space && !st.board && !showsDoc() })) };
    }) }));
  const gone = [...new Set([...all.map(projectKey), ...st.projects.map(p => p.root)])].filter(k => opts.hidden.includes(k)).map(k => ({ key: k, name: folderName(k), calls: all.some(x => projectKey(x) === k && tabsOf(x.id).some(calls)) }));
  const lost = space() && !st.filter && hiddenBy(space()), n = filterCount();
  const cut = st.agents.filter(a => a.interrupted && a.status === 'sleeping');
  part($('list'), [data, gone, lost, n, cut.map(a => [a.id, nameOf(a)]), opts, st.filter, all.length], () => {
    const heads = data.filter(g => g.label), shut = heads.every(g => opts.folded.includes(g.key)), what = opts.group === 'project' ? '모든 프로젝트' : '모든 묶음';
    const out = [h('div.section', {}, h('span.fill', {}, opts.group === 'project' ? '프로젝트' : '워크스페이스'),
      heads.length > 0 && !st.filter && iconButton(shut ? 'unfold-all' : 'fold-all', `${what} ${shut ? '펼치기' : '접기'}`, () => foldAll(heads.map(g => g.key), !shut), '.small'),
      h('span.options', {}, iconButton('sliders', n ? `워크스페이스 옵션 (필터 ${n}개 적용 중)` : '워크스페이스 옵션', sideOptions, `.small${n ? '.on' : ''}`), n > 0 && h('span.count', {}, String(n))),
      iconButton('folder-plus', '프로젝트 추가', addProjectMenu, '.small'), iconButton('plus', `새 작업 (${keyName('N')})`, () => newWork(), '.small'))];
    if (cut.length) out.push(h('div.lost.restore', { title: cut.map(a => `${st.spaces.find(x => x.id === a.space)?.title || ''} · ${nameOf(a)}`).join('\n') }, h('span', {}, `지난번에 열려 있던 Claude ${cut.length}개`), h('div.row', {},
      h('button.btn.go', { onclick: () => recover(true) }, '모두 이어서 열기'), h('button.btn', { title: '탭은 남아 있어 나중에 하나씩 열 수 있습니다', onclick: () => recover(false) }, '닫기'))));
    if (lost) out.push(h('div.lost', {}, '보고 있는 워크스페이스가 숨겨져 있습니다.', h('button.seg', { onclick: () => { if (lost === 'project') showProject(projectKey(space())); else resetFilters(); } }, lost === 'project' ? '표시' : '필터 재설정')));
    for (const g of data) {
      if (g.label) out.push(groupHead(g));
      if (!g.folded) out.push(...g.spaces.map(x => card(x, g)), ...(g.project && !g.spaces.length ? [h('button.first', { onclick: () => newWork(g.key) }, icon('plus'), g.git ? '첫 작업 시작' : '이 폴더에서 Claude 열기')] : []));
    }
    if (!data.length) out.push(h('div.empty', {}, st.filter ? '맞는 워크스페이스가 없습니다' : !all.length ? ['아직 작업이 없습니다', h('button.seg', { onclick: () => addProject().then(revealProject) }, '프로젝트 추가')]
      : gone.length && !n ? '모든 프로젝트가 숨겨져 있습니다. 아래 목록을 펼쳐 프로젝트를 표시하세요.' : ['필터에 맞는 워크스페이스가 없습니다', h('button.seg', { onclick: resetFilters }, '필터 재설정')]));
    if (gone.length) out.push(h('details.gone', { open: st.goneOpen || !data.length, ontoggle: e => { st.goneOpen = e.target.open; } }, h('summary', {}, `프로젝트 ${gone.length}개 숨김`, gone.some(g => g.calls) && h('span.dot.needs_approval', { title: '확인이 필요한 에이전트가 있습니다' })),
      gone.map(g => h('div.project', {}, badge(g.name), h('span.name', { title: g.key }, g.name), h('button.seg', { onclick: () => showProject(g.key) }, '표시')))));
    return out;
  });
}
/** 보이는 묶음만 바꾼다. 다른 묶기 방식에서 접어 둔 것은 그대로 둔다. */
const foldAll = (keys, shut) => setOpt('folded', [...opts.folded.filter(k => !keys.includes(k)), ...(shut ? keys : [])]);
const badge = name => h('span.badge', {}, [...name].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('').toUpperCase());
const showProject = k => setOpt('hidden', opts.hidden.filter(x => x !== k));
function hideProject(k) {
  setOpt('hidden', [...opts.hidden, k]);
  toast(`${folderName(k)} 숨김\n터미널과 에이전트는 계속 실행됩니다. 목록 맨 아래에서 다시 표시할 수 있습니다.`);
}

function groupHead(g) {
  const fold = () => setOpt('folded', g.folded ? opts.folded.filter(k => k !== g.key) : [...opts.folded, g.key]);
  const more = e => menu(e, [
    ['새 작업', () => newWork(g.key)], g.git && ['프로젝트 설정', () => projectSettings(g.key)], ['폴더 열기', () => invoke('open_outside', { target: g.key, reveal: false }).catch(fail)], '-',
    ['이 프로젝트만 보기', () => setOpt('only', [g.key])], ['사이드바에서 숨기기', () => hideProject(g.key)], !g.count && '-', !g.count && ['프로젝트 제거', () => removeProject(g.key), '', true]]);
  const el = h('div.project', { 'data-key': g.key, onclick: fold, title: g.project ? g.key : '', oncontextmenu: g.project ? more : undefined }, g.project ? badge(g.label) : icon(g.folded ? 'right' : 'down'),
    h('span.name', {}, g.label), g.folded && g.calls && h('span.dot.needs_approval'), (g.folded || !g.project) && h('small', {}, String(g.count)),
    g.project && [iconButton('more', '더 보기', more, '.small'), iconButton('plus', '이 프로젝트에 새 작업', () => newWork(g.key), '.small')]);
  if (g.project) movable(el, 'project', g.key, order => { opts.projects = 'manual'; setOpt('order', order); });
  return el;
}

/** 터미널과 보조 터미널에서 도는 것의 메모리. */
function shellMemory(id) {
  const sum = st.agents.filter(a => a.space === id && a.tab !== 'claude').reduce((n, a) => n + (memoryOf(a.id) || 0), 0);
  return sum ? size(sum) : '';
}

function card(x, g) {
  const s = opts.show, small = opts.card === 'compact', rows = s.activity && opts.agents === 'full';
  const go = (e, tab) => { e.stopPropagation(); selectSpace(x.id, tab); };
  const facts = [x.from, x.branch].filter(Boolean).join(' · ');
  const links = [x.issue && h('span.pr', { title: '이 이슈로 만든 워크스페이스' }, icon('issue'), `#${x.issue}`),
    x.pr && h(`span.pr${x.pr.bad ? '.bad' : ''}.${x.pr.state}`, { title: x.pr.title }, icon('pull'), `#${x.pr.n}`)].filter(Boolean);
  const graph = iconButton('graph', 'Git 그래프', () => openGraph(x.id), '.small'), second = !small && (facts || links.length > 0);
  const el = h(`div.card${x.on ? '.on' : ''}${x.attention ? '.attention' : ''}${small ? '.small' : ''}`, { onclick: e => go(e), oncontextmenu: e => spaceMenu(e, x.id) },
    h('button.top', { onclick: e => go(e) }, s.status && h(`span.dot.${x.top || 'none'}`, { title: x.top ? LABEL[x.top] : '탭 없음' }), h('span.title', { title: x.title }, x.title), x.pin && h('span.tiny', { title: '위에 고정함' }, icon('pin')), x.muted && h('span.tiny', { title: '이 worktree의 알림을 껐습니다' }, icon('mute')),
      small && links, h('span.when', {}, x.when || '')),
    h('span.more', {}, !second && graph, iconButton('more', '더 보기', e => spaceMenu(e, x.id), '.small')),
    second && h('div.facts', {}, h('span.fill', { title: facts }, facts), links, graph),
    !small && x.memo && h('div.memo', { title: x.memo }, x.memo),
    s.activity && x.agents.length > 0 && (rows ? h('div.rows', {}, x.agents.map(a => h(`button.agent${a.on ? '.on' : ''}${a.bold ? '.bold' : ''}`, { title: a.line.filter(Boolean).join(' - '), onclick: e => go(e, a.id) },
      kind(a), h('span.fill', {}, h(`b.${a.status}.word`, {}, a.line[0]), a.line[1] && h('span', {}, ` - ${a.line[1]}`)), a.model && h('span.model', {}, a.model), a.mem && h('span.mem', { title: '하위 프로세스를 포함한 메모리' }, a.mem), h('span.ago', {}, a.when)))) : h('div.agents', {}, x.agents.map(kind))),
    !small && (x.shells > 0 || x.shellMem) && h('div.shells', {}, icon('shell'), x.shells > 0 ? `터미널 ${x.shells}` : '보조 터미널', x.shellMem && h('span.mem', { title: '터미널과 보조 터미널에서 도는 것의 메모리' }, x.shellMem)));
  if (opts.sort === 'manual') movable(el, 'space', x.id, order => setOpt('spaceOrder', order), g.key);
  return el;
}

/** 끌어서 순서 바꾸기. 파일 끌어다 놓기와 겹치지 않게 포인터로 직접 다룬다. */
function movable(el, type, id, done, within = '') {
  Object.assign(el.dataset, { move: `${type}:${within}`, id });
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.icon')) return;
    const y = e.clientY;
    let to = null, after = false;
    const peers = () => [...$('list').querySelectorAll('[data-move]')].filter(p => p.dataset.move === el.dataset.move);
    const clean = () => peers().forEach(p => p.classList.remove('before', 'after'));
    const move = e => {
      if (!st.dragging && Math.abs(e.clientY - y) < 6) return;
      st.dragging = true;
      el.classList.add('moving');
      clean();
      to = peers().find(p => { const r = p.getBoundingClientRect(); return e.clientY >= r.top && e.clientY < r.bottom; }) || null;
      if (!to) return;
      const r = to.getBoundingClientRect();
      after = e.clientY > r.top + r.height / 2;
      to.classList.add(after ? 'after' : 'before');
    };
    const end = up => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (!st.dragging) return;
      const ids = peers().map(p => p.dataset.id);
      clean();
      el.classList.remove('moving');
      st.dragging = false;
      // 끌기를 끝낸 자리의 클릭이 카드를 누른 것이 되지 않게 한다.
      const stop = e => { e.stopPropagation(); e.preventDefault(); };
      addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', stop, true), 50);
      if (up.type !== 'pointerup' || !to || to === el) return drawSide();
      ids.splice(ids.indexOf(id), 1);
      ids.splice(ids.indexOf(to.dataset.id) + after, 0, id);
      const old = type === 'project' ? opts.order : opts.spaceOrder;
      done([...ids, ...old.filter(k => !ids.includes(k))]);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  });
}

// ── 옵션 창 ────────────────────────────────────────────

const choices = (label, now, items, pick) => h('div.option', {}, h('span', {}, label), h('div.choice', {}, Object.entries(items).map(([k, t]) =>
  h(`button${k === now ? '.on' : ''}`, { 'aria-pressed': String(k === now), onclick: () => pick(k) }, t))));
const toggle = (label, now, pick, detail) => h('label.check', {}, h('input', { type: 'checkbox', checked: now, onchange: e => pick(e.target.checked) }), h('span', {}, label, detail && h('small', {}, detail)));
/** 고른 뒤에도 열려 있는 메뉴. 바꿀 때마다 다시 그린다. */
function popover(e, build, of = '') {
  const m = $('menu');
  m.dataset.of = of;
  const r = e.currentTarget?.getBoundingClientRect?.() || e.target.getBoundingClientRect();
  const draw = () => { const top = m.scrollTop, find = m.querySelector('.find'), at = find === document.activeElement && find?.selectionStart; m.replaceChildren(...build(draw).flat().filter(Boolean)); m.scrollTop = top; if (typeof at === 'number') { const f = m.querySelector('.find'); f.focus(); f.setSelectionRange(at, at); } place(); };
  const place = () => {
    m.style.top = `${Math.min(r.bottom + 4, Math.max(8, (r.top > innerHeight / 2 ? r.top - 4 : innerHeight - 8) - m.offsetHeight))}px`;
    m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
  };
  m.className = 'options';
  m.hidden = false;
  draw();
  m.onclick = m.onchange = () => setTimeout(() => { if (!m.hidden && m.className === 'options') draw(); });
}
const SORT_NOTE = { smart: '주의가 필요한 에이전트, 가장 최근 활동 순입니다.', recent: '가장 최근의 워크스페이스 활동', manual: '워크스페이스를 드래그하여 각 그룹 내에서 정렬하세요.', name: '' };
const PROPS = { status: '상태', branch: '브랜치 / 폴더 경로', issue: 'GitHub 이슈', pr: 'PR', memo: '메모', activity: '에이전트 활동', memory: '메모리' };
function sideOptions(e) {
  let q = '';
  popover(e, redraw => {
    const keys = [...new Set(st.spaces.filter(x => x.path).map(projectKey))].filter(k => !opts.hidden.includes(k));
    const only = k => setOpt('only', opts.only.includes(k) ? opts.only.filter(x => x !== k) : [...opts.only, k]);
    const found = keys.filter(k => folderName(k).toLowerCase().includes(q.toLowerCase()));
    return [
      h('h4', {}, h('span.fill', {}, '워크스페이스 옵션'), h('button.seg', { onclick: () => { $('menu').hidden = true; openCleanup(); } }, 'worktree 정리')),
      choices('그룹화 기준', opts.group, { none: '없음', project: '프로젝트', pr: 'PR', status: '상태' }, v => setOpt('group', v)),
      choices('정렬 기준', opts.sort, { name: '이름', smart: '에이전트 활동', recent: '최근', manual: '수동' }, v => { if (v === 'manual' && !opts.spaceOrder.length) opts.spaceOrder = [...lastOrder]; setOpt('sort', v); }),
      SORT_NOTE[opts.sort] && h('small.hint', {}, SORT_NOTE[opts.sort]),
      opts.group === 'project' && choices('프로젝트 순서', opts.projects, { manual: '수동', recent: '최근' }, v => setOpt('projects', v)),
      opts.group === 'project' && opts.projects === 'manual' && h('small.hint', {}, '프로젝트를 드래그하여 정렬하세요.'),
      choices('카드 레이아웃', opts.card, { detail: '상세', compact: '컴팩트' }, v => setOpt('card', v)),
      choices('에이전트 활동 레이아웃', opts.agents, { full: '전체 목록', compact: '컴팩트' }, v => setOpt('agents', v)),
      h('h5', {}, '속성 표시'), h('div.checks', {}, Object.entries(PROPS).map(([k, t]) => toggle(t, opts.show[k], v => setOpt('show', { ...opts.show, [k]: v })))),
      h('h5', {}, '필터'),
      toggle('절전 중인 항목 숨기기', opts.hideSleeping, v => setOpt('hideSleeping', v), '실행 중인 탭이 없는 워크스페이스'),
      opts.hideSleeping && h('div.sub', {}, toggle('기본 브랜치는 제외', opts.keepDefault, v => setOpt('keepDefault', v))),
      toggle('기본 브랜치 숨기기', opts.hideDefault, v => setOpt('hideDefault', v), '원래 저장소 폴더'),
      toggle('분리된 HEAD 숨기기', opts.hideDetached, v => setOpt('hideDetached', v)),
      toggle('CLI로 생성된 워크스페이스 숨기기', opts.hideCli, v => setOpt('hideCli', v)),
      h('h5', {}, h('span.fill', {}, '프로젝트'), opts.only.length ? `프로젝트 ${opts.only.length}개` : '모든 프로젝트'),
      keys.length > 5 && h('input.find', { value: q, placeholder: '프로젝트 필터링...', spellcheck: false, oninput: e => { q = e.target.value; if (!e.isComposing) redraw(); } }),
      h('div.projects', {}, found.map(k => toggle(folderName(k), opts.only.includes(k), () => only(k))), !found.length && h('small.hint', {}, '일치하는 프로젝트가 없습니다.')),
      filterCount() > 0 && h('button.reset', { onclick: resetFilters }, '필터 재설정'),
    ];
  });
}
