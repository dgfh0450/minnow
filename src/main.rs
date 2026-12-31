use std::{
    env,
    io::{IsTerminal, Read},
    path::PathBuf,
    thread::sleep,
    time::Duration,
};

use anyhow::{Context, Result, bail};
use clap::{Args, CommandFactory, FromArgMatches, Parser, Subcommand};
use minnow::{proto::*, *};

mod help;
use serde_json::Value;

/// Claude Code 여러 개를 데몬에서 돌리고 전환한다. 명령 없이 실행하면 창이 열린다.
#[derive(Parser)]
#[command(name = "minnow", version)]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
}

#[derive(Args)]
struct NewArgs {
    /// 새 worktree에서 일한다. 이름과 브랜치는 지시 내용을 보고 정한다
    #[arg(long, short)]
    worktree: bool,
    /// GitHub 이슈 번호로 새 worktree를 만든다
    #[arg(long)]
    issue: Option<u64>,
    /// 새 worktree의 브랜치를 직접 정한다. 이미 있으면 그 브랜치를 쓴다
    #[arg(long, short)]
    branch: Option<String>,
    /// 새 브랜치의 시작점 (기본: HEAD)
    #[arg(long)]
    base: Option<String>,
    #[arg(long, short)]
    name: Option<String>,
    /// 띄울 에이전트: claude, codex, antigravity (기본: config의 default-agent)
    #[arg(long, short)]
    agent: Option<String>,
    #[arg(long)]
    model: Option<String>,
    /// claude --permission-mode 값
    #[arg(long)]
    permission_mode: Option<String>,
    /// 띄울 MCP 서버: all, none, 또는 MCP 설정 파일 경로 (기본: config의 mcp)
    #[arg(long)]
    mcp: Option<String>,
    /// 켤 플러그인: all, none, 또는 쉼표로 나눈 이름 (기본: config의 plugins)
    #[arg(long)]
    plugins: Option<String>,
    /// 셋업 스크립트를 돌린다 (기본: 프로젝트 설정)
    #[arg(long, conflicts_with = "skip_setup")]
    setup: bool,
    /// 셋업 스크립트를 건너뛴다
    #[arg(long)]
    skip_setup: bool,
    /// 작업할 폴더 (기본: 현재 폴더)
    #[arg(long, short = 'C')]
    dir: Option<PathBuf>,
}

#[derive(Subcommand)]
enum Cmd {
    /// 에이전트를 시작한다
    New {
        #[command(flatten)]
        args: NewArgs,
        /// 첫 메시지. '-'면 표준 입력에서 읽는다
        task: Option<String>,
    },
    /// 에이전트 목록
    #[command(alias = "worker-list")]
    Ls {
        #[arg(long)]
        json: bool,
    },
    /// 작업을 맡겨 worker를 시작한다. 결과는 호출한 에이전트(또는 사용자)에게 온다
    WorkerStart {
        #[command(flatten)]
        args: NewArgs,
        /// 맡길 작업. '-'면 표준 입력에서 읽는다
        task: String,
    },
    /// 에이전트의 상태, 마지막 답, 화면을 본다
    #[command(alias = "read")]
    WorkerRead {
        agent: String,
        #[arg(long, default_value_t = 40)]
        lines: usize,
    },
    /// 에이전트를 끝낸다
    #[command(alias = "stop")]
    WorkerStop { agent: String },
    /// 쉬는 에이전트의 프로세스를 끝내 메모리를 비운다. 메시지가 오면 깨어난다
    Sleep { agent: String },
    /// 자거나 종료된 에이전트의 세션을 이어서 연다
    Resume { agent: String },
    /// 데몬이 꺼질 때 열려 있던 Claude를 모두 이어서 연다
    Recover,
    /// 종료된 에이전트를 목록에서 지운다 (worktree는 남긴다)
    Rm { agent: String },
    /// 메시지를 보낸다. 상대가 대기 중이 되면 전달된다
    Send {
        /// 에이전트 id나 이름, coordinator, user
        to: String,
        body: String,
    },
    /// (worker) 조정자에게 묻는다. 답은 나중에 메시지로 온다
    Ask { question: String },
    /// 질문에 답한다
    Reply { id: u64, body: String },
    /// (worker) 작업 결과를 보고한다
    #[command(alias = "worker_done")]
    WorkerDone {
        summary: String,
        #[arg(long)]
        failed: bool,
    },
    /// 사용자에게 온 메시지를 본다
    Inbox,
    /// worktree 목록, 이름, 메모, 삭제
    Worktree {
        #[command(subcommand)]
        cmd: WorktreeCmd,
    },
    /// 프로젝트를 등록하거나 설정을 보고 바꾼다 (저장소별). 에이전트가 바꾸면 사용자가 창에서 승인해야 적용된다
    Project {
        /// 저장소 폴더 (기본: 현재 폴더)
        #[arg(long, short = 'C')]
        dir: Option<PathBuf>,
        /// 새 worktree를 둘 폴더 (기본: <저장소>-worktrees)
        #[arg(long)]
        worktrees: Option<PathBuf>,
        /// 새 worktree마다 그 폴더에서 돌릴 셋업 스크립트. '-'면 표준 입력에서 읽고, 빈 문자열이면 지운다. Windows는 cmd, Mac은 sh 문법이고 첫 줄이 #!/usr/bin/env bash면 bash로 돌린다. 변수: MINNOW_ROOT(원래 저장소 폴더), MINNOW_WORKTREE(새 worktree 폴더), MINNOW_WORKSPACE_NAME(폴더 이름)
        #[arg(long)]
        setup: Option<String>,
        /// 셋업 스크립트를 언제 돌릴지: run, ask, skip
        #[arg(long)]
        setup_when: Option<String>,
        /// 셋업 스크립트가 끝난 뒤에 에이전트를 시작할지: on, off (기본: off)
        #[arg(long)]
        setup_wait: Option<String>,
        /// 새 worktree로 복사할 파일. 쉼표로 나눈다 (예: .env,.env.local)
        #[arg(long)]
        copy: Option<String>,
        /// 등록한 프로젝트를 모두 본다
        #[arg(long)]
        list: bool,
    },
    /// worktree의 PR 상태를 GitHub에서 확인한다
    Pr {
        /// worktree id, 브랜치, 이름, 경로 (기본: 현재 폴더)
        worktree: Option<String>,
        /// 실패한 CI를 이 에이전트에게 알린다
        #[arg(long)]
        send_ci: Option<String>,
    },
    /// 설정을 보거나 바꾼다: sleep-minutes, max-running, max-builds, image-mb, mcp, plugins, shell,
    /// check-merged, check-ci, check-review, check-conflict, default-agent,
    /// claude·codex·antigravity (on, off), 그 뒤에 -model, -models, -args, -command를 붙인 것
    Config { key: Option<String>, value: Option<String> },
    /// 표시 언어를 보거나 바꾼다: system, ko, en
    Lang { value: Option<String> },
    /// 빌드나 테스트를 실행한다. 동시에 도는 수를 max-builds로 제한한다
    Run {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true, required = true)]
        command: Vec<String>,
    },
    /// 이 PC에 깔린 에이전트와 고를 수 있는 모델
    Agents,
    /// 데몬과 에이전트별 메모리 사용량 (하위 프로세스 포함)
    Mem,
    /// 탭에서 띄운 서버가 연 포트
    Ports,
    /// 조정 에이전트를 위한 사용법
    Guide,
    /// 데몬을 끈다
    Shutdown {
        /// 실행 중인 에이전트도 모두 끝낸다
        #[arg(long)]
        force: bool,
    },
    #[command(hide = true)]
    Daemon,
    #[command(hide = true)]
    Hook,
}

#[derive(Subcommand)]
enum WorktreeCmd {
    Ls,
    /// 메모 한 줄을 적는다. 비우면 지운다
    Memo { worktree: String, text: String },
    /// 표시 이름을 바꾼다 (브랜치와 폴더는 그대로)
    Rename { worktree: String, title: String },
    /// worktree 폴더 전체를 지운다 (브랜치는 남긴다)
    Rm {
        /// worktree id, 브랜치, 이름, 경로
        target: String,
        /// 커밋하지 않은 변경, 병합 안 된 커밋 등이 있어도 지운다
        #[arg(long)]
        force: bool,
    },
}

/// 도움말을 고른 언어로 보여 준다.
fn cli() -> Cli {
    let mut c = Cli::command();
    if lang::en() {
        c = help::english(c);
    }
    Cli::from_arg_matches(&c.get_matches()).unwrap_or_else(|e| e.exit())
}

/// Claude Code가 부르는 hook. 실패해도 에이전트를 방해하지 않는다.
fn hook() -> Result<()> {
    let mut raw = Vec::new();
    std::io::stdin().read_to_end(&mut raw)?;
    let run = env::var("MINNOW_RUN")?.parse()?;
    let v: Value = serde_json::from_slice(&raw)?;
    let s = |k: &str| v[k].as_str().map(str::to_string);
    let event = HookEvent {
        name: s("hook_event_name").context(t!("hook 이름 없음"))?,
        session_id: s("session_id"),
        tool: s("tool_name"),
        input_hash: platform::fnv(v["tool_input"].to_string().as_bytes()),
        notification: s("notification_type"),
        last_message: s("last_assistant_message"),
        from_subagent: v["agent_id"].is_string(),
        permission_mode: s("permission_mode"),
        model: s("model"),
        prompt: v["prompt"].as_str().map(|p| p.chars().take(600).collect()),
        background: ["background_tasks", "session_crons"].iter().any(|k| v[k].as_array().is_some_and(|a| !a.is_empty())),
    };
    Client::new(platform::connect(&platform::home()?)?).call(Op::Hook { run, event })?;
    Ok(())
}

fn text(arg: String) -> Result<String> {
    if arg != "-" {
        return Ok(arg);
    }
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s)?;
    Ok(s)
}

/// 처음 worktree를 만드는 저장소라면 둘 위치를 묻는다. 터미널이 아니면 기본값으로 등록된다.
fn ask_location(client: &mut Client, cwd: &std::path::Path) -> Result<()> {
    let v = client.call(Op::Project { cwd: cwd.into(), set: None })?;
    if v["registered"] == true || !std::io::stdin().is_terminal() || env::var_os("MINNOW_AGENT").is_some() {
        return Ok(());
    }
    let default = v["project"]["worktrees"].as_str().unwrap_or_default();
    println!("{}", tr!("처음 쓰는 저장소입니다: {0}\nworktree를 둘 폴더 [{1}]:", v["root"].as_str().unwrap_or("?"), default));
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    let path = if line.trim().is_empty() { default.into() } else { cwd.join(line.trim()) };
    client.call(Op::Project { cwd: cwd.into(), set: Some(ProjectSet { worktrees: Some(path), ..Default::default() }) })?;
    Ok(())
}

fn start(op: Op) -> Result<Value> {
    let mut client = connect()?;
    if let Op::New(n) = &op
        && (n.worktree || n.branch.is_some() || n.issue.is_some())
    {
        ask_location(&mut client, &n.cwd)?;
    }
    client.call(op)
}

fn show_project(root: &str, p: &Project) {
    println!("{}", tr!("{0}\n  worktree 위치  {1}", root, p.worktrees.display()));
    let when = match p.setup_when {
        When::Run => t!("항상"),
        When::Ask => t!("매번 묻기"),
        When::Skip => t!("건너뛰기"),
    };
    println!("  setup          {}", p.setup.as_deref().map_or(t!("(없음)").into(), |t| t.replace('\n', "\n                 ")));
    if p.setup.is_some() {
        println!("{}", tr!("  setup 실행     {0}, {1}", when, if p.setup_wait { t!("끝난 뒤 에이전트 시작") } else { t!("에이전트와 함께 시작") }));
    }
    println!("{}", tr!("  복사할 파일    {0}", if p.copy.is_empty() { t!("(없음)").into() } else { p.copy.join(", ") }));
}

/// PR 상태 한 줄 요약.
fn new_op(a: NewArgs, task: Option<String>, worker: bool) -> Result<Op> {
    let cwd = match a.dir {
        Some(d) => std::path::absolute(d)?,
        None => env::current_dir()?,
    };
    let cwd2 = env::current_dir()?;
    Ok(Op::New(NewAgent {
        cwd,
        tab: Tab::Claude,
        agent: a.agent.as_deref().map(agents::Cli::parse).transpose()?,
        space: None,
        worktree: a.worktree,
        issue: a.issue,
        branch: a.branch,
        base: a.base,
        name: a.name,
        task: task.map(text).transpose()?,
        model: a.model,
        permission_mode: a.permission_mode,
        mcp: a.mcp.map(|m| mcp_path(m, &cwd2)),
        plugins: a.plugins,
        worker,
        skip_setup: (a.setup || a.skip_setup).then_some(a.skip_setup),
        ..Default::default()
    }))
}

/// 데몬은 다른 폴더에서 도므로 파일 경로는 절대 경로로 바꿔 보낸다.
fn mcp_path(value: String, cwd: &std::path::Path) -> String {
    if matches!(value.as_str(), "all" | "none") { value } else { cwd.join(value).display().to_string() }
}

fn run_limited(command: &[String]) -> Result<()> {
    const NESTED: &str = "MINNOW_SLOT";
    // 이미 자리를 받은 명령 안에서 또 기다리면 서로 막힐 수 있다.
    let mut slot = None;
    if env::var_os(NESTED).is_none()
        && let Ok(s) = platform::connect(&platform::home()?)
    {
        let mut client = Client::new(s);
        client.call(Op::Slot)?;
        slot = Some(client);
    }
    let program = platform::find_program(&command[0]);
    let status = std::process::Command::new(program).args(&command[1..]).env(NESTED, "1").status();
    drop(slot);
    std::process::exit(status.with_context(|| tr!("실행하지 못함: {0}", command[0]))?.code().unwrap_or(1));
}

fn mem() -> Result<()> {
    let mut client = connect()?;
    let agents: Vec<AgentInfo> = client.get(Op::List)?;
    let u = usage::memory(&mut client)?;
    let mb = |b: u64| b as f64 / 1048576.0;
    println!("{}", tr!("{0} MB  데몬", format!("{:>8.1}", mb(u.daemon))));
    for a in agents {
        let (sum, n) = u.tabs.iter().find(|t| t.id == a.id).map_or((0, 0), |t| (t.memory, t.processes));
        println!("{}", tr!("{0} MB  {1} {2} ({3}, 프로세스 {4}개)", format!("{:>8.1}", mb(sum)), a.id, a.shown_name(), a.status.label(), n));
    }
    println!("{}", tr!("{0} MB  합계 (공유 메모리가 겹쳐 세어질 수 있음)", format!("{:>8.1}", mb(u.total))));
    Ok(())
}

fn ports() -> Result<()> {
    let mut client = connect()?;
    let spaces: Vec<Space> = client.get(Op::Spaces)?;
    let list = usage::ports(&mut client)?;
    if list.is_empty() {
        println!("{}", t!("열린 포트 없음"));
    }
    for p in list {
        let title = spaces.iter().find(|x| x.id == p.space).map_or("", |x| x.title.as_str());
        println!("{:>5}  {} (pid {})  {} {title}  http://localhost:{}", p.port, p.process, p.pid, p.agent, p.port);
    }
    Ok(())
}

fn run(cmd: Cmd) -> Result<()> {
    let cwd = env::current_dir()?;
    let op = match cmd {
        Cmd::Daemon => return daemon::run(),
        Cmd::Hook => {
            let _ = hook();
            return Ok(());
        }
        Cmd::Guide => {
            println!("{}", t!("@guide"));
            return Ok(());
        }
        Cmd::New { args, task } => {
            let v = start(new_op(args, task, false)?)?;
            println!("{}", tr!("{0} 시작", v["id"].as_str().unwrap_or("?")));
            return Ok(());
        }
        Cmd::WorkerStart { args, task } => {
            let v = start(new_op(args, Some(task), true)?)?;
            println!("{}", tr!("worker {0} 시작. 끝나거나 질문이 있으면 메시지가 옵니다.", v["id"].as_str().unwrap_or("?")));
            return Ok(());
        }
        Cmd::Ls { json } => {
            let v = connect()?.call(Op::List)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&v)?);
                return Ok(());
            }
            let mut agents: Vec<AgentInfo> = serde_json::from_value(v)?;
            agents.retain(|a| a.tab == Tab::Claude);
            let spaces: Vec<Space> = connect()?.get(Op::Spaces)?;
            if agents.is_empty() {
                println!("{}", t!("에이전트 없음"));
            }
            for a in agents {
                let role = a.coordinator.as_ref().map(|c| format!("  worker of {c}")).unwrap_or_default();
                let mail = if a.queued > 0 { tr!("  메시지 {0}", a.queued) } else { String::new() };
                let branch = spaces.iter().find(|x| x.id == a.space).and_then(|x| x.branch.as_ref());
                let branch = branch.map(|b| format!(" [{b}]")).unwrap_or_default();
                let note = a.note.as_ref().map(|n| format!("\n    {n}")).unwrap_or_default();
                let cli = if a.cli == agents::Cli::Claude { String::new() } else { format!("  {}", a.cli.title()) };
                println!("{}{cli}  {}  {}{branch}  {}{role}{mail}{note}", a.id, a.status.label(), a.shown_name(), a.cwd.display());
            }
            return Ok(());
        }
        Cmd::WorkerRead { agent, lines } => {
            let v = connect()?.call(Op::Read { agent, lines })?;
            let status: Status = serde_json::from_value(v["status"].clone())?;
            println!("{}", tr!("상태: {0}", status.label()));
            for (k, label) in [("note", t!("참고")), ("last_message", t!("마지막 답")), ("screen", t!("화면"))] {
                if let Some(t) = v[k].as_str().filter(|t| !t.is_empty()) {
                    println!("--- {label}\n{t}");
                }
            }
            return Ok(());
        }
        Cmd::Agents => {
            let mut client = connect()?;
            let list: Vec<agents::Installed> = client.get(Op::Agents)?;
            let c: Config = client.get(Op::Config { set: None })?;
            for x in list {
                let state = match &x.path {
                    None => t!("없음@@설치").to_string(),
                    Some(_) if agents::conf(&c.agents, x.cli).off => t!("쓰지 않음").into(),
                    Some(p) => p.display().to_string(),
                };
                println!("{:<12} {state}", x.cli.id());
                for m in x.models {
                    println!("             {}  {}", m.id, m.name);
                }
            }
            return Ok(());
        }
        Cmd::Mem => return mem(),
        Cmd::Ports => return ports(),
        Cmd::Lang { value } => {
            if let Some(v) = value {
                if !matches!(&*v, "system" | "ko" | "en") {
                    bail!("{}", t!("언어는 system, ko, en 중 하나"));
                }
                lang::set(&v)?;
            }
            println!("{} ({})", lang::picked().unwrap_or("system"), lang::code());
            return Ok(());
        }
        Cmd::Run { command } => return run_limited(&command),
        Cmd::Config { key, value } => {
            let set = match (key, value) {
                (Some(k), Some(v)) if k == "mcp" => Some((k, mcp_path(v, &cwd))),
                (Some(k), Some(v)) => Some((k, v)),
                (Some(_), None) => bail!("{}", t!("값도 적어야 함. 전체 설정은 minnow config")),
                (None, _) => None,
            };
            let c: Config = connect()?.get(Op::Config { set })?;
            println!("{}", tr!("sleep-minutes  {0}  (0이면 재우지 않음)\nmax-running    {1}  (0이면 제한 없음)", c.sleep_minutes, c.max_running));
            println!("{}", tr!("max-builds     {0}  (minnow run으로 동시에 돌릴 수)\nimage-mb       {1}  (에이전트마다, 0이면 끔)", c.max_builds, c.image_mb));
            println!("mcp            {}\nplugins        {}", c.mcp, c.plugins);
            println!("{}", tr!("scrollback-mb  {0}  (터미널마다, 새로 여는 탭부터)", c.scrollback_mb));
            println!("shell          {}", if c.shell.is_empty() { t!("(OS 기본값)") } else { &c.shell });
            let on = |b| if b { "on" } else { "off" };
            println!("{}", tr!("keep-awake     {0}  (Claude가 일하는 동안 PC가 잠들지 않게 함)", on(c.keep_awake)));
            println!("{}", tr!("restore-sessions {0}  (데몬이 켜질 때 열려 있던 Claude를 이어서 엶)", on(c.restore_sessions)));
            println!("{}", tr!("check-merged   {0}  (PR 자동 확인. 모두 off면 gh를 스스로 부르지 않음)", on(c.check_merged)));
            println!("{}", tr!("default-agent  {0}  (claude, codex, antigravity)", c.default_agent.id()));
            for x in agents::Cli::ALL {
                let a = agents::conf(&c.agents, x);
                println!("{:<18} {}", x.id(), on(!a.off));
                for (k, v) in [("model", &a.model), ("models", &a.models.join(",")), ("args", &a.args)] {
                    println!("{:<18} {v}", format!("{}-{k}", x.id()));
                }
            }
            println!("check-ci       {}\ncheck-review   {}\ncheck-conflict {}", on(c.check_ci), on(c.check_review), on(c.check_conflict));
            return Ok(());
        }
        Cmd::Inbox => {
            let mail: Vec<Message> = connect()?.get(Op::Inbox { mark_read: true })?;
            if mail.is_empty() {
                println!("{}", t!("메시지 없음"));
            }
            for m in mail {
                let hint = if m.kind == Kind::Question && !m.answered {
                    tr!("  (답: minnow reply {0} \"...\")", m.id)
                } else {
                    String::new()
                };
                println!("#{} {}{hint}\n{}\n", m.id, m.from, m.body);
            }
            return Ok(());
        }
        Cmd::Worktree { cmd: WorktreeCmd::Ls } => {
            let spaces: Vec<Space> = connect()?.get(Op::Spaces)?;
            for w in git::worktrees(&cwd)? {
                let known = spaces.iter().find(|x| x.path == w.path);
                let (id, title) = known.map_or(("-", ""), |x| (x.id.as_str(), x.title.as_str()));
                println!("{id}  {title}  [{}]  {}", w.branch.as_deref().unwrap_or(t!("분리됨")), w.path.display());
                if let Some(m) = known.and_then(|x| x.memo.as_ref()) {
                    println!("    {m}");
                }
            }
            return Ok(());
        }
        Cmd::Project { list: true, .. } => {
            let all: std::collections::BTreeMap<String, Project> = connect()?.get(Op::Projects)?;
            all.iter().for_each(|(root, p)| show_project(root, p));
            return Ok(());
        }
        Cmd::Project { dir, worktrees, setup, setup_when, setup_wait, copy, .. } => {
            let dir = std::path::absolute(dir.unwrap_or(cwd.clone()))?;
            let on = |v: Option<String>, name: &str| match v.as_deref() {
                None => Ok(None),
                Some("on") => Ok(Some(true)),
                Some("off") => Ok(Some(false)),
                _ => bail!("{}", tr!("{0}은 on 또는 off", name)),
            };
            let setup_wait = on(setup_wait, "--setup-wait")?;
            let setup_when = match setup_when.as_deref() {
                None => None,
                Some("run") => Some(When::Run),
                Some("ask") => Some(When::Ask),
                Some("skip") => Some(When::Skip),
                _ => bail!("{}", t!("--setup-when은 run, ask, skip 중 하나")),
            };
            let setup = setup.map(|t| if t.is_empty() { Ok(t) } else { text(t) }).transpose()?;
            let copy = copy.map(|c| c.split(',').map(|f| f.trim().to_string()).filter(|f| !f.is_empty()).collect());
            let mut client = connect()?;
            if worktrees.is_none() {
                ask_location(&mut client, &dir)?;
            }
            let set = ProjectSet { worktrees: worktrees.map(std::path::absolute).transpose()?, setup, setup_when, setup_wait, copy, folder: false };
            let v = client.call(Op::Project { cwd: dir, set: Some(set) })?;
            if v["proposed"] == true {
                println!("{}", t!("사용자에게 제안했습니다. minnow 창에서 승인하면 적용되고, 결과는 [minnow] 메시지로 옵니다. 기다리지 말고 턴을 끝내세요."));
                return Ok(());
            }
            if v["same"] == true {
                println!("{}", t!("이미 그렇게 설정돼 있음"));
            }
            show_project(v["root"].as_str().unwrap_or("?"), &serde_json::from_value(v["project"].clone())?);
            return Ok(());
        }
        Cmd::Pr { worktree, send_ci } => {
            let space = worktree.unwrap_or_else(|| cwd.display().to_string());
            let mut client = connect()?;
            let x: Space = client.get(Op::CheckPr { space, wait: true })?;
            println!("{}  {}", x.title, pr_line(&x));
            if let Some(p) = &x.pr {
                println!("{}\n{}", p.title, p.url);
                p.failed.iter().for_each(|(name, url)| println!("{}", tr!("  실패: {0}  {1}", name, url)));
            }
            if let Some(agent) = send_ci {
                client.call(Op::SendCi { space: x.id, agent })?;
                println!("{}", t!("에이전트에게 알렸음"));
            }
            return Ok(());
        }
        Cmd::Shutdown { force } => {
            let Ok(s) = platform::connect(&platform::home()?) else {
                println!("{}", t!("실행 중인 데몬 없음"));
                return Ok(());
            };
            Client::new(s).call(Op::Shutdown { force })?;
            // 꺼지는 중인 데몬에 다음 명령이 들어가 사라지지 않게 완전히 꺼질 때까지 기다린다.
            for _ in 0..100 {
                if platform::connect(&platform::home()?).is_err() {
                    break;
                }
                sleep(Duration::from_millis(50));
            }
            println!("{}", t!("데몬을 껐음"));
            return Ok(());
        }
        Cmd::Worktree { cmd: WorktreeCmd::Memo { worktree, text } } => Op::EditSpace { space: worktree, title: None, memo: Some(text) },
        Cmd::Worktree { cmd: WorktreeCmd::Rename { worktree, title } } => {
            Op::EditSpace { space: worktree, title: Some(title), memo: None }
        }
        Cmd::Worktree { cmd: WorktreeCmd::Rm { target, force } } => Op::RemoveWorktree { cwd, target, force },
        Cmd::WorkerStop { agent } => Op::Stop { agent },
        Cmd::Sleep { agent } => Op::Sleep { agent },
        Cmd::Resume { agent } => Op::Resume { agent },
        Cmd::Recover => Op::Recover { open: true },
        Cmd::Rm { agent } => Op::Forget { agent },
        Cmd::Send { to, body } => Op::Send { to, body: text(body)? },
        Cmd::Ask { question } => Op::Ask { question: text(question)? },
        Cmd::Reply { id, body } => Op::Reply { id, body: text(body)? },
        Cmd::WorkerDone { summary, failed } => Op::Done { summary: text(summary)?, failed },
    };
    let asked = matches!(op, Op::Ask { .. });
    let denied = platform::connect(&platform::home()?).is_err_and(|e| e.kind() == std::io::ErrorKind::PermissionDenied);
    if !(denied && outbox::leave(&op)?) {
        connect()?.call(op)?;
    }
    println!("{}", if asked { t!("질문을 보냈음. 이제 턴을 끝내면 답이 메시지로 옵니다.") } else { t!("완료") });
    Ok(())
}

/// 옆에 있는 GUI를 띄우고 바로 끝난다.
fn open_app() -> Result<()> {
    let app = env::current_exe()?.with_file_name(format!("minnow-app{}", env::consts::EXE_SUFFIX));
    if !app.is_file() {
        bail!("{}", tr!("{0}가 없음. `cargo build --release --workspace`로 만드세요", app.display()));
    }
    let null = std::process::Stdio::null;
    std::process::Command::new(app).stdin(null()).stdout(null()).stderr(null()).spawn()?;
    Ok(())
}

fn main() {
    let result = match cli().cmd {
        Some(cmd) => run(cmd),
        None => open_app(),
    };
    if let Err(e) = result {
        eprintln!("{}", tr!("오류: {0}", format!("{:#}", e)));
        std::process::exit(1);
    }
}
