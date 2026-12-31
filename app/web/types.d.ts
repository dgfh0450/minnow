// 창 코드가 함께 쓰는 형식. 데몬과 주고받는 것은 api.d.ts에 있고, 그 파일은 Rust 코드에서 만든다.

/** 데몬 요청마다의 답. 적지 않은 요청은 답이 없다(null). src/daemon.rs의 `handle`과 맞춘다. */
interface Answers {
  ping: { pid: number };
  watch: Snapshot;
  list: AgentInfo[];
  new: { id: string; space: string };
  history: TermHistory;
  image: { width: number; height: number; rgba: string };
  recover: { opened: number; missing: number };
  config: Config;
  read: { status: Status; last_message: string | null; note: string | null; screen: string };
  send: number;
  inbox: Message[];
  agents: Installed[];
  pids: Record<string, number[]>;
  spaces: Space[];
  worktrees: Worktree[];
  adopt: number;
  check_pr: Space;
  project: ProjectInfo;
  projects: Record<string, Project>;
}
interface ProjectInfo { root: string; registered: boolean; project: Project }
type OpName = Op['op'];
type OpArgs<K extends OpName> = Omit<Extract<Op, { op: K }>, 'op'>;
type Answer<K extends OpName> = K extends keyof Answers ? Answers[K] : null;

// ── Tauri ──────────────────────────────────────────────

/** 데몬으로 가는 두 명령은 `send`와 `slow`로 부른다. 그래야 요청에 맞는 답의 형식이 나온다. */
type Args<K extends keyof Commands> = {} extends Commands[K][0] ? [args?: Commands[K][0]] : [args: Commands[K][0]];
interface Channel<T> { onmessage(message: T): void }
interface Unlisten { (): void }
interface AppWindow {
  setBackgroundColor(color: string): Promise<void>;
  requestUserAttention(kind: number | null): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMinimized(): Promise<boolean>;
  onCloseRequested(run: (e: { preventDefault(): void }) => unknown): Promise<Unlisten>;
}
interface AppEvents { notice: string; 'tauri://drag-drop': { paths?: string[]; position: { x: number; y: number } } }
interface Window {
  __TAURI__: {
    core: { invoke<K extends keyof Commands>(cmd: K, ...args: Args<K>): Promise<Commands[K][1]>; Channel: new <T>() => Channel<T> };
    window: { getCurrentWindow(): AppWindow };
    webview: { getCurrentWebview(): { setZoom(scale: number): Promise<void> } };
    app: { getVersion(): Promise<string> };
    event: { listen<K extends keyof AppEvents>(name: K, run: (e: { payload: AppEvents[K] }) => void): Promise<Unlisten> };
  };
  /** 앱이 첫 스크립트보다 먼저 넣어 준다. */
  LOCALE?: { picked: string; lang: string; en: Record<string, string> };
  // Monaco의 AMD 로더.
  define: { amd: unknown };
  require: { (names: string[], done: () => void, bad: (e: unknown) => void): void; config(o: object): void };
  monaco?: typeof monaco;
}

// ── 나중에 불러오는 라이브러리 ─────────────────────────

declare const ICON_MAP: Record<'ext' | 'file' | 'dir', Record<string, string>>;
declare const marked: { parse(text: string, options: { gfm: boolean; async: false }): string };
declare const DOMPurify: { sanitize(html: string, options: object): DocumentFragment };
declare const mermaid: { initialize(options: object): void; render(id: string, code: string): Promise<{ svg: string }> };
declare const hljs: { getLanguage(name: string): unknown; highlight(code: string, options: { language: string; ignoreIllegals: boolean }): { value: string } };

// ── 화면 요소를 만드는 h() ─────────────────────────────

type None = null | undefined | false | '' | 0;
type Kid = Node | string | number | false | null | undefined;
type Kids = (Kid | Kid[])[];
type TagName = keyof HTMLElementTagNameMap;
/** 'div.a.b' → 'div'. 뒤에 붙는 글이 실행할 때 정해져도 앞의 이름은 안다. */
type TagOf<S extends string> = S extends TagName ? S : S extends `${infer T extends TagName}.${string}` ? T : S extends `button${string}` ? 'button' : S extends `input${string}` ? 'input' : never;
type Made<S extends string> = [TagOf<S>] extends [never] ? HTMLElement : HTMLElementTagNameMap[TagOf<S>];
type Own<E> = E extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLDetailsElement ? E : HTMLElement;
/** 처리기가 붙은 요소를 currentTarget과 target에서 바로 쓸 수 있는 이벤트. */
type On<Ev, E> = Omit<Ev, 'target' | 'currentTarget'> & { readonly currentTarget: E; readonly target: Own<E> };
type Handlers<E> = { [K in keyof HTMLElementEventMap as `on${K}`]?: (e: On<HTMLElementEventMap[K], E>) => unknown };
type Plain<E> = { [K in keyof E as K extends 'style' | 'list' | `on${string}` ? never : E[K] extends string | number | boolean | null ? K : never]?: E[K] };
type Attrs<E> = Handlers<E> & Plain<E> & { style?: string; list?: string; [k: `data-${string}`]: string | number | undefined; [k: `aria-${string}`]: string | null | undefined };

/** 메뉴 한 줄: [글, 할 일, 단축키, 위험한 일인지]. '-'는 나누는 줄. */
type MenuRow = [label: string, run: () => unknown, key?: string, danger?: boolean];
type MenuItem = MenuRow | '-' | Node | None;
/** 창의 단추와 확인했을 때 할 일. submit이 false를 돌려주면 열어 둔다. */
interface DialogOptions { ok?: string | null; submit?: () => unknown; danger?: boolean; wide?: boolean; cancel?: string; extra?: Kid | Kid[] }

// ── 열어 둔 문서 ───────────────────────────────────────

/** [줄, 열, 글자 수] */
type Spot = [line: number, column: number, length: number];
interface DocBase { id: string; title: string; pinned?: boolean; fixed?: boolean; closed?: boolean }
interface FileDoc extends DocBase {
  kind: 'file';
  path: string;
  show: 'idle' | 'loading' | 'error' | FileView['show'];
  onedit(): void;
  error?: string;
  text?: string | null;
  version?: string | null;
  readonly?: boolean;
  size?: number;
  limit?: number;
  preview?: boolean;
  /** 이전 내용과 비교하는 중인지. */
  comparing?: boolean;
  original?: string;
  at?: Spot | null;
  model?: monaco.editor.ITextModel | null;
  base?: monaco.editor.ITextModel | null;
  view?: monaco.editor.ICodeEditorViewState | null;
  saved?: number;
  saving?: boolean;
  checking?: boolean;
  stale?: 'changed' | 'gone' | null;
  loads?: number;
  toc?: boolean;
  top?: number;
  zoom?: number | null;
  urls?: string[];
  sheetAt?: number;
  grid?: GridView | null;
}
interface GridView { q: string; top: number; left: number; at: [row: number, column: number] | null }
interface DiffDoc extends DocBase { kind: 'diff'; root: string; stamp: number | string; lines: DiffLine[]; notes: Map<number, string>; jump?: string | null; commit?: Commit }
type GraphPick = 'head' | 'all' | string[];
interface GraphRow { at: number; color: string; lines: [from: number, y: number, to: number, y2: number, color: string][] }
interface CommitInfo { message?: string; files?: Change[]; error?: string }
interface GraphDoc extends DocBase {
  kind: 'graph';
  notes: Map<number, string>;
  cwd: string;
  root: string;
  pick: GraphPick;
  commits: Commit[];
  rows: GraphRow[];
  refs: Ref[];
  details: Map<string, CommitInfo>;
  sel: string | null;
  no: number;
  at: number;
  drawn: number;
  wide: number;
  /** 커밋의 자리와 커밋을 가리키는 이름. */
  places: Map<string, number>;
  names: Map<string, string[]>;
  tips: string[];
  more?: boolean;
  head?: string | null;
  branch?: string | null;
  web?: string | null;
  mark?: string | null;
  error?: string | null;
  loading?: boolean;
  adding?: boolean;
  top?: number;
  els?: { bar: HTMLElement; head: HTMLElement; scroll: HTMLElement; detail: HTMLElement };
}
type Doc = FileDoc | DiffDoc | GraphDoc;
/** 위쪽 탭 줄의 하나. 에이전트에는 kind가 없다. */
type StripTab = AgentInfo | Doc;

// ── 화면 상태 ──────────────────────────────────────────

type Page = 'board' | 'tasks' | 'cleanup' | 'settings';
type PanelView = 'files' | 'search' | 'changes' | 'sessions';
interface State {
  spaces: Space[];
  agents: AgentInfo[];
  inbox: number;
  filter: string;
  space: string | null;
  /** worktree마다 마지막으로 본 탭. 에이전트 id 또는 연 문서의 id. */
  tabs: Record<string, string | undefined>;
  lastTab?: Record<string, string | undefined>;
  docs: Record<string, Doc[]>;
  board: Page | false;
  projects: ProjectRef[];
  /** 승인을 기다리는 프로젝트 설정. */
  proposals: Proposal[];
  side: 'spaces' | 'activity';
  want: string | null;
  wantRoot: string | null;
  sideOpen: boolean;
  panelOpen: boolean;
  auxOpen: boolean;
  view: PanelView;
  /** 모든 곳에 고정한 파일. */
  shared: FileDoc[];
  open: Set<string>;
  rows: Entry[];
  changes: Changes | null;
  changesError: string | null;
  panelSpace: string | null;
  picked: string | null;
  version?: string;
  old?: boolean;
  awake?: boolean;
  swapping?: boolean;
  swapWhenIdle?: boolean;
  screen?: boolean;
  dragging?: boolean;
  goneOpen?: boolean;
}
interface TabMark { color?: string | null; pin?: boolean; all?: boolean }
/** 아이콘과 이름을 그리는 데 필요한 것만. */
type TabFace = Pick<AgentInfo, 'tab' | 'status'> & { cli: Cli; name: string };
