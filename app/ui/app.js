// 화면. 상태는 모두 데몬에 있고, 여기에는 무엇을 보고 있는지만 둔다.
const { invoke, Channel } = window.__TAURI__.core;
const win = window.__TAURI__.window.getCurrentWindow();
const $ = id => document.getElementById(id);
const app = $('app');

/** h('div.a.b', {속성}, 자식...) — 글자는 항상 textContent로 들어간다. */
function h(spec, attrs = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag);
  if (cls.length) el.className = cls.join(' ');
  if (tag === 'button') el.type = 'button';
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== undefined && v !== false) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}

const ICONS = {
  list: 'M4 6h16M4 12h16M4 18h16', bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0',
  board: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M8 14.5v5',
  help: 'M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7M12 17h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', side: 'M4 5h16v14H4zM9 5v14', panel: 'M4 5h16v14H4zM15 5v14',
  files: 'M8 3h7l4 4v10H8zM8 7H5v14h10v-4', branch: 'M7 5v14M7 5a1 1 0 1 0 0-.01M7 19a1 1 0 1 0 0 .01M17 7a1 1 0 1 0 0-.01M17 8c0 5-10 3-10 8',
  refresh: 'M20 11a8 8 0 0 0-14.5-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 4L20 15M20 20v-5h-5',
  right: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6', file: 'M7 3h7l4 4v14H7zM14 3v4h4', folder: 'M3 6h6l2 2h10v11H3z',
  claude: 'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4', shell: 'M5 7l5 5-5 5M12 18h7',
  history: 'M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2', sliders: 'M4 6h8M17 6h3M4 12h3M12 12h8M4 18h10M19 18h1M14.5 4v4M9.5 10v4M16.5 16v4',
  issue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11.5a.5.5 0 1 0 0 1 .5.5 0 0 0 0-1', pull: 'M6 8v13M6 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 16V9a3 3 0 0 0-3-3h-3M14 3.5L11.5 6 14 8.5M18 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  github: 'M9 19c-4 1.300-4-2-6-2.5M15 21v-3.5c0-1 .1-1.400-.5-2 2.800-.3 5.500-1.400 5.500-6a4.600 4.600 0 0 0-1.300-3.200 4.200 4.200 0 0 0-.1-3.200s-1.100-.3-3.5 1.300a12 12 0 0 0-6.200 0C6.500 2.800 5.400 3.100 5.400 3.100a4.200 4.200 0 0 0-.1 3.200A4.600 4.600 0 0 0 4 9.500c0 4.600 2.700 5.700 5.500 6-.6.6-.6 1.200-.5 2V21',
  spark: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16v5M16.500 18.500h5', pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01', minus: 'M5 12h14',
  tasks: 'M4 6l1.500 1.500L8 5M4 12.500l1.500 1.500L8 11.500M4 19l1.500 1.500L8 18M12 6.500h8M12 13h8M12 19.500h8', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.500 4.500',
  newfile: 'M13 21H6V3h7l5 5v4M13 3v5h5M18 15v6M15 18h6', newfolder: 'M11 19H3V6h6l2 2h10v4M18 14v6M15 17h6', collapse: 'M8 4h12v12M4 8h12v12H4zM7 14h6',
  filter: 'M4 5h16l-6 8v5l-4 2v-7z', arrow: 'M5 12h14M13 6l6 6-6 6', check: 'M5 12.500l4.500 4.500L19 7.500',
  graph: 'M6 7v10M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 10c0 5-11 2-11 7', tag: 'M4 4h8l8 8-8 8-8-8zM8.500 8.500h.01', up: 'M6 15l6-6 6 6',
  min: 'M5 12h14', max: 'M6 6h12v12H6z', fold: 'M6 9l6 6 6-6',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
const iconButton = (name, label, onclick, cls = '') =>
  h(`button.icon${cls}`, { title: label, 'aria-label': label, onclick: e => { e.stopPropagation(); onclick(e); } }, icon(name));

const LABEL = {
  preparing: '준비 중', waiting: '순서 대기', starting: '시작 중', running: '실행 중', working: '작업 중', idle: '대기 중',
  needs_approval: '확인 필요', sleeping: '자는 중', exited: '종료됨', failed: '실패',
};
// 여러 탭 중 사용자가 먼저 알아야 할 순서.
const URGENT = ['needs_approval', 'failed', 'working', 'preparing', 'waiting', 'starting', 'idle', 'sleeping', 'running', 'exited'];
const live = a => a.status !== 'exited' && a.status !== 'failed';

function ago(since) {
  const s = Math.max(0, Date.now() - since) / 1000;
  return s < 60 ? '지금' : s < 3600 ? `${Math.floor(s / 60)}분` : s < 86400 ? `${Math.floor(s / 3600)}시간` : `${Math.floor(s / 86400)}일`;
}

const st = {
  spaces: [], agents: [], inbox: 0, filter: '',
  space: load('space', null),
  tabs: load('tabs', {}),        // worktree마다 마지막으로 본 탭. 에이전트 id 또는 연 문서의 id
  docs: {},                      // worktree마다 연 파일과 diff: [{id, kind, title, pinned, ...}]
  board: false,
  want: null,                    // 방금 만들어 곧 나타날 탭
  sideOpen: load('sideOpen', true), panelOpen: load('panelOpen', true), auxOpen: load('auxOpen', true),
  view: load('view', 'files'),
  open: new Set(), rows: [], changes: null, changesError: null, panelSpace: null, picked: null,
};
const space = () => st.spaces.find(x => x.id === st.space);
const tabsOf = id => st.agents.filter(a => a.space === id && a.tab !== 'aux');
const auxOf = id => st.agents.find(a => a.space === id && a.tab === 'aux');
const agent = id => st.agents.find(a => a.id === id);
const docsOf = id => st.docs[id] || [];
/** 지금 보고 있는 파일이나 diff. */
const doc = () => docsOf(st.space).find(d => d.id === st.tabs[st.space]);
const showsDoc = () => !!doc();
const unsaved = d => (d.kind === 'file' ? Editor.dirty(d) : d.notes.size > 0);
function currentTab() {
  const list = tabsOf(st.space);
  return list.find(a => a.id === st.tabs[st.space]) || list.find(a => a.id === st.lastTab?.[st.space]) || list[0];
}
const projectKey = x => x.root || x.path;
const project = x => projectKey(x).split(/[\\/]/).filter(Boolean).pop() || '준비 중';

// ── 데몬 ───────────────────────────────────────────────

let toastTimer;
function toast(text, bad = false) {
  const t = $('toast');
  t.textContent = text;
  t.className = bad ? 'bad' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 8000 : 3000);
}
const fail = e => { toast(String(e), true); };

// 앞 요청이 끝난 뒤 다음을 보내 키 순서를 지킨다.
let queue = Promise.resolve();
function send(op, args = {}) {
  const r = queue.then(() => invoke('call', { op: { op, ...args } }));
  queue = r.catch(() => {});
  return r;
}
const act = (op, args) => send(op, args).catch(e => { fail(e); return undefined; });
const slow = (op, args = {}) => invoke('call_slow', { op: { op, ...args } });
const NEW = { cwd: '', tab: 'claude', space: null, worktree: false, issue: null, branch: null, base: null, name: null, task: null,
  model: null, permission_mode: null, mcp: null, plugins: null, worker: false, pr: null, resume: null, memo: null, skip_setup: false, gui: true };

function connect() {
  const out = new Channel();
  out.onmessage = s => {
    if (s.lost !== undefined) {
      toast(`데몬과 연결이 끊겼습니다. 다시 연결합니다.\n${s.lost}`, true);
      setTimeout(connect, 1500);
      return;
    }
    snapshot(s);
  };
  [focused, sized] = [null, '']; // 새로 뜬 데몬은 볼 탭과 크기를 모른다.
  invoke('watch', { out });
  layout();
}

// 데스크톱 알림. 무엇을 언제 알릴지는 app/src/notify.rs가 정한다.
const NOTIFY = { on: true, ask: true, done: true, sound: true };
const setNotify = () => invoke('notify_set', { set: { ...NOTIFY, ...load('notify', {}) } }).catch(fail);
setNotify();
window.__TAURI__.event.listen('notice', ({ payload: id }) => {
  const a = agent(id);
  if (a) selectSpace(a.space, id); else if (id === 'inbox') document.querySelector('dialog') || inbox();
});

let myVersion = null;
window.__TAURI__.app.getVersion().then(v => { myVersion = v; });
/** 창만 새 버전이면 새 기능이 조용히 빠지므로 알리고, 사용자가 고르면 다시 켠다. */
async function restartDaemon() {
  const busy = st.agents.filter(a => live(a) && a.status !== 'sleeping');
  const names = busy.map(a => `${nameOf(a)} (${LABEL[a.status]})`).join('\n');
  if (!await ask('데몬을 새 버전으로 다시 켤까요?', `${busy.length ? `실행 중인 탭이 모두 끝납니다.\n\n${names}\n\nClaude 대화는 "이어서 열기"로 계속할 수 있지만, 하던 일과 터미널의 명령은 중단됩니다.` : '실행 중인 탭이 없습니다.'}`, '다시 켜기', busy.length > 0)) return;
  await act('shutdown', { force: true });
}

const seen = new Map();
let docAt = 0;
let inited = false;
function snapshot(s) {
  let call = s.inbox > st.inbox && inited, moved = false;
  for (const a of s.agents) {
    const old = seen.get(a.id);
    seen.set(a.id, a.status);
    if (old === a.status) continue;
    moved ||= a.space === st.space;
    call ||= !!old && (a.status === 'needs_approval' || a.status === 'failed' || (a.status === 'idle' && old === 'working'));
  }
  if (call && !document.hasFocus()) win.requestUserAttention(2);
  inited = true;
  st.inbox = s.inbox;
  st.old = !!myVersion && s.version !== myVersion;
  st.agents = s.agents;
  // 프로젝트가 처음 나온 순서대로 모은다.
  const groups = new Map();
  for (const x of s.spaces) (groups.get(projectKey(x)) || groups.set(projectKey(x), []).get(projectKey(x))).push(x);
  st.spaces = [...groups.values()].flat();
  const made = st.want && agent(st.want);
  if (made) {
    st.want = null;
    st.space = made.space;
    st.tabs[made.space] = made.id;
    st.board = false;
    setTimeout(() => main.focus());
  }
  if (!space()) st.space = (st.spaces.find(x => !hiddenBy(x)) || st.spaces[0])?.id ?? null;
  const [m, x] = focused || [];
  if (s.screen?.agent === m || !m) main.show(s.screen?.frame ?? null, m);
  if (s.aux?.agent === x || !x) aux.show(s.aux?.frame ?? null, x);
  finders.forEach(f => f.changed());
  st.screen = !!s.screen;
  refresh();
  // 지워진 worktree의 문서는 함께 치운다.
  for (const id of Object.keys(st.docs)) if (!st.spaces.some(x => x.id === id)) { st.docs[id].forEach(d => d.kind === 'file' && Editor.close(d)); delete st.docs[id]; }
  readPanel(moved);
  if (moved && st.view === 'sessions' && st.panelOpen) loadSessions();
  if (moved || Date.now() - docAt > 3000) { docAt = Date.now(); checkDoc(); }
}

// ── 터미널 ─────────────────────────────────────────────

/** 터미널에 나온 이름이 가리키는 파일. 잠깐만 기억한다. */
const places = new Map();
function makeTerm(box, id) {
  return new Term($(box), {
    input(data) {
      const a = agent(id());
      if (!a || !live(a)) return;
      if (a.status === 'sleeping') { if (data === '\r') act('resume', { agent: a.id }); return; }
      act('input', { agent: a.id, data });
    },
    paste(text) { const a = agent(id()); if (a && live(a)) act('paste', { agent: a.id, text }); },
    scroll(delta) { if (id()) act('scroll', { agent: id(), delta }); },
    image: n => invoke('call', { op: { op: 'image', agent: id(), id: n } }),
    focus() {},
    async find(names) {
      const bases = [agent(id())?.cwd, space()?.path].filter(Boolean), key = JSON.stringify([bases, names]), old = places.get(key);
      if (old && Date.now() - old.at < 10000) return old.path;
      const path = await invoke('resolve_path', { bases, names }).catch(() => null);
      if (places.size > 500) places.clear();
      places.set(key, { path, at: Date.now() });
      return path;
    },
    open: l => (l.url ? openWeb(l.url) : openFile(l.path, { at: l.at })),
  });
}
let focused = null, sized = '';
const main = makeTerm('main', () => focused?.[0]);
const aux = makeTerm('aux', () => focused?.[1]);
const finders = [new Finder(main, () => focused?.[0]), new Finder(aux, () => focused?.[1])];
/** 포커스가 있는 터미널에서, 파일을 보고 있으면 편집기에서 찾는다. */
function findHere() {
  const low = $('aux').contains(document.activeElement);
  if (!low && !$('doc').hidden) return Editor.doc && inEditor(doc()) ? (Editor.active()?.focus(), Editor.active()?.getAction('actions.find')?.run()) : undefined;
  finders[low ? 1 : 0].open();
}

/** 볼 탭과 크기가 바뀌었으면 데몬에 알린다. */
function layout() {
  const a = currentTab(), x = st.auxOpen ? auxOf(st.space) : null;
  $('aux').hidden = !x;
  $('aux-bar').hidden = !auxOf(st.space);
  const next = [a?.id ?? null, x?.id ?? null];
  if (!focused || next[0] !== focused[0] || next[1] !== focused[1]) {
    const changed = focused || [];
    if (next[0] !== changed[0]) main.show(null, next[0]);
    if (next[1] !== changed[1]) aux.show(null, next[1]);
    focused = next;
    queue = queue.then(() => invoke('focus', { main: next[0], aux: next[1] })).catch(fail);
    finders.forEach(f => f.changed());
  }
  const g = main.resize(), low = x ? aux.resize() : null;
  if (g.rows < 2 || g.cols < 10) return;
  const size = JSON.stringify([g, low, focused]);
  if (size === sized) return;
  sized = size;
  act('resize', { rows: g.rows, aux_rows: low?.rows ?? 12, cols: g.cols, focus: focused[0], aux: focused[1] });
}
new ResizeObserver(() => layout()).observe($('work'));

function selectSpace(id, tab) {
  st.space = id;
  st.board = false;
  if (tab) st.tabs[id] = tab;
  act('visit', { space: id });
  refresh();
  readPanel(false);
  if (!showsDoc()) main.focus();
}
function selectTab(id) {
  if (agent(id)) (st.lastTab ||= {})[st.space] = id;
  st.tabs[st.space] = id;
  selectSpace(st.space);
  checkDoc();
}
function step(list, now, by, go) {
  if (list.length) go(list[(Math.max(0, list.indexOf(now)) + by + list.length) % list.length]);
}
async function openTab(tab, cwd = '') {
  if (!st.space) return newWork();
  const v = await act('new', { ...NEW, space: st.space, tab, cwd });
  if (!v) return;
  if (tab === 'aux') { st.auxOpen = true; store('auxOpen', true); setTimeout(() => aux.focus(), 300); } else st.want = v.id;
}
function toggleAux() {
  if (!st.space) return;
  if (!auxOf(st.space)) return openTab('aux');
  st.auxOpen = !st.auxOpen;
  store('auxOpen', st.auxOpen);
  refresh();
  (st.auxOpen ? aux : main).focus();
}
async function closeTab(a) {
  if (live(a)) {
    if (!await ask(`"${nameOf(a)}"을(를) 닫을까요?`, a.tab === 'claude' ? '실행 중인 Claude를 끝냅니다. 대화는 Claude Code에 남습니다.' : '실행 중인 명령도 함께 끝납니다.', '닫기', true)) return;
    if (await act('stop', { agent: a.id }) === undefined) return;
    // 끝난 뒤에야 목록에서 지울 수 있다.
    for (let i = 0; i < 50 && agent(a.id) && live(agent(a.id)); i++) await new Promise(r => setTimeout(r, 100));
  }
  act('forget', { agent: a.id });
}
async function closeDoc(d = doc(), id = st.space) {
  if (!d) return true;
  if (unsaved(d)) {
    const [title, text] = d.kind === 'file' ? ['저장하지 않은 내용이 있습니다', `${d.title}의 고친 내용을 버리고 닫을까요?`]
      : ['보내지 않은 메모가 있습니다', `메모 ${d.notes.size}개를 버리고 닫을까요?`];
    if (!await ask(title, text, '버리고 닫기', true)) return false;
  }
  dropDoc(d, id);
  return true;
}
function dropDoc(d, id) {
  const list = docsOf(id), at = list.indexOf(d);
  if (at < 0) return;
  list.splice(at, 1);
  if (d.kind === 'file') Editor.close(d);
  if (st.tabs[id] === d.id) st.tabs[id] = (list[at] || list[at - 1])?.id ?? st.lastTab?.[id];
  refresh();
  if (!showsDoc()) main.focus();
}

// ── 그리기 ─────────────────────────────────────────────

/** 내용이 바뀐 곳만 다시 만든다. 누르는 중에 버튼이 사라지지 않게 한다. */
const drawn = new WeakMap();
function part(el, key, build) {
  const k = JSON.stringify(key);
  if (drawn.get(el) === k) return;
  drawn.set(el, k);
  const top = el.scrollTop;
  el.replaceChildren(...build().flat().filter(Boolean));
  el.scrollTop = top;
}

function refresh() {
  store('space', st.space);
  store('tabs', st.tabs);
  app.classList.toggle('no-side', !st.sideOpen);
  app.classList.toggle('no-panel', !st.panelOpen);
  drawChrome();
  drawSide();
  drawTabs();
  layout();
  drawCenter();
  drawPanel();
  drawStatus();
}

const kind = a => h(`span.kind${a.tab === 'claude' ? '' : '.shell'}`, { title: `${nameOf(a)}: ${LABEL[a.status]}` },
  icon(a.tab === 'claude' ? 'claude' : 'shell'), h(`span.dot.${a.status}`));
const urgent = list => [...list].sort((a, b) => URGENT.indexOf(a.status) - URGENT.indexOf(b.status))[0];

function drawChrome() {
  part($('head-left'), 0, () => [iconButton('side', `왼쪽 목록 (${keyName('B')})`, toggleSide), h('b', {}, 'minnow')]);
  part($('rail'), [st.board, st.inbox], () => {
    const mail = iconButton('bell', `받은 메시지 (${keyName('I')})`, inbox);
    if (st.inbox) mail.append(h('span.count', {}, String(st.inbox)));
    return [
      iconButton('list', '워크스페이스', () => { st.board = false; refresh(); }, st.board ? '' : '.on'),
      iconButton('tasks', `작업: GitHub 이슈와 PR (${keyName('G')})`, toggleTasks, st.board === 'tasks' ? '.on' : ''), mail,
      iconButton('board', `대시보드 (${keyName('O')})`, toggleBoard, st.board === 'board' ? '.on' : ''),
      h('span.gap'), iconButton('help', '단축키', help), iconButton('gear', '설정', settings),
    ];
  });
  part($('window-buttons'), st.panelOpen, () => [
    iconButton('panel', `오른쪽 패널 (${keyName('L')})`, togglePanel, st.panelOpen ? '.on' : ''),
    ...(MAC ? [] : [
      h('button', { title: '최소화', onclick: () => win.minimize() }, icon('min')),
      h('button', { title: '최대화', onclick: () => win.toggleMaximize() }, icon('max')),
      h('button.close', { title: '닫기 (에이전트는 계속 실행)', onclick: () => win.close() }, icon('x')),
    ]),
  ]);
}

function drawTabs() {
  const chosen = doc()?.id ?? currentTab()?.id;
  const docs = docsOf(st.space).map(d => ({ id: d.id, kind: d.kind, title: d.title, path: d.path, pinned: d.pinned, dirty: d.kind === 'file' && unsaved(d) }));
  const list = tabsOf(st.space).map(a => ({ id: a.id, name: nameOf(a), title: a.title, named: a.named, tab: a.tab, status: a.status, queued: a.queued }));
  part($('tabs'), [list, docs, chosen, st.board, !!st.space], () => {
    if (st.board) return [h('div.tab.on', {}, h('span.title', {}, st.board === 'tasks' ? '작업' : '대시보드'), iconButton('x', '닫기', () => showPage(st.board), '.small'))];
    if (!st.space) return [];
    const middle = go => ({ onauxclick: e => { if (e.button === 1) go(); } });
    return [
      ...list.map(a => h(`button.tab${a.id === chosen ? '.on' : ''}`,
        { onclick: () => selectTab(a.id), oncontextmenu: e => tabMenu(e, a.id), title: `${a.name} (${a.id})`, ...middle(() => closeTab(agent(a.id))) },
        kind(a), h('span.title', {}, a.name), a.queued > 0 && h('span.mail', { title: '전달을 기다리는 메시지' }, `✉${a.queued}`),
        iconButton('x', '탭 닫기', () => closeTab(agent(a.id)), '.small'))),
      ...docs.map(d => {
        const real = () => docsOf(st.space).find(x => x.id === d.id), shut = () => closeDoc(real());
        return h(`button.tab${d.pinned ? '' : '.preview'}${d.dirty ? '.dirty' : ''}${d.id === chosen ? '.on' : ''}`,
          { title: d.path || d.title, onclick: () => selectTab(d.id), ondblclick: () => { real().pinned = true; refresh(); }, ...middle(shut) },
          d.kind === 'graph' ? icon('graph') : d.kind === 'diff' ? icon('branch') : fileIcon(d.title), h('span.title', {}, d.title), iconButton('x', d.dirty ? '닫기 (저장 안 됨)' : '닫기', shut, '.small'));
      }),
      iconButton('plus', '새 탭', e => menu(e, [
        ['Claude', () => openTab('claude'), keyName('T')], ['터미널', () => openTab('shell'), keyName('E')],
        !auxOf(st.space) && ['보조 터미널', () => openTab('aux'), keyName('J')],
      ])),
    ];
  });
}

function drawCenter() {
  const a = currentTab(), x = space();
  // 화면이 없는 까닭과 다음에 할 일을 보여 준다.
  const blank = !a || !live(a) || a.status === 'sleeping' || a.status === 'preparing' || a.status === 'waiting';
  $('blank').hidden = !blank;
  if (blank) part($('blank'), [a && nameOf(a), a?.id, a?.status, a?.note, a?.last_message, a?.resumable, x?.id, x?.title], () => {
    if (!x) return [h('h2', {}, '아직 작업이 없습니다'), h('p', {}, '저장소를 골라 지시를 적으면 worktree와 Claude가 준비됩니다.'),
      h('button.btn.go', { onclick: () => newWork() }, '새 작업')];
    if (!a) return [h('h2', {}, x.title), h('p', {}, x.path), h('div.row', {},
      h('button.btn.go', { onclick: () => openTab('claude') }, 'Claude 열기'), h('button.btn', { onclick: () => openTab('shell') }, '터미널 열기'))];
    return [h('h2', {}, `${nameOf(a)} · ${LABEL[a.status]}`), a.note && h('pre', {}, a.note), a.last_message && h('pre', {}, a.last_message),
      (!live(a) || a.status === 'sleeping') && h('div.row', {},
        h('button.btn.go', { onclick: () => act('resume', { agent: a.id }) }, a.resumable ? '이어서 열기' : '다시 열기'),
        !live(a) && h('button.btn', { onclick: () => act('forget', { agent: a.id }) }, '탭 지우기'))];
  });
  part($('aux-bar'), [st.auxOpen, auxOf(st.space)?.status], () => {
    const t = auxOf(st.space);
    if (!t) return [];
    return [icon('shell'), h('span', {}, `보조 터미널${live(t) ? '' : ` · ${LABEL[t.status]}`}`), h('span.fill'),
      !live(t) && h('button.btn', { onclick: () => act('resume', { agent: t.id }) }, '다시 열기'),
      iconButton(st.auxOpen ? 'fold' : 'right', `접기·펴기 (${keyName('J')})`, toggleAux, '.small'), iconButton('x', '닫기', () => closeTab(t), '.small')];
  });
  $('doc').hidden = !st.board && !showsDoc();
  // 가려진 터미널로 글자가 들어가지 않게 한다.
  $('main').inert = !$('doc').hidden;
  $('aux').inert = !!st.board;
  // 보조 터미널은 가리지 않는다.
  const low = $('aux-bar').offsetHeight + $('aux').offsetHeight;
  $('blank').style.bottom = `${low}px`;
  $('doc').style.bottom = st.board ? 0 : `${low}px`;
  if (st.board) { Editor.want = null; Editor.leave(); return drawPage(); }
  if (!inEditor(doc())) { Editor.want = null; Editor.leave(); }
  if (showsDoc()) drawDoc(doc());
}

function drawPage() { if (st.board === 'tasks') drawTasks(); else if (st.board) drawBoard(); }
function drawBoard() {
  const list = st.spaces.map(x => ({ id: x.id, title: x.title, project: project(x), branch: x.branch, memo: x.memo, path: x.path, pr: prLine(x),
    agents: st.agents.filter(a => a.space === x.id).map(a => ({ id: a.id, name: a.tab === 'aux' ? '보조 터미널' : nameOf(a), tab: a.tab, status: a.status,
      when: ago(a.since), said: a.note || a.last_message })) }));
  part($('doc'), ['board', list], () => [h('div.scroll', {}, h('div.board', {}, list.map(x =>
    h('button.tile', { onclick: () => selectSpace(x.id) }, h('h3', {}, x.title),
      h('small', {}, [x.project, x.branch].filter(Boolean).join(' · ')), h('small', {}, x.path), x.pr && h('small', {}, x.pr),
      x.memo && h('small', { style: 'color:var(--info)' }, x.memo),
      x.agents.map(a => h('div.a', {}, h(`span.dot.${a.status}`), h('div', {}, h('div', {}, `${a.name} `, h(`span.word.dim.${a.status}`, {}, `${LABEL[a.status]} · ${a.when}`)),
        a.said && h('p', {}, a.said))))))))]);
}

function drawStatus() {
  const a = currentTab(), claude = st.agents.filter(a => a.tab === 'claude');
  const counts = ['needs_approval', 'failed', 'working', 'idle'].map(s => [s, claude.filter(a => a.status === s).length]).filter(c => c[1]);
  const about = a && [a.id, LABEL[a.status], a.model, a.permission_mode, space()?.path].filter(Boolean).join(' · ');
  part($('status'), [counts, about, a?.note, st.old], () => [
    st.old && h('button.old', { title: '새 기능을 모두 쓰려면 데몬을 다시 켜야 합니다', onclick: restartDaemon }, '데몬이 이전 버전입니다 · 다시 켜기'),
    h('span.fill', {}, about || '', a?.note && live(a) ? `  ${a.note}` : ''),
    ...counts.map(([s, n]) => h('span.item', {}, h(`span.dot.${s}`), `${LABEL[s]} ${n}`)),
  ]);
}

// ── 오른쪽 패널 ────────────────────────────────────────

let readAt = 0, reading = false, again = false;
/** 열려 있을 때만, 화면이 바뀔 때 5초에 한 번까지만 읽는다. */
async function readPanel(force) {
  const x = space();
  if (!st.panelOpen || !x?.path) return;
  const fresh = st.panelSpace !== x.id;
  if (fresh) Object.assign(st, { panelSpace: x.id, rows: [], changes: null, changesError: null, picked: null });
  else if (!force && Date.now() - readAt < 5000) return;
  if (reading) { again = true; return; }
  reading = true;
  readAt = Date.now();
  const [rows, changes] = await Promise.allSettled([
    invoke('tree', { root: x.path, open: [...st.open] }), invoke('changes', { cwd: x.path, base: x.base_commit })]);
  reading = false;
  if (st.panelSpace === x.id) {
    st.rows = rows.value || [];
    st.changes = changes.value || null;
    st.changesError = changes.reason ? String(changes.reason) : null;
    drawPanel();
  }
  if (again || st.panelSpace !== st.space) { again = false; readPanel(true); }
}
function drawPanel() {
  if (!st.panelOpen) return;
  const x = space(), c = st.changes, list = c?.list || [], v = st.view;
  const sum = k => list.reduce((n, f) => n + f[k], 0);
  const pick = v => () => { st.view = v; store('view', v); drawPanel(); };
  const old = v === 'sessions', find = v === 'search';
  if (find && F.text && x?.path && F.root !== x.path) return searchText(F.text, 0); // 다른 worktree로 옮겼다.
  // 치는 도중에 다시 그려도 검색 칸의 커서를 잃지 않게 한다.
  const typing = document.activeElement?.closest?.('#panel-head .find-box') && document.activeElement, caret = typing && [typing.selectionStart, typing.selectionEnd];
  part($('panel-head'), [v, old && [H.scope, H.sort, H.group, H.hideEmpty], find && [F.case, F.word, F.regex, F.folder], list.length, sum('added'), sum('removed'), c?.branch, x?.path], () => [
    h('div.bar', {}, ...[['files', 'files', '파일'], ['search', 'search', '검색'], ['changes', 'branch', '변경', list.length || ''], ['sessions', 'history', '기록']].map(([k, i, t, n]) =>
      h(`button.seg${v === k ? '.on' : ''}`, { title: { search: `파일 내용 검색 (${keyName('F')})`, sessions: '에이전트 세션 기록' }[k] || t, onclick: () => { pick(k)(); if (k === 'sessions') loadSessions(); if (k === 'search') $('panel-head').querySelector('.find').focus(); } }, icon(i), h('span.t', {}, t), n && h('span', {}, String(n)))),
    h('span.fill'), !old && iconButton('refresh', '새로 고침', () => (find ? searchText(F.text, 0) : readPanel(true)))),
    ...(old ? historyHead() : find ? searchHead() : v === 'files' ? [treeHead(x)] : [h('div.bar.line', {}, h('span.fill', { title: x?.path || '' }, c?.branch || ''), c && h('button.seg', { title: `Git 그래프 (${keyName('Y')})`, onclick: () => openGraph() }, icon('graph'), '그래프'),
      list.length > 0 && [h('span.plus', {}, `+${sum('added')}`), h('span.minus', {}, `-${sum('removed')}`), h('button.seg', { onclick: () => openDiff() }, '모두 보기')])]),
  ]);
  if (typing && !typing.isConnected) { const f = $('panel-head').querySelector('.find'); f?.focus(); f?.setSelectionRange(...caret); }
  if (old) {
    // 경과 시간이 바뀌므로 분 단위로 다시 그린다.
    return part($('panel-body'), ['sessions', st.space, H.at, H.loading && !H.data, H.error, H.query, H.searching, !!H.hits, H.scope, H.sort, H.group, H.hideEmpty, H.data?.sessions.length, [...H.open], [...H.folded],
      st.agents.map(a => [a.session_id, a.status]), st.spaces.map(x => x.title), Math.floor(Date.now() / 60000)], historyBody);
  }
  if (find) return part($('panel-body'), ['search', F.no, F.loading, F.error, F.hits?.length, [...F.folded]], () => (x?.path ? searchBody() : []));
  const root = (c?.root || '').replaceAll('\\', '/'), n = tree.naming;
  part($('panel-body'), [v, v === 'files' ? [st.rows, tree.ignored, tree.dots, n?.id] : 0, list, st.picked, st.changesError, st.panelSpace], () => {
    if (!x) return [];
    if (v === 'files') {
      const rows = treeRows(root, list);
      return rows.length ? rows : [h('div.empty', {}, st.rows.length ? '표시할 파일이 없습니다. 보기 옵션을 확인하세요.' : '파일 없음')];
    }
    if (st.changesError) return [h('div.empty', {}, /not a git repository/.test(st.changesError) ? 'Git 저장소가 아닙니다' : st.changesError)];
    if (!c) return [h('div.empty', {}, '읽는 중…')];
    if (!list.length) return [h('div.empty', {}, '변경 없음')];
    return list.map(f => {
      const cut = f.path.lastIndexOf('/');
      return h(`button.f${st.picked === f.path ? '.on' : ''}`, { style: 'padding-left:8px', title: f.path, onclick: () => { st.picked = f.path; openDiff(f.path); } }, fileIcon(f.path),
        h(`span.name.${f.kind}`, {}, f.path.slice(cut + 1)), h('span.dir', {}, f.path.slice(0, Math.max(0, cut))),
        f.added > 0 && h('span.num.plus', {}, `+${f.added}`), f.removed > 0 && h('span.num.minus', {}, `-${f.removed}`), h(`b.${f.kind}`, {}, f.kind));
    });
  });
  if (v === 'files') keepNaming();
}
async function openEntry(e) {
  if (e.dir) {
    if (!st.open.delete(e.path)) st.open.add(e.path);
    return readPanel(true);
  }
  st.picked = e.path;
  openFile(e.path);
}
async function openFile(path, { comparing = false, pinned = false, at = null } = {}) {
  const id = `file:${path}`, old = docsOf(st.space).find(d => d.id === id);
  if (old) {
    old.pinned ||= pinned;
    if (at) Object.assign(old, { at, preview: false });
    selectTab(id);
    if (comparing && !old.comparing) toggleCompare(old);
    return;
  }
  const d = { id, kind: 'file', title: path.split(/[\\/]/).pop(), path, pinned, at, show: 'loading', preview: !at, onedit: () => { d.pinned = true; drawTabs(); drawCenter(); } };
  const slowly = setTimeout(() => openDoc(d), 150); // 금방 읽히면 깜빡이지 않게 한다.
  Object.assign(d, await readDoc(path));
  clearTimeout(slowly);
  if (d.closed) return;
  if (docsOf(st.space).includes(d)) refresh(); else openDoc(d);
  if (comparing && d.show === 'text') toggleCompare(d);
}
/** 읽지 못한 까닭도 뷰어에 보여 준다. */
const readDoc = path => invoke('read_file', { path }).catch(e => ({ show: 'error', error: String(e) }));
/** 편집기로 보는 문서인지. */
const inEditor = d => d?.kind === 'file' && d.show === 'text' && (d.comparing || !(d.preview && hasPreview(d)));
/** 고정하지 않은 미리 보기 탭은 다음에 여는 것으로 바뀐다. */
function openDoc(d) {
  const list = st.docs[st.space] ||= [], at = list.findIndex(x => !x.pinned && !unsaved(x)), a = currentTab();
  if (a) (st.lastTab ||= {})[st.space] = a.id;
  if (at >= 0) { const [old] = list.splice(at, 1, d); if (old.kind === 'file') Editor.close(old); } else list.push(d);
  st.tabs[st.space] = d.id;
  st.board = false;
  refresh();
}
async function toggleCompare(d) {
  if (!d.comparing) {
    try { d.original = await invoke('original', { path: d.path, base: space()?.base_commit ?? null }); } catch (e) { return fail(e); }
    d.base?.dispose();
    d.base = null;
  }
  d.comparing = !d.comparing;
  refresh();
}
async function saveDoc(d = doc(), force = false) {
  if (d?.kind !== 'file' || !d.model || d.saving || (!force && !unsaved(d))) return;
  if (d.readonly) return toast('UTF-8이 아닌 파일이라 저장할 수 없습니다', true);
  d.saving = true;
  // 저장하는 동안 더 친 글은 저장되지 않은 것으로 남긴다.
  try {
    await tidyDoc(d);
    if (d.closed) return;
    const at = d.model.getAlternativeVersionId();
    d.version = await invoke('save_file', { path: d.path, text: Editor.text(d), known: force ? null : d.version });
    d.saved = at;
    d.stale = null;
    readPanel(true);
  } catch (e) {
    if (String(e) !== '디스크에서 바뀐 파일') fail(e);
    else { d.stale = 'changed'; toast('그사이 파일이 디스크에서 바뀌어 저장하지 않았습니다', true); }
  }
  d.saving = false;
  refresh();
}
/** 설정에서 켰으면 프로젝트의 정리 도구를 돌린다. 실패해도 저장은 한다. */
async function tidyDoc(d) {
  if (!load('tidy', false)) return;
  const root = st.spaces.find(x => docsOf(x.id).includes(d))?.path, was = d.model.getAlternativeVersionId();
  try {
    const v = await invoke('tidy_text', { root, path: d.path, text: d.model.getValue(monaco.editor.EndOfLinePreference.LF) });
    // 정리하는 동안 더 쳤으면 그 글을 지킨다.
    if (v && !d.closed && was === d.model.getAlternativeVersionId()) Editor.tidy(d, v.text.replaceAll('\r\n', '\n'));
  } catch (e) { toast(`정리하지 못해 그대로 저장합니다: ${e}`, true); }
}
/** 에이전트가 고쳤는지 본다. 내가 고친 것이 없으면 새 내용으로 바꾸고, 있으면 알린다. */
async function checkDoc(d = doc()) {
  if (d?.kind === 'graph') return loadGraph(d, false);
  if (d?.kind !== 'file' || !['text', 'image'].includes(d.show) || d.saving || d.checking) return;
  d.checking = true;
  try {
    const now = await invoke('disk_version', { path: d.path });
    if (d.closed || d.saving) return;
    if (now === d.version) d.stale = null;
    else if (now === null) d.stale = 'gone';
    else if (unsaved(d)) d.stale = 'changed';
    else await reloadDoc(d);
    drawCenter();
  } catch { /* 쓰는 중이면 다음에 다시 본다 */ } finally { d.checking = false; }
}
async function reloadDoc(d) {
  const f = await readDoc(d.path);
  if (d.closed) return;
  if (d.model && f.show === 'text') { Editor.replace(d, f.text); delete f.text; }
  else if (d.model) { Editor.close(d); d.closed = false; }
  Object.assign(d, f, { stale: null, loads: (d.loads || 0) + 1 });
  refresh();
}
async function openDiff(file) {
  const x = space();
  if (!x) return;
  const old = docsOf(st.space).find(d => d.id === 'diff');
  if (old?.notes.size) { // 메모를 단 diff는 그대로 두고 자리만 옮긴다.
    old.jump = file;
    return selectTab(old.id);
  }
  try {
    const lines = await invoke('diff', { cwd: x.path, base: x.base_commit });
    if (!lines.length) return toast('변경 없음');
    const d = { id: 'diff', kind: 'diff', title: '변경 내용', root: st.changes?.root || x.path, stamp: Date.now(), lines, notes: new Map(), jump: file };
    if (!old) return openDoc(d);
    st.docs[st.space].splice(docsOf(st.space).indexOf(old), 1, { ...d, pinned: old.pinned });
    selectTab('diff');
  } catch (e) { fail(e); }
}

function drawDoc(d) {
  if (d.kind === 'graph') return drawGraph(d);
  if (d.kind === 'file') {
    const changed = d.show === 'text' && (d.comparing || st.changes?.list.some(f => `${st.changes.root}/${f.path}`.replaceAll('\\', '/') === d.path.replaceAll('\\', '/')));
    const edits = inEditor(d), modes = hasPreview(d);
    // 편집기는 옮기면 포커스를 잃으므로 머리줄만 다시 그린다.
    if (edits) part($('doc'), ['file'], () => [h('div.doc-head'), Editor.box]);
    else part($('doc'), ['view', d.id, d.show, d.error, d.version, d.loads, d.toc, d.model?.getAlternativeVersionId()], () => [h('div.doc-head'), viewerBody(d)]);
    const head = $('doc').firstChild;
    head.classList.toggle('warn', !!d.stale);
    part(head, [d.id, d.show, d.stale, d.readonly, d.comparing, d.preview, d.toc, changed, unsaved(d)], () => {
      const dirty = unsaved(d), warn = { changed: '디스크에서 파일이 바뀌었습니다', gone: '디스크에서 파일이 지워졌습니다' }[d.stale];
      const view = v => () => { d.preview = v; if (d.comparing) toggleCompare(d); else refresh(); };
      return [h('span.fill', { title: d.path }, warn || (d.readonly ? `읽기 전용 (UTF-8이 아님) · ${d.path}` : d.path)),
        d.stale === 'changed' && h('button.btn', { onclick: () => reloadDoc(d) }, '디스크 내용으로 바꾸기'),
        warn && d.model && h('button.btn', { onclick: () => saveDoc(d, true) }, d.stale === 'gone' ? '다시 저장' : '내 내용으로 덮어쓰기'),
        modes && !edits && isMarkdown(d.path) && h(`button.btn${d.toc ? '.on' : ''}`, { onclick: () => { d.toc = !d.toc; refresh(); } }, '목차'),
        modes && h('div.choice', {}, h(`button${edits && !d.comparing ? '.on' : ''}`, { onclick: view(false) }, '소스'), h(`button${edits ? '' : '.on'}`, { onclick: view(true) }, '미리보기')),
        changed && h(`button.btn${d.comparing ? '.on' : ''}`, { onclick: () => toggleCompare(d) }, d.comparing ? '비교 끄기' : '이전과 비교'),
        !warn && dirty && h('button.btn.go', { title: MAC ? '⌘S' : 'Ctrl+S', onclick: () => saveDoc(d) }, '저장')];
    });
    if (edits && (Editor.want !== d || Editor.mode !== !!d.comparing)) Editor.show(d, !document.querySelector('dialog')).then(drawTabs, fail);
    else if (edits && d.at) Editor.jump(d);
    return;
  }
  part($('doc'), ['diff', d.stamp, claudeTab()?.id], () => [diffHead(d), h('div.scroll.code.diff', {}, diffSections(d))]);
  if (d.jump) {
    const at = [...$('doc').querySelectorAll('section')].find(s => s.dataset.file === d.jump);
    d.jump = null;
    at?.scrollIntoView();
  }
}
/** 메모를 받을 Claude. 터미널 탭을 보고 있었다면 같은 worktree의 것을 고른다. */
const claudeTab = () => [currentTab(), ...tabsOf(st.space)].find(a => a?.tab === 'claude' && live(a));
function diffHead(d) {
  const to = claudeTab(), n = d.notes.size;
  return h('div.doc-head', {}, h('span.fill', {}, d.commit ? `커밋 ${d.commit.id.slice(0, 7)} · ${d.commit.author} · 줄을 누르면 메모를 달 수 있습니다` : '줄을 누르면 메모를 달 수 있습니다'),
    h('button.btn.go', { disabled: !n || !to, onclick: () => sendNotes(d) }, !to ? '받을 Claude 탭이 없음' : n ? `메모 ${n}개 보내기` : '메모 없음'));
}
function diffSections(d) {
  const out = [];
  let body, count;
  const start = file => {
    count = { plus: h('span.plus'), minus: h('span.minus'), a: 0, r: 0 };
    const path = `${d.root}/${file}`.replaceAll('/', d.root.includes('\\') ? '\\' : '/');
    body = h('section', {}, h('h3', {}, fileIcon(file), file, count.plus, count.minus, h('span.fill'),
      !d.commit && h('button.seg', { onclick: () => openFile(path, { comparing: true }) }, '나란히 보기'), h('button.seg', { onclick: () => openFile(path) }, d.commit ? '지금 파일 열기' : '편집')));
    body.dataset.file = file;
    out.push(body);
  };
  d.lines.forEach((l, i) => {
    const t = l.text;
    if (!l.at) {
      if (t.startsWith('diff --git ')) return start(t.slice(t.lastIndexOf(' b/') + 3));
      if (t.startsWith('새 파일 ')) return start(t.slice(5));
      if (/^(index |--- |\+\+\+ |new file|deleted file|old mode|new mode|similarity)/.test(t)) return;
      if (!body) start('');
      if (/^Binary files .* differ$/.test(t)) return body.append(h('div.l.hunk', {}, h('i'), '바이너리 파일이 변경됨'));
      return body.append(h('div.l.hunk', {}, h('i'), t));
    }
    const s = t[0] === '+' ? 'add' : t[0] === '-' ? 'del' : 'same';
    if (s === 'add') count.plus.textContent = `+${++count.a}`;
    if (s === 'del') count.minus.textContent = `-${++count.r}`;
    const row = h(`div.l.note-ok.${s}`, { onclick: () => { if (!String(getSelection())) note(d, i, row); } }, h('i', {}, String(l.at[1])), t);
    body.append(row);
    if (d.notes.has(i)) note(d, i, row, false);
  });
  return out;
}
function note(d, i, row, focus = true) {
  const old = row.nextElementSibling;
  if (old?.classList.contains('note')) return old.querySelector('textarea').focus();
  const head = () => $('doc').querySelector('.doc-head').replaceWith(diffHead(d));
  const area = h('textarea', { value: d.notes.get(i) || '', placeholder: '이 줄에 대한 메모. 비우면 지워집니다.', oninput: () => {
    if (area.value.trim()) d.notes.set(i, area.value); else d.notes.delete(i);
    head();
  }, onblur: () => { if (!area.value.trim()) area.parentElement.remove(); }, onkeydown: e => { if (e.key === 'Escape') area.blur(); } });
  row.after(h('div.note', {}, area));
  if (focus) area.focus();
}
async function sendNotes(d) {
  let body = `${d.commit ? `커밋 ${d.commit.id.slice(0, 10)}의 diff` : 'diff'}를 보고 남긴 메모입니다. 반영해 주세요.\n`;
  for (const [i, text] of [...d.notes].sort((a, b) => a[0] - b[0])) {
    const l = d.lines[i];
    body += `\n${l.at[0]}:${l.at[1]}\n  코드: ${l.text}\n  메모: ${text}\n`;
  }
  if (await act('send', { to: claudeTab().id, body }) === undefined) return;
  d.notes.clear();
  dropDoc(d, st.space);
  toast('메모를 보냈습니다. 대기 중이 되면 전달됩니다.');
}

// ── 창과 메뉴 ──────────────────────────────────────────

function menu(e, items) {
  e.preventDefault();
  const m = $('menu');
  m.className = '';
  m.onclick = m.onchange = null;
  m.replaceChildren(...items.filter(i => i).map(i => i === '-' ? h('hr')
    : h(`button${i[3] ? '.danger' : ''}`, { onclick: () => { m.hidden = true; i[1](); } }, i[0], h('kbd', {}, i[2] || ''))));
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(e.clientX, innerWidth - r.width - 6)}px`;
  m.style.top = `${Math.min(e.clientY, innerHeight - r.height - 6)}px`;
}
addEventListener('pointerdown', e => { if (!$('menu').contains(e.target)) $('menu').hidden = true; }, true);

/** 창 하나를 띄운다. submit이 false를 돌려주면 열어 둔다. */
function dialog(title, body, { ok = '확인', submit = () => {}, danger = false, wide = false, cancel = '취소', extra = [] } = {}) {
  const go = ok && h(`button.btn.${danger ? 'danger' : 'go'}`, { onclick: () => f.requestSubmit() }, ok);
  const f = h('form', { method: 'dialog', onsubmit: async e => {
    e.preventDefault();
    if (go) go.disabled = true;
    const r = await submit();
    if (go) go.disabled = false;
    if (r !== false) d.close('ok');
  } }, h('header', {}, h('span', {}, title), iconButton('x', '닫기', () => d.close())), h('div.body', {}, body),
  h('footer', {}, extra, cancel && h('button.btn', { onclick: () => d.close() }, cancel), go));
  const d = h(`dialog${wide ? '.wide' : ''}`, { onclose: () => { d.remove(); if (!document.querySelector('dialog') && !showsDoc()) main.focus(); } }, f);
  f.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && (e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); }
  });
  document.body.append(d);
  d.showModal();
  (d.querySelector('.body textarea') || d.querySelector('.body input'))?.focus();
  return d;
}
const ask = (title, text, ok, danger) => new Promise(done => {
  const d = dialog(title, h('p.text', {}, text), { ok, danger });
  d.addEventListener('close', () => done(d.returnValue === 'ok'));
});
const field = (label, el) => h('label', {}, label, el);

async function projectSettings(root) {
  const v = await act('project', { cwd: root, set: null });
  if (!v) return;
  const p = v.project, where = h('input', { value: p.worktrees, spellcheck: false }), setup = h('input', { value: p.setup || '', placeholder: '없음', spellcheck: false });
  const copy = h('input', { value: p.copy.join(', '), placeholder: '.env, .env.local', spellcheck: false });
  const install = h('input', { type: 'checkbox', checked: p.install });
  dialog('프로젝트 설정', [h('p.dim', {}, v.root), field('worktree 위치 (이미 만든 것은 옮기지 않습니다)', where),
    field('새 worktree로 복사할 파일 (쉼표로 구분)', copy), field('준비 명령 (설치 다음에 실행)', setup),
    h('label.check', {}, install, '잠금 파일에 맞는 설치 명령을 자동으로 실행')], { ok: '저장', submit: async () => {
    const set = { worktrees: where.value.trim(), setup: setup.value.trim(), install: install.checked, copy: copy.value.split(',').map(s => s.trim()).filter(Boolean) };
    return await act('project', { cwd: root, set }) !== undefined;
  } });
}

function editSpace(id, what) {
  const x = st.spaces.find(x => x.id === id), memo = what === 'memo';
  const input = h('input', { value: (memo ? x.memo : x.title) || '' });
  dialog(memo ? '메모' : '표시 이름', [input, !memo && h('p.dim', {}, '브랜치와 폴더 이름은 그대로입니다.')], { ok: '저장', submit: () =>
    act('edit_space', { space: id, title: memo ? null : input.value, memo: memo ? input.value : null }) });
  input.select();
}

async function removeWorktree(id) {
  const x = st.spaces.find(x => x.id === id);
  if (!x.linked) return toast('원래 저장소나 일반 폴더는 지우지 않습니다', true);
  const running = st.agents.filter(a => a.space === id && live(a)).map(nameOf);
  if (!await ask('worktree를 지울까요?', `${x.title}\n${x.path}\n\n폴더 전체를 지우고 브랜치는 남깁니다.${running.length ? `\n먼저 끝낼 탭: ${running.join(', ')}` : ''}`, '지우기', true)) return;
  const lost = docsOf(id).filter(d => d.kind === 'file' && unsaved(d)).map(d => d.title);
  if (lost.length && !await ask('저장하지 않은 파일이 있습니다', `${lost.join(', ')}\n\n고친 내용을 버릴까요?`, '버리기', true)) return;
  const run = force => slow('remove_worktree', { cwd: '', target: id, force });
  toast('worktree를 지우는 중…');
  try { await run(false); } catch (e) {
    if (!String(e).startsWith('지우면 잃는 것이 있어')) return fail(e);
    const list = String(e).split('\n').slice(1).join('\n');
    if (!await ask('지우면 잃는 것이 있습니다', `${list}\n\n그래도 폴더 전체를 지울까요? 되돌릴 수 없습니다.`, '버리고 지우기', true)) return;
    try { await run(true); } catch (e) { return fail(e); }
  }
  toast('worktree를 지웠습니다');
}

function spaceMenu(e, id) {
  const x = st.spaces.find(x => x.id === id);
  menu(e, [
    ['Claude 탭 열기', () => { selectSpace(id); openTab('claude'); }], ['터미널 탭 열기', () => { selectSpace(id); openTab('shell'); }], '-',
    ['이름 바꾸기', () => editSpace(id, 'title')], ['메모', () => editSpace(id, 'memo'), keyName('M')],
    ['Git 그래프', () => openGraph(id), keyName('Y')], ['PR 확인', () => showPr(id), keyName('R')],
    x.pr && ['PR을 브라우저에서 열기', () => openWeb(x.pr.url)],
    ['폴더 열기', () => invoke('open_outside', { target: x.path, reveal: false }).catch(fail)], ['경로 복사', () => copyText(x.path)],
    '-', x.linked ? ['worktree 삭제', () => removeWorktree(id), '', true]
      : ['목록에서 지우기', () => act('forget_space', { space: id }), '', true],
  ]);
}
function tabMenu(e, id) {
  const a = agent(id), claude = a.tab === 'claude';
  menu(e, [
    live(a) ? ['중지', () => act('stop', { agent: id })] : [a.resumable ? '이어서 열기' : '다시 열기', () => act('resume', { agent: id })],
    claude && live(a) && ['재우기 (메시지가 오면 깨어남)', () => act('sleep', { agent: id })],
    claude && a.queued > 0 && ['밀린 메시지 지금 전달', () => act('deliver', { agent: id })],
    '-', ['제목 변경', () => renameTab(a)], claude && a.session_id && ['세션 ID 복사', () => copyText(a.session_id)],
    '-', ['탭 닫기', () => closeTab(a), keyName('W'), true],
  ]);
}

function renameTab(a) {
  const input = h('input', { value: nameOf(a) });
  dialog('탭 제목 변경', [input, h('p.dim', {}, a.tab === 'claude' ? '비우면 대화 제목을 따릅니다.' : '비우면 원래 이름을 씁니다.')], { ok: '저장', submit: () => {
    // 고치지 않고 저장하면 자동 제목을 그대로 둔다.
    if (input.value.trim() !== nameOf(a)) return act('rename', { agent: a.id, name: input.value });
  } });
  input.select();
}

function prLine(x) {
  const p = x.pr;
  if (!p) return x.pr_error || '';
  return [`PR #${p.number} ${{ OPEN: '열림', MERGED: '병합됨' }[p.state] || '닫힘'}`, p.failed.length && `CI 실패 ${p.failed.length}`,
    p.running && `CI 진행 ${p.running}`, p.conflict && '충돌', `댓글 ${p.comments}`].filter(Boolean).join(' · ');
}
async function showPr(id) {
  const box = h('div.text', {}, '확인하는 중…');
  const ci = h('button.btn', { hidden: true, onclick: async () => {
    if (await act('send_ci', { space: id, agent: currentTab()?.id }) !== undefined) { toast('실패한 CI를 Claude에게 전달합니다'); d.close(); }
  } }, '실패한 CI를 Claude에게 전달');
  const check = async () => {
    box.textContent = '확인하는 중…';
    let error = '';
    try { await slow('check_pr', { space: id, wait: true }); } catch (e) { error = String(e); }
    const x = (await act('spaces'))?.find(x => x.id === id), p = x?.pr;
    box.textContent = [x && (prLine(x) || '이 브랜치의 PR이 없습니다'), p?.title, p?.url, ...(p?.failed || []).map(f => `실패: ${f[0]}`), error && `확인 실패: ${error}`].filter(Boolean).join('\n');
    ci.hidden = !p?.failed.length || id !== st.space || currentTab()?.tab !== 'claude';
  };
  const d = dialog('PR', box, { ok: '다시 확인', cancel: '닫기', extra: ci, submit: async () => { await check(); return false; } });
  check();
}

const FROM = { question: '질문', done: '완료 보고', notice: '알림' };
async function inbox() {
  const mail = await act('inbox', { mark_read: true });
  if (!mail) return;
  const name = id => (agent(id) ? nameOf(agent(id)) : null) || st.spaces.find(x => x.id === id)?.title || id;
  dialog('받은 메시지', mail.length ? mail.slice().reverse().map(m => {
    const waits = m.kind === 'question' && !m.answered, reply = waits && h('textarea', { placeholder: '답 (Ctrl+Enter로 보내기)' });
    const answer = async () => {
      if (!reply.value.trim() || await act('reply', { id: m.id, body: reply.value }) === undefined) return;
      reply.replaceWith(h('div.dim', {}, `답함: ${reply.value}`));
      button.remove();
    };
    const button = waits && h('button.btn', { onclick: answer }, '답하기');
    if (reply) reply.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); answer(); } });
    return h(`div.letter${waits ? '.ask' : ''}`, {}, h('div.dim', {}, `${FROM[m.kind] || '메시지'} · ${name(m.from)} · ${ago(m.at)}`), h('div.text', {}, m.body), reply, waits && h('div.row', {}, button));
  }) : h('p.dim', {}, '메시지가 없습니다'), { ok: null, cancel: '닫기', wide: true });
}

async function settings() {
  const c = await act('config', { set: null });
  if (!c) return;
  const text = (k, label, hint) => [k, c[k.replaceAll('-', '_')], field(label, h('input', { value: String(c[k.replaceAll('-', '_')]), placeholder: hint || '', spellcheck: false }))];
  const flag = (k, label) => [k, c[k.replaceAll('-', '_')], h('label.check', {}, h('input', { type: 'checkbox', checked: c[k.replaceAll('-', '_')] }), label)];
  const rows = [
    text('mcp', 'MCP 서버 (all, none, 또는 설정 파일 경로)'), text('plugins', '플러그인 (all, none, 또는 쉼표로 나눈 이름)'),
    text('max-builds', '동시에 돌릴 빌드 수 (0이면 제한 없음)'), text('max-running', '동시에 띄울 에이전트 수 (0이면 제한 없음)'),
    text('sleep-minutes', '이만큼 쉬면 재우기 (분, 0이면 끔)'), text('image-mb', '에이전트마다 보관할 이미지 (MB, 0이면 끔)'),
    text('shell', '터미널 셸', 'OS 기본값'),
  ];
  const checks = [flag('check-merged', 'PR 병합됨'), flag('check-ci', 'CI 실패'), flag('check-review', '리뷰 댓글'), flag('check-conflict', '충돌')];
  const tidy = h('input', { type: 'checkbox', checked: load('tidy', false) }), now = { ...NOTIFY, ...load('notify', {}) };
  const bell = Object.fromEntries(Object.keys(NOTIFY).map(k => [k, h('input', { type: 'checkbox', checked: now[k] })]));
  const result = h('span.dim.fill', { role: 'status' });
  const sync = () => { for (const k of ['ask', 'done', 'sound']) bell[k].disabled = !bell.on.checked; };
  bell.on.addEventListener('change', sync);
  sync();
  const alarm = h('div.alarm', {}, h('div.two', {}, h('label.check', {}, bell.on, '데스크톱 알림'), h('label.check', {}, bell.sound, '알림음'), h('label.check', {}, bell.ask, '확인이나 답이 필요할 때'), h('label.check', {}, bell.done, '작업을 마치거나 실패했을 때')),
    h('div.row', {}, h('button.btn', { type: 'button', onclick: async () => {
      result.textContent = MAC ? '권한을 묻는 창이 뜨면 허용해 주세요…' : '';
      try { await invoke('notify_test', { sound: bell.sound.checked }); result.textContent = '시험 알림을 보냈습니다. 보이지 않으면 OS의 방해 금지 설정을 확인하세요.'; } catch (e) { result.textContent = String(e); }
    } }, '시험 알림 보내기'), result), h('p.dim', {}, '보고 있는 워크스페이스의 일은 알리지 않습니다. 창을 닫으면 알림도 오지 않습니다.'));
  dialog('설정', [h('div.two', {}, rows.map(r => r[2])), h('label.check', {}, tidy, '파일을 저장할 때 자동 정리 (프로젝트에 설치된 Prettier, Rust는 rustfmt)'), alarm, h('p.dim', {}, 'PR 자동 확인 (5분마다). 모두 끄면 gh를 스스로 부르지 않습니다.'), h('div.two', {}, checks.map(r => r[2]))],
    { ok: '저장', wide: true, submit: async () => {
      store('tidy', tidy.checked);
      store('notify', Object.fromEntries(Object.entries(bell).map(([k, i]) => [k, i.checked])));
      setNotify();
      for (const [k, old, el] of [...rows, ...checks]) {
        const i = el.querySelector('input'), v = i.type === 'checkbox' ? i.checked : i.value.trim();
        if (String(v) === String(old)) continue;
        if (await act('config', { set: [k, i.type === 'checkbox' ? (v ? 'on' : 'off') : v] }) === undefined) return false;
      }
    } });
}

// ── 단축키 ─────────────────────────────────────────────

const keyName = k => (MAC ? `⌘${k}` : `Ctrl+Shift+${k}`);
function toggleSide() { st.sideOpen = !st.sideOpen; store('sideOpen', st.sideOpen); refresh(); }
function togglePanel() { st.panelOpen = !st.panelOpen; store('panelOpen', st.panelOpen); refresh(); readPanel(true); }
function showPage(page) { st.board = st.board === page ? false : page; refresh(); if (!st.board && !showsDoc()) main.focus(); }
const toggleBoard = () => showPage('board');
function fontSize(by) {
  for (const t of [main, aux]) { t.size = by ? Math.min(28, Math.max(9, t.size + by)) : 14; t.measure(); t.redraw(); }
  localStorage.fontSize = main.size;
  Editor.fontSize();
  layout();
}
const KEYS = [
  ['N', '새 작업', () => newWork()], ['T', '이 worktree에 Claude 탭', () => openTab('claude')], ['E', '이 worktree에 터미널 탭', () => openTab('shell')],
  ['W', '탭 닫기', () => { if (showsDoc()) closeDoc(); else if (currentTab()) closeTab(currentTab()); }],
  ['J', '보조 터미널 열기·접기', toggleAux], ['U', '위 탭과 보조 터미널 사이 이동', () => (document.activeElement === main.area && !$('aux').hidden ? aux : main).focus()],
  ['B', '왼쪽 목록', toggleSide], ['L', '오른쪽 패널', togglePanel], ['K', '검색', () => { if (!st.sideOpen) toggleSide(); $('search').select(); }],
  ['D', '변경 내용 (diff)', () => openDiff()], ['H', '에이전트 세션 기록', () => { st.view = 'sessions'; store('view', st.view); if (!st.panelOpen) togglePanel(); refresh(); loadSessions(); $('panel-head').querySelector('.find')?.focus(); }], ['O', '대시보드', toggleBoard], ['I', '받은 메시지', inbox],
  ['M', '메모', () => st.space && editSpace(st.space, 'memo')], ['P', '파일 빨리 열기', quickOpen], ['F', '파일 내용 검색', openSearch],
  ['G', '작업 (GitHub 이슈와 PR)', toggleTasks], ['R', 'PR 확인', () => st.space && showPr(st.space)],
  ['S', '터미널에서 찾기 (파일을 보고 있으면 파일에서)', findHere], ['Y', 'Git 그래프', () => openGraph()],
];
function help() {
  dialog('단축키', h('div.keys', {}, [...KEYS.map(k => [keyName(k[0]), k[1]]), [`${keyName('↑ ↓')}`, 'worktree 전환'], [keyName('1-9'), 'worktree 바로 가기'],
    ['Ctrl+Tab', '탭 전환'], [keyName('+ - 0'), '터미널 글자 크기'], ['Shift+Enter', '줄바꿈'], [MAC ? '⌘S' : 'Ctrl+S', '연 파일 저장'], ['F1', '편집기 명령 (찾기, 바꾸기 등)'], ...(MAC ? [] : [['Ctrl+P', '파일 빨리 열기 (터미널 밖에서)']]), ['클릭', '터미널의 파일 경로나 웹 주소 열기 (프로그램이 마우스를 쓰면 ' + (MAC ? '⌘' : 'Ctrl') + '+클릭)'], [MAC ? '⌘C / ⌘V' : 'Ctrl+C / Ctrl+V', '고른 글 복사 / 붙여넣기'],
    ['Shift+드래그', '프로그램이 마우스를 쓰는 화면에서 글 고르기']].flatMap(([k, d]) => [h('kbd', {}, k), h('span', {}, d)])), { ok: null, cancel: '닫기' });
}
addEventListener('keydown', e => {
  const print = e.code === 'KeyP' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
  if (print && document.querySelector('dialog')) e.preventDefault(); // 인쇄 창을 막는다.
  if (document.querySelector('dialog') || e.isComposing) return;
  if (e.key === 'Escape' && !$('menu').hidden) { $('menu').hidden = true; return e.preventDefault(); }
  const typing = document.activeElement, editing = !!typing?.closest?.('.monaco-editor');
  if (e.code === 'KeyS' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && doc()?.kind === 'file' && typing !== main.area && typing !== aux.area) {
    e.preventDefault();
    e.stopPropagation();
    return saveDoc();
  }
  // 새로 고침으로 저장하지 않은 내용을 잃지 않게 한다.
  if (e.key === 'F5' || (e.code === 'KeyR' && (e.ctrlKey || e.metaKey))) e.preventDefault();
  if (editing && 'KLU'.includes(e.code.slice(3)) && e.code.startsWith('Key')) return; // VS Code 단축키를 먼저 쓴다.
  if (editing && MAC && e.code === 'KeyF' && !e.shiftKey) return; // 편집기 안에서 찾기
  if (print && !MAC && typing !== main.area && typing !== aux.area) { e.preventDefault(); e.stopPropagation(); return quickOpen(); }
  if (e.key === 'Escape' && (st.board || showsDoc()) && !editing && !['TEXTAREA', 'INPUT'].includes(typing.tagName)) {
    e.preventDefault();
    return !st.board && doc()?.kind === 'graph' && doc().sel ? selectCommit(doc(), null) : st.board === 'tasks' && T.open ? closeTask() : st.board ? showPage(st.board) : closeDoc();
  }
  let run;
  if (e.key === 'Tab' && e.ctrlKey) {
    const ids = [...tabsOf(st.space), ...docsOf(st.space)].map(a => a.id);
    run = () => step(ids, doc()?.id ?? currentTab()?.id, e.shiftKey ? -1 : 1, selectTab);
  } else if (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.altKey) {
    const ids = shownSpaces(), digit = /^Digit([1-9])$/.exec(e.code);
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') run = () => step(ids, st.space, e.code === 'ArrowDown' ? 1 : -1, id => selectSpace(id));
    else if (digit) run = () => ids[digit[1] - 1] && selectSpace(ids[digit[1] - 1]);
    else if (e.code === 'Equal' || e.code === 'Minus' || e.code === 'Digit0') run = () => fontSize({ Equal: 1, Minus: -1 }[e.code] || 0);
    else run = KEYS.find(k => e.code === `Key${k[0]}`)?.[2];
    // 글을 고르지 않았을 때의 Ctrl+Shift+C가 중단 신호로 가지 않게 한다.
    if (!run && !MAC && e.code === 'KeyC') run = () => { main.copy() || aux.copy(); };
  }
  if (!run) return;
  e.preventDefault();
  e.stopPropagation();
  run();
}, true);

// ── 경계 끌기, 검색, 시작 ──────────────────────────────

function grip(el, name, size, min, max, skip) {
  const set = v => document.documentElement.style.setProperty(`--${name}`, `${v}px`);
  if (load(name, 0)) set(load(name, 0));
  el.addEventListener('pointerdown', e => {
    if (skip && e.target.closest(skip)) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    let v;
    const move = e => { v = Math.round(Math.min(max(), Math.max(min, size(e)))); set(v); layout(); drawCenter(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', () => {
      el.removeEventListener('pointermove', move);
      el.classList.remove('drag');
      if (v) store(name, v);
    }, { once: true });
  });
}
const rail = () => $('rail').offsetWidth;
grip($('grip-side'), 'side-w', e => e.clientX - rail(), 180, () => innerWidth * 0.45);
grip($('grip-panel'), 'panel-w', e => innerWidth - e.clientX, 200, () => innerWidth * 0.55);
grip($('aux-bar'), 'aux-h', e => $('work').getBoundingClientRect().bottom - e.clientY - 14, 60, () => $('work').offsetHeight - 120, 'button');

$('search').addEventListener('input', e => { st.filter = e.target.value; drawSide(); });
$('search').addEventListener('keydown', e => {
  if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  const first = sideGroups()[0]?.spaces[0];
  e.target.value = st.filter = '';
  drawSide();
  if (e.key === 'Enter' && first) selectSpace(first.id); else main.focus();
});

// 파일을 끌어다 놓으면 경로를 넣는다.
window.__TAURI__.event.listen('tauri://drag-drop', e => {
  const text = (e.payload.paths || []).map(p => (/\s/.test(p) ? `"${p}"` : p)).join(' ');
  if (text) (document.activeElement === aux.area ? aux : main).on.paste(text + ' ');
});
addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea, .text, .code, .md')) e.preventDefault(); });
matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { for (const t of [main, aux]) { t.measure(); t.redraw(); } layout(); });
setInterval(() => { if (!document.hidden) { drawSide(); drawPage(); if (st.view === 'sessions') drawPanel(); } }, 20000);
document.documentElement.classList.toggle('mac', MAC);

$('panel-body').addEventListener('contextmenu', e => { if (st.view === 'files' && space()?.path && !e.target.closest('.f')) fileMenu(e, null); });
addEventListener('focus', () => checkDoc());
win.onCloseRequested(async e => {
  const lost = Object.values(st.docs).flat().filter(d => d.kind === 'file' && unsaved(d)).map(d => d.title);
  if (lost.length && !await ask('저장하지 않은 파일이 있습니다', `${lost.join(', ')}\n\n고친 내용을 버리고 창을 닫을까요? 에이전트는 계속 실행됩니다.`, '버리고 닫기', true)) e.preventDefault();
});

Object.assign(H, load('history', {}));
if (st.view === 'sessions' && st.panelOpen) loadSessions();
refresh();
connect();
main.focus();
