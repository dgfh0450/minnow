//! 데몬과 GUI/CLI/hook이 주고받는 한 줄 JSON.
use std::{
    collections::BTreeMap,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, bail};
use interprocess::local_socket::Stream;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

use crate::{agents::Cli, github::Pr, term::Frame};

pub const USER: &str = "user";

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Preparing,
    /// 실행 수 제한에 걸려 자리를 기다림.
    Waiting,
    Starting,
    /// 셸 터미널.
    Running,
    Working,
    Idle,
    NeedsApproval,
    /// 메모리를 아끼려고 프로세스를 끝냄. 메시지가 오면 세션을 이어서 연다.
    Sleeping,
    Exited,
    Failed,
}

impl Status {
    pub fn live(self) -> bool {
        !matches!(self, Self::Exited | Self::Failed)
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Preparing => t!("준비 중"),
            Self::Waiting => t!("순서 대기"),
            Self::Sleeping => t!("자는 중"),
            Self::Starting => t!("시작 중"),
            Self::Running => t!("실행 중"),
            Self::Working => t!("작업 중"),
            Self::Idle => t!("대기 중"),
            Self::NeedsApproval => t!("확인 필요"),
            Self::Exited => t!("종료됨"),
            Self::Failed => t!("실패"),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Tab {
    /// 에이전트 탭. 어떤 프로그램인지는 `AgentInfo::cli`에 있다.
    #[default]
    Claude,
    Shell,
    /// worktree마다 하나인 보조 터미널.
    Aux,
}

/// 작업 폴더 하나. 대개 worktree이며 탭 여러 개와 보조 터미널 하나를 가진다.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Space {
    pub id: String,
    pub title: String,
    /// 준비가 끝나기 전에는 비어 있다.
    pub path: PathBuf,
    /// 원래 저장소. Git 저장소가 아니면 None.
    pub root: Option<PathBuf>,
    /// 원래 저장소가 아니라 따로 만든 worktree인지.
    pub linked: bool,
    pub branch: Option<String>,
    /// worktree를 만들 때의 커밋. diff의 기준이 된다.
    pub base_commit: Option<String>,
    pub memo: Option<String>,
    /// 만들 때 복사한 파일과 그때의 해시.
    pub copied: Vec<(String, u64)>,
    pub pr: Option<Pr>,
    pub pr_at: u64,
    pub pr_error: Option<String>,
    /// 이 이슈로 만든 worktree.
    pub issue: Option<u64>,
    /// 창이 아니라 명령으로 만들었는지.
    #[serde(default)]
    pub cli: bool,
    /// minnow 밖에서 만든 worktree를 가져온 것인지.
    #[serde(default)]
    pub adopted: bool,
    /// 프로젝트의 기본 작업 공간(원래 폴더)인지. 탭이 없어도 목록에 남는다.
    #[serde(default)]
    pub kept: bool,
    /// minnow 밖에서 폴더가 지워졌는데 도는 탭이 있어 남겨 둔 것인지.
    #[serde(default)]
    pub gone: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Project {
    pub worktrees: PathBuf,
    /// 새 worktree마다 돌릴 스크립트. 여러 줄일 수 있다.
    pub setup: Option<String>,
    #[serde(default)]
    pub setup_when: When,
    /// 스크립트가 끝난 뒤에 Claude를 시작할지.
    #[serde(default = "yes")]
    pub setup_wait: bool,
    /// 새 worktree로 복사할 파일 (`.env` 등).
    pub copy: Vec<String>,
    /// Git 저장소가 아닌 폴더.
    #[serde(default)]
    pub folder: bool,
}

fn yes() -> bool {
    true
}

/// 새 worktree에서 셋업 스크립트를 돌릴지.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum When {
    #[default]
    Run,
    Ask,
    Skip,
}

/// 왼쪽 목록에 보일 프로젝트. 워크스페이스가 없어도 나온다.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ProjectRef {
    pub root: String,
    pub folder: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(optional_fields = nullable))]
pub struct ProjectSet {
    pub worktrees: Option<PathBuf>,
    /// 빈 문자열이면 지운다.
    pub setup: Option<String>,
    #[serde(default)]
    pub setup_when: Option<When>,
    #[serde(default)]
    pub setup_wait: Option<bool>,
    pub copy: Option<Vec<String>>,
    /// Git 저장소가 아닌 폴더를 그대로 등록한다.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>"))]
    pub folder: bool,
}

/// 에이전트가 제안한 프로젝트 설정. 셋업 스크립트는 묻지 않고 돌기 때문에 사용자가 창에서 승인해야 적용된다.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Proposal {
    pub id: u64,
    pub root: String,
    /// 제안한 에이전트.
    pub agent: String,
    pub set: ProjectSet,
    pub at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub tab: Tab,
    #[serde(default)]
    pub space: String,
    pub cwd: PathBuf,
    pub status: Status,
    pub since: u64,
    pub session_id: Option<String>,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    /// worker라면 결과를 받을 상대(에이전트 id 또는 "user").
    pub coordinator: Option<String>,
    pub task_open: bool,
    pub last_message: Option<String>,
    pub note: Option<String>,
    pub attention: bool,
    #[serde(default)]
    pub queued: usize,
    /// 대화가 한 번이라도 있어 --resume으로 이어 갈 수 있음.
    #[serde(default)]
    pub resumable: bool,
    /// 데몬이 꺼질 때 열려 있었고 아직 다시 열지 않았다.
    #[serde(default)]
    pub interrupted: bool,
    /// 셋업 스크립트를 돌리는 탭.
    #[serde(default)]
    pub setup: bool,
    /// None이면 설정의 기본값. "all", "none", 또는 MCP 설정 파일 경로.
    #[serde(default)]
    pub mcp: Option<String>,
    /// None이면 설정의 기본값. "all", "none", 또는 쉼표로 나눈 플러그인 이름.
    #[serde(default)]
    pub plugins: Option<String>,
    #[serde(default)]
    pub pid: Option<u32>,
    /// 대화 제목. Claude가 지은 것이 없으면 첫 메시지에서 가져온다.
    #[serde(default)]
    pub title: Option<String>,
    /// 사용자가 `name`을 직접 정했으면 제목보다 먼저 보여 준다.
    #[serde(default)]
    pub named: bool,
    /// 지금 세션이 쓰는 모델.
    #[serde(default)]
    pub using: Option<String>,
    #[serde(default)]
    pub cli: Cli,
}

impl AgentInfo {
    pub fn shown_name(&self) -> &str {
        self.title.as_deref().filter(|_| !self.named).unwrap_or(&self.name)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Task,
    Message,
    Question,
    Reply,
    Done,
    Notice,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Delivery {
    Queued,
    Sending,
    Delivered,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Message {
    pub id: u64,
    pub from: String,
    pub to: String,
    pub kind: Kind,
    pub body: String,
    pub at: u64,
    pub delivery: Delivery,
    /// 질문이라면 답을 받았는지.
    pub answered: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(optional_fields = nullable))]
pub struct NewAgent {
    pub cwd: PathBuf,
    pub tab: Tab,
    /// 이미 있는 worktree에 탭으로 연다.
    pub space: Option<String>,
    /// 새 worktree를 만든다. `branch`나 `issue`가 있어도 만든다.
    pub worktree: bool,
    pub issue: Option<u64>,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub name: Option<String>,
    pub task: Option<String>,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    pub mcp: Option<String>,
    pub plugins: Option<String>,
    pub worker: bool,
    /// 이 PR의 브랜치로 새 worktree를 만든다.
    pub pr: Option<u64>,
    /// 이 대화를 이어서 연다.
    pub resume: Option<String>,
    pub memo: Option<String>,
    /// 셋업 스크립트를 건너뛸지. None이면 프로젝트 설정을 따른다.
    #[serde(default)]
    pub skip_setup: Option<bool>,
    /// 창에서 만들었는지.
    #[serde(default)]
    pub gui: bool,
    /// None이면 설정의 기본 에이전트.
    #[serde(default)]
    pub agent: Option<Cli>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(optional_fields = nullable))]
pub struct HookEvent {
    pub name: String,
    pub session_id: Option<String>,
    pub tool: Option<String>,
    /// tool_input은 클 수 있어 해시만 보낸다.
    pub input_hash: u64,
    pub notification: Option<String>,
    pub last_message: Option<String>,
    pub from_subagent: bool,
    pub permission_mode: Option<String>,
    pub model: Option<String>,
    /// 백그라운드 작업이나 세션 예약이 남아 있어 프로세스를 끝내면 안 됨.
    pub background: bool,
    /// UserPromptSubmit의 앞부분.
    #[serde(default)]
    pub prompt: Option<String>,
}

/// 에이전트 프로그램마다 따로 두는 설정.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(default)]
pub struct AgentConf {
    /// 쓰지 않기로 했는지.
    pub off: bool,
    /// 비우면 그 프로그램이 정한다.
    pub model: String,
    /// 메뉴와 새 작업에서 보여 줄 모델. 비우면 모두.
    pub models: Vec<String>,
    /// 실행할 때 덧붙일 인자.
    pub args: String,
    /// 프로그램 대신 실행할 명령(예: ccc). 비우면 찾은 프로그램을 쓴다.
    pub command: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(default)]
pub struct Config {
    /// 이만큼 쉬면 재운다. 0이면 재우지 않는다.
    pub sleep_minutes: u64,
    /// 동시에 띄울 에이전트 수. 0이면 제한하지 않는다.
    pub max_running: usize,
    /// `minnow run`으로 동시에 돌릴 명령 수. 0이면 제한하지 않는다.
    pub max_builds: usize,
    /// 에이전트마다 보관할 이미지 한도(MB). 0이면 이미지를 끈다.
    pub image_mb: u64,
    pub mcp: String,
    pub plugins: String,
    /// 터미널 탭에서 띄울 셸. 비우면 OS 기본값.
    pub shell: String,
    /// 터미널마다 보관할 지난 출력의 한도(MB).
    pub scrollback_mb: usize,
    /// Claude가 일하는 동안 PC가 잠들지 않게 할지.
    pub keep_awake: bool,
    /// 데몬이 켜질 때 지난번에 열려 있던 Claude를 이어서 열지.
    pub restore_sessions: bool,
    /// PR 자동 확인. 모두 꺼져 있으면 `gh`를 스스로 부르지 않는다.
    pub check_merged: bool,
    pub check_ci: bool,
    pub check_review: bool,
    pub check_conflict: bool,
    pub default_agent: Cli,
    /// 처음 켤 때 쓸 에이전트를 골랐는지.
    pub agents_chosen: bool,
    pub agents: BTreeMap<Cli, AgentConf>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            sleep_minutes: 0,
            max_running: 0,
            max_builds: 2,
            image_mb: 10,
            mcp: "all".into(),
            plugins: "all".into(),
            shell: String::new(),
            scrollback_mb: 2,
            keep_awake: false,
            restore_sessions: false,
            check_merged: false,
            check_ci: false,
            check_review: false,
            check_conflict: false,
            default_agent: Cli::Claude,
            agents_chosen: false,
            agents: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Mark {
    Read,
    Unread,
    Clear,
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(optional_fields = nullable))]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    Ping,
    Shutdown { force: bool },
    Watch { seen: u64, seen_screen: (u64, u64), focus: Option<String>, aux: Option<String> },
    Poke,
    List,
    New(NewAgent),
    Input { agent: String, data: String },
    Paste { agent: String, text: String },
    /// 보고 있는 탭과 보조 터미널의 크기.
    Resize { rows: u16, aux_rows: u16, cols: u16, focus: Option<String>, aux: Option<String> },
    /// 화면에 보이는 이미지의 픽셀(RGBA).
    Image { agent: String, id: u32 },
    /// 빌드 자리를 기다린다. 받은 자리는 이 연결이 끊길 때 돌려준다.
    Slot,
    Scroll { agent: String, delta: i32 },
    /// 지난 출력까지 모든 글. 터미널 안에서 찾을 때 쓴다.
    History { agent: String },
    ScrollTo { agent: String, row: usize },
    Stop { agent: String },
    Resume { agent: String },
    /// 데몬이 꺼질 때 열려 있던 Claude를 모두 이어서 연다. `open`이 false면 표시만 지운다.
    Recover { open: bool },
    /// GUI의 밝기. 터미널 안의 프로그램에 알린다.
    Theme { light: bool },
    Sleep { agent: String },
    Config { set: Option<(String, String)> },
    Forget { agent: String },
    Deliver { agent: String },
    Send { to: String, body: String },
    Ask { question: String },
    Reply { id: u64, body: String },
    Done { summary: String, failed: bool },
    Read { agent: String, lines: usize },
    Inbox { mark_read: bool },
    /// 사용자가 받은 메시지를 골라 표시를 바꾸거나 지운다.
    Mail { ids: Vec<u64>, set: Mark },
    /// 이 PC에 깔린 에이전트와 고를 수 있는 모델.
    Agents,
    /// 탭마다 속한 프로세스. 부모가 먼저 끝난 것도 들어 있다.
    Pids,
    RemoveWorktree { cwd: PathBuf, target: String, force: bool },
    Spaces,
    /// 표시 이름이나 메모를 바꾼다.
    EditSpace { space: String, title: Option<String>, memo: Option<String> },
    ForgetSpace { space: String },
    /// 저장소에 있지만 목록에는 없는 worktree.
    Worktrees { cwd: PathBuf },
    /// 그중 고른 것을 목록에 넣는다. 폴더는 옮기지 않는다.
    Adopt { cwd: PathBuf, paths: Vec<PathBuf> },
    /// 탭 이름을 바꾼다. 비우면 대화 제목을 따른다.
    Rename { agent: String, name: String },
    /// 사용자가 이 worktree의 탭으로 전환했다.
    Visit { space: String },
    /// PR을 지금 확인한다.
    CheckPr { space: String, wait: bool },
    /// 실패한 CI를 에이전트에게 알린다.
    SendCi { space: String, agent: String },
    Project { cwd: PathBuf, set: Option<ProjectSet> },
    /// 에이전트가 제안한 설정을 적용하거나 거절한다.
    Decide { id: u64, apply: bool },
    Projects,
    /// 목록에서 뺀다. 파일은 지우지 않는다.
    DropProject { root: String },
    Hook { run: u64, event: HookEvent },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Request {
    /// minnow 안의 에이전트가 호출했다면 그 id.
    pub from: Option<String>,
    #[serde(flatten)]
    pub op: Op,
}

#[derive(Debug, Serialize, Deserialize)]
pub enum Response {
    Ok(Value),
    Err(String),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ScreenData {
    pub agent: String,
    pub frame: Frame,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Snapshot {
    /// 데몬의 버전. 창만 새 버전일 때 알아챈다.
    #[serde(default)]
    pub version: String,
    pub rev: u64,
    pub screen_rev: (u64, u64),
    pub spaces: Vec<Space>,
    pub agents: Vec<AgentInfo>,
    pub screen: Option<ScreenData>,
    pub aux: Option<ScreenData>,
    pub inbox: usize,
    /// 지금 PC가 잠들지 않게 막고 있는지.
    #[serde(default)]
    pub awake: bool,
    #[serde(default)]
    pub projects: Vec<ProjectRef>,
    #[serde(default)]
    pub proposals: Vec<Proposal>,
}

/// 요청 하나에 응답 하나만 오가는 연결.
pub struct Client {
    stream: BufReader<Stream>,
    from: Option<String>,
}

impl Client {
    pub fn new(stream: Stream) -> Self {
        let from = std::env::var("MINNOW_AGENT").ok().filter(|s| !s.is_empty());
        Self { stream: BufReader::new(stream), from }
    }

    pub fn call(&mut self, op: Op) -> Result<Value> {
        let mut line = serde_json::to_string(&Request { from: self.from.clone(), op })?;
        line.push('\n');
        self.stream.get_mut().write_all(line.as_bytes()).context(t!("데몬에 보내지 못함"))?;
        let mut answer = String::new();
        if self.stream.read_line(&mut answer).context(t!("데몬 응답을 읽지 못함"))? == 0 {
            bail!("{}", t!("데몬이 연결을 끊음"));
        }
        match serde_json::from_str(&answer)? {
            Response::Ok(v) => Ok(v),
            Response::Err(e) => bail!(e),
        }
    }

    pub fn get<T: DeserializeOwned>(&mut self, op: Op) -> Result<T> {
        Ok(serde_json::from_value(self.call(op)?)?)
    }
}
