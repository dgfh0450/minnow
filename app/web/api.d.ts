// Rust 코드에서 만든 파일. 고치지 말고 `UPDATE_API=1 cargo test -p minnow-app api`로 다시 만든다.

type Status = "preparing" | "waiting" | "starting" | "running" | "working" | "idle" | "needs_approval" | "sleeping" | "exited" | "failed";

type Tab = "claude" | "shell" | "aux";

/**
 * 작업 폴더 하나. 대개 worktree이며 탭 여러 개와 보조 터미널 하나를 가진다.
 */
type Space = { id: string, title: string, 
/**
 * 준비가 끝나기 전에는 비어 있다.
 */
path: string, 
/**
 * 원래 저장소. Git 저장소가 아니면 None.
 */
root: string | null, 
/**
 * 원래 저장소가 아니라 따로 만든 worktree인지.
 */
linked: boolean, branch: string | null, 
/**
 * worktree를 만들 때의 커밋. diff의 기준이 된다.
 */
base_commit: string | null, memo: string | null, 
/**
 * 만들 때 복사한 파일과 그때의 해시.
 */
copied: Array<[string, number]>, pr: Pr | null, pr_at: number, pr_error: string | null, 
/**
 * 이 이슈로 만든 worktree.
 */
issue: number | null, 
/**
 * 창이 아니라 명령으로 만들었는지.
 */
cli: boolean, 
/**
 * minnow 밖에서 만든 worktree를 가져온 것인지.
 */
adopted: boolean, 
/**
 * 프로젝트의 기본 작업 공간(원래 폴더)인지. 탭이 없어도 목록에 남는다.
 */
kept: boolean, 
/**
 * minnow 밖에서 폴더가 지워졌는데 도는 탭이 있어 남겨 둔 것인지.
 */
gone: boolean, };

type Project = { worktrees: string, 
/**
 * 새 worktree마다 돌릴 스크립트. 여러 줄일 수 있다.
 */
setup: string | null, setup_when: When, 
/**
 * 스크립트가 끝난 뒤에 Claude를 시작할지.
 */
setup_wait: boolean, 
/**
 * 새 worktree로 복사할 파일 (`.env` 등).
 */
copy: Array<string>, 
/**
 * Git 저장소가 아닌 폴더.
 */
folder: boolean, };

/**
 * 새 worktree에서 셋업 스크립트를 돌릴지.
 */
type When = "run" | "ask" | "skip";

/**
 * 왼쪽 목록에 보일 프로젝트. 워크스페이스가 없어도 나온다.
 */
type ProjectRef = { root: string, folder: boolean, };

type ProjectSet = { worktrees?: string | null, 
/**
 * 빈 문자열이면 지운다.
 */
setup?: string | null, setup_when?: When | null, setup_wait?: boolean | null, copy?: Array<string> | null, 
/**
 * Git 저장소가 아닌 폴더를 그대로 등록한다.
 */
folder?: boolean | null, };

/**
 * 에이전트가 제안한 프로젝트 설정. 셋업 스크립트는 묻지 않고 돌기 때문에 사용자가 창에서 승인해야 적용된다.
 */
type Proposal = { id: number, root: string, 
/**
 * 제안한 에이전트.
 */
agent: string, set: ProjectSet, at: number, };

type AgentInfo = { id: string, name: string, tab: Tab, space: string, cwd: string, status: Status, since: number, session_id: string | null, model: string | null, permission_mode: string | null, 
/**
 * worker라면 결과를 받을 상대(에이전트 id 또는 "user").
 */
coordinator: string | null, task_open: boolean, last_message: string | null, note: string | null, attention: boolean, queued: number, 
/**
 * 대화가 한 번이라도 있어 --resume으로 이어 갈 수 있음.
 */
resumable: boolean, 
/**
 * 데몬이 꺼질 때 열려 있었고 아직 다시 열지 않았다.
 */
interrupted: boolean, 
/**
 * 셋업 스크립트를 돌리는 탭.
 */
setup: boolean, 
/**
 * None이면 설정의 기본값. "all", "none", 또는 MCP 설정 파일 경로.
 */
mcp: string | null, 
/**
 * None이면 설정의 기본값. "all", "none", 또는 쉼표로 나눈 플러그인 이름.
 */
plugins: string | null, pid: number | null, 
/**
 * 대화 제목. Claude가 지은 것이 없으면 첫 메시지에서 가져온다.
 */
title: string | null, 
/**
 * 사용자가 `name`을 직접 정했으면 제목보다 먼저 보여 준다.
 */
named: boolean, 
/**
 * 지금 세션이 쓰는 모델.
 */
using: string | null, cli: Cli, };

type Kind = "task" | "message" | "question" | "reply" | "done" | "notice";

type Delivery = "queued" | "sending" | "delivered";

type Message = { id: number, from: string, to: string, kind: Kind, body: string, at: number, delivery: Delivery, 
/**
 * 질문이라면 답을 받았는지.
 */
answered: boolean, };

type NewAgent = { cwd: string, tab: Tab, 
/**
 * 이미 있는 worktree에 탭으로 연다.
 */
space?: string | null, 
/**
 * 새 worktree를 만든다. `branch`나 `issue`가 있어도 만든다.
 */
worktree: boolean, issue?: number | null, branch?: string | null, base?: string | null, name?: string | null, task?: string | null, model?: string | null, permission_mode?: string | null, mcp?: string | null, plugins?: string | null, worker: boolean, 
/**
 * 이 PR의 브랜치로 새 worktree를 만든다.
 */
pr?: number | null, 
/**
 * 이 대화를 이어서 연다.
 */
resume?: string | null, memo?: string | null, 
/**
 * 셋업 스크립트를 건너뛸지. None이면 프로젝트 설정을 따른다.
 */
skip_setup?: boolean | null, 
/**
 * 창에서 만들었는지.
 */
gui: boolean, 
/**
 * None이면 설정의 기본 에이전트.
 */
agent?: Cli | null, };

type HookEvent = { name: string, session_id?: string | null, tool?: string | null, 
/**
 * tool_input은 클 수 있어 해시만 보낸다.
 */
input_hash: number, notification?: string | null, last_message?: string | null, from_subagent: boolean, permission_mode?: string | null, model?: string | null, 
/**
 * 백그라운드 작업이나 세션 예약이 남아 있어 프로세스를 끝내면 안 됨.
 */
background: boolean, 
/**
 * UserPromptSubmit의 앞부분.
 */
prompt?: string | null, };

/**
 * 에이전트 프로그램마다 따로 두는 설정.
 */
type AgentConf = { 
/**
 * 쓰지 않기로 했는지.
 */
off: boolean, 
/**
 * 비우면 그 프로그램이 정한다.
 */
model: string, 
/**
 * 메뉴와 새 작업에서 보여 줄 모델. 비우면 모두.
 */
models: Array<string>, 
/**
 * 실행할 때 덧붙일 인자.
 */
args: string, 
/**
 * 프로그램 대신 실행할 명령(예: ccc). 비우면 찾은 프로그램을 쓴다.
 */
command: string, };

type Config = { 
/**
 * 이만큼 쉬면 재운다. 0이면 재우지 않는다.
 */
sleep_minutes: number, 
/**
 * 동시에 띄울 에이전트 수. 0이면 제한하지 않는다.
 */
max_running: number, 
/**
 * `minnow run`으로 동시에 돌릴 명령 수. 0이면 제한하지 않는다.
 */
max_builds: number, 
/**
 * 에이전트마다 보관할 이미지 한도(MB). 0이면 이미지를 끈다.
 */
image_mb: number, mcp: string, plugins: string, 
/**
 * 터미널 탭에서 띄울 셸. 비우면 OS 기본값.
 */
shell: string, 
/**
 * 터미널마다 보관할 지난 출력의 한도(MB).
 */
scrollback_mb: number, 
/**
 * Claude가 일하는 동안 PC가 잠들지 않게 할지.
 */
keep_awake: boolean, 
/**
 * 데몬이 켜질 때 지난번에 열려 있던 Claude를 이어서 열지.
 */
restore_sessions: boolean, 
/**
 * PR 자동 확인. 모두 꺼져 있으면 `gh`를 스스로 부르지 않는다.
 */
check_merged: boolean, check_ci: boolean, check_review: boolean, check_conflict: boolean, default_agent: Cli, 
/**
 * 처음 켤 때 쓸 에이전트를 골랐는지.
 */
agents_chosen: boolean, agents: { [key in Cli]?: AgentConf }, };

type Mark = "read" | "unread" | "clear";

type Op = { "op": "ping" } | { "op": "shutdown", force: boolean, } | { "op": "watch", seen: number, seen_screen: [number, number], focus?: string | null, aux?: string | null, } | { "op": "poke" } | { "op": "list" } | { "op": "new" } & NewAgent | { "op": "input", agent: string, data: string, } | { "op": "paste", agent: string, text: string, } | { "op": "resize", rows: number, aux_rows: number, cols: number, focus?: string | null, aux?: string | null, } | { "op": "image", agent: string, id: number, } | { "op": "slot" } | { "op": "scroll", agent: string, delta: number, } | { "op": "history", agent: string, } | { "op": "scroll_to", agent: string, row: number, } | { "op": "stop", agent: string, } | { "op": "resume", agent: string, } | { "op": "recover", open: boolean, } | { "op": "theme", light: boolean, } | { "op": "sleep", agent: string, } | { "op": "config", set?: [string, string] | null, } | { "op": "forget", agent: string, } | { "op": "deliver", agent: string, } | { "op": "send", to: string, body: string, } | { "op": "ask", question: string, } | { "op": "reply", id: number, body: string, } | { "op": "done", summary: string, failed: boolean, } | { "op": "read", agent: string, lines: number, } | { "op": "inbox", mark_read: boolean, } | { "op": "mail", ids: Array<number>, set: Mark, } | { "op": "agents" } | { "op": "pids" } | { "op": "remove_worktree", cwd: string, target: string, force: boolean, } | { "op": "spaces" } | { "op": "edit_space", space: string, title?: string | null, memo?: string | null, } | { "op": "forget_space", space: string, } | { "op": "worktrees", cwd: string, } | { "op": "adopt", cwd: string, paths: Array<string>, } | { "op": "rename", agent: string, name: string, } | { "op": "visit", space: string, } | { "op": "check_pr", space: string, wait: boolean, } | { "op": "send_ci", space: string, agent: string, } | { "op": "project", cwd: string, set?: ProjectSet | null, } | { "op": "decide", id: number, apply: boolean, } | { "op": "projects" } | { "op": "drop_project", root: string, } | { "op": "hook", run: number, event: HookEvent, };

type ScreenData = { agent: string, frame: Frame, };

type Snapshot = { 
/**
 * 데몬의 버전. 창만 새 버전일 때 알아챈다.
 */
version: string, rev: number, screen_rev: [number, number], spaces: Array<Space>, agents: Array<AgentInfo>, screen: ScreenData | null, aux: ScreenData | null, inbox: number, 
/**
 * 지금 PC가 잠들지 않게 막고 있는지.
 */
awake: boolean, projects: Array<ProjectRef>, proposals: Array<Proposal>, };

type Entry = { path: string, name: string, depth: number, dir: boolean, open: boolean, 
/**
 * `.gitignore`에 걸린 파일.
 */
ignored: boolean, };

type Change = { 
/**
 * 저장소 루트에서의 경로. 구분자는 `/`.
 */
path: string, 
/**
 * M 수정, A 추가, D 삭제, U 추적되지 않음.
 */
kind: string, added: number, removed: number, 
/**
 * 커밋하지 않은 것이 있으면 마지막 커밋과 견준 상태. 이것만 버릴 수 있다.
 */
loose: string | null, 
/**
 * 병합이나 rebase 중에 충돌해 아직 풀지 않은 파일. 버릴 수 없으므로 `loose`는 비운다.
 */
conflict: boolean, };

type Changes = { root: string, branch: string | null, list: Array<Change>, };

type TextFile = { text: string, 
/**
 * 저장할 때 그사이 바뀌었는지 알아보는 값.
 */
version: string, 
/**
 * UTF-8이 아니면 저장할 때 깨지므로 고치지 못하게 한다.
 */
readonly: boolean, };

/**
 * 파일을 눌렀을 때 뷰어에 보여 줄 것. 읽지 못하면 오류로 돌려준다.
 */
type FileView = { "show": "text" } & TextFile | { "show": "image", size: number, version: string, } | { "show": "sheet", size: number, version: string, } | { "show": "binary", size: number, } | { "show": "large", size: number, limit: number, };

type Files = { 
/**
 * root에서의 경로. 구분자는 `/`.
 */
list: Array<string>, more: boolean, };

type Find = { text: string, 
/**
 * 이 폴더 안에서만. root에서의 경로.
 */
folder?: string | null, case: boolean, word: boolean, regex: boolean, };

type FoundLine = { path: string, line: number, 
/**
 * 편집기의 열 번호(UTF-16, 1부터).
 */
col: number, text: string, };

type Found = { hits: Array<FoundLine>, more: boolean, };

type Pr = { number: number, title: string, url: string, branch: string, 
/**
 * OPEN, MERGED, CLOSED
 */
state: string, conflict: boolean, 
/**
 * 실패한 CI 검사의 이름과 주소.
 */
failed: Array<[string, string]>, running: number, comments: number, 
/**
 * PR 브랜치의 마지막 커밋.
 */
head: string, };

/**
 * 새 worktree를 만들 때 고르는 이슈나 PR.
 */
type Item = { number: number, title: string, pr: boolean, 
/**
 * OPEN, CLOSED, MERGED
 */
state: string, url: string, updated: string, branch: string | null, };

/**
 * 작업 화면의 한 줄.
 */
type Task = { author: string, assignees: Array<string>, 
/**
 * 이름과 색(16진수 6자리).
 */
labels: Array<[string, string]>, draft: boolean, 
/**
 * APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED
 */
review: string | null, reviewers: Array<string>, 
/**
 * 닫은 까닭: COMPLETED, NOT_PLANNED, DUPLICATE
 */
reason: string | null, 
/**
 * CI 검사: 실패, 진행 중, 전체.
 */
checks: [number, number, number], 
/**
 * MERGEABLE, CONFLICTING, UNKNOWN
 */
mergeable: string | null, 
/**
 * 파일 수, 더한 줄, 지운 줄.
 */
delta: [number, number, number] | null, number: number, title: string, pr: boolean, 
/**
 * OPEN, CLOSED, MERGED
 */
state: string, url: string, updated: string, branch: string | null, };

type TaskDetail = { task: Task, body: string, 
/**
 * 쓴 사람, 시각, 글.
 */
comments: Array<[string, string, string]>, };

/**
 * 어디서부터 거슬러 올라갈지.
 */
type GraphFrom = "head" | "all" | { "refs": Array<string> } | { "tips": Array<string> };

type Ref = { name: string, 
/**
 * 가리키는 커밋.
 */
id: string, };

type Commit = { id: string, parents: Array<string>, author: string, email: string, at: number, subject: string, };

type Graph = { commits: Array<Commit>, more: boolean, tips: Array<string>, head: string | null, branch: string | null, refs: Array<Ref>, 
/**
 * 커밋을 볼 수 있는 웹 주소의 앞부분.
 */
web: string | null, 
/**
 * 브랜치나 HEAD가 움직였는지 알아보는 값.
 */
mark: string, };

type CommitDetail = { message: string, files: Array<Change>, };

type Session = { id: string, path: string, 
/**
 * 사용자가 붙인 이름, Claude가 지은 제목, 첫 메시지 순으로 고른다.
 */
title: string, first_prompt: string, last_prompt: string, last_role: string, last_text: string, cwd: string, branch: string | null, model: string | null, 
/**
 * 사용자와 Claude가 주고받은 글의 수. 0이면 빈 세션.
 */
turns: number, created: string | null, updated: string | null, mtime: number, };

type Listing = { sessions: Array<Session>, 
/**
 * 더 오래된 기록이 남아 있는지.
 */
more: boolean, };

type SessionHit = { id: string, role: string, snippet: string, };

type TabUse = { id: string, space: string, memory: number, processes: number, };

type Usage = { 
/**
 * 데몬과 그것이 직접 띄운 보조 프로세스(ConPTY 등).
 */
daemon: number, tabs: Array<TabUse>, total: number, 
/**
 * 묻는 프로그램 자신. 창이면 WebView까지 들어간다. 합계에는 넣지 않는다.
 */
caller: number, };

type Port = { agent: string, space: string, pid: number, port: number, address: string, process: string, 
/**
 * Claude나 셸 자신이 연 것이면 끄지 않는다.
 */
can_stop: boolean, };

type Candidate = { id: string, 
/**
 * 병합된 PR이거나, 만든 뒤의 커밋이 모두 원래 저장소에 들어갔다.
 */
merged: boolean, 
/**
 * 에이전트가 움직였거나 커밋한 마지막 시각.
 */
used: number, 
/**
 * 지우면 잃는 것.
 */
warnings: Array<string>, 
/**
 * `git worktree lock`으로 잠겼다.
 */
locked: boolean, 
/**
 * 살펴보지 못한 까닭. 이때는 고를 수 없다.
 */
error: string | null, };

/**
 * 버리지 못하고 그대로 둔 파일.
 */
type Kept = { path: string, why: string, 
/**
 * 휴지통에 넣지 못했을 뿐이라 바로 지우면 버릴 수 있다.
 */
trash: boolean, };

type FolderScan = { path: string, 
/**
 * Git 저장소면 그 루트. worktree나 하위 폴더를 골라도 원래 저장소를 가리킨다.
 */
root: string | null, 
/**
 * 저장소가 아닌 폴더 안에서 찾은 저장소.
 */
repos: Array<string>, };

/**
 * 창 안에서 폴더를 고를 때 보여 주는 한 단계.
 */
type FolderList = { path: string, parent: string | null, dirs: Array<FolderEntry>, 
/**
 * 파일을 고를 때만 채운다. 이름만 담는다.
 */
files: Array<string>, 
/**
 * 폴더가 아니라 파일의 경로를 적었으면 그 파일. `path`는 그 파일이 든 폴더다.
 */
file: string | null, };

type FolderEntry = { name: string, path: string, 
/**
 * Git 저장소면 true.
 */
repo: boolean, };

type Sheet = { names: Array<SheetName>, 
/**
 * 읽은 시트의 번호.
 */
at: number, 
/**
 * 빈 줄도 자리를 차지한다. 줄마다 마지막 값까지만 들어 있다.
 */
rows: Array<Array<string>>, 
/**
 * 너무 커서 앞부분만 읽었는지.
 */
cut: boolean, };

type SheetName = { name: string, hidden: boolean, };

type Cli = "claude" | "codex" | "antigravity";

type Model = { id: string, name: string, };

/**
 * 화면에서 고를 수 있게 보여 주는 에이전트.
 */
type Installed = { cli: Cli, name: string, 
/**
 * 이 PC에 없으면 None.
 */
path: string | null, models: Array<Model>, };

type TermColor = "None" | { "Idx": number } | { "Rgb": [number, number, number] };

/**
 * 모양이 같은 이어진 셀들.
 */
type Run = { t: string, 
/**
 * 두 칸짜리 글자들.
 */
wide?: boolean, 
/**
 * 전체가 한 셀(결합 문자 등). 아니면 글자마다 한 셀이다.
 */
one?: boolean, fg?: TermColor, bg?: TermColor, attr?: number, };

/**
 * 화면에 보이는 이미지 조각. 자리표시자 방식이면 한 줄에 하나씩 나온다.
 */
type Placed = { id: number, generation: number, col: number, row: number, cols: number, rows: number, 
/**
 * 조각 왼쪽 위에서 이미지까지의 거리와 그릴 크기(픽셀).
 */
offset: [number, number], size: [number, number], 
/**
 * 원본에서 쓸 부분: x, y, 너비, 높이.
 */
source: [number, number, number, number], };

/**
 * 자리표시자가 가리키는 배치. 바깥 터미널이 Kitty 규격이면 그대로 다시 만든다.
 */
type Virtual = { id: number, placement: number, generation: number, cols: number, rows: number, };

type Frame = { cols: number, lines: Array<Array<Run>>, cursor: [number, number] | null, app_cursor: boolean, mouse: boolean, scrolled: number, 
/**
 * 첫 줄이 지난 출력까지 합쳐 몇 번째 줄인지.
 */
top: number, placed: Array<Placed>, virtuals: Array<Virtual>, };

type TermHistory = { rows: Array<string>, 
/**
 * 다음 줄로 이어지는 줄.
 */
wrapped: Array<number>, };

type Branch = { name: string, 
/**
 * 원격에만 있으면 `origin/이름`.
 */
remote: string | null, at: number, };

type Worktree = { path: string, branch: string | null, locked: boolean, };

type DiffLine = { text: string, 
/**
 * 메모를 달 수 있는 줄의 파일과 줄 번호(지운 줄은 이전 번호).
 */
at: [string, number] | null, };

type Tidied = { tool: string, text: string, };

type NotifySettings = { on: boolean, 
/**
 * 승인이나 답이 필요할 때.
 */
ask: boolean, 
/**
 * 일을 마쳤거나 실패했을 때.
 */
done: boolean, sound: boolean, };

/**
 * 지금보다 새 버전.
 */
type Update = { version: string, 
/**
 * 언어마다 바뀐 내용
 */
notes: { [key in string]: string }, 
/**
 * 여기서 바로 설치할 수 있는지. 아니면 내려받는 페이지를 연다.
 */
installable: boolean, page: string, };

/** 창이 부를 수 있는 명령: 인자와 결과. */
interface Commands {
  call: [{ op: Op }, unknown];
  call_slow: [{ op: Op }, unknown];
  focus: [{ main?: string | null; aux?: string | null }, unknown];
  notify_set: [{ set: NotifySettings; muted: Array<string> }, null];
  notify_test: [{ sound: boolean }, null];
  watch: [{ out: Channel<unknown> }, null];
  tree: [{ root: string; open: Array<string> }, Array<Entry>];
  changes: [{ cwd: string; base?: string | null }, Changes];
  read_file: [{ path: string }, FileView];
  read_sheet: [{ path: string; at?: number | null }, Sheet];
  read_image: [{ path: string }, ArrayBuffer];
  sessions: [{ limit: number }, Listing];
  search_sessions: [{ query: string; limit: number }, Array<SessionHit>];
  delete_session: [{ path: string }, null];
  branches: [{ cwd: string }, Array<Branch>];
  memory: [{  }, Usage];
  ports: [{  }, Array<Port>];
  stop_port: [{ agent: string; pid: number; port: number }, null];
  list_files: [{ root: string }, Files];
  grep: [{ root: string; find: Find }, Found];
  create_path: [{ root: string; dir: string; name: string; folder: boolean }, string];
  rename_path: [{ root: string; path: string; name: string }, string];
  duplicate_path: [{ root: string; path: string }, string];
  remove_path: [{ root: string; path: string; forever: boolean }, null];
  discard_changes: [{ cwd: string; paths: Array<string>; forever: boolean }, Array<Kept>];
  resolve_path: [{ bases: Array<string>; names: Array<string> }, string | null];
  tasks: [{ cwd: string; pr: boolean; state: string; filter: string; limit: number }, Array<Task>];
  task_detail: [{ cwd: string; pr: boolean; number: number }, TaskDetail];
  search_github: [{ cwd: string; query: string }, Array<Item>];
  open_outside: [{ target: string; reveal: boolean }, null];
  disk_version: [{ path: string }, string | null];
  save_file: [{ path: string; text: string; known?: string | null }, string];
  original: [{ path: string; base?: string | null }, string];
  git_graph: [{ cwd: string; pick: GraphFrom; skip: number; limit: number; known?: string | null }, Graph | null];
  git_commit: [{ cwd: string; id: string }, CommitDetail];
  git_commit_diff: [{ cwd: string; id: string }, Array<DiffLine>];
  tidy_text: [{ root: string; path: string; text: string }, Tidied | null];
  diff: [{ cwd: string; base?: string | null }, Array<DiffLine>];
  list_dirs: [{ path?: string | null; files?: boolean | null }, FolderList];
  scan_folder: [{ path: string }, FolderScan];
  clone_repo: [{ url: string; parent: string; name: string; out: Channel<string> }, string];
  cleanup_list: [{  }, Array<Candidate>];
  cleanup_sizes: [{ dirs: Array<[string, string]>; out: Channel<[string, number]> }, null];
  stop_cleanup: [{  }, null];
  stop_clone: [{  }, null];
  update_check: [{  }, Update | null];
  update_install: [{ out: Channel<number> }, boolean];
  update_stop: [{  }, null];
  set_lang: [{ lang: string }, string];
}
