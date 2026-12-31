// 왼쪽 목록: 카드, 묶기, 정렬, 필터, 숨긴 프로젝트.

const store = (k: string, v: unknown) => { localStorage[k] = JSON.stringify(v); };
const load = <T>(k: string, v: T): T => { try { return JSON.parse(localStorage[k]) ?? v; } catch { return v; } };

type SideGroup = 'none' | 'project' | 'pr' | 'status';
type SideSort = 'name' | 'smart' | 'recent' | 'manual';
type ShowKey = 'status' | 'branch' | 'pr' | 'issue' | 'memo' | 'activity' | 'memory';
/** 사용자가 이름을 붙여 모은 프로젝트들. 프로젝트 하나는 한 그룹에만 든다. */
interface Cluster { id: string; name: string; roots: string[] }
interface SideOpts {
  group: SideGroup; sort: SideSort; projects: 'manual' | 'recent'; card: 'detail' | 'compact'; agents: 'full' | 'compact';
  show: Record<ShowKey, boolean>;
  hideSleeping: boolean; keepDefault: boolean; hideDefault: boolean; hideDetached: boolean; hideCli: boolean;
  only: string[]; hidden: string[]; order: string[]; spaceOrder: string[]; folded: string[]; pinned: string[]; clusters: Cluster[];
}
const OPTS: SideOpts = {
  group: 'project', sort: 'smart', projects: 'manual', card: 'detail', agents: 'full',
  show: { status: true, branch: true, pr: true, issue: true, memo: true, activity: true, memory: true },
  hideSleeping: false, keepDefault: true, hideDefault: false, hideDetached: false, hideCli: false,
  only: [], hidden: [], order: [], spaceOrder: [], folded: [], pinned: [], clusters: [],
};
const opts: SideOpts = (() => {
  let old: Partial<SideOpts> = {};
  try { old = JSON.parse(localStorage.opts) || {}; } catch { /* 처음 */ }
  return { ...structuredClone(OPTS), ...old, show: { ...OPTS.show, ...old.show } };
})();
const setOpt = <K extends keyof SideOpts>(k: K, v: SideOpts[K]) => { opts[k] = v; store('opts', opts); drawSide(); };

function nameOf(a: AgentInfo) {
  if (a.tab === 'aux') return tr('보조 터미널');
  if (!plainShell(a)) return a.named ? a.name : a.title || a.name;
  const same = st.agents.filter(b => b.space === a.space && plainShell(b));
  return same.length > 1 ? tr`터미널 ${same.findIndex(b => b.id === a.id) + 1}@@번호` : tr('터미널');
}
/** 이름을 따로 붙이지 않은 터미널. 여러 개면 번호로 구별한다. */
const plainShell = (a: AgentInfo) => a.tab === 'shell' && !a.named && !a.title && says(a.name, '터미널');
/** claude-opus-5-6-20260101[1m] → Opus 5.6 */
function shortModel(m: string | null) {
  const p = /^(?:.*\.)?claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(m || '');
  return p ? `${p[1]![0]!.toUpperCase()}${p[1]!.slice(1)} ${p[2]}${p[3] ? `.${p[3]}` : ''}` : m || '';
}
/** 끝난 일을 아직 보지 않았는지. 메뉴에서 직접 바꾼 표시가 먼저다. */
const unseen = (a: AgentInfo) => (marks[a.id]?.at === a.since && 'read' in marks[a.id]! ? !marks[a.id]!.read : a.attention);
const calls = (a: AgentInfo) => a.status === 'needs_approval' || a.status === 'failed' || unseen(a);
const activity = (x: Space) => Math.max(0, ...tabsOf(x.id).map(a => a.since));
const isMain = (x: Space) => !!x.root && !x.linked;
const asleep = (x: Space) => !tabsOf(x.id).some(a => live(a) && a.status !== 'sleeping');

type SpaceGroup = [key: string, label: string, test: (x: Space) => boolean];
const PR_GROUPS: SpaceGroup[] = [['work', tr('진행 중'), x => !x.pr], ['review', tr('리뷰 중'), x => x.pr?.state === 'OPEN'], ['done', tr('완료'), x => x.pr?.state === 'MERGED'], ['closed', tr('닫힘'), () => true]];
const STATUS_GROUPS: SpaceGroup[] = [['call', tr('확인 필요'), x => tabsOf(x.id).some(calls)], ['busy', tr('작업 중'), x => tabsOf(x.id).some(a => ['working', 'preparing', 'starting', 'waiting'].includes(a.status))],
  ['idle', tr('대기 중'), x => !asleep(x)], ['off', tr('자는 중·종료됨'), () => true]];

/** 필터에 걸리는 까닭. 보이는 것이면 null. */
function hiddenBy(x: Space) {
  if (!x.path) return null; // 만드는 중
  if (opts.hidden.includes(projectKey(x))) return 'project';
  if (opts.only.length && !opts.only.includes(projectKey(x))) return 'only';
  if (opts.hideDefault && isMain(x)) return 'default';
  if (opts.hideDetached && x.root && !x.branch) return 'detached';
  if (opts.hideCli && x.cli) return 'cli';
  if (opts.hideSleeping && asleep(x) && !(opts.keepDefault && isMain(x))) return 'sleeping';
  return null;
}
const filterCount = () => (['hideSleeping', 'hideDefault', 'hideDetached', 'hideCli'] as const).filter(k => opts[k]).length + (opts.only.length > 0 ? 1 : 0);
const resetFilters = () => { Object.assign(opts, { hideSleeping: false, hideDefault: false, hideDetached: false, hideCli: false, only: [] }); store('opts', opts); drawSide(); };

const byOrder = <T>(order: string[], key: (x: T) => string) => (a: T, b: T) => ((order.indexOf(key(a)) + 1) || 1e9) - ((order.indexOf(key(b)) + 1) || 1e9);
const SORTS: Record<Exclude<SideSort, 'manual'>, (a: Space, b: Space) => number> = {
  name: (a, b) => a.title.localeCompare(b.title, LANG, { numeric: true }),
  recent: (a, b) => activity(b) - activity(a),
  smart: (a, b) => Number(tabsOf(b.id).some(calls)) - Number(tabsOf(a.id).some(calls)) || activity(b) - activity(a),
};
let lastOrder: string[] = [];
interface SideList { key: string; label: string; spaces: Space[]; git?: boolean; project?: boolean; cluster?: string | undefined }
/** 카드 하나와 묶음 하나에서 화면에 그리는 것. 바뀌었는지도 이것으로 안다. */
interface Card {
  id: string; title: string; on: boolean; attention: boolean; gone: boolean; pin: boolean; muted: boolean; when: string | undefined; top: Status | undefined;
  memo: string | null | false; branch: string | false; from: string | null; issue: number | null | false;
  pr: { n: number; title: string; bad: boolean; state: string } | null | false; shells: number; shellMem: string | false;
  agents: { id: string; tab: Tab; cli: Cli; status: Status; name: string; line: [string, string]; model: string; mem: string | false; when: string; bold: boolean; on: boolean }[];
}
interface SideGroupRow { key: string; label: string; git: boolean | undefined; project: boolean | undefined; cluster: string | undefined; folded: boolean; count: number; calls: boolean; spaces: Card[] }
const clusterOf = (root: string) => opts.clusters.find(c => c.roots.includes(root));
const clusterKey = (id: string) => `cluster:${id}`;
/** 화면에 보이는 순서대로의 묶음. */
function sideGroups(): SideList[] {
  let list = st.spaces.filter(x => !hiddenBy(x) && matches(x));
  // 마우스를 올려 둔 동안에는 순서를 바꾸지 않아 엉뚱한 것을 누르지 않게 한다.
  const hold = opts.sort !== 'manual' && $('list').matches(':hover') && list.every(x => lastOrder.includes(x.id));
  list.sort(hold ? byOrder(lastOrder, x => x.id) : opts.sort === 'manual' ? byOrder(opts.spaceOrder, x => x.id) : SORTS[opts.sort]);
  list.sort((a, b) => Number(opts.pinned.includes(b.id)) - Number(opts.pinned.includes(a.id)));
  let groups: SideList[];
  if (opts.group === 'project') {
    const m = new Map<string, Space[]>();
    // 처음 나온 순서를 기본으로 하고, 끌어서 바꾼 것이 있으면 따른다.
    // 등록만 하고 아직 워크스페이스가 없는 프로젝트도 보여 준다.
    const empty = st.filter ? [] : st.projects.map(p => p.root).filter(k => !opts.hidden.includes(k) && (!opts.only.length || opts.only.includes(k)) && !st.spaces.some(x => projectKey(x) === k));
    const keys = [...[...new Set(st.spaces.map(projectKey))].filter(k => list.some(x => projectKey(x) === k)), ...empty];
    if (opts.projects === 'recent') keys.sort((a, b) => Math.max(0, ...list.filter(x => projectKey(x) === b).map(activity)) - Math.max(0, ...list.filter(x => projectKey(x) === a).map(activity)));
    else keys.sort(byOrder(opts.order, k => k));
    // 그룹에 든 것이 먼저, 나머지가 그 아래다.
    keys.sort(byOrder(opts.clusters.map(c => c.id), k => clusterOf(k)?.id || ''));
    for (const k of keys) m.set(k, list.filter(x => projectKey(x) === k));
    groups = [...m].map(([key, spaces]) => ({ key, label: folderName(key), spaces, git: spaces.length ? !!spaces[0]?.root : !st.projects.find(p => p.root === key)?.folder, project: true, cluster: clusterOf(key)?.id }));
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
const shownSpaces = () => sideGroups().filter(g => st.filter || !(opts.folded.includes(g.key) || (g.cluster && opts.folded.includes(clusterKey(g.cluster))))).flatMap(g => g.spaces.map(x => x.id));

const matches = (x: Space) => {
  const q = st.filter.toLowerCase();
  return !q || [x.title, project(x), x.branch, x.memo, x.issue && `#${x.issue}`, x.pr && `#${x.pr.number}`, ...tabsOf(x.id).map(nameOf)].some(s => s && s.toLowerCase().includes(q));
};

const oneLine = (s: string | null) => (s || '').replace(/[#*`>_]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
/** 제목 - 지금 상태나 마지막 답. */
function agentLine(a: AgentInfo): [string, string] {
  const title = nameOf(a), word = LABEL[a.status];
  if (a.status === 'needs_approval' || a.status === 'failed') return [word, title];
  if (a.status === 'idle') return [title, oneLine(a.last_message) || word];
  return [title, a.status === 'preparing' ? a.note || word : word];
}

/** 데몬이 꺼질 때 열려 있던 Claude를 모두 이어서 연다. 아니면 안내만 치운다. */
async function recover(open: boolean) {
  const v = await act('recover', { open });
  if (v?.missing) toast(tr`폴더가 없어 열지 못한 에이전트가 ${v.missing}개 있습니다`, true);
}

function drawSide() {
  if (st.dragging) return;
  $('activity').hidden = !showing();
  $('list').hidden = $('search-box').hidden = showing();
  if (showing()) return drawActivity();
  const muted = load<string[]>('muted', []), groups = sideGroups(), s = opts.show, all = st.spaces;
  const data = groups.map((g): SideGroupRow => ({ key: g.key, label: g.label, git: g.git, project: g.project, cluster: g.cluster, folded: opts.folded.includes(g.key) && !st.filter, count: g.spaces.length,
    calls: g.spaces.some(x => tabsOf(x.id).some(calls)), spaces: g.spaces.map((x): Card => {
      const tabs = tabsOf(x.id), agents = tabs.filter(a => a.tab === 'claude'), top = urgent(tabs), low = auxOf(x.id);
      const listed = opts.agents === 'full' ? [...agents, ...tabs.filter(a => a.tab !== 'claude'), ...(low ? [low] : [])] : agents;
      return { id: x.id, title: x.title, on: x.id === st.space && !st.board, attention: tabs.some(a => (x.id !== st.space || marks[a.id]?.read === false) && unseen(a)), gone: x.gone, pin: opts.pinned.includes(x.id), muted: muted.includes(x.id),
        when: top && ago(Math.max(...tabs.map(a => a.since))), top: top?.status, memo: s.memo && x.memo, branch: s.branch && (x.branch || (x.root ? tr('분리된 HEAD') : x.path)),
        from: opts.group === 'project' ? null : project(x), issue: s.issue && x.issue,
        pr: s.pr && x.pr && { n: x.pr.number, title: x.pr.title, bad: x.pr.failed.length > 0 || x.pr.conflict, state: x.pr.state },
        shells: tabs.length - agents.length, shellMem: s.memory && shellMemory(x.id),
        agents: listed.map(a => ({ id: a.id, tab: a.tab, cli: a.cli, status: a.status, name: nameOf(a), line: agentLine(a), model: shortModel(a.using || a.model), mem: !!s.memory && !!memoryOf(a.id) && size(memoryOf(a.id)!), when: ago(a.since), bold: a.attention, on: a.id === currentTab()?.id && a.tab !== 'aux' && x.id === st.space && !st.board && !showsDoc() })) };
    }) }));
  const gone = [...new Set([...all.map(projectKey), ...st.projects.map(p => p.root)])].filter(k => opts.hidden.includes(k)).map(k => ({ key: k, name: folderName(k), calls: all.some(x => projectKey(x) === k && tabsOf(x.id).some(calls)) }));
  const lost = space() && !st.filter && hiddenBy(space()!), n = filterCount();
  const cut = st.agents.filter(a => a.interrupted && a.status === 'sleeping');
  part($('list'), [data, gone, lost, n, cut.map(a => [a.id, nameOf(a)]), st.proposals.map(p => [p.id, proposer(p)]), opts, st.filter, all.length], () => {
    const heads = data.filter(g => g.label), shut = heads.every(g => opts.folded.includes(g.key)), what = opts.group === 'project' ? tr('모든 프로젝트') : tr('모든 묶음');
    const out: HTMLElement[] = [h('div.section', {}, h('span.fill', {}, opts.group === 'project' ? tr('프로젝트@@목록') : tr('워크스페이스')),
      heads.length > 0 && !st.filter && iconButton(shut ? 'unfold-all' : 'fold-all', `${what} ${shut ? tr('펼치기') : tr('접기')}`, () => foldAll([...heads.map(g => g.key), ...(shut ? opts.clusters.map(c => clusterKey(c.id)) : [])], !shut), '.small'),
      h('span.options', {}, iconButton('sliders', n ? tr`워크스페이스 옵션 (필터 ${n}개 적용 중)` : tr('워크스페이스 옵션'), sideOptions, `.small${n ? '.on' : ''}`), n > 0 && h('span.count', {}, String(n))),
      iconButton('folder-plus', tr('프로젝트 추가'), addProjectMenu, '.small'), iconButton('plus', tr`새 작업 (${keyName('N')})`, () => newWork(), '.small'))];
    for (const p of st.proposals) out.push(h('div.lost.proposal', { title: p.root }, h('span', {}, tr`${proposer(p)}: ${folderName(p.root)} 설정 변경 제안`), h('button.btn.go', { onclick: () => showProposal(p.id) }, tr('확인하기'))));
    if (cut.length) out.push(h('div.lost.restore', { title: cut.map(a => `${st.spaces.find(x => x.id === a.space)?.title || ''} · ${nameOf(a)}`).join('\n') }, h('span', {}, tr`지난번에 열려 있던 에이전트 ${cut.length}개`), h('div.row', {},
      h('button.btn.go', { onclick: () => recover(true) }, tr('모두 이어서 열기')), h('button.btn', { title: tr('탭은 남아 있어 나중에 하나씩 열 수 있습니다'), onclick: () => recover(false) }, tr('닫기')))));
    if (lost) out.push(h('div.lost', {}, tr('보고 있는 워크스페이스가 숨겨져 있습니다.'), h('button.seg', { onclick: () => { if (lost === 'project') showProject(projectKey(space()!)); else resetFilters(); } }, lost === 'project' ? tr('표시') : tr('필터 재설정'))));
    const rows = (g: SideGroupRow) => {
      const out: HTMLElement[] = g.label ? [groupHead(g)] : [];
      if (!g.folded) out.push(...g.spaces.map(x => card(x, g)), ...(g.project && !g.spaces.length ? [h('button.first', { onclick: () => newWork(g.key) }, icon('plus'), g.git ? tr('첫 작업 시작') : tr('이 폴더에서 에이전트 열기'))] : []));
      return out;
    };
    if (opts.group === 'project') for (const c of opts.clusters) {
      const inside = data.filter(g => g.cluster === c.id);
      if (!inside.length && (st.filter || opts.only.length)) continue;
      out.push(clusterHead(c, inside));
      if (opts.folded.includes(clusterKey(c.id)) && !st.filter) continue;
      if (inside.length) out.push(h('div.cluster-in', {}, inside.flatMap(rows)));
      else if (!c.roots.some(r => knownRoots().includes(r))) out.push(h('small.cluster-none', { 'data-into': c.id }, tr('프로젝트를 여기로 끌어 오세요.')));
    }
    out.push(...data.filter(g => !g.cluster).flatMap(rows));
    if (!data.length) out.push(h('div.empty', {}, st.filter ? tr('맞는 워크스페이스가 없습니다') : !all.length ? [tr('아직 작업이 없습니다'), h('button.seg', { onclick: () => addProject().then(revealProject) }, tr('프로젝트 추가'))]
      : gone.length && !n ? tr('모든 프로젝트가 숨겨져 있습니다. 아래 목록을 펼쳐 프로젝트를 표시하세요.') : [tr('필터에 맞는 워크스페이스가 없습니다'), h('button.seg', { onclick: resetFilters }, tr('필터 재설정'))]));
    if (gone.length) out.push(h('details.gone', { open: st.goneOpen || !data.length, ontoggle: e => { st.goneOpen = e.target.open; } }, h('summary', {}, tr`프로젝트 ${gone.length}개 숨김`, gone.some(g => g.calls) && h('span.dot.needs_approval', { title: tr('확인이 필요한 에이전트가 있습니다') })),
      gone.map(g => h('div.project', {}, badge(g.name), h('span.name', { title: g.key }, g.name), h('button.seg', { onclick: () => showProject(g.key) }, tr('표시'))))));
    return out;
  });
}
/** 보이는 묶음만 바꾼다. 다른 묶기 방식에서 접어 둔 것은 그대로 둔다. */
const foldAll = (keys: string[], shut: boolean) => setOpt('folded', [...opts.folded.filter(k => !keys.includes(k)), ...(shut ? keys : [])]);
const badge = (name: string) => h('span.badge', {}, [...name].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('').toUpperCase());
const showProject = (k: string) => setOpt('hidden', opts.hidden.filter(x => x !== k));
function hideProject(k: string) {
  setOpt('hidden', [...opts.hidden, k]);
  toast(tr`${folderName(k)} 숨김\n터미널과 에이전트는 계속 실행됩니다. 목록 맨 아래에서 다시 표시할 수 있습니다.`);
}

// ── 프로젝트 그룹 ──────────────────────────────────────

const knownRoots = () => [...new Set([...st.spaces.filter(x => x.path).map(projectKey), ...st.projects.map(p => p.root)])];
/** 프로젝트를 그룹에 넣는다. id가 없으면 그룹에서 뺀다. */
function moveToCluster(root: string, id?: string) {
  if (clusterOf(root)?.id === id) return;
  setOpt('clusters', opts.clusters.map(c => ({ ...c, roots: [...c.roots.filter(r => r !== root), ...(c.id === id ? [root] : [])] })));
}
/** 그룹을 새로 만들거나 이름과 프로젝트를 고친다. */
function editCluster(c?: Cluster, first?: string) {
  const known = knownRoots().sort((a, b) => folderName(a).localeCompare(folderName(b), LANG)), picked = new Set(c ? c.roots : first ? [first] : []);
  const name = h('input', { value: c?.name || '', placeholder: tr('예: 회사, 개인'), spellcheck: false, 'aria-label': tr('그룹 이름') });
  const d = dialog(c ? tr('그룹 고치기') : tr('새 그룹'), [h('label', {}, tr('그룹 이름'), name), known.length > 0 && h('div.cluster-pick', {}, h('small.dim', {}, tr('넣을 프로젝트')), known.map(k => {
    const other = clusterOf(k);
    return toggle(folderName(k), picked.has(k), on => { if (on) picked.add(k); else picked.delete(k); }, other && other.id !== c?.id ? tr`지금 그룹: ${other.name}` : upper(k));
  }))], { ok: c ? tr('저장') : tr('만들기'), submit: () => {
    const text = name.value.trim();
    if (!text) { name.focus(); return false; }
    const next: Cluster = { id: c?.id || crypto.randomUUID(), name: text, roots: [...picked] };
    const rest = opts.clusters.map(o => (o.id === next.id ? next : { ...o, roots: o.roots.filter(r => !picked.has(r)) }));
    opts.group = 'project';
    setOpt('clusters', c ? rest : [...rest, next]);
    return true;
  } });
  name.focus();
  name.select();
  return d;
}
async function removeCluster(c: Cluster) {
  if (c.roots.length && !await ask(tr`"${c.name}" 그룹을 지울까요?`, tr('묶음만 없어집니다. 안에 있던 프로젝트와 worktree는 목록에 그대로 남습니다.'), tr('그룹 삭제'))) return;
  opts.folded = opts.folded.filter(k => k !== clusterKey(c.id));
  setOpt('clusters', opts.clusters.filter(o => o.id !== c.id));
}
function clusterHead(c: Cluster, inside: SideGroupRow[]) {
  const key = clusterKey(c.id), folded = opts.folded.includes(key) && !st.filter;
  const more = (e: MouseEvent) => menu(e, [[tr('그룹 고치기…'), () => editCluster(c)], '-', [tr('그룹 삭제'), () => removeCluster(c), '', true]]);
  const el = h('div.project.cluster', { 'data-into': c.id, onclick: () => foldAll([key], !folded), oncontextmenu: more }, icon(folded ? 'right' : 'down'), h('span.name', { title: c.name }, c.name),
    folded && inside.some(g => g.calls) && h('span.dot.needs_approval', { title: tr('확인이 필요한 에이전트가 있습니다') }), h('small', {}, String(inside.length)), iconButton('more', tr('더 보기'), more, '.small'));
  movable(el, 'cluster', c.id, order => setOpt('clusters', [...opts.clusters].sort(byOrder(order, o => o.id))));
  return el;
}
/** 프로젝트 메뉴의 "그룹으로 이동"에서 이어지는 메뉴. */
function clusterMenu(e: MouseEvent, root: string) {
  const now = clusterOf(root);
  menu(e, [...opts.clusters.filter(c => c !== now).map((c): MenuItem => [c.name, () => moveToCluster(root, c.id)]), '-', [tr('새 그룹…'), () => editCluster(undefined, root)], now && [tr`"${now.name}"에서 빼기`, () => moveToCluster(root)]]);
}

function groupHead(g: SideGroupRow) {
  const fold = () => setOpt('folded', g.folded ? opts.folded.filter(k => k !== g.key) : [...opts.folded, g.key]);
  const more = (e: MouseEvent) => menu(e, [
    [tr('새 작업'), () => newWork(g.key)], g.git && [tr('프로젝트 설정'), () => projectSettings(g.key)], g.git && [tr('기존 worktree 가져오기…'), () => importWorktrees([g.key], true)], [tr('폴더 열기'), () => invoke('open_outside', { target: g.key, reveal: false }).catch(fail)], '-',
    [tr('그룹으로 이동…'), () => clusterMenu(e, g.key)], [tr('이 프로젝트만 보기'), () => setOpt('only', [g.key])], [tr('사이드바에서 숨기기'), () => hideProject(g.key)], !inUse(g.key) && '-', !inUse(g.key) && [tr('프로젝트 제거'), () => removeProject(g.key), '', true]]);
  const el = h('div.project', { 'data-key': g.key, onclick: fold, title: g.project ? g.key : '', oncontextmenu: g.project ? more : undefined }, g.project ? badge(g.label) : icon(g.folded ? 'right' : 'down'),
    h('span.name', {}, g.label), g.folded && g.calls && h('span.dot.needs_approval'), (g.folded || !g.project) && h('small', {}, String(g.count)),
    g.project && [iconButton('more', tr('더 보기'), more, '.small'), iconButton('plus', tr('이 프로젝트에 새 작업'), () => newWork(g.key), '.small')]);
  if (g.project) movable(el, 'project', g.key, (order, to) => {
    // 그룹 이름에 놓으면 그 그룹에 넣고, 다른 프로젝트 옆에 놓으면 그 프로젝트의 그룹을 따른다.
    if (to.dataset.into) return moveToCluster(g.key, to.dataset.into);
    opts.projects = 'manual';
    opts.order = order;
    store('opts', opts);
    moveToCluster(g.key, clusterOf(to.dataset.id!)?.id);
    drawSide();
  });
  return el;
}

/** 터미널과 보조 터미널에서 도는 것의 메모리. */
function shellMemory(id: string) {
  const sum = st.agents.filter(a => a.space === id && a.tab !== 'claude').reduce((n, a) => n + (memoryOf(a.id) || 0), 0);
  return sum ? size(sum) : '';
}

function card(x: Card, g: SideGroupRow) {
  const s = opts.show, small = opts.card === 'compact', rows = s.activity && opts.agents === 'full';
  const go = (e: Event, tab?: string) => { e.stopPropagation(); selectSpace(x.id, tab); };
  const facts = [x.from, x.branch].filter(Boolean).join(' · ');
  const links = [x.issue && h('span.pr', { title: tr('이 이슈로 만든 워크스페이스') }, icon('issue'), `#${x.issue}`),
    x.pr && h(`span.pr${x.pr.bad ? '.bad' : ''}.${x.pr.state}`, { title: x.pr.title }, icon('pull'), `#${x.pr.n}`)].filter(Boolean);
  const start = iconButton('plus', tr('에이전트나 터미널 열기'), e => startMenu(e, x.id), '.small.start');
  const graph = iconButton('graph', tr('Git 그래프'), () => openGraph(x.id), '.small'), second = !small && (facts || links.length > 0);
  const el = h(`div.card${x.on ? '.on' : ''}${x.attention ? '.attention' : ''}${small ? '.small' : ''}`, { onclick: e => go(e), oncontextmenu: e => spaceMenu(e, x.id) },
    h('button.top', { onclick: e => go(e) }, s.status && h(`span.dot.${x.top || 'none'}`, { title: x.top ? LABEL[x.top] : tr('탭 없음') }), h('span.title', { title: x.title }, x.title), x.pin && h('span.tiny', { title: tr('위에 고정함') }, icon('pin')), x.muted && h('span.tiny', { title: tr('이 worktree의 알림을 껐습니다') }, icon('mute')),
      small && links, h('span.when', {}, x.when || '')),
    h('span.more', {}, !second && [start, graph], iconButton('more', tr('더 보기'), e => spaceMenu(e, x.id), '.small')),
    second && h('div.facts', {}, h('span.fill', { title: facts }, facts), links, start, graph),
    x.gone && h('div.gone-note', { title: tr('minnow 밖에서 폴더가 지워졌습니다. 탭을 모두 닫으면 목록에서 사라집니다.') }, tr('폴더가 지워짐')),
    !small && x.memo && h('div.memo', { title: x.memo }, x.memo),
    s.activity && x.agents.length > 0 && (rows ? h('div.rows', {}, x.agents.map(a => h(`button.agent${a.on ? '.on' : ''}${a.bold ? '.bold' : ''}`, { title: a.line.filter(Boolean).join(' - '), onclick: e => (a.tab === 'aux' ? (go(e), showAux()) : go(e, a.id)) },
      kind(a), h('span.fill', {}, h(`b.${a.status}.word`, {}, a.line[0]), a.line[1] && h('span', {}, ` - ${a.line[1]}`)), a.model && h('span.model', {}, a.model), a.mem && h('span.mem', { title: tr('하위 프로세스를 포함한 메모리') }, a.mem), h('span.ago', {}, a.when)))) : h('div.agents', {}, x.agents.map(kind))),
    !small && !rows && (x.shells > 0 || x.shellMem) && h('div.shells', {}, icon('shell'), x.shells > 0 ? tr`터미널 ${x.shells}개` : tr('보조 터미널'), x.shellMem && h('span.mem', { title: tr('터미널과 보조 터미널에서 도는 것의 메모리') }, x.shellMem)));
  if (opts.sort === 'manual') movable(el, 'space', x.id, order => setOpt('spaceOrder', order), g.key);
  return el;
}

/** 끌어서 순서 바꾸기. 파일 끌어다 놓기와 겹치지 않게 포인터로 직접 다룬다. */
function movable(el: HTMLElement, type: 'project' | 'space' | 'cluster', id: string, done: (order: string[], to: HTMLElement) => void, within = '') {
  Object.assign(el.dataset, { move: `${type}:${within}`, id });
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target as HTMLElement).closest<HTMLElement>('.icon')) return;
    const y = e.clientY;
    let to: HTMLElement | null = null, after = false;
    const peers = () => [...$('list').querySelectorAll<HTMLElement>('[data-move]')].filter(p => p.dataset.move === el.dataset.move);
    const spots = () => [...peers(), ...(type === 'project' ? $('list').querySelectorAll<HTMLElement>('[data-into]') : [])];
    const clean = () => spots().forEach(p => p.classList.remove('before', 'after', 'into'));
    const move = (e: PointerEvent) => {
      if (!st.dragging && Math.abs(e.clientY - y) < 6) return;
      st.dragging = true;
      el.classList.add('moving');
      clean();
      to = spots().find(p => { const r = p.getBoundingClientRect(); return e.clientY >= r.top && e.clientY < r.bottom; }) || null;
      if (!to) return;
      const r = to.getBoundingClientRect();
      after = e.clientY > r.top + r.height / 2;
      to.classList.add(type === 'project' && to.dataset.into ? 'into' : after ? 'after' : 'before');
    };
    const end = (up: PointerEvent) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (!st.dragging) return;
      const ids = peers().map(p => p.dataset.id!);
      clean();
      el.classList.remove('moving');
      st.dragging = false;
      // 끌기를 끝낸 자리의 클릭이 카드를 누른 것이 되지 않게 한다.
      const stop = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
      addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', stop, true), 50);
      if (up.type !== 'pointerup' || !to || to === el) return drawSide();
      ids.splice(ids.indexOf(id), 1);
      ids.splice(ids.indexOf(to.dataset.id!) + Number(after), 0, id);
      const old = type === 'project' ? opts.order : type === 'space' ? opts.spaceOrder : [];
      done([...ids, ...old.filter(k => !ids.includes(k))], to);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  });
}

// ── 옵션 창 ────────────────────────────────────────────

const choices = <K extends string>(label: string, now: string, items: Partial<Record<K, string>>, pick: (k: K) => unknown) => h('div.option', {}, h('span', {}, label), h('div.choice', {}, entries(items).map(([k, t]) =>
  h(`button${k === now ? '.on' : ''}`, { 'aria-pressed': String(k === now), onclick: () => pick(k) }, t))));
const toggle = (label: string, now: boolean, pick: (on: boolean) => unknown, detail?: string) => h('label.check', {}, h('input', { type: 'checkbox', checked: now, onchange: e => pick(e.target.checked) }), h('span', {}, label, detail && h('small', {}, detail)));
/** 고른 뒤에도 열려 있는 메뉴. 바꿀 때마다 다시 그린다. */
function popover(e: MouseEvent, build: (redraw: () => void) => Kids, of = '') {
  const m = $('menu');
  m.dataset.of = of;
  const r = ((e.currentTarget || e.target) as HTMLElement).getBoundingClientRect();
  const draw = () => { const top = m.scrollTop, find = m.querySelector<HTMLInputElement>('.find'), at = find === document.activeElement && find?.selectionStart; m.replaceChildren(...solid(build(draw))); m.scrollTop = top; if (typeof at === 'number') { const f = m.querySelector<HTMLInputElement>('.find'); f?.focus(); f?.setSelectionRange(at, at); } place(); };
  const place = () => {
    m.style.top = `${Math.min(r.bottom + 4, Math.max(8, (r.top > innerHeight / 2 ? r.top - 4 : innerHeight - 8) - m.offsetHeight))}px`;
    m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
  };
  m.className = 'options';
  m.hidden = false;
  draw();
  m.onclick = m.onchange = () => setTimeout(() => { if (!m.hidden && m.className === 'options') draw(); });
}
const SORT_NOTE: Record<SideSort, string> = { smart: tr('주의가 필요한 에이전트, 가장 최근 활동 순입니다.'), recent: tr('가장 최근의 워크스페이스 활동'), manual: tr('워크스페이스를 드래그하여 각 그룹 내에서 정렬하세요.'), name: '' };
const PROPS: Record<ShowKey, string> = { status: tr('상태'), branch: tr('브랜치 / 폴더 경로'), issue: tr('GitHub 이슈'), pr: 'PR', memo: tr('메모'), activity: tr('에이전트 활동'), memory: tr('메모리') };
function sideOptions(e: MouseEvent) {
  let q = '';
  popover(e, (redraw: () => void) => {
    const keys = [...new Set(st.spaces.filter(x => x.path).map(projectKey))].filter(k => !opts.hidden.includes(k));
    const only = (k: string) => setOpt('only', opts.only.includes(k) ? opts.only.filter(x => x !== k) : [...opts.only, k]);
    const found = keys.filter(k => folderName(k).toLowerCase().includes(q.toLowerCase()));
    return [
      h('h4', {}, h('span.fill', {}, tr('워크스페이스 옵션')), h('button.seg', { onclick: () => { $('menu').hidden = true; openCleanup(); } }, tr('worktree 정리'))),
      choices(tr('그룹화 기준'), opts.group, { none: tr('없음'), project: tr('프로젝트'), pr: 'PR', status: tr('상태') }, v => setOpt('group', v)),
      choices(tr('정렬 기준'), opts.sort, { name: tr('이름'), smart: tr('에이전트 활동'), recent: tr('최근'), manual: tr('수동') }, v => { if (v === 'manual' && !opts.spaceOrder.length) opts.spaceOrder = [...lastOrder]; setOpt('sort', v); }),
      SORT_NOTE[opts.sort] && h('small.hint', {}, SORT_NOTE[opts.sort]),
      opts.group === 'project' && choices(tr('프로젝트 순서'), opts.projects, { manual: tr('수동'), recent: tr('최근') }, v => setOpt('projects', v)),
      opts.group === 'project' && opts.projects === 'manual' && h('small.hint', {}, tr('프로젝트를 드래그하여 정렬하세요.')),
      choices(tr('카드 레이아웃'), opts.card, { detail: tr('상세'), compact: tr('컴팩트') }, v => setOpt('card', v)),
      choices(tr('에이전트 활동 레이아웃'), opts.agents, { full: tr('전체 목록'), compact: tr('컴팩트') }, v => setOpt('agents', v)),
      h('h5', {}, tr('속성 표시')), h('div.checks', {}, entries(PROPS).map(([k, t]) => toggle(t, opts.show[k], v => setOpt('show', { ...opts.show, [k]: v })))),
      h('h5', {}, tr('필터')),
      toggle(tr('절전 중인 항목 숨기기'), opts.hideSleeping, v => setOpt('hideSleeping', v), tr('실행 중인 탭이 없는 워크스페이스')),
      opts.hideSleeping && h('div.sub', {}, toggle(tr('기본 브랜치는 제외'), opts.keepDefault, v => setOpt('keepDefault', v))),
      toggle(tr('기본 브랜치 숨기기'), opts.hideDefault, v => setOpt('hideDefault', v), tr('원래 저장소 폴더')),
      toggle(tr('분리된 HEAD 숨기기'), opts.hideDetached, v => setOpt('hideDetached', v)),
      toggle(tr('CLI로 생성된 워크스페이스 숨기기'), opts.hideCli, v => setOpt('hideCli', v)),
      h('h5', {}, h('span.fill', {}, tr('프로젝트')), opts.only.length ? tr`프로젝트 ${opts.only.length}개` : tr('모든 프로젝트')),
      keys.length > 5 && h('input.find', { value: q, placeholder: tr('프로젝트 필터링...'), spellcheck: false, oninput: e => { q = e.target.value; if (!e.isComposing) redraw(); } }),
      h('div.projects', {}, found.map(k => toggle(folderName(k), opts.only.includes(k), () => only(k))), !found.length && h('small.hint', {}, tr('일치하는 프로젝트가 없습니다.'))),
      filterCount() > 0 && h('button.reset', { onclick: resetFilters }, tr('필터 재설정')),
    ];
  });
}
