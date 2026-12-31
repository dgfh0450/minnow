// 화면. 상태는 모두 데몬에 있고, 여기에는 무엇을 보고 있는지만 둔다.
const { invoke, Channel } = window.__TAURI__.core;
const win = window.__TAURI__.window.getCurrentWindow();
/** index.html에 있는 요소. */
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const app = $('app');

/** 빈 것을 뺀 자식들. */
const solid = (kids: Kids) => kids.flat().filter(k => k !== null && k !== undefined && k !== false && k !== '' && k !== 0).map(k => (k instanceof Node ? k : String(k)));

/** h('div.a.b', {속성}, 자식...) — 글자는 항상 textContent로 들어간다. */
function h<S extends string>(spec: S, attrs: NoInfer<Attrs<Made<S>>> = {}, ...kids: Kids): Made<S> {
  const [tag = '', ...cls] = spec.split('.');
  const el = document.createElement(tag);
  if (cls.length) el.className = cls.join(' ');
  if (el instanceof HTMLButtonElement) el.type = 'button';
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el && k !== 'list') Reflect.set(el, k, v);
    else if (v !== undefined && (v as unknown) !== false) el.setAttribute(k, String(v));
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false).map(k => (k instanceof Node ? k : String(k))));
  return el as Made<S>;
}

const ICONS = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  tree: 'M4 5h9M10 12h10M10 19h10M6 5v14h1M6 12h1',
  list: 'M4 6h16M4 12h16M4 18h16', bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0',
  board: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M10.200 3h3.600l.5 2.700 1.900 1.100 2.600-.9 1.800 3.100-2.100 1.800v2.200l2.100 1.800-1.800 3.100-2.600-.9-1.900 1.100-.5 2.700h-3.600l-.5-2.700-1.900-1.100-2.600.9-1.800-3.100 2.100-1.800v-2.200L3.400 9l1.800-3.100 2.600.9 1.900-1.100z',
  help: 'M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7M12 17h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', side: 'M4 5h16v14H4zM9 5v14', panel: 'M4 5h16v14H4zM15 5v14',
  files: 'M8 3h7l4 4v10H8zM8 7H5v14h10v-4', branch: 'M7 5v14M7 5a1 1 0 1 0 0-.01M7 19a1 1 0 1 0 0 .01M17 7a1 1 0 1 0 0-.01M17 8c0 5-10 3-10 8',
  refresh: 'M20 11a8 8 0 0 0-14.5-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 4L20 15M20 20v-5h-5',
  right: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6', file: 'M7 3h7l4 4v14H7zM14 3v4h4', folder: 'M3 6h6l2 2h10v11H3z',
  claude: 'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4', codex: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM8.500 9.500l3 2.500-3 2.500M13 15h3', antigravity: 'M4 20C8.500 20 9 4 12 4s3.500 16 8 16M8.500 13.500h7', shell: 'M5 7l5 5-5 5M12 18h7',
  history: 'M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2', sliders: 'M4 6h8M17 6h3M4 12h3M12 12h8M4 18h10M19 18h1M14.5 4v4M9.5 10v4M16.5 16v4',
  issue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11.5a.5.5 0 1 0 0 1 .5.5 0 0 0 0-1', pull: 'M6 8v13M6 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 16V9a3 3 0 0 0-3-3h-3M14 3.5L11.5 6 14 8.5M18 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  github: 'M9 19c-4 1.300-4-2-6-2.5M15 21v-3.5c0-1 .1-1.400-.5-2 2.800-.3 5.500-1.400 5.500-6a4.600 4.600 0 0 0-1.300-3.200 4.200 4.200 0 0 0-.1-3.200s-1.100-.3-3.5 1.300a12 12 0 0 0-6.200 0C6.500 2.800 5.400 3.100 5.400 3.100a4.200 4.200 0 0 0-.1 3.200A4.600 4.600 0 0 0 4 9.500c0 4.600 2.700 5.700 5.500 6-.6.6-.6 1.200-.5 2V21',
  spark: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16v5M16.500 18.500h5', pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01', minus: 'M5 12h14',
  tasks: 'M4 6l1.500 1.500L8 5M4 12.500l1.500 1.500L8 11.500M4 19l1.500 1.500L8 18M12 6.500h8M12 13h8M12 19.500h8', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.500 4.500',
  newfile: 'M13 21H6V3h7l5 5v4M13 3v5h5M18 15v6M15 18h6', newfolder: 'M11 19H3V6h6l2 2h10v4M18 14v6M15 17h6', collapse: 'M8 4h12v12M4 8h12v12H4zM7 14h6',
  'fold-all': 'M7 4l5 5 5-5M7 20l5-5 5 5', 'unfold-all': 'M7 9l5-5 5 5M7 15l5 5 5-5',
  mute: 'M6 10a6 6 0 0 1 9-5M18 10c0 5 2 6 2 6H8M4 16h1M10 20h4M4 4l16 16',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  filter: 'M4 5h16l-6 8v5l-4 2v-7z', arrow: 'M5 12h14M13 6l6 6-6 6', check: 'M5 12.500l4.500 4.500L19 7.500',
  graph: 'M6 7v10M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 10c0 5-11 2-11 7', tag: 'M4 4h8l8 8-8 8-8-8zM8.500 8.500h.01', up: 'M6 15l6-6 6 6',
  chat: 'M4 5h16v11H11l-4 4v-4H4z', unread: 'M4 5h10M4 5v11h3v4l4-4h9v-5M19 4.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3', layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5', left: 'M15 6l-6 6 6 6',
  stop: 'M7 7h10v10H7z', coffee: 'M4 9h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 10h2a2 2 0 0 1 0 5h-2M8 3v3M12 3v3', plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  'folder-plus': 'M3 6h6l2 2h10v11H3zM12 11v5M9.500 13.500h5',
  broom: 'M14 4l-3 8M8 12h7l2 8H5zM9 16v4M13 16v4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  min: 'M5 12h14', max: 'M6 6h12v12H6z', fold: 'M6 9l6 6 6-6',
};
type IconName = keyof typeof ICONS;
function icon(name: IconName) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
const iconButton = (name: IconName, label: string, onclick: (e: On<PointerEvent, HTMLButtonElement>) => unknown, cls = '') =>
  h(`button.icon${cls}`, { title: label, 'aria-label': label, onclick: e => { e.stopPropagation(); onclick(e); } }, icon(name));

const LABEL: Record<Status, string> = {
  preparing: tr('준비 중'), waiting: tr('순서 대기'), starting: tr('시작 중'), running: tr('실행 중'), working: tr('작업 중'), idle: tr('대기 중'),
  needs_approval: tr('확인 필요'), sleeping: tr('자는 중'), exited: tr('종료됨'), failed: tr('실패'),
};
// 여러 탭 중 사용자가 먼저 알아야 할 순서.
const URGENT: Status[] = ['needs_approval', 'failed', 'working', 'preparing', 'waiting', 'starting', 'idle', 'sleeping', 'running', 'exited'];
const live = (a: {status: Status}) => a.status !== 'exited' && a.status !== 'failed';

function ago(since: number) {
  const s = Math.max(0, Date.now() - since) / 1000;
  return s < 60 ? tr('지금') : s < 3600 ? tr`${Math.floor(s / 60)}분` : s < 86400 ? tr`${Math.floor(s / 3600)}시간` : tr`${Math.floor(s / 86400)}일`;
}

const st: State = {
  spaces: [], agents: [], inbox: 0, filter: '',
  space: load<string | null>('space', null),
  tabs: load<Record<string, string | undefined>>('tabs', {}),        // worktree마다 마지막으로 본 탭. 에이전트 id 또는 연 문서의 id
  docs: {},                      // worktree마다 연 파일과 diff: [{id, kind, title, pinned, ...}]
  board: false,
  projects: [], proposals: [],
  side: load<'spaces' | 'activity'>('side', 'spaces'),  // 왼쪽 패널: spaces 또는 activity
  want: null,                    // 방금 만들어 곧 나타날 탭
  wantRoot: null,                // 방금 추가해 곧 열 프로젝트
  sideOpen: load('sideOpen', true), panelOpen: load('panelOpen', true), auxOpen: load('auxOpen', true),
  view: load<PanelView>('view', 'files'),
  shared: [], open: new Set(), rows: [], changes: null, changesError: null, panelSpace: null, picked: null,
};
const space = () => st.spaces.find(x => x.id === st.space);
/** 탭에 단 색과 고정: {id: {color, pin}}. 이 창에만 저장한다. */
let tabMarks = load<Record<string, TabMark>>('tabMarks', {});
const markTab = (id: string, change: TabMark) => {
  tabMarks = { ...tabMarks, [id]: { ...tabMarks[id], ...change } };
  tabMarks = Object.fromEntries(entries(tabMarks).filter(([k, v]) => agent(k) && (v.color || v.pin || v.all)));
  store('tabMarks', tabMarks);
  refresh();
};
/** 모든 worktree에서 보이게 고정했는지. */
const everywhere = (t: StripTab) => ('kind' in t ? t.kind === 'file' && st.shared.includes(t) : !!tabMarks[t.id]?.all);
const pinned = (t: StripTab) => everywhere(t) || ('kind' in t ? !!t.fixed : !!tabMarks[t.id]?.pin);
const TAB_COLORS = { blue: tr('파랑'), purple: tr('보라'), pink: tr('분홍'), red: tr('빨강'), orange: tr('주황'), yellow: tr('노랑'), green: tr('초록'), teal: tr('청록'), gray: tr('회색') };
const tabsOf = (id: string | null) => st.agents.filter(a => a.space === id && a.tab !== 'aux');
/** 위쪽 탭 줄에 나오는 에이전트. 다른 worktree에서 모든 곳에 고정한 것도 들어간다. */
const barOf = (id: string | null) => st.agents.filter(a => a.tab !== 'aux' && (a.space === id || everywhere(a)));
/** 위쪽 탭 줄의 순서. 모든 곳에 고정한 것, 여기에 고정한 것, 나머지 순이다. */
const stripOf = (id: string | null) => { const rank = (t: StripTab) => (everywhere(t) ? 2 : pinned(t) ? 1 : 0); return [...barOf(id), ...docsOf(id)].sort((a, b) => rank(b) - rank(a)); };
const auxOf = (id: string | null) => st.agents.find(a => a.space === id && a.tab === 'aux');
const agent = (id: string | null | undefined) => st.agents.find(a => a.id === id);
const docsOf = (id: string | null) => [...st.shared, ...(st.docs[id!] || [])];
/** 이 worktree에서 저장하지 않은 파일. 모든 곳에 고정한 것 중 이 폴더에 있는 것도 센다. */
const lostIn = (id: string) => { const root = st.spaces.find(x => x.id === id)?.path; return [...(st.docs[id] || []), ...st.shared.filter(d => root && under(d.path, root))].filter(d => d.kind === 'file' && unsaved(d)).map(d => d.title); };
/** 지금 보고 있는 파일이나 diff. */
const doc = () => docsOf(st.space).find(d => d.id === st.tabs[st.space!]);
const showsDoc = () => !!doc();
const unsaved = (d: Doc) => (d.kind === 'file' ? Editor.dirty(d) : d.notes.size > 0);
function currentTab() {
  const list = barOf(st.space);
  return list.find(a => a.id === st.tabs[st.space!]) || list.find(a => a.id === st.lastTab?.[st.space!]) || tabsOf(st.space)[0];
}
const projectKey = (x: Space) => x.root || x.path;
const project = (x: Space) => projectKey(x).split(/[\\/]/).filter(Boolean).pop() || tr('준비 중');

// ── 데몬 ───────────────────────────────────────────────

let toastTimer: number | undefined;
function toast(text: string, bad = false) {
  const t = $('toast');
  t.textContent = text;
  t.className = bad ? 'bad' : '';
  t.hidden = !text;
  // 열려 있는 대화 상자에 가려지지 않게 맨 위로 올린다.
  if (t.matches(':popover-open')) t.hidePopover();
  if (text) t.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; if (t.matches(':popover-open')) t.hidePopover(); }, bad ? 8000 : 3000);
}
const fail = (e: unknown) => { toast(String(e), true); };

// 앞 요청이 끝난 뒤 다음을 보내 키 순서를 지킨다.
let queue: Promise<unknown> = Promise.resolve();
/** 인자가 없는 요청은 이름만 준다. */
type Extra<K extends OpName> = {} extends OpArgs<K> ? [args?: OpArgs<K>] : [args: OpArgs<K>];
function send<K extends OpName>(op: K, ...[args]: Extra<K>): Promise<Answer<K>> {
  const r = queue.then(() => invoke('call', { op: { op, ...args } as unknown as Op }) as Promise<Answer<K>>);
  queue = r.catch(() => {});
  return r;
}
/** 실패하면 알리고 undefined를 준다. */
const act = <K extends OpName>(op: K, ...args: Extra<K>): Promise<Answer<K> | undefined> => send(op, ...args).catch(e => { fail(e); return undefined; });
const slow = <K extends OpName>(op: K, ...[args]: Extra<K>) => invoke('call_slow', { op: { op, ...args } as unknown as Op }) as Promise<Answer<K>>;
const NEW: NewAgent = { cwd: '', tab: 'claude', space: null, worktree: false, issue: null, branch: null, base: null, name: null, task: null,
  model: null, permission_mode: null, mcp: null, plugins: null, worker: false, pr: null, resume: null, memo: null, skip_setup: false, gui: true, agent: null };

function connect() {
  const out = new Channel<Snapshot | { lost: string }>();
  let fresh = true;
  out.onmessage = s => {
    if ('lost' in s) {
      toast(tr`데몬과 연결이 끊겼습니다. 다시 연결합니다.\n${s.lost}`, true);
      setTimeout(connect, 1500);
      return;
    }
    snapshot(s);
    if (fresh) { fresh = false; daemonReady(s); }
    if (st.old) updateDaemon();
  };
  [focused, sized] = [null, '']; // 새로 뜬 데몬은 볼 탭과 크기를 모른다.
  tellTheme();
  invoke('watch', { out });
  layout();
}

/** 데몬의 터미널에 밝기를 알린다. Claude의 테마가 auto면 실행 중에도 따라 바뀐다. 옛 데몬은 모르는 요청이라 무시한다. */
const tellTheme = () => send('theme', { light: isLight() }).catch(() => {});
function applyTheme() {
  paintTheme();
  TC = isLight() ? LIGHT_TERM : DARK_TERM;
  main.redraw();
  aux.redraw();
  Editor.theme();
  win.setBackgroundColor(isLight() ? '#f5f5f5' : '#2a2a2a').catch(() => {});
  drawn.delete($('doc')); // 미리보기의 Mermaid 그림도 새 색으로 그린다.
  refresh();
  tellTheme();
}
osLight.addEventListener('change', () => { if (pickedTheme() === 'system') applyTheme(); });
if (isLight()) win.setBackgroundColor('#f5f5f5').catch(() => {});

// 데스크톱 알림. 무엇을 언제 알릴지는 app/src/notify.rs가 정한다.
const NOTIFY: NotifySettings = { on: true, ask: true, done: true, sound: true };
const setNotify = () => invoke('notify_set', { set: { ...NOTIFY, ...load<Partial<NotifySettings>>('notify', {}) }, muted: load<string[]>('muted', []) }).catch(fail);
setNotify();
window.__TAURI__.event.listen('notice', ({ payload: id }) => {
  const a = agent(id);
  if (a) selectSpace(a.space, id); else if (id === 'inbox') document.querySelector('dialog') || openActivity();
});

let myVersion: string | null = null;
const versionKnown = window.__TAURI__.app.getVersion().then(v => { myVersion = v; });
/** a가 b보다 앞선 버전인지. */
const older = (a: string | undefined, b: string | null) => { const [x, y] = [a, b].map(v => String(v).split('.').map(Number)) as [number[], number[]], i = x.findIndex((n, i) => n !== y[i]); return i >= 0 && x[i]! < y[i]!; };
/** 창만 새 버전이면 새 기능이 조용히 빠지므로 알리고, 사용자가 고르면 다시 켠다. */
const running = () => st.agents.filter(a => live(a) && a.status !== 'sleeping');
/** 연결될 때마다 부른다. 데몬이 바뀌면 에이전트 목록도 달라진다. */
async function daemonReady(s: Snapshot) {
  await versionKnown;
  if (s.version === myVersion && sessionStorage.reopen) { delete sessionStorage.reopen; recover(true); }
  loadAgents(true);
}
async function swapDaemon() {
  st.swapWhenIdle = false;
  sessionStorage.swapped = myVersion; // 바꿔도 버전이 다르면 되풀이하지 않는다.
  sessionStorage.reopen = '1';
  if (await act('shutdown', { force: true }) === undefined) delete sessionStorage.reopen;
}
/** 창이 데몬보다 새 버전이다. 잃을 것이 없으면 바로 바꾸고, 아니면 한 번 묻는다. */
function updateDaemon() {
  if (sessionStorage.swapped === myVersion || st.swapping || !older(st.version, myVersion)) return;
  if (!running().length) { st.swapping = true; toast(tr('데몬을 새 버전으로 바꾸고 있습니다')); swapDaemon().finally(() => { st.swapping = false; }); return; }
  if (st.swapWhenIdle) { if (settled()) swapDaemon(); return; }
  if (sessionStorage.swapAsked !== myVersion && !document.querySelector('dialog')) { sessionStorage.swapAsked = myVersion; restartDaemon(); }
}
/** 모든 에이전트가 답을 마치고 잠시 지났는지. */
const settled = () => running().filter(a => a.tab === 'claude').every(a => a.status === 'idle' && !a.queued && Date.now() - a.since > 10000);
function restartDaemon() {
  const busy = running(), names = busy.map(a => `${nameOf(a)} (${LABEL[a.status]})`).join('\n'), works = busy.some(a => a.tab === 'claude' && a.status !== 'idle');
  const wait = works && h('button.btn', { type: 'button', onclick: () => { st.swapWhenIdle = true; d.close(); refresh(); } }, tr('일이 끝나면 바꾸기'));
  const d = dialog(tr('데몬을 새 버전으로 바꿀까요?'), h('p.pre', {}, busy.length ? tr`${names}\n\n에이전트는 끝냈다가 바로 이어서 엽니다. 입력칸에 쓰던 글과 하던 일, 터미널에서 실행 중인 명령은 중단됩니다.` : tr('실행 중인 탭이 없습니다.')),
    { ok: tr('지금 바꾸기'), cancel: tr('나중에'), danger: works, extra: wait, submit: () => { swapDaemon(); } });
}
setInterval(() => { if (st.old && st.swapWhenIdle) updateDaemon(); }, 3000);

const seen = new Map<string, Status>();
let docAt = 0;
let inited = false;
function snapshot(s: Snapshot) {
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
  st.version = s.version;
  st.old = !!myVersion && s.version !== myVersion;
  st.awake = s.awake;
  st.projects = s.projects || [];
  st.proposals = s.proposals || [];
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
  const home = st.wantRoot && homeSpace(st.wantRoot);
  if (home) { st.wantRoot = null; st.space = home.id; st.board = false; act('visit', { space: home.id }); }
  if (!space()) st.space = (st.spaces.find(x => !hiddenBy(x)) || st.spaces[0])?.id ?? null;
  adoptLoose();
  const [m, x] = focused || [];
  if (s.screen?.agent === m || !m) main.show(s.screen?.frame ?? null, m);
  if (s.aux?.agent === x || !x) aux.show(s.aux?.frame ?? null, x);
  finders.forEach(f => f.changed());
  st.screen = !!s.screen;
  refresh();
  activityChanged(s.rev);
  if (!U.data && !U.error) measure();
  // 지워진 worktree의 문서는 함께 치운다.
  for (const id of Object.keys(st.docs)) if (!st.spaces.some(x => x.id === id)) { st.docs[id]?.forEach(d => d.kind === 'file' && Editor.close(d)); delete st.docs[id]; }
  readPanel(moved);
  if (moved && st.view === 'sessions' && st.panelOpen) loadSessions();
  if (moved || Date.now() - docAt > 3000) { docAt = Date.now(); checkDoc(); }
}

// ── 터미널 ─────────────────────────────────────────────

/** 터미널에 나온 이름이 가리키는 파일. 잠깐만 기억한다. */
const places = new Map<string, { path: string | null; at: number }>();
function makeTerm(box: string, id: () => string | null | undefined) {
  return new Term($(box), {
    input(data) {
      const a = agent(id());
      if (!a || !live(a)) return;
      if (a.status === 'sleeping') { if (data === '\r') act('resume', { agent: a.id }); return; }
      act('input', { agent: a.id, data });
    },
    paste(text) { const a = agent(id()); if (a && live(a)) act('paste', { agent: a.id, text }); },
    scroll(delta) { const agent = id(); if (agent) act('scroll', { agent, delta }); },
    image: (n: number) => invoke('call', { op: { op: 'image', agent: id()!, id: n } }) as Promise<Answers['image']>,
    focus() {},
    async find(names) {
      const bases = [agent(id())?.cwd, space()?.path].filter(p => !!p) as string[], key = JSON.stringify([bases, names]), old = places.get(key);
      if (old && Date.now() - old.at < 10000) return old.path;
      const path = await invoke('resolve_path', { bases, names }).catch(() => null);
      if (places.size > 500) places.clear();
      places.set(key, { path, at: Date.now() });
      return path;
    },
    open: (l: TermLink) => (l.url ? openWeb(l.url) : openFile(l.path!, { at: l.at })),
  });
}
let focused: [main: string | null, aux: string | null] | null = null, sized = '';
const main = makeTerm('main', () => focused?.[0]);
const aux = makeTerm('aux', () => focused?.[1]);
const finders = [new Finder(main, () => focused?.[0]), new Finder(aux, () => focused?.[1])];
/** 덮고 있는 화면에서 찾는다. 설정과 작업 화면은 자기 검색 칸으로 간다. */
const findOnPage = () => (st.board ? document.querySelector<HTMLInputElement>('#settings:not([hidden]) .find, #doc:not([hidden]) input.find')?.focus() : PageFind.open());
/** 포커스가 있는 터미널에서, 파일을 보고 있으면 편집기에서 찾는다. */
function findHere() {
  const low = $('aux').contains(document.activeElement);
  if (!low && !$('doc').hidden) return Editor.doc && inEditor(doc()) ? (Editor.active()?.focus(), Editor.active()?.getAction('actions.find')?.run()) : findOnPage();
  finders[low ? 1 : 0]?.open();
}

/** 볼 탭과 크기가 바뀌었으면 데몬에 알린다. */
function layout() {
  const a = currentTab(), x = st.auxOpen ? auxOf(st.space) : null;
  $('aux').hidden = !x;
  $('aux-bar').hidden = !auxOf(st.space);
  const next: [string | null, string | null] = [a?.id ?? null, x?.id ?? null];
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

/** worktree가 하나도 없을 때 연 파일을 처음 여는 worktree로 옮긴다. */
function adoptLoose() {
  const loose = st.docs['null'];
  if (!st.space || !loose) return;
  delete st.docs['null'];
  delete st.tabs['null'];
  (st.docs[st.space] ||= []).push(...loose);
}
function selectSpace(id: string, tab?: string) {
  // 읽지 않음으로 남겨 둔 것도 열면 읽은 것이다.
  for (const a of tabsOf(id)) if (marks[a.id]?.at === a.since && marks[a.id]?.read === false) mark(a.id, { read: true });
  st.space = id;
  adoptLoose();
  st.board = false;
  if (tab) st.tabs[id] = tab;
  act('visit', { space: id });
  refresh();
  readPanel(false);
  if (!showsDoc()) main.focus();
}
function selectTab(id: string) {
  if (agent(id)) (st.lastTab ||= {})[st.space!] = id;
  st.tabs[st.space!] = id;
  if (st.space) selectSpace(st.space); else { st.board = false; refresh(); }
  checkDoc();
}
function step<T>(list: T[], now: T, by: number, go: (x: T) => unknown) {
  if (list.length) go(list[(Math.max(0, list.indexOf(now)) + by + list.length) % list.length] as T);
}
async function openTab(tab: Tab, cwd = '', cli: Cli | null = null, model: string | null = null) {
  if (!st.space) return newWork();
  const v = await act('new', { ...NEW, space: st.space, tab, cwd, agent: tab === 'claude' ? cli || mainCli() : null, model });
  if (!v) return;
  if (tab === 'aux') { st.auxOpen = true; store('auxOpen', true); setTimeout(() => aux.focus(), 300); } else st.want = v.id;
}
function showAux() { st.auxOpen = true; store('auxOpen', true); refresh(); setTimeout(() => aux.focus(), 50); }
function toggleAux() {
  if (!st.space) return;
  if (!auxOf(st.space)) { openTab('aux'); return; }
  st.auxOpen = !st.auxOpen;
  store('auxOpen', st.auxOpen);
  refresh();
  (st.auxOpen ? aux : main).focus();
}
async function closeTab(a: AgentInfo | undefined, sure = false) {
  if (!a) return;
  if (live(a)) {
    if (!sure && !await ask(tr`"${nameOf(a)}"을(를) 닫을까요?`, a.tab === 'claude' ? tr`실행 중인 ${cliName(a)}를 끝냅니다. 대화 기록은 남습니다.` : tr('실행 중인 명령도 함께 끝납니다.'), tr('닫기'), true, 'tab')) return;
    if (await act('stop', { agent: a.id }) === undefined) return;
    // 끝난 뒤에야 목록에서 지울 수 있다.
    for (let i = 0; i < 50; i++) {
      const now = agent(a.id);
      if (!now || !live(now)) break;
      await new Promise(r => setTimeout(r, 100));
    }
  }
  act('forget', { agent: a.id });
}
// ── 모든 곳에 고정한 파일 ──────────────────────────────

const storeShared = () => store('shared', st.shared.map(d => ({ path: d.path, preview: d.preview, sheetAt: d.sheetAt })));
/** 모든 worktree의 탭 줄에 보이게 하거나, 지금 worktree의 탭으로 되돌린다. */
function shareDoc(d: FileDoc, on: boolean) {
  if (on) {
    const same = Object.values(st.docs).flatMap(list => list.filter((x): x is FileDoc => x !== d && x.id === d.id).map(x => ({ x, list })));
    if (same.some(s => unsaved(s.x))) return toast(tr('다른 worktree에서 연 같은 파일에 저장하지 않은 내용이 있습니다'), true);
    for (const { x, list } of same) { list.splice(list.indexOf(x), 1); Editor.close(x); }
    const own = st.docs[st.space!] || [];
    if (own.includes(d)) own.splice(own.indexOf(d), 1);
    st.shared.push(d);
  } else {
    st.shared.splice(st.shared.indexOf(d), 1);
    (st.docs[st.space!] ||= []).push(d);
  }
  Object.assign(d, { pinned: true, fixed: false });
  storeShared();
  refresh();
}
/** 창을 다시 열었을 때는 탭만 두고, 처음 볼 때 읽는다. */
async function wakeDoc(d: FileDoc) {
  if (d.show !== 'idle') return;
  d.show = 'loading';
  Object.assign(d, await readDoc(d.path));
  if (!d.closed) refresh();
}
async function closeDoc(d = doc(), id = st.space) {
  if (!d) return true;
  if (unsaved(d)) {
    const [title, text] = d.kind === 'file' ? [tr('저장하지 않은 내용이 있습니다'), tr`${d.title}의 고친 내용을 버리고 닫을까요?`]
      : [tr('보내지 않은 메모가 있습니다'), tr`메모 ${d.notes.size}개를 버리고 닫을까요?`];
    if (!await ask(title, text, tr('버리고 닫기'), true)) return false;
  }
  dropDoc(d, id);
  return true;
}
function dropDoc(d: Doc, id: string | null) {
  const all = d.kind === 'file' && st.shared.includes(d), list: Doc[] = all ? st.shared : st.docs[id!] || [], at = list.indexOf(d);
  if (at < 0) return;
  list.splice(at, 1);
  if (all) { storeShared(); id = st.space; }
  if (d.kind === 'file') Editor.close(d);
  if (st.tabs[id!] === d.id) st.tabs[id!] = (list[at] || list[at - 1])?.id ?? st.lastTab?.[id!];
  refresh();
  if (!showsDoc()) main.focus();
}

// ── 그리기 ─────────────────────────────────────────────

/** 내용이 바뀐 곳만 다시 만든다. 누르는 중에 버튼이 사라지지 않게 한다. */
const drawn = new WeakMap<Element, string>();
function part(el: Element, key: unknown, build: () => Kids) {
  const k = JSON.stringify(key);
  if (drawn.get(el) === k) return;
  drawn.set(el, k);
  const top = el.scrollTop;
  el.replaceChildren(...solid(build()));
  el.scrollTop = top;
}

function refresh() {
  store('space', st.space);
  store('tabs', st.tabs);
  app.classList.toggle('no-side', !st.sideOpen);
  app.classList.toggle('no-panel', !st.panelOpen);
  const set = st.board === 'settings';
  if (st.board !== 'cleanup') leaveCleanup();
  $('settings').hidden = !set;
  for (const el of app.children as HTMLCollectionOf<HTMLElement>) if (el.id !== 'settings' && el.id !== 'window-buttons') el.inert = set;
  drawChrome();
  drawSide();
  drawTabs();
  layout();
  drawCenter();
  drawPanel();
  drawStatus();
}

const kind = (a: TabFace) => h(`span.kind.${a.tab === 'claude' ? cliOf(a) : 'shell'}`, { title: `${a.name}: ${LABEL[a.status]}` },
  icon(a.tab === 'claude' ? cliOf(a) : 'shell'), h(`span.dot.${a.status}`));
const urgent = <T extends { status: Status }>(list: readonly T[]): T | undefined => [...list].sort((a, b) => URGENT.indexOf(a.status) - URGENT.indexOf(b.status))[0];

function drawChrome() {
  part($('head-left'), 0, () => [iconButton('side', tr`왼쪽 목록 (${keyName('B')})`, toggleSide), logo(), h('b', {}, 'minnow')]);
  const news = unreadCount();
  part($('rail'), [st.board, st.side, st.sideOpen, news], () => {
    const at = (which: State['side']) => (!st.board && st.sideOpen && st.side === which ? '.on' : '');
    const bell = iconButton('bell', tr`활동 (${keyName('I')})${news ? tr` · 읽지 않음 ${news}개` : ''}`, () => showSide('activity'), st.sideOpen && st.side === 'activity' ? '.on' : '');
    if (news) bell.append(h('span.news'));
    return [
      iconButton('list', tr('워크스페이스'), () => showSide('spaces'), at('spaces')),
      iconButton('board', tr`대시보드 (${keyName('O')})`, toggleBoard, st.board === 'board' || st.board === 'cleanup' ? '.on' : ''),
      iconButton('tasks', tr`작업: GitHub 이슈와 PR (${keyName('G')})`, toggleTasks, st.board === 'tasks' ? '.on' : ''), bell,
      h('span.gap'), iconButton('help', tr('단축키'), help), iconButton('gear', tr`설정 (${MAC ? '⌘,' : 'Ctrl+,'})`, settings),
    ];
  });
  part($('window-buttons'), [st.panelOpen, st.board === 'settings'], () => [
    st.board !== 'settings' && iconButton('panel', tr`오른쪽 패널 (${keyName('L')})`, togglePanel, st.panelOpen ? '.on' : ''),
    ...(MAC ? [] : [
      h('button', { title: tr('최소화'), onclick: () => win.minimize() }, icon('min')),
      h('button', { title: tr('최대화'), onclick: () => win.toggleMaximize() }, icon('max')),
      h('button.close', { title: tr('닫기 (에이전트는 계속 실행)'), onclick: () => win.close() }, icon('x')),
    ]),
  ]);
}

let tabSeen: string | null | undefined = null;
/** 파일이 들어 있는 worktree. */
const homeOf = (path: string) => st.spaces.filter(x => x.path && under(path, x.path)).sort((a, b) => b.path.length - a.path.length)[0];
function drawTabs() {
  const chosen = doc()?.id ?? currentTab()?.id;
  // 다른 worktree의 것이면 어디 것인지 작게 적는다.
  const from = (x: Space | undefined) => (x && x.id !== st.space ? x.title : '');
  const docs = docsOf(st.space).map(d => ({ all: everywhere(d), from: d.kind === 'file' && everywhere(d) ? from(homeOf(d.path)) : '', id: d.id, kind: d.kind, title: d.title, path: d.kind === 'file' ? d.path : undefined, pinned: d.pinned, fixed: d.fixed, dirty: d.kind === 'file' && unsaved(d) }));
  const list = barOf(st.space).map(a => ({ all: everywhere(a), from: from(st.spaces.find(x => x.id === a.space)), id: a.id, name: nameOf(a), title: a.title, named: a.named, tab: a.tab, cli: a.cli, status: a.status, queued: a.queued, color: tabMarks[a.id]?.color, fixed: pinned(a) }));
  part($('tabs'), [list, docs, chosen, st.board, !!st.space], () => {
    if (st.board) return [h('div.tab.on', {}, h('span.title', {}, st.board === 'tasks' ? tr('작업') : st.board === 'cleanup' ? tr('worktree 정리') : tr('대시보드')), iconButton('x', tr('닫기'), () => { if (st.board) showPage(st.board); }, '.small'))];
    if (!st.space && !docs.length) return [];
    const unpin = (go: () => unknown, all?: boolean) => (all ? iconButton('globe', tr('모든 곳에 고정됨 (누르면 해제)'), go, '.small.pin') : iconButton('pin', tr('이 worktree에 고정됨 (누르면 해제)'), go, '.small.pin')), order = stripOf(st.space).map(t => t.id);
    const middle = (go: () => unknown) => ({ onauxclick: (e: { button: number }) => { if (e.button === 1) go(); } });
    // 제목은 다 못 보일 수 있어 이름 전체를 도움말로 보여 준다.
    const old = $('tabs').querySelector<HTMLElement>('.strip:not(.all)'), left = old?.dataset.of === (st.space ?? '') ? old.scrollLeft : 0;
    const all = new Set([...list, ...docs].filter(t => t.all).map(t => t.id)), slots = [
      ...list.map(a => h(`button.tab${a.id === chosen ? '.on' : ''}`,
        { onclick: () => selectTab(a.id), oncontextmenu: e => tabMenu(e, a.id), title: `${a.name} (${a.id})`, 'data-id': a.id, ...middle(() => a.fixed || closeTab(agent(a.id))) },
        a.color && h('span.tab-color', { style: `background:var(--tab-${a.color})` }),
        kind(a), h('span.title', {}, a.name), a.from && h('small.from', { title: tr`${a.from}의 탭` }, a.from), a.queued > 0 && h('span.mail', { title: tr('전달을 기다리는 메시지') }, `✉${a.queued}`),
        a.fixed ? unpin(() => markTab(a.id, a.all ? { all: false } : { pin: false }), a.all) : iconButton('x', tr('탭 닫기'), () => closeTab(agent(a.id)), '.small'))),
      ...docs.map(d => {
        const real = () => docsOf(st.space).find(x => x.id === d.id), shut = () => closeDoc(real());
        return h(`button.tab${d.pinned ? '' : '.preview'}${d.dirty ? '.dirty' : ''}${d.id === chosen ? '.on' : ''}`,
          { title: d.path || d.title, onclick: () => selectTab(d.id), ondblclick: () => { const r = real(); if (r) r.pinned = true; refresh(); }, oncontextmenu: e => { const r = real(); if (r) docMenu(e, r); }, 'data-id': d.id, ...middle(() => d.fixed || d.all || shut()) },
          d.kind === 'graph' ? icon('graph') : d.kind === 'diff' ? icon('branch') : fileIcon(d.title), h('span.title', {}, d.title), d.from && h('small.from', { title: tr`${d.from}의 파일` }, d.from), d.all ? unpin(() => { const r = real(); if (r?.kind === 'file') shareDoc(r, false); }, true) : d.fixed ? unpin(() => { const r = real(); if (r) r.fixed = false; refresh(); }) : iconButton('x', d.dirty ? tr('닫기 (저장 안 됨)') : tr('닫기'), shut, '.small'));
      }),
    ].sort((a, b) => order.indexOf(a.dataset.id!) - order.indexOf(b.dataset.id!)).map(t => h('div.slot', {}, t));
    const has = (s: HTMLElement) => all.has((s.firstElementChild as HTMLElement).dataset.id!), front = slots.filter(has), strip = h('div.strip', { 'data-of': st.space ?? '' }, slots.filter(s => !has(s)));
    const shared = front.length > 0 && h('div.strip.all', { role: 'group', 'aria-label': tr('모든 곳에 고정한 탭') }, front);
    // 넘치면 휠로 옆으로 넘긴다.
    for (const s of [strip, shared]) if (s) s.addEventListener('wheel', e => { if (s.scrollWidth > s.clientWidth && !e.shiftKey) { e.preventDefault(); s.scrollLeft += e.deltaY || e.deltaX; } }, { passive: false });
    queueMicrotask(() => { strip.scrollLeft = left; if (tabSeen !== chosen) $('tabs').querySelector<HTMLElement>('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); tabSeen = chosen; });
    return [shared, shared && h('i.tab-line'), strip,
      iconButton('plus', tr('새 탭'), e => menu(e, [
        ...agentItems(e, (k, m) => openTab('claude', '', k, m)), '-', [tr('터미널'), () => openTab('shell'), keyName('E')], [tr('파일 열기…'), browseFile],
        !auxOf(st.space) && [tr('보조 터미널'), () => openTab('aux'), keyName('J')], '-', [tr('에이전트 설정...'), agentSettings],
      ])),
    ];
  });
}

/** 이 Claude와 함께 돌고 있거나 실패한 셋업 스크립트 탭. */
const setupTab = (a: AgentInfo | undefined) => (a?.tab === 'claude' ? st.agents.find(t => t.setup && t.space === a.space) : undefined);
function drawCenter() {
  const a = currentTab(), x = space();
  // 화면이 없는 까닭과 다음에 할 일을 보여 준다.
  const blank = !a || !live(a) || a.status === 'sleeping' || a.status === 'preparing' || a.status === 'waiting';
  $('blank').hidden = !blank;
  if (blank) part($('blank'), [a && nameOf(a), a?.id, a?.status, a?.note, setupTab(a)?.id, a?.last_message, a?.resumable, x?.id, x?.title, st.projects.length, mainCli(), usable()], () => {
    if (!x && !st.projects.length) return [h('h2', {}, tr('아직 프로젝트가 없습니다')), h('p', {}, tr('내 PC의 폴더를 고르거나 외부 저장소를 복제해 시작하세요.')),
      h('div.row', {}, h('button.btn.go', { onclick: () => addProject().then(revealProject) }, tr('프로젝트 추가')), h('button.btn', { onclick: browseFile }, tr('파일 열기…')))];
    if (!x) return [h('h2', {}, tr('아직 작업이 없습니다')), h('p', {}, tr('프로젝트를 골라 지시를 적으면 worktree와 에이전트가 준비됩니다.')),
      h('button.btn.go', { onclick: () => newWork() }, tr('새 작업'))];
    if (!a) return [h('h2', {}, x.title), h('p', {}, x.path), h('div.row', {},
      usable().map((k, i) => h(`button.btn${k === mainCli() ? '.go' : ''}.with-icon`, { 'data-cli': k, onclick: () => openTab('claude', '', k) }, icon(k), tr`${CLIS[k].name} 열기`)), h('button.btn', { onclick: () => openTab('shell') }, tr('터미널 열기')))];
    const script = setupTab(a);
    return [h('h2', {}, `${nameOf(a)} · ${LABEL[a.status]}`), a.note && h('pre', {}, a.note), script && h('button.btn', { onclick: () => selectSpace(script.space, script.id) }, tr('셋업 스크립트 출력 보기')), a.last_message && h('pre', {}, a.last_message),
      (!live(a) || a.status === 'sleeping') && h('div.row', {},
        h('button.btn.go', { onclick: () => act('resume', { agent: a.id }) }, a.resumable ? tr('이어서 열기') : a.setup ? tr('다시 실행') : tr('다시 열기')),
        a.setup && h('button.btn', { onclick: () => openSettings(`project:${projectKey(st.spaces.find(s => s.id === a.space) || x)}`, 'project-setup') }, tr('스크립트 고치기')),
        !live(a) && h('button.btn', { onclick: () => act('forget', { agent: a.id }) }, tr('탭 지우기')))];
  });
  part($('aux-bar'), [st.auxOpen, auxOf(st.space)?.status], () => {
    const t = auxOf(st.space);
    if (!t) return [];
    return [icon('shell'), h('span', {}, tr`보조 터미널${live(t) ? '' : ` · ${LABEL[t.status]}`}`), h('span.fill'),
      !live(t) && h('button.btn', { onclick: () => act('resume', { agent: t.id }) }, tr('다시 열기')),
      iconButton(st.auxOpen ? 'fold' : 'right', tr`접기·펴기 (${keyName('J')})`, toggleAux, '.small'), iconButton('x', tr('닫기'), () => closeTab(t), '.small')];
  });
  $('doc').hidden = !st.board && !showsDoc();
  // 가려진 터미널로 글자가 들어가지 않게 한다.
  $('main').inert = !$('doc').hidden;
  $('aux').inert = !!st.board;
  // 보조 터미널은 가리지 않는다.
  const low = $('aux-bar').offsetHeight + $('aux').offsetHeight;
  $('blank').style.bottom = `${low}px`;
  $('doc').style.bottom = st.board ? '0' : `${low}px`;
  if (st.board) { Editor.want = null; Editor.leave(); return drawPage(); }
  if (!inEditor(doc())) { Editor.want = null; Editor.leave(); }
  const d = doc();
  if (d?.kind === 'file' && d.show === 'idle') wakeDoc(d);
  if (d) drawDoc(d);
}

function drawPage() { PageFind.changed(); if (st.board === 'settings') part($('doc'), ['settings'], () => []); else if (st.board === 'tasks') drawTasks(); else if (st.board === 'cleanup') drawCleanup(); else if (st.board) drawBoard(); }
// 대시보드에서 고른 묶기, 정렬, 필터. 왼쪽 목록의 것과 따로 기억한다.
interface BoardOpts { group: 'project' | 'space' | 'state' | 'none'; sort: 'smart' | 'recent' | 'name'; state: string; project: string }
const board: BoardOpts = { group: 'project', sort: 'smart', state: '', project: '', ...load<Partial<BoardOpts>>('boardOpts', {}) };
const setBoard = (change: Partial<BoardOpts>) => { Object.assign(board, change); store('boardOpts', board); drawBoard(); };
let boardOrder: string[] = [];
const BUSY: Status[] = ['working', 'preparing', 'starting', 'waiting'];
const stateOf = (a: AgentInfo) => (calls(a) ? 'call' : BUSY.includes(a.status) ? 'busy' : a.status === 'sleeping' || a.status === 'exited' ? 'off' : 'idle');
const BOARD_SORTS: Record<BoardOpts['sort'], (a: AgentInfo, b: AgentInfo) => number> = {
  name: (a, b) => nameOf(a).localeCompare(nameOf(b), LANG, { numeric: true }),
  recent: (a, b) => b.since - a.since,
  smart: (a, b) => Number(calls(b)) - Number(calls(a)) || b.since - a.since,
};
/** 에이전트와 터미널마다 카드 하나를 보인다. */
function drawBoard() {
  const homes = new Map(st.spaces.map(x => [x.id, x])), all = st.agents.flatMap(a => { const x = homes.get(a.space); return x ? [{ a, x }] : []; });
  const roots = [...new Set(st.spaces.map(projectKey))].sort((a, b) => folderName(a).localeCompare(folderName(b), LANG));
  if (board.project && !roots.includes(board.project)) board.project = ''; // 없어진 프로젝트
  const inside = all.filter(({ x }) => !board.project || projectKey(x) === board.project);
  const counts: Record<string, number> = Object.fromEntries(STATUS_GROUPS.map(([k]) => [k, inside.filter(({ a }) => stateOf(a) === k).length]));
  const tabs = inside.filter(({ a }) => !board.state || stateOf(a) === board.state).sort((p, q) => BOARD_SORTS[board.sort](p.a, q.a));
  // 누르려는 카드가 움직이지 않게, 마우스를 올려 둔 동안에는 순서를 지킨다.
  if ($('doc').querySelector<HTMLElement>('.tile:hover') && tabs.every(({ a }) => boardOrder.includes(a.id))) tabs.sort(byOrder(boardOrder, ({ a }) => a.id));
  boardOrder = tabs.map(({ a }) => a.id);
  const list = tabs.map(({ a, x }) => ({ id: a.id, space: x.id, tab: a.tab, cli: a.cli, status: a.status, state: stateOf(a), name: nameOf(a), when: ago(a.since), said: a.note || a.last_message,
    home: x.title, project: project(x), root: projectKey(x), branch: x.branch, path: x.path, memo: x.memo, pr: prLine(x) }));
  const groups: [title: string, rows: typeof list, key: string][] = board.group === 'project' ? roots.map(r => [folderName(r), list.filter(t => t.root === r), r])
    : board.group === 'space' ? [...new Set(list.map(t => t.space))].map(id => { const rows = list.filter(t => t.space === id); return [`${rows[0]!.project} · ${rows[0]!.home}`, rows, id]; })
    : board.group === 'state' ? STATUS_GROUPS.map(([k, t]) => [t, list.filter(x => x.state === k), k]) : [['', list, '']];
  part($('doc'), ['board', list, counts, roots, board], () => {
    const tile = (t: (typeof list)[number]) => h('button.tile', { title: t.path, 'data-id': t.id, onclick: () => { selectSpace(t.space, t.tab === 'aux' ? undefined : t.id); if (t.tab === 'aux') showAux(); } },
      h('div.tile-top', {}, kind(t), h('h3', {}, t.name), h(`span.word.${t.status}`, {}, `${LABEL[t.status]} · ${t.when}`)),
      h('small', {}, [board.group !== 'project' && board.group !== 'space' && t.project, board.group !== 'space' && t.home, t.branch !== t.home && t.branch].filter(Boolean).join(' · ')),
      t.pr && h('small', {}, t.pr), t.memo && h('small.memo', {}, t.memo), t.said && h('p', {}, t.said));
    const pick = (label: string, now: string, items: string[][], go: (v: string) => void) => h('label.board-pick', {}, label, h('select', { onchange: e => go(e.target.value) }, items.map(([k, t]) => h('option', { value: k, selected: k === now }, t))));
    const top = $('doc').querySelector<HTMLElement>('.scroll')?.scrollTop || 0;
    const el = h('div.scroll', {}, h('div.board-head', {}, h('h2', {}, tr('대시보드')), h('span.fill'), h('button.seg', { onclick: openCleanup }, icon('broom'), tr('worktree 정리'))),
      st.spaces.length > 0 && h('div.board-bar', {},
        h('div.choice', { role: 'group' }, ([['', tr('전체'), inside.length], ...STATUS_GROUPS.map(([k, t]) => [k, t, counts[k]])] as [string, string, number][]).map(([k, t, n]) =>
          h(`button${k === board.state ? '.on' : ''}`, { 'aria-pressed': String(k === board.state), onclick: () => setBoard({ state: k }) }, `${t} ${n}`))),
        h('span.fill'), h('div.board-picks', {}, roots.length > 1 && pick(tr('프로젝트'), board.project, [['', tr('전체')], ...roots.map(r => [r, folderName(r)])], v => setBoard({ project: v })),
        pick(tr('묶기'), board.group, [['project', tr('프로젝트별')], ['space', tr('worktree별')], ['state', tr('상태별')], ['none', tr('묶지 않음')]], v => setBoard({ group: v as BoardOpts['group'] })),
        pick(tr('정렬'), board.sort, [['smart', tr('확인 필요 먼저')], ['recent', tr('최근 활동')], ['name', tr('이름')]], v => setBoard({ sort: v as BoardOpts['sort'] })))),
      groups.filter(g => g[1].length).flatMap(([t, xs]) => [t && h('h4.board-group', {}, t, h('small', {}, xs.length)), h('div.board', {}, xs.map(tile))]),
      !list.length && h('p.board-none', {}, all.length ? tr('조건에 맞는 탭이 없습니다. ') : tr('열려 있는 에이전트와 터미널이 없습니다.'), all.length > 0 && h('button.btn', { onclick: () => setBoard({ state: '', project: '' }) }, tr('필터 지우기'))));
    requestAnimationFrame(() => { el.scrollTop = top; });
    return [el];
  });
}

function drawStatus() {
  const a = currentTab(), claude = st.agents.filter(a => a.tab === 'claude');
  const counts = (['needs_approval', 'failed', 'working', 'idle'] as const).map(s => [s, claude.filter(a => a.status === s).length] as const).filter(c => c[1]);
  const about = a && [a.id, LABEL[a.status], a.model, a.permission_mode, space()?.path].filter(Boolean).join(' · ');
  part($('status'), [counts, about, a?.note, st.old, st.swapWhenIdle, st.awake, memoryOn() && U.data?.total, Up.found?.version], () => [
    Up.found && h('button.old', { title: tr('바뀐 내용을 보고 업데이트합니다'), onclick: updateDialog }, tr`minnow ${Up.found.version} 업데이트`),
    st.old && h('button.old', { title: tr('새 기능을 모두 쓰려면 데몬을 다시 켜야 합니다'), onclick: restartDaemon }, st.swapWhenIdle ? tr('일이 끝나면 데몬을 새 버전으로 바꿉니다') : tr('데몬이 이전 버전입니다 · 바꾸기')),
    h('span.fill', {}, about || '', a?.note && live(a) ? `  ${a.note}` : ''),
    ...counts.map(([s, n]) => h('span.item', {}, h(`span.dot.${s}`), `${LABEL[s]} ${n}`)),
    st.awake && h('span.item', { title: tr('에이전트가 작업하는 동안 PC가 잠들지 않게 하고 있습니다') }, icon('coffee'), tr('절전 방지 중')),
    h('button.item', { title: tr('워크스페이스가 연 포트'), onclick: portMenu }, icon('plug'), tr('포트')),
    memoryOn() && h('button.item', { title: tr('데몬과 탭의 메모리'), onclick: memoryMenu }, icon('chip'), U.data ? size(U.data.total) : tr('메모리')),
  ]);
}

// ── 오른쪽 패널 ────────────────────────────────────────

let readAt = 0, reading = false, again = false;
/** 열려 있을 때만, 화면이 바뀔 때 5초에 한 번까지만 읽는다. */
async function readPanel(force: boolean) {
  const x = space();
  // 마지막 작업 공간이 빠졌으면 그 파일 목록도 비운다.
  if (!x && st.panelSpace) { Object.assign(st, { panelSpace: null, rows: [], changes: null, changesError: null, picked: null }); return drawPanel(); }
  if (!st.panelOpen || !x?.path) return;
  const fresh = st.panelSpace !== x.id;
  if (fresh) Object.assign(st, { panelSpace: x.id, rows: [], changes: null, changesError: null, picked: null }), changeView.find = '';
  else if (!force && Date.now() - readAt < 5000) return;
  if (reading) { again = true; return; }
  reading = true;
  readAt = Date.now();
  const [rows, changes] = await Promise.allSettled([
    invoke('tree', { root: x.path, open: [...st.open] }), invoke('changes', { cwd: x.path, base: x.base_commit })]);
  reading = false;
  if (st.panelSpace === x.id) {
    st.rows = rows.status === 'fulfilled' ? rows.value : [];
    st.changes = changes.status === 'fulfilled' ? changes.value : null;
    st.changesError = changes.status === 'rejected' ? String(changes.reason) : null;
    drawPanel();
  }
  if (again || st.panelSpace !== st.space) { again = false; readPanel(true); }
}
function drawPanel(): void {
  if (!st.panelOpen) return;
  const x = space(), c = st.changes, list = c?.list || [], v = st.view;
  const sum = (k: 'added' | 'removed') => list.reduce((n, f) => n + f[k], 0);
  const pick = (v: PanelView) => () => { st.view = v; store('view', v); drawPanel(); };
  const old = v === 'sessions', find = v === 'search';
  if (find && F.text && x?.path && F.root !== x.path) return searchText(F.text, 0); // 다른 worktree로 옮겼다.
  // 치는 도중에 다시 그려도 검색 칸의 커서를 잃지 않게 한다.
  const held = document.activeElement, typing = held instanceof HTMLInputElement && held.closest<HTMLElement>('#panel-head .find-box') ? held : null;
  part($('panel-head'), [v, old && [H.scope, H.sort, H.group, H.hideEmpty], find && [F.case, F.word, F.regex, F.folder], list.length, sum('added'), sum('removed'), c?.branch, x?.path, changeView.tree, list.some(f => f.loose), v === 'changes' && (list.length > 5 || !!changeView.find)], () => [
    h('div.bar', {}, ...([['files', 'files', tr('파일')], ['search', 'search', tr('검색')], ['changes', 'branch', tr('변경'), list.length], ['sessions', 'history', tr('기록')]] as [PanelView, IconName, string, number?][]).map(([k, i, t, n]) =>
      h(`button.seg${v === k ? '.on' : ''}`, { title: k === 'search' ? tr`파일 내용 검색 (${keyName('F')})` : k === 'sessions' ? tr('에이전트 세션 기록') : t, onclick: () => { pick(k)(); if (k === 'sessions') loadSessions(); if (k === 'search') $('panel-head').querySelector<HTMLInputElement>('.find')?.focus(); } }, icon(i), h('span.t', {}, t), !!n && h('span', {}, String(n)))),
    h('span.fill'), !old && iconButton('refresh', tr('새로 고침'), () => (find ? searchText(F.text, 0) : readPanel(true)))),
    ...(old ? historyHead() : find ? searchHead() : v === 'files' ? [treeHead(x)] : [h('div.bar.line', {}, h('span.fill', { title: x?.path || '' }, c?.branch || ''), c && h('button.seg', { title: tr`Git 그래프 (${keyName('Y')})`, onclick: () => openGraph() }, icon('graph'), tr('그래프')),
      list.length > 0 && [iconButton(changeView.tree ? 'list' : 'tree', changeView.tree ? tr('목록으로 보기') : tr('폴더 계층으로 보기'), () => { changeView.tree = !changeView.tree; store('changesTree', changeView.tree); drawPanel(); }, '.small'), list.some(f => f.loose) && iconButton('undo', tr('커밋하지 않은 변경 모두 버리기'), () => discard(foundChanges(list)), '.small'), h('span.plus', {}, `+${sum('added')}`), h('span.minus', {}, `-${sum('removed')}`), h('button.seg', { onclick: () => openDiff() }, tr('모두 보기'))]), v === 'changes' && (list.length > 5 || !!changeView.find) && changeFind()]),
  ]);
  if (typing && !typing.isConnected) { const f = $('panel-head').querySelector<HTMLInputElement>('.find'); f?.focus(); f?.setSelectionRange(typing.selectionStart, typing.selectionEnd); }
  if (old) {
    // 경과 시간이 바뀌므로 분 단위로 다시 그린다.
    return part($('panel-body'), ['sessions', st.space, H.at, H.loading && !H.data, H.error, H.query, H.searching, !!H.hits, H.scope, H.sort, H.group, H.hideEmpty, H.data?.sessions.length, [...H.open], [...H.folded],
      st.agents.map(a => [a.session_id, a.status]), st.spaces.map(x => x.title), Math.floor(Date.now() / 60000)], historyBody);
  }
  if (find) return part($('panel-body'), ['search', F.no, F.loading, F.error, F.hits?.length, [...F.folded]], () => (x?.path ? searchBody() : []));
  const root = (c?.root || '').replaceAll('\\', '/'), n = tree.naming;
  part($('panel-body'), [v, changeView.tree, changeView.find, !!claudeTab(), [...changeView.shut], v === 'files' ? [st.rows, tree.ignored, tree.dots, n?.id] : 0, list, st.picked, st.changesError, st.panelSpace], () => {
    if (!x) return [];
    if (v === 'files') {
      const rows = treeRows(root, list);
      return rows.length ? rows : [h('div.empty', {}, st.rows.length ? tr('표시할 파일이 없습니다. 보기 옵션을 확인하세요.') : tr('파일 없음'))];
    }
    if (st.changesError) return [h('div.empty', {}, /not a git repository/.test(st.changesError) ? tr('Git 저장소가 아닙니다') : st.changesError)];
    if (!c) return [h('div.empty', {}, tr('읽는 중…'))];
    if (!list.length) return [h('div.empty', {}, tr('변경 없음'))];
    return changeSections(foundChanges(list));
  });
  if (v === 'files') keepNaming();
}
async function openEntry(e: Entry) {
  if (e.dir) {
    if (!st.open.delete(e.path)) st.open.add(e.path);
    return readPanel(true);
  }
  st.picked = e.path;
  openFile(e.path);
}
const fileDoc = (path: string, more: Partial<FileDoc>) => { const d: FileDoc = { id: `file:${path}`, kind: 'file', title: path.split(/[\\/]/).pop()!, path, show: 'loading', onedit: () => { d.pinned = true; drawTabs(); drawCenter(); }, ...more }; return d; };
async function openFile(path: string, { comparing = false, pinned = false, at = null }: { comparing?: boolean; pinned?: boolean; at?: Spot | null } = {}) {
  const id = `file:${path}`, old = docsOf(st.space).find((d): d is FileDoc => d.id === id);
  if (old) {
    old.pinned ||= pinned;
    if (at) Object.assign(old, { at, preview: false });
    selectTab(id);
    if (comparing && !old.comparing) toggleCompare(old);
    return;
  }
  const d = fileDoc(path, { pinned, at, preview: !at && !load('source', false) });
  const slowly = setTimeout(() => openDoc(d), 150); // 금방 읽히면 깜빡이지 않게 한다.
  Object.assign(d, await readDoc(path));
  clearTimeout(slowly);
  if (d.closed) return;
  if (docsOf(st.space).includes(d)) refresh(); else openDoc(d);
  if (comparing && d.show === 'text') toggleCompare(d);
}
/** 읽지 못한 까닭도 뷰어에 보여 준다. */
const readDoc = (path: string): Promise<Partial<FileDoc>> => invoke('read_file', { path }).catch((e: unknown) => ({ show: 'error' as const, error: String(e) }));
/** 편집기로 보는 문서인지. */
const inEditor = (d: Doc | undefined) => d?.kind === 'file' && d.show === 'text' && (d.comparing || !(d.preview && hasPreview(d)));
/** 고정하지 않은 미리 보기 탭은 다음에 여는 것으로 바뀐다. */
function openDoc(d: Doc) {
  const list: Doc[] = st.docs[st.space!] ||= [], at = list.findIndex(x => !x.pinned && !unsaved(x)), a = currentTab();
  if (a) (st.lastTab ||= {})[st.space!] = a.id;
  if (at >= 0) { const [old] = list.splice(at, 1, d); if (old?.kind === 'file') Editor.close(old); } else list.push(d);
  st.tabs[st.space!] = d.id;
  st.board = false;
  refresh();
}
async function toggleCompare(d: FileDoc) {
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
  if (d.readonly) return toast(tr('UTF-8이 아닌 파일이라 저장할 수 없습니다'), true);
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
    if (!says(e, '디스크에서 바뀐 파일')) fail(e);
    else { d.stale = 'changed'; toast(tr('그사이 파일이 디스크에서 바뀌어 저장하지 않았습니다'), true); }
  }
  d.saving = false;
  refresh();
}
/** 설정에서 켰으면 프로젝트의 정리 도구를 돌린다. 실패해도 저장은 한다. */
async function tidyDoc(d: FileDoc) {
  if (!load('tidy', false) || (st.shared.includes(d) && !homeOf(d.path))) return;
  const root = (st.spaces.find(x => st.docs[x.id]?.includes(d)) || homeOf(d.path))?.path, was = d.model?.getAlternativeVersionId();
  if (!root || !d.model) return;
  try {
    const v = await invoke('tidy_text', { root, path: d.path, text: d.model.getValue(monaco.editor.EndOfLinePreference.LF) });
    // 정리하는 동안 더 쳤으면 그 글을 지킨다.
    if (v && !d.closed && was === d.model.getAlternativeVersionId()) Editor.tidy(d, v.text.replaceAll('\r\n', '\n'));
  } catch (e) { toast(tr`정리하지 못해 그대로 저장합니다: ${e}`, true); }
}
/** 에이전트가 고쳤는지 본다. 내가 고친 것이 없으면 새 내용으로 바꾸고, 있으면 알린다. */
async function checkDoc(d = doc()) {
  if (d?.kind === 'graph') return loadGraph(d, false);
  if (d?.kind !== 'file' || !['text', 'image', 'sheet'].includes(d.show) || d.saving || d.checking) return;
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
async function reloadDoc(d: FileDoc) {
  const f = await readDoc(d.path);
  if (d.closed) return;
  if (d.model && f.show === 'text') { Editor.replace(d, f.text ?? ''); delete f.text; }
  else if (d.model) { Editor.close(d); d.closed = false; }
  Object.assign(d, f, { stale: null, loads: (d.loads || 0) + 1 });
  refresh();
}
async function openDiff(file?: string) {
  const x = space();
  if (!x) return;
  const old = docsOf(st.space).find((d): d is DiffDoc => d.id === 'diff');
  if (old?.notes.size) { // 메모를 단 diff는 그대로 두고 자리만 옮긴다.
    old.jump = file;
    return selectTab(old.id);
  }
  try {
    const lines = await invoke('diff', { cwd: x.path, base: x.base_commit });
    if (!lines.length) return toast(tr('변경 없음'));
    const d: DiffDoc = { id: 'diff', kind: 'diff', title: tr('변경 내용'), root: st.changes?.root || x.path, stamp: Date.now(), lines, notes: new Map(), jump: file };
    if (!old) return openDoc(d);
    const list = st.docs[st.space!]!;
    list.splice(list.indexOf(old), 1, { ...d, pinned: old.pinned });
    selectTab('diff');
  } catch (e) { fail(e); }
}

function drawDoc(d: Doc) {
  if (d.kind === 'graph') return drawGraph(d);
  if (d.kind === 'file') {
    const changed = d.show === 'text' && (d.comparing || st.changes?.list.some(f => `${st.changes?.root}/${f.path}`.replaceAll('\\', '/') === d.path.replaceAll('\\', '/')));
    const edits = inEditor(d), modes = hasPreview(d);
    // 편집기는 옮기면 포커스를 잃으므로 머리줄만 다시 그린다.
    if (edits) part($('doc'), ['file'], () => [h('div.doc-head'), Editor.box]);
    else part($('doc'), ['view', d.id, d.show, d.error, d.version, d.loads, d.toc, d.model?.getAlternativeVersionId()], () => [h('div.doc-head'), viewerBody(d)]);
    const head = $('doc').firstElementChild!;
    head.classList.toggle('warn', !!d.stale);
    part(head, [d.id, d.show, d.stale, d.readonly, d.comparing, d.preview, d.toc, changed, unsaved(d)], () => {
      const dirty = unsaved(d), warn = d.stale && { changed: tr('디스크에서 파일이 바뀌었습니다'), gone: tr('디스크에서 파일이 지워졌습니다') }[d.stale];
      const view = (v: boolean) => () => { d.preview = v; if (d.comparing) toggleCompare(d); else refresh(); };
      return [h('span.fill', { title: d.path }, warn || (d.readonly ? tr`읽기 전용 (UTF-8이 아님) · ${d.path}` : d.path)),
        d.stale === 'changed' && h('button.btn', { onclick: () => reloadDoc(d) }, tr('디스크 내용으로 바꾸기')),
        warn && d.model && h('button.btn', { onclick: () => saveDoc(d, true) }, d.stale === 'gone' ? tr('다시 저장') : tr('내 내용으로 덮어쓰기')),
        modes && !edits && isMarkdown(d.path) && h(`button.btn${d.toc ? '.on' : ''}`, { onclick: () => { d.toc = !d.toc; refresh(); } }, tr('목차')),
        modes && h('div.choice', {}, h(`button${edits && !d.comparing ? '.on' : ''}`, { onclick: view(false) }, tr('소스')), h(`button${edits ? '' : '.on'}`, { onclick: view(true) }, tr('미리보기'))),
        changed && h(`button.btn${d.comparing ? '.on' : ''}`, { onclick: () => toggleCompare(d) }, d.comparing ? tr('비교 끄기') : tr('이전과 비교')),
        !warn && dirty && h('button.btn.go', { title: MAC ? '⌘S' : 'Ctrl+S', onclick: () => saveDoc(d) }, tr('저장'))];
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
const claudeTab = () => [currentTab(), ...tabsOf(st.space)].find(a => a?.tab === 'claude' && a.space === st.space && live(a));
function diffHead(d: DiffDoc) {
  const to = claudeTab(), n = d.notes.size;
  return h('div.doc-head', {}, h('span.fill', {}, d.commit ? tr`커밋 ${d.commit.id.slice(0, 7)} · ${d.commit.author} · 줄을 누르면 메모를 달 수 있습니다` : tr('줄을 누르면 메모를 달 수 있습니다')),
    h('button.btn.go', { disabled: !n || !to, onclick: () => sendNotes(d) }, !to ? tr('받을 에이전트 탭이 없음') : n ? tr`메모 ${n}개 보내기` : tr('메모 없음')));
}
function diffSections(d: DiffDoc) {
  const out: HTMLElement[] = [];
  let body: HTMLElement | undefined, count: { plus: HTMLElement; minus: HTMLElement; a: number; r: number };
  const start = (file: string) => {
    count = { plus: h('span.plus'), minus: h('span.minus'), a: 0, r: 0 };
    const path = `${d.root}/${file}`.replaceAll('/', d.root.includes('\\') ? '\\' : '/');
    body = h('section', {}, h('h3', {}, fileIcon(file), file, count.plus, count.minus, h('span.fill'),
      !d.commit && h('button.seg', { onclick: () => openFile(path, { comparing: true }) }, tr('나란히 보기')), h('button.seg', { onclick: () => openFile(path) }, d.commit ? tr('지금 파일 열기') : tr('편집'))));
    body.dataset.file = file;
    out.push(body);
  };
  d.lines.forEach((l, i) => {
    const t = l.text;
    if (!l.at) {
      if (t.startsWith('diff --git ')) return start(t.slice(t.lastIndexOf(' b/') + 3));
      if (t.startsWith('untracked ')) return start(t.slice(10));
      if (/^(index |--- |\+\+\+ |new file|deleted file|old mode|new mode|similarity)/.test(t)) return;
      if (!body) start('');
      if (/^Binary files .* differ$/.test(t)) return void body!.append(h('div.l.hunk', {}, h('i'), tr('바이너리 파일이 변경됨')));
      return void body!.append(h('div.l.hunk', {}, h('i'), t));
    }
    const s = t[0] === '+' ? 'add' : t[0] === '-' ? 'del' : 'same';
    if (s === 'add') count.plus.textContent = `+${++count.a}`;
    if (s === 'del') count.minus.textContent = `-${++count.r}`;
    const row = h(`div.l.note-ok.${s}`, { onclick: () => { if (!String(getSelection())) note(d, i, row); } }, h('i', {}, String(l.at[1])), t);
    body!.append(row);
    if (d.notes.has(i)) note(d, i, row, false);
  });
  return out;
}
function note(d: DiffDoc, i: number, row: HTMLElement, focus = true) {
  const old = row.nextElementSibling;
  if (old?.classList.contains('note')) return old.querySelector('textarea')?.focus();
  const head = () => $('doc').querySelector<HTMLElement>('.doc-head')?.replaceWith(diffHead(d));
  const area = h('textarea', { value: d.notes.get(i) || '', placeholder: tr('이 줄에 대한 메모. 비우면 지워집니다.'), oninput: () => {
    if (area.value.trim()) d.notes.set(i, area.value); else d.notes.delete(i);
    head();
  }, onblur: () => { if (!area.value.trim()) area.parentElement?.remove(); }, onkeydown: e => { if (e.key === 'Escape') area.blur(); } });
  row.after(h('div.note', {}, area));
  if (focus) area.focus();
}
async function sendNotes(d: DiffDoc) {
  const to = claudeTab();
  if (!to) return;
  let body = tr`${d.commit ? tr`커밋 ${d.commit.id.slice(0, 10)}의 diff` : 'diff'}를 보고 남긴 메모입니다. 반영해 주세요.\n`;
  for (const [i, text] of [...d.notes].sort((a, b) => a[0] - b[0])) {
    const l = d.lines[i];
    if (l?.at) body += tr`\n${l.at[0]}:${l.at[1]}\n  코드: ${l.text}\n  메모: ${text}\n`;
  }
  if (await act('send', { to: to.id, body }) === undefined) return;
  d.notes.clear();
  dropDoc(d, st.space);
  toast(tr('메모를 보냈습니다. 대기 중이 되면 전달됩니다.'));
}

// ── 창과 메뉴 ──────────────────────────────────────────

function menu(e: MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  const m = $('menu');
  m.className = '';
  m.onclick = m.onchange = null;
  // 뺀 항목 때문에 나누는 줄이 겹치거나 끝에 남지 않게 한다.
  items = items.filter(i => i).filter((i, n, all) => i !== '-' || (n > 0 && n < all.length - 1 && all[n - 1] !== '-'));
  m.replaceChildren(...items.filter(i => !!i).map(i => i === '-' ? h('hr') : i instanceof Node ? i
    : h(`button${i[3] ? '.danger' : ''}`, { onclick: () => { m.hidden = true; i[1](); } }, i[0], h('kbd', {}, i[2] || ''))));
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(e.clientX, innerWidth - r.width - 6)}px`;
  m.style.top = `${Math.min(e.clientY, innerHeight - r.height - 6)}px`;
}
addEventListener('pointerdown', e => { if (!$('menu').contains(e.target as Node)) $('menu').hidden = true; }, true);

/** 창 하나를 띄운다. submit이 false를 돌려주면 열어 둔다. */
function dialog(title: string, body: Kid | Kid[], { ok = tr('확인'), submit = () => {}, danger = false, wide = false, cancel = tr('취소'), extra = [] }: DialogOptions = {}): HTMLDialogElement {
  const go = ok && h(`button.btn.${danger ? 'danger' : 'go'}`, { onclick: () => f.requestSubmit() }, ok);
  const f: HTMLFormElement = h('form', { method: 'dialog', onsubmit: async e => {
    e.preventDefault();
    if (go) go.disabled = true;
    const r = await submit();
    if (go) go.disabled = false;
    if (r !== false) d.close('ok');
  } }, h('header', {}, h('span', {}, title), iconButton('x', tr('닫기'), () => d.close())), h('div.body', {}, body),
  h('footer', {}, extra, cancel && h('button.btn', { onclick: () => d.close() }, cancel), go));
  const d: HTMLDialogElement = h(`dialog${wide ? '.wide' : ''}`, { onclose: () => { d.remove(); if (!document.querySelector('dialog') && !showsDoc()) main.focus(); } }, f);
  f.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && ((e.target as HTMLElement).tagName === 'INPUT' || e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); }
  });
  document.body.append(d);
  d.showModal();
  (d.querySelector<HTMLElement>('.body textarea') || d.querySelector<HTMLInputElement>('.body input'))?.focus();
  return d;
}
/** `skip`을 주면 "다시 묻지 않기"를 보여 주고, 골라 두었으면 묻지 않는다. 설정에서 되돌린다. */
const ask = (title: string, text: string, ok: string, danger?: boolean, skip?: string) => new Promise<boolean>(done => {
  if (skip && load<Record<string, boolean>>('skip', {})[skip]) return done(true);
  const box = !!skip && h('input', { type: 'checkbox' });
  const d = dialog(title, [h('p.text', {}, text), box && h('label.check', {}, box, tr('다시 묻지 않기'))], { ok, danger });
  d.querySelector<HTMLElement>('footer .btn:last-child')?.focus();
  d.addEventListener('close', () => {
    const yes = d.returnValue === 'ok';
    if (yes && skip && box && box.checked) store('skip', { ...load<Record<string, boolean>>('skip', {}), [skip]: true });
    done(yes);
  });
});
const field = (label: string, el: Kid) => h('label', {}, label, el);

function editSpace(id: string, what: 'title' | 'memo') {
  const x = st.spaces.find(x => x.id === id), memo = what === 'memo';
  if (!x) return;
  const input = h('input', { value: (memo ? x.memo : x.title) || '' });
  dialog(memo ? tr('메모') : tr('표시 이름'), [input, !memo && h('p.dim', {}, tr('브랜치와 폴더 이름은 그대로입니다.'))], { ok: tr('저장'), submit: () =>
    act('edit_space', { space: id, title: memo ? null : input.value, memo: memo ? input.value : null }) });
  input.select();
}

/** 폴더가 이미 지워진 worktree를 목록에서 뺀다. 도는 탭이 있으면 먼저 묻는다. */
async function forgetGone(id: string) {
  const running = st.agents.filter(a => a.space === id && live(a) && a.status !== 'sleeping').map(nameOf);
  if (running.length && !await ask(tr('목록에서 지울까요?'), tr`폴더가 이미 지워졌습니다. 남은 탭을 끝내고 목록에서 뺍니다: ${running.join(', ')}`, tr('지우기'), true)) return;
  await act('forget_space', { space: id });
}
async function removeWorktree(id: string) {
  if (st.spaces.find(x => x.id === id)?.gone) return forgetGone(id);
  const x = st.spaces.find(x => x.id === id);
  if (!x) return;
  if (!x.linked) return toast(tr('원래 저장소나 일반 폴더는 지우지 않습니다'), true);
  const running = st.agents.filter(a => a.space === id && live(a)).map(nameOf);
  if (!await ask(tr('worktree를 지울까요?'), tr`${x.title}\n${x.path}\n\n폴더 전체를 지우고 브랜치는 남깁니다.${running.length ? tr`\n먼저 끝낼 탭: ${running.join(', ')}` : ''}${x.adopted ? tr('\n\nminnow 밖에서 만든 worktree입니다. 다른 프로그램에서 쓰고 있어도 폴더가 사라집니다. 목록에서만 빼려면 우클릭 메뉴의 "목록에서만 빼기"를 쓰세요.') : ''}`, tr('지우기'), true, x.adopted ? undefined : 'worktree')) return;
  const lost = lostIn(id);
  if (lost.length && !await ask(tr('저장하지 않은 파일이 있습니다'), tr`${lost.join(', ')}\n\n고친 내용을 버릴까요?`, tr('버리기'), true)) return;
  const run = (force: boolean) => slow('remove_worktree', { cwd: '', target: id, force });
  toast(tr('worktree를 지우는 중…'));
  try { await run(false); } catch (e) {
    if (!says(e, '지우면 잃는 것이 있어')) return fail(e);
    const list = String(e).split('\n').slice(1).join('\n');
    if (!await ask(tr('지우면 잃는 것이 있습니다'), tr`${list}\n\n그래도 폴더 전체를 지울까요? 되돌릴 수 없습니다.`, tr('버리고 지우기'), true)) return;
    try { await run(true); } catch (e) { return fail(e); }
  }
  toast(tr('worktree를 지웠습니다'));
}

const copyItem = (label: string, text: string | null | undefined): MenuItem => !!text && [tr`${label} 복사`, () => copyText(text)];
function spaceMenu(e: MouseEvent, id: string) {
  const x = st.spaces.find(x => x.id === id), tabs = tabsOf(id), idle = tabs.filter(a => a.tab === 'claude' && a.status === 'idle');
  if (!x) return;
  const pr = x.pr, fresh = tabs.some(unseen), last = tabs.filter(a => a.tab === 'claude').sort((a, b) => b.since - a.since)[0], muted = load<string[]>('muted', []).includes(id), pin = opts.pinned.includes(id);
  menu(e, [
    ...agentItems(e, (k, m) => { selectSpace(id); openTab('claude', '', k, m); }, ''), [tr('터미널 탭 열기'), () => { selectSpace(id); openTab('shell'); }], '-',
    idle.length > 0 && [tr`에이전트 재우기${idle.length > 1 ? tr` (${idle.length}개)` : ''}`, () => sleepAll(idle)],
    last && [fresh ? tr('읽음으로 표시') : tr('읽지 않음으로 표시'), () => { if (fresh) tabs.forEach(a => mark(a.id, { read: true })); else mark(last.id, { read: false }); refresh(); }],
    [muted ? tr('알림 켜기') : tr('이 worktree 알림 끄기'), () => { store('muted', muted ? load<string[]>('muted', []).filter(k => k !== id) : [...load<string[]>('muted', []).filter(k => st.spaces.some(x => x.id === k)), id]); setNotify(); refresh(); }],
    [pin ? tr('고정 해제') : tr('위에 고정'), () => setOpt('pinned', pin ? opts.pinned.filter(k => k !== id) : [...opts.pinned.filter(k => st.spaces.some(x => x.id === k)), id])], '-',
    [tr('이름 바꾸기'), () => editSpace(id, 'title')], [tr('메모'), () => editSpace(id, 'memo'), keyName('M')],
    [tr('Git 그래프'), () => openGraph(id), keyName('Y')], [tr('PR 확인'), () => showPr(id), keyName('R')],
    pr && [tr('PR을 브라우저에서 열기'), () => openWeb(pr.url)],
    x.root && [tr('이 프로젝트에 새 작업'), () => newWork(projectKey(x)), keyName('N')], '-',
    [MAC ? tr('Finder에서 보기') : tr('파일 탐색기에서 보기'), () => invoke('open_outside', { target: x.path, reveal: false }).catch(fail)],
    copyItem(tr('경로'), x.path), copyItem(tr('이름'), x.title), copyItem(tr('브랜치 이름'), x.branch), copyItem('ID', x.id),
    '-', x.adopted && !x.gone && [tr('목록에서만 빼기'), () => act('forget_space', { space: id })], x.gone ? [tr('목록에서 지우기'), () => forgetGone(id), '', true] : x.linked ? [tr('worktree 삭제'), () => removeWorktree(id), '', true]
      : [tr('목록에서 지우기'), () => act('forget_space', { space: id }), '', true],
  ]);
}
async function sleepAll(list: AgentInfo[]) {
  const done = await Promise.allSettled(list.map(a => send('sleep', { agent: a.id }))), bad = done.filter(r => r.status === 'rejected');
  if (bad.length) toast(list.length === 1 ? String(bad[0]?.reason) : tr`${list.length - bad.length}개를 재웠습니다. ${bad.length}개는 지금 재울 수 없습니다.`, true);
}
/** 고정 메뉴. 둘 중 하나만 켜진다. */
const pinItems = (all: boolean, here: boolean, setAll: ((on: boolean) => unknown) | false, setHere: (on: boolean) => unknown): MenuItem[] => [setAll && [all ? tr('모든 곳 고정 해제') : tr('모든 곳에 고정'), () => setAll(!all)], [here && !all ? tr('이 worktree 고정 해제') : tr('이 worktree에만 고정'), () => setHere(all || !here)]];
function tabMenu(e: MouseEvent, id: string) {
  const a = agent(id);
  if (!a) return;
  const claude = a.tab === 'claude', my = tabMarks[id] || {};
  const dot = (key: string, name: string) => h(`button.swatch${(my.color || '') === key ? '.on' : ''}${key ? '' : '.none'}`, { title: name, 'aria-label': name, 'aria-pressed': String((my.color || '') === key), style: key ? `background:var(--tab-${key})` : '',
    onclick: () => { $('menu').hidden = true; markTab(id, { color: key || undefined }); } });
  menu(e, [
    live(a) ? [tr('중지'), () => act('stop', { agent: id })] : [a.resumable ? tr('이어서 열기') : a.setup ? tr('다시 실행') : tr('다시 열기'), () => act('resume', { agent: id })],
    claude && live(a) && [tr('재우기 (메시지가 오면 깨어남)'), () => act('sleep', { agent: id })],
    claude && a.queued > 0 && [tr('밀린 메시지 지금 전달'), () => act('deliver', { agent: id })],
    '-', ...pinItems(!!my.all, !!my.pin, all => markTab(id, { all, pin: false }), pin => markTab(id, { pin, all: false })), [tr('제목 변경'), () => renameTab(a)],
    h('div.swatches', { role: 'group', 'aria-label': tr('탭 색상') }, dot('', tr('색 없음')), entries(TAB_COLORS).map(([k, t]) => dot(k, t))),
    '-', copyItem(tr('탭 ID'), id), claude && copyItem(tr('세션 ID'), a.session_id), copyItem(tr('작업 폴더 경로'), a.cwd),
    '-', [tr('탭 닫기'), () => closeTab(a), keyName('W'), true], othersOf(id).length > 0 && [tr('다른 탭 모두 닫기'), () => closeOthers(id), '', true],
  ]);
}
function docMenu(e: MouseEvent, d: Doc) {
  const file = d.kind === 'file', root = space()?.path || '', inside = file && d.path.replaceAll('\\', '/').startsWith(`${root.replaceAll('\\', '/')}/`);
  menu(e, [
    ...pinItems(everywhere(d), !!d.fixed, file && (on => shareDoc(d, on)), on => { if (file && everywhere(d)) shareDoc(d, false); d.fixed = on; if (on) d.pinned = true; refresh(); }),
    ...(file ? ['-', copyItem(tr('경로'), d.path), inside && copyItem(tr('상대 경로'), d.path.slice(root.length + 1)),
      [MAC ? tr('Finder에서 보기') : tr('파일 탐색기에서 보기'), () => invoke('open_outside', { target: d.path, reveal: true }).catch(fail)], [tr('기본 앱으로 열기'), () => openOutside(d.path)]] as MenuItem[] : []),
    '-', [tr('닫기'), () => closeDoc(d), keyName('W')], othersOf(d.id).length > 0 && [tr('다른 탭 모두 닫기'), () => closeOthers(d.id), '', true],
    docsOf(st.space).length > 1 && [tr('파일 탭 모두 닫기'), () => closeDocs(docsOf(st.space).filter(x => !pinned(x)))],
  ]);
}
/** 고정한 탭은 한꺼번에 닫지 않는다. */
const othersOf = (id: string) => stripOf(st.space).filter(t => t.id !== id && !pinned(t));
async function closeDocs(list: Doc[], id = st.space) { for (const d of list) if (!await closeDoc(d, id)) return false; return true; }
async function closeOthers(id: string) {
  const list = othersOf(id), tabs = list.filter((t): t is AgentInfo => !('kind' in t)), on = tabs.filter(live), at = st.space;
  if (on.length && !await ask(tr`다른 탭 ${list.length}개를 닫을까요?`, tr`실행 중인 탭 ${on.length}개를 끝냅니다: ${on.map(nameOf).join(', ')}\n\n에이전트의 대화 기록은 남습니다.`, tr('모두 닫기'), true)) return;
  if (!await closeDocs(list.filter((t): t is Doc => 'kind' in t), at)) return;
  await Promise.all(tabs.map(a => closeTab(agent(a.id) || a, true)));
}

function renameTab(a: AgentInfo) {
  const input = h('input', { value: nameOf(a) });
  dialog(tr('탭 제목 변경'), [input, h('p.dim', {}, a.tab === 'claude' ? tr('비우면 대화 제목을 따릅니다.') : tr('비우면 원래 이름을 씁니다.'))], { ok: tr('저장'), submit: (): unknown => {
    // 고치지 않고 저장하면 자동 제목을 그대로 둔다.
    if (input.value.trim() !== nameOf(a)) return act('rename', { agent: a.id, name: input.value });
    return undefined;
  } });
  input.select();
}

function prLine(x: Space) {
  const p = x.pr;
  if (!p) return x.pr_error || '';
  return [`PR #${p.number} ${p.state === 'OPEN' ? tr('열림') : p.state === 'MERGED' ? tr('병합됨') : tr('닫힘')}`, p.failed.length && tr`CI 실패 ${p.failed.length}`,
    p.running && tr`CI 진행 ${p.running}`, p.conflict && tr('충돌'), tr`댓글 ${p.comments}`].filter(Boolean).join(' · ');
}
async function showPr(id: string) {
  const box = h('div.text', {}, tr('확인하는 중…'));
  const ci = h('button.btn', { hidden: true, onclick: async () => {
    if (await act('send_ci', { space: id, agent: claudeTab()!.id }) !== undefined) { toast(tr('실패한 CI를 에이전트에게 전달합니다')); d.close(); }
  } }, tr('실패한 CI를 에이전트에게 전달'));
  const check = async () => {
    box.textContent = tr('확인하는 중…');
    let error = '';
    try { await slow('check_pr', { space: id, wait: true }); } catch (e) { error = String(e); }
    const x = (await act('spaces'))?.find(x => x.id === id), p = x?.pr;
    box.textContent = [x && (prLine(x) || tr('이 브랜치의 PR이 없습니다')), p?.title, p?.url, ...(p?.failed || []).map(f => tr`실패: ${f[0]}`), error && tr`확인 실패: ${error}`].filter(Boolean).join('\n');
    ci.hidden = !p?.failed.length || id !== st.space || !claudeTab();
  };
  const d = dialog('PR', box, { ok: tr('다시 확인'), cancel: tr('닫기'), extra: ci, submit: async () => { await check(); return false; } });
  check();
}

// ── 단축키 ─────────────────────────────────────────────

const keyName = (k: string) => (MAC ? `⌘${k}` : `Ctrl+Shift+${k}`);
const zoomName = MAC ? '⌘+ - 0' : 'Ctrl + - 0';
function toggleSide() { st.sideOpen = !st.sideOpen; store('sideOpen', st.sideOpen); refresh(); }
function togglePanel() { st.panelOpen = !st.panelOpen; store('panelOpen', st.panelOpen); refresh(); readPanel(true); }
function showPage(page: Page) { st.board = st.board === page ? false : page; refresh(); if (!st.board && !showsDoc()) main.focus(); }
const toggleBoard = () => showPage('board');
function fontSize(by: number) {
  for (const t of [main, aux]) { t.size = by ? Math.min(28, Math.max(9, t.size + by)) : 14; t.measure(); t.redraw(); }
  localStorage.fontSize = String(main.size);
  Editor.fontSize();
  layout();
}
// 화면 전체 확대. 한 단계는 1.2의 반제곱(약 10%)이고, 터미널도 함께 커진다.
const uiLevel = () => Math.min(5, Math.max(-3, load('uiZoom', 0)));
const uiPercent = () => Math.round(100 * 1.2 ** uiLevel());
const setZoom = () => { document.documentElement.style.setProperty('--ui-zoom', String(1.2 ** uiLevel())); return window.__TAURI__.webview.getCurrentWebview().setZoom(1.2 ** uiLevel()).catch(fail); };
function zoomUi(by: number) { store('uiZoom', by ? Math.min(5, Math.max(-3, uiLevel() + by / 2)) : 0); setZoom(); }
/** 터미널이나 편집기를 쓰는 중이면 그 글자를, 아니면 화면 전체를 키운다. */
function zoomHere(by: number) {
  const at = document.activeElement, text = at === main.area || at === aux.area || !!at?.closest('.monaco-editor');
  if (text) fontSize(by); else zoomUi(by);
  const el = $('zoom');
  el.replaceChildren(icon('search'), h('span', {}, text ? tr('글자 크기') : tr('화면 크기')), h('b', {}, `${text ? Math.round(main.size / 14 * 100) : uiPercent()}%`));
  el.classList.add('on');
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => el.classList.remove('on'), 1000);
}
let zoomTimer: number | undefined;
const ZOOM_KEYS: Record<string, number> = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0 };
const KEYS: [key: string, label: string, run: () => unknown][] = [
  ['N', tr('새 작업'), () => newWork()], ['T', tr('이 worktree에 에이전트 탭'), () => openTab('claude')], ['E', tr('이 worktree에 터미널 탭'), () => openTab('shell')],
  ['W', tr('탭 닫기'), () => { if (showsDoc()) closeDoc(); else closeTab(currentTab()); }],
  ['J', tr('보조 터미널 열기·접기'), toggleAux], ['U', tr('위 탭과 보조 터미널 사이 이동'), () => (document.activeElement === main.area && !$('aux').hidden ? aux : main).focus()],
  ['B', tr('왼쪽 목록'), toggleSide], ['L', tr('오른쪽 패널'), togglePanel], ['K', tr('검색'), () => { if (!st.sideOpen) toggleSide(); if (st.side !== 'spaces') showSide('spaces'); ($('search') as HTMLInputElement).select(); }],
  ['D', tr('변경 내용 (diff)'), () => openDiff()], ['H', tr('에이전트 세션 기록'), () => { st.view = 'sessions'; store('view', st.view); if (!st.panelOpen) togglePanel(); refresh(); loadSessions(); $('panel-head').querySelector<HTMLInputElement>('.find')?.focus(); }], ['O', tr('대시보드'), toggleBoard], ['I', tr('활동 (알림과 받은 메시지)'), toggleActivity],
  ['M', tr('메모'), () => st.space && editSpace(st.space, 'memo')], ['P', tr('파일 빨리 열기'), quickOpen], ['F', tr('파일 내용 검색'), openSearch],
  ['G', tr('작업 (GitHub 이슈와 PR)'), toggleTasks], ['R', tr('PR 확인'), () => st.space && showPr(st.space)],
  ['S', tr('터미널에서 찾기 (파일을 보고 있으면 파일에서)'), findHere], ['Y', tr('Git 그래프'), () => openGraph()],
];
const shortcuts = (): [keys: string, label: string][] => [...KEYS.map(([k, label]): [string, string] => [keyName(k), label]), [`${keyName('↑ ↓')}`, tr('worktree 전환')], [keyName('1-9'), tr('worktree 바로 가기')],
    ['Ctrl+Tab', tr('탭 전환')], [zoomName, tr('글자 크기 (터미널이나 편집기 밖에서는 화면 크기)')], ['Shift+Enter', tr('줄바꿈')], [MAC ? '⌘,' : 'Ctrl+,', tr('설정')], [MAC ? '⌘S' : 'Ctrl+S', tr('연 파일 저장')], ['F1', tr('편집기 명령 (찾기, 바꾸기 등)')], ...(MAC ? [] : [['Ctrl+P', tr('파일 빨리 열기 (터미널 밖에서)')] as [string, string]]), [tr('클릭'), tr('터미널의 파일 경로나 웹 주소 열기 (프로그램이 마우스를 쓰면 ') + (MAC ? '⌘' : 'Ctrl') + tr('+클릭)')], [MAC ? '⌘C / ⌘V' : 'Ctrl+C / Ctrl+V', tr('고른 글 복사 / 붙여넣기')],
    [tr('Shift+드래그'), tr('프로그램이 마우스를 쓰는 화면에서 글 고르기')]];
function help() {
  dialog(tr('단축키'), h('div.keys', {}, shortcuts().flatMap(([k, d]) => [h('kbd', {}, k), h('span', {}, d)])), { ok: null, cancel: tr('닫기') });
}
addEventListener('keydown', e => {
  const print = e.code === 'KeyP' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
  if (print && document.querySelector('dialog')) e.preventDefault(); // 인쇄 창을 막는다.
  // 브라우저의 찾기 막대 대신 보고 있는 화면 안에서 찾는다. 터미널과 편집기는 이 키를 직접 쓴다.
  const inside = document.activeElement, own = inside === main.area || inside === aux.area || !!inside?.closest?.<HTMLElement>('.monaco-editor');
  const ctrl = (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
  if (!own && !e.isComposing && ((ctrl && e.code === 'KeyF' && (!MAC || !$('doc').hidden)) || e.key === 'F3' || (!MAC && ctrl && e.code === 'KeyG'))) {
    e.preventDefault();
    if (document.querySelector('dialog')) return;
    e.stopPropagation();
    return e.code === 'KeyF' ? findHere() : PageFind.on ? PageFind.step(e.shiftKey ? -1 : 1) : undefined;
  }
  if (document.querySelector('dialog') || e.isComposing) return;
  if (e.key === 'Escape' && !$('menu').hidden) { $('menu').hidden = true; return e.preventDefault(); }
  const typing = document.activeElement, editing = !!typing?.closest?.<HTMLElement>('.monaco-editor');
  if (e.code === 'KeyS' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && doc()?.kind === 'file' && typing !== main.area && typing !== aux.area) {
    e.preventDefault();
    e.stopPropagation();
    return saveDoc();
  }
  if (e.code === 'Comma' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && !editing) {
    e.preventDefault();
    e.stopPropagation();
    return st.board === 'settings' ? closeSettings() : openSettings();
  }
  // 새로 고침으로 저장하지 않은 내용을 잃지 않게 한다.
  if (e.key === 'F5' || (e.code === 'KeyR' && (e.ctrlKey || e.metaKey))) e.preventDefault();
  if (editing && 'KLU'.includes(e.code.slice(3)) && e.code.startsWith('Key')) return; // VS Code 단축키를 먼저 쓴다.
  if (editing && MAC && e.code === 'KeyF' && !e.shiftKey) return; // 편집기 안에서 찾기
  if (print && !MAC && typing !== main.area && typing !== aux.area) { e.preventDefault(); e.stopPropagation(); return quickOpen(); }
  if (e.key === 'Escape' && (st.board || showsDoc()) && !editing && (!(typing instanceof HTMLTextAreaElement || typing instanceof HTMLInputElement) || typing.type === 'checkbox')) {
    e.preventDefault();
    if (st.board === 'settings') return closeSettings();
    const d = doc();
    return !st.board && d?.kind === 'graph' && d.sel ? selectCommit(d, null) : st.board === 'tasks' && T.open ? closeTask() : st.board ? showPage(st.board) : closeDoc();
  }
  let run: (() => unknown) | undefined, stay = false;
  if (e.key === 'Tab' && e.ctrlKey) {
    const ids = stripOf(st.space).map(a => a.id);
    run = () => step(ids, doc()?.id ?? currentTab()?.id ?? '', e.shiftKey ? -1 : 1, selectTab);
  } else if (e.code in ZOOM_KEYS && !e.altKey && (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) {
    stay = true;
    run = () => zoomHere(ZOOM_KEYS[e.code]!);
  } else if (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.altKey) {
    const ids = shownSpaces(), digit = /^Digit([1-9])$/.exec(e.code);
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') run = () => step(ids, st.space || '', e.code === 'ArrowDown' ? 1 : -1, id => selectSpace(id));
    else if (digit) run = () => { const to = ids[Number(digit[1]) - 1]; if (to) selectSpace(to); };
    else run = KEYS.find(k => e.code === `Key${k[0]}`)?.[2];
    // 글을 고르지 않았을 때의 Ctrl+Shift+C가 중단 신호로 가지 않게 한다.
    if (!run && !MAC && e.code === 'KeyC') run = () => { main.copy() || aux.copy(); };
  }
  if (!run) return;
  e.preventDefault();
  e.stopPropagation();
  if (st.board === 'settings') { if (stay) { run(); return drawSettings(); } closeSettings(); }
  run();
}, true);

// ── 경계 끌기, 검색, 시작 ──────────────────────────────

function grip(el: HTMLElement, name: string, size: (e: PointerEvent) => number, min: number, max: () => number, skip?: string) {
  const set = (v: number) => document.documentElement.style.setProperty(`--${name}`, `${v}px`);
  if (load(name, 0)) set(load(name, 0));
  el.addEventListener('pointerdown', e => {
    if (skip && (e.target as HTMLElement).closest(skip)) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    let v: number | undefined;
    const move = (e: PointerEvent) => { v = Math.round(Math.min(max(), Math.max(min, size(e)))); set(v); layout(); drawCenter(); };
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

$('search').addEventListener('input', e => { st.filter = (e.target as HTMLInputElement).value; drawSide(); });
$('search').addEventListener('keydown', e => {
  if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  const first = sideGroups()[0]?.spaces[0];
  (e.target as HTMLInputElement).value = st.filter = '';
  drawSide();
  if (e.key === 'Enter' && first) selectSpace(first.id); else main.focus();
});

// 파일을 탭 줄이나 열린 문서에 놓으면 열고, 터미널에 놓으면 경로를 넣는다.
window.__TAURI__.event.listen('tauri://drag-drop', async e => {
  // Mac은 배율을 곱하지 않은 좌표를 준다.
  const { x, y } = e.payload.position, by = MAC ? 1.2 ** uiLevel() : devicePixelRatio, on = document.elementFromPoint(x / by, y / by);
  if (document.querySelector('dialog')) return;
  if (on?.closest('#tabs, #doc') || !currentTab()) { for (const p of e.payload.paths || []) await openFile(p, { pinned: true }); return; }
  const text = (e.payload.paths || []).map(p => (/\s/.test(p) ? `"${p}"` : p)).join(' ');
  if (text) (document.activeElement === aux.area ? aux : main).on.paste(text + ' ');
});
addEventListener('contextmenu', e => { if (!(e.target as HTMLElement).closest<HTMLElement>('input, textarea, .text, .code, .md')) e.preventDefault(); });
// 화면 배율이 바뀔 때마다 다시 잰다. 지금 배율에서 벗어나는 것만 알려 주므로 매번 새로 건다.
function watchScale() { matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { for (const t of [main, aux]) { t.measure(); t.redraw(); } layout(); watchScale(); }, { once: true }); }
watchScale();
if (uiLevel()) setZoom();
setInterval(() => { if (!document.hidden) { drawSide(); drawPage(); if (st.view === 'sessions') drawPanel(); } }, 20000);
document.documentElement.classList.toggle('mac', MAC);

$('panel-body').addEventListener('contextmenu', e => { if (st.view === 'files' && space()?.path && !(e.target as HTMLElement).closest<HTMLElement>('.f')) fileMenu(e); });
addEventListener('focus', () => checkDoc());
const unsavedFiles = () => [...st.shared, ...Object.values(st.docs).flat()].filter(d => d.kind === 'file' && unsaved(d)).map(d => d.title);
win.onCloseRequested(async e => {
  const lost = unsavedFiles();
  if (lost.length && !await ask(tr('저장하지 않은 파일이 있습니다'), tr`${lost.join(', ')}\n\n고친 내용을 버리고 창을 닫을까요? 에이전트는 계속 실행됩니다.`, tr('버리고 닫기'), true)) e.preventDefault();
});

st.shared = load<Pick<FileDoc, 'path' | 'preview' | 'sheetAt'>[]>('shared', []).map(d => fileDoc(d.path, { pinned: true, show: 'idle', preview: d.preview ?? true, sheetAt: d.sheetAt }));
Object.assign(H, load('history', {}));
if (st.view === 'sessions' && st.panelOpen) loadSessions();
refresh();
connect();
main.focus();
startUpdates();
if (sessionStorage.settings) { delete sessionStorage.settings; openSettings(); }
